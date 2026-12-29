-- =====================================================================
-- DelisAna · Migración 2026-12-10
--   1. Cupones de domicilio gratis (se crean desde el panel → Campañas).
--   2. create_order valida el cupón en el servidor y no acepta pedidos
--      para el mismo día: la entrega es a partir de mañana (hora Colombia).
--
-- Requiere haber corrido antes 20261206_pedidos_info_admin.sql.
-- Solo se puede repetir mientras no se haya corrido una posterior.
-- =====================================================================

-- No se repite: devolvería funciones o valores a una versión anterior.
do $$
begin
  if to_regclass('public.app_migrations') is not null then
    raise exception 'Ya se aplicaron migraciones posteriores: esta no se vuelve a correr.';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 1. coupons
-- ---------------------------------------------------------------------
create table if not exists public.coupons (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  description text,
  active boolean not null default true,
  -- Último día en que sirve (incluido). Vacío: no vence.
  expires_on date,
  -- Cuántos pedidos pueden usarlo en total. Vacío: sin límite.
  max_uses int,
  -- Pedido mínimo (sin domicilio) para que aplique.
  min_subtotal numeric not null default 0,
  used_count int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint coupons_code_format check (code ~ '^[A-Z0-9_-]{3,30}$'),
  constraint coupons_max_uses_check check (max_uses is null or max_uses > 0),
  constraint coupons_min_subtotal_check check (min_subtotal >= 0)
);

create unique index if not exists coupons_code_key on public.coupons (code);

-- Códigos siempre en mayúsculas y sin espacios.
create or replace function public.coupons_normalize()
returns trigger
language plpgsql
as $$
begin
  new.code := upper(regexp_replace(coalesce(new.code, ''), '\s', '', 'g'));
  new.description := nullif(trim(new.description), '');
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists coupons_normalize on public.coupons;
create trigger coupons_normalize
  before insert or update on public.coupons
  for each row execute function public.coupons_normalize();

-- Los códigos son secretos: solo el admin ve la tabla. Los clientes
-- validan un código puntual con check_coupon.
alter table public.coupons enable row level security;
revoke all on table public.coupons from anon;

drop policy if exists "admin_full_coupons" on public.coupons;
create policy "admin_full_coupons" on public.coupons
  for all to authenticated using (is_admin()) with check (is_admin());

-- ---------------------------------------------------------------------
-- 2. orders: cupón usado y valor del domicilio que se regaló
-- ---------------------------------------------------------------------
alter table public.orders add column if not exists coupon_code text;
alter table public.orders add column if not exists shipping_discount numeric not null default 0;

-- ---------------------------------------------------------------------
-- 3. Validación de cupones
-- ---------------------------------------------------------------------

-- Motivo por el que un cupón no aplica, o null si sirve.
create or replace function public.coupon_problem(p_coupon public.coupons, p_subtotal numeric)
returns text
language sql
stable
as $$
  select case
    when p_coupon.id is null or not p_coupon.active then 'not_found'
    when p_coupon.expires_on is not null
      and p_coupon.expires_on < (now() at time zone 'America/Bogota')::date then 'expired'
    when p_coupon.max_uses is not null and p_coupon.used_count >= p_coupon.max_uses then 'exhausted'
    when coalesce(p_subtotal, 0) < p_coupon.min_subtotal then 'min_subtotal'
    else null
  end;
$$;

revoke all on function public.coupon_problem(public.coupons, numeric) from public, anon, authenticated;

-- Consulta pública: ¿sirve este código para un pedido de este valor?
create or replace function public.check_coupon(p_code text, p_subtotal numeric default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_coupon coupons%rowtype;
  v_problem text;
begin
  select * into v_coupon
    from coupons
   where code = upper(regexp_replace(coalesce(p_code, ''), '\s', '', 'g'));

  v_problem := public.coupon_problem(v_coupon, p_subtotal);

  return jsonb_build_object(
    'valid', v_problem is null,
    'code', case when v_coupon.id is not null and v_coupon.active then v_coupon.code end,
    'reason', v_problem,
    'min_subtotal', case when v_problem = 'min_subtotal' then v_coupon.min_subtotal end
  );
end;
$$;

revoke all on function public.check_coupon(text, numeric) from public;
grant execute on function public.check_coupon(text, numeric) to anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. create_order: fecha mínima + cupón
-- ---------------------------------------------------------------------
create or replace function public.create_order(
  p_order jsonb,
  p_items jsonb,
  p_payment_method text default null
) returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order_id uuid := gen_random_uuid();
  v_order_number text;
  v_item jsonb;
  v_product_id uuid;
  v_product_name text;
  v_units integer;
  v_category text;
  v_delivery_date date := (p_order->>'delivery_date')::date;
  v_subtotal numeric := coalesce((p_order->>'subtotal')::numeric, 0);
  v_shipping numeric := greatest(coalesce((p_order->>'shipping_cost')::numeric, 0), 0);
  v_total numeric := coalesce((p_order->>'total')::numeric, 0);
  v_code text := nullif(upper(regexp_replace(coalesce(p_order->>'coupon_code', ''), '\s', '', 'g')), '');
  v_coupon coupons%rowtype;
  v_problem text;
  v_discount numeric := 0;
begin
  -- Los pedidos se preparan con anticipación: entrega desde mañana.
  if v_delivery_date is null
     or v_delivery_date <= (now() at time zone 'America/Bogota')::date then
    raise exception 'delivery_date_too_soon'
      using errcode = '22023',
            detail = 'La fecha de entrega debe ser a partir de mañana.';
  end if;

  -- El cupón solo cuenta si hay domicilio que regalar.
  if v_code is not null and v_shipping > 0 then
    select * into v_coupon from coupons where code = v_code for update;
    v_problem := public.coupon_problem(v_coupon, v_subtotal);
    if v_problem is not null then
      raise exception 'coupon_invalid'
        using errcode = '22023', detail = v_problem;
    end if;

    v_discount := v_shipping;
    v_shipping := 0;
    v_total := v_subtotal;
    update coupons set used_count = used_count + 1 where id = v_coupon.id;
  else
    v_code := null;
  end if;

  loop
    v_order_number := 'DPB-' || lpad(((floor(random() * 900000) + 100000)::int)::text, 6, '0');
    exit when not exists (select 1 from orders where order_number = v_order_number);
  end loop;

  insert into orders (
    id, order_number, customer_name, customer_phone, address, notes,
    delivery_date, delivery_time, subtotal, shipping_cost, total, status,
    shipping_label, fried, coupon_code, shipping_discount
  ) values (
    v_order_id,
    v_order_number,
    p_order->>'customer_name',
    p_order->>'customer_phone',
    p_order->>'address',
    nullif(p_order->>'notes', ''),
    v_delivery_date,
    p_order->>'delivery_time',
    v_subtotal,
    v_shipping,
    v_total,
    'pending_payment',
    nullif(trim(p_order->>'shipping_label'), ''),
    coalesce((p_order->>'fried')::boolean, false),
    v_code,
    v_discount
  );

  if p_items is not null then
    for v_item in select * from jsonb_array_elements(p_items)
    loop
      v_product_id := null;
      v_product_name := nullif(trim(v_item->>'product_name'), '');
      v_units := nullif(v_item->>'units', '')::integer;
      v_category := nullif(v_item->>'category', '');
      begin
        if (v_item->>'product_id') is not null then
          v_product_id := (v_item->>'product_id')::uuid;
          if not exists (select 1 from products where id = v_product_id) then
            v_product_id := null;
          end if;
        end if;
      exception when others then
        v_product_id := null;
      end;

      if v_product_id is not null then
        select
          coalesce(v_product_name, trim(p.name || coalesce(' · ' || nullif(trim(p.description), ''), ''))),
          coalesce(v_units, p.units),
          coalesce(v_category, p.category)
        into v_product_name, v_units, v_category
        from products p
        where p.id = v_product_id;
      end if;

      if v_category is not null and v_category not in ('breakfast', 'party') then
        v_category := null;
      end if;

      insert into order_items (order_id, product_id, product_name, quantity, unit_price, subtotal, units, category)
      values (
        v_order_id,
        v_product_id,
        v_product_name,
        coalesce((v_item->>'quantity')::int, 1),
        coalesce((v_item->>'unit_price')::numeric, 0),
        coalesce((v_item->>'subtotal')::numeric, 0),
        v_units,
        v_category
      );
    end loop;
  end if;

  if p_payment_method is not null then
    insert into payments (order_id, method, validated)
    values (v_order_id, p_payment_method::payment_method, false);
  end if;

  return v_order_number;
end;
$$;

revoke all on function public.create_order(jsonb, jsonb, text) from public;
grant execute on function public.create_order(jsonb, jsonb, text) to anon, authenticated;
