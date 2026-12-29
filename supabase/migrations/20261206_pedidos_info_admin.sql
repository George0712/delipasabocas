-- =====================================================================
-- DelisAna · Migración 2026-12-06
-- Pedidos con toda la información para atenderlos desde el panel:
--   1. orders: zona del domicilio calculada al pedir y si van fritos.
--   2. order_items: unidades y línea (fiestas / desayunos) de cada ítem,
--      guardadas al momento del pedido (no cambian si luego se edita el
--      producto).
--   3. create_order guarda esos datos.
-- Requiere haber corrido antes 20261205_categorias_fritas_campanas.sql.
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
-- 1. orders
-- ---------------------------------------------------------------------
alter table public.orders add column if not exists shipping_label text;
alter table public.orders add column if not exists fried boolean not null default false;

-- ---------------------------------------------------------------------
-- 2. order_items
-- ---------------------------------------------------------------------
alter table public.order_items add column if not exists units integer;
alter table public.order_items add column if not exists category text;

-- Pedidos anteriores: completa unidades y línea desde el producto.
update public.order_items oi
set units = coalesce(oi.units, p.units),
    category = coalesce(oi.category, p.category)
from public.products p
where p.id = oi.product_id
  and (oi.units is null or oi.category is null);

-- Pedidos anteriores con cargo de fritas: márcalos como fritos.
update public.orders o
set fried = true
where o.fried = false
  and exists (
    select 1 from public.order_items oi
    where oi.order_id = o.id
      and oi.product_id is null
      and oi.product_name ~* '(picadas?|servicio)\s*fritas'
  );

-- ---------------------------------------------------------------------
-- 3. create_order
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
begin
  loop
    v_order_number := 'DPB-' || lpad(((floor(random() * 900000) + 100000)::int)::text, 6, '0');
    exit when not exists (select 1 from orders where order_number = v_order_number);
  end loop;

  insert into orders (
    id, order_number, customer_name, customer_phone, address, notes,
    delivery_date, delivery_time, subtotal, shipping_cost, total, status,
    shipping_label, fried
  ) values (
    v_order_id,
    v_order_number,
    p_order->>'customer_name',
    p_order->>'customer_phone',
    p_order->>'address',
    nullif(p_order->>'notes', ''),
    (p_order->>'delivery_date')::date,
    p_order->>'delivery_time',
    coalesce((p_order->>'subtotal')::numeric, 0),
    coalesce((p_order->>'shipping_cost')::numeric, 0),
    coalesce((p_order->>'total')::numeric, 0),
    'pending_payment',
    nullif(trim(p_order->>'shipping_label'), ''),
    coalesce((p_order->>'fried')::boolean, false)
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
