-- =====================================================================
-- Precios calculados en el servidor y límites contra el abuso.
-- Correr después de 20261211_endurecer_pedidos_y_push.sql.
-- Solo se puede repetir mientras no se haya corrido una posterior.
--
-- 1. create_order ya no confía en los valores del navegador:
--    - cada producto se cobra con su precio actual (products.price);
--      si no existe, no está disponible o su campaña terminó, se rechaza;
--    - el nombre de cada línea lo arma el servidor (no se puede disfrazar
--      un producto barato con el nombre de uno caro);
--    - el servicio de freír se calcula con fry_price_per_100 por cada
--      bloque de 100 unidades de fiesta o fracción;
--    - el domicilio se calcula con las coordenadas de la dirección y los
--      ajustes del negocio; sin coordenadas se acepta el valor estimado,
--      con el tope del domicilio máximo;
--    - si el subtotal o el domicilio no coinciden con lo que vio el
--      cliente, se rechaza con price_changed y los valores correctos para
--      que la app los muestre antes de confirmar.
-- 2. Límites:
--    - por IP: 10 consultas de cupón cada 10 minutos y 6 pedidos por hora;
--    - por celular: máximo 3 pedidos pendientes de pago a la vez;
--    - cada celular usa un mismo cupón una sola vez;
--    - un cupón solo se acepta en un pedido si se validó antes con
--      check_coupon para ese celular (así adivinar códigos pasa siempre
--      por la consulta con límite);
--    - los códigos nuevos o cambiados tienen al menos 6 caracteres (los
--      que ya existen siguen funcionando).
-- =====================================================================

-- No se repite: devolvería funciones o valores a una versión anterior.
do $$
begin
  if to_regclass('public.app_migrations') is not null then
    raise exception 'Ya se aplicaron migraciones posteriores: esta no se vuelve a correr.';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Registro de intentos para los límites
-- ---------------------------------------------------------------------
create table if not exists public.rate_limit_hits (
  id bigint generated always as identity primary key,
  action text not null,
  key text not null,
  created_at timestamptz not null default now()
);

create index if not exists rate_limit_hits_lookup_idx
  on public.rate_limit_hits (action, key, created_at desc);

alter table public.rate_limit_hits enable row level security;
revoke all on table public.rate_limit_hits from anon, authenticated;

-- IP de quien llama (la entrega la API de Supabase). Null si no viene:
-- en ese caso no se aplican límites por IP, para no bloquear a todos.
create or replace function public.request_ip()
returns text
language plpgsql
stable
set search_path = public
as $$
declare
  v_headers json;
begin
  v_headers := nullif(current_setting('request.headers', true), '')::json;
  if v_headers is null then
    return null;
  end if;
  return nullif(trim(coalesce(
    v_headers->>'cf-connecting-ip',
    v_headers->>'x-real-ip',
    split_part(coalesce(v_headers->>'x-forwarded-for', ''), ',', 1)
  )), '');
exception when others then
  return null;
end;
$$;

-- Registra un intento; devuelve true si ya se pasó del límite (y entonces
-- no lo registra). Sin clave no limita.
create or replace function public.hit_rate_limit(
  p_action text,
  p_key text,
  p_max int,
  p_window interval
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count int;
begin
  if coalesce(p_key, '') = '' then
    return false;
  end if;
  perform pg_advisory_xact_lock(hashtext(p_action || ':' || p_key));
  select count(*) into v_count
    from rate_limit_hits
   where action = p_action
     and key = p_key
     and created_at > now() - p_window;
  if v_count >= p_max then
    return true;
  end if;
  insert into rate_limit_hits (action, key) values (p_action, p_key);
  -- Limpieza de vez en cuando: nada de lo guardado sirve pasados 2 días.
  if random() < 0.02 then
    delete from rate_limit_hits where created_at < now() - interval '2 days';
  end if;
  return false;
end;
$$;

-- Celular sin formato: los últimos 10 dígitos ("+57 300 123 4567" → 3001234567).
create or replace function public.phone_key(p_phone text)
returns text
language sql
immutable
set search_path = public
as $$
  select nullif(right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10), '');
$$;

create index if not exists orders_phone_key_idx on public.orders (public.phone_key(customer_phone));

revoke all on function public.request_ip() from public, anon, authenticated;
revoke all on function public.hit_rate_limit(text, text, int, interval) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Cupones: códigos nuevos de 6 caracteres o más
-- ---------------------------------------------------------------------
create or replace function public.coupons_normalize()
returns trigger
language plpgsql
as $$
begin
  new.code := upper(regexp_replace(coalesce(new.code, ''), '\s', '', 'g'));
  new.description := nullif(trim(new.description), '');
  new.updated_at := now();
  if (tg_op = 'INSERT' or new.code is distinct from old.code) and length(new.code) < 6 then
    raise exception 'coupon_code_too_short'
      using errcode = '23514',
            detail = 'El código del cupón debe tener al menos 6 caracteres.';
  end if;
  return new;
end;
$$;

-- ¿Este celular ya usó el cupón en un pedido que sigue vigente?
create or replace function public.coupon_used_by_phone(p_code text, p_phone text)
returns boolean
language sql
stable
set search_path = public
as $$
  select p_phone is not null and exists (
    select 1 from orders
     where coupon_code = p_code
       and phone_key(customer_phone) = p_phone
       and status <> 'cancelled'
  );
$$;

revoke all on function public.coupon_used_by_phone(text, text) from public, anon, authenticated;

-- check_coupon ahora recibe el celular (opcional, para no romper versiones
-- anteriores de la app) y tiene límite por IP.
drop function if exists public.check_coupon(text, numeric);

create or replace function public.check_coupon(
  p_code text,
  p_subtotal numeric default 0,
  p_phone text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '\s', '', 'g'));
  v_phone text := phone_key(p_phone);
  v_coupon coupons%rowtype;
  v_problem text;
begin
  if hit_rate_limit('check_coupon', request_ip(), 10, interval '10 minutes') then
    return jsonb_build_object('valid', false, 'code', null, 'reason', 'rate_limited', 'min_subtotal', null);
  end if;

  select * into v_coupon from coupons where code = v_code;
  v_problem := coupon_problem(v_coupon, p_subtotal);
  if v_problem is null and coupon_used_by_phone(v_coupon.code, v_phone) then
    v_problem := 'already_used';
  end if;

  -- Validado para este celular: create_order lo acepta en las próximas horas.
  if v_problem is null and v_phone is not null then
    insert into rate_limit_hits (action, key) values ('coupon_ok', v_coupon.code || ':' || v_phone);
  end if;

  return jsonb_build_object(
    'valid', v_problem is null,
    'code', case when v_coupon.id is not null and v_coupon.active then v_coupon.code end,
    'reason', v_problem,
    'min_subtotal', case when v_problem = 'min_subtotal' then v_coupon.min_subtotal end
  );
end;
$$;

revoke all on function public.check_coupon(text, numeric, text) from public;
grant execute on function public.check_coupon(text, numeric, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Domicilio (misma fórmula que shipping.service.ts)
-- ---------------------------------------------------------------------
create or replace function public.shipping_cost_at(p_lat double precision, p_lng double precision)
returns numeric
language plpgsql
stable
set search_path = public
as $$
declare
  s business_settings%rowtype;
  v_lat1 double precision;
  v_lat2 double precision;
  v_dlat double precision;
  v_dlng double precision;
  v_a double precision;
  v_km double precision;
  v_step double precision;
  v_raw double precision;
begin
  select * into s from business_settings where id = 1;
  if not found then
    return null;
  end if;

  v_lat1 := s.shipping_origin_lat::float8 * pi() / 180;
  v_lat2 := p_lat * pi() / 180;
  v_dlat := (p_lat - s.shipping_origin_lat::float8) * pi() / 180;
  v_dlng := (p_lng - s.shipping_origin_lng::float8) * pi() / 180;
  v_a := sin(v_dlat / 2) ^ 2 + cos(v_lat1) * cos(v_lat2) * sin(v_dlng / 2) ^ 2;
  v_km := 6371 * 2 * atan2(sqrt(v_a), sqrt(1 - v_a));

  if v_km <= s.shipping_free_radius_km::float8 then
    return greatest(0, coalesce(s.shipping_local_cost, 0));
  end if;

  v_step := nullif(s.shipping_round_to::float8, 0);
  v_raw := s.shipping_reference_cost::float8
         + greatest(0, v_km - s.shipping_free_radius_km::float8) * s.shipping_per_km::float8;
  -- Math.round de JavaScript: redondea .5 hacia arriba.
  if v_step is not null then
    v_raw := floor(v_raw / v_step + 0.5) * v_step;
  end if;
  return least(s.shipping_max_cost, v_raw::numeric);
end;
$$;

-- ---------------------------------------------------------------------
-- create_order con precios del servidor y límites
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
  v_settings business_settings%rowtype;
  v_today date := (now() at time zone 'America/Bogota')::date;
  v_delivery_date date;
  v_phone text := phone_key(p_order->>'customer_phone');
  v_item jsonb;
  v_product products%rowtype;
  v_product_id uuid;
  v_qty int;
  v_lines jsonb := '[]'::jsonb;
  v_line jsonb;
  v_subtotal numeric := 0;
  v_party_units int := 0;
  v_fry numeric := 0;
  v_client_subtotal numeric;
  v_client_shipping numeric;
  v_lat double precision;
  v_lng double precision;
  v_shipping numeric;
  v_code text := nullif(upper(regexp_replace(coalesce(p_order->>'coupon_code', ''), '\s', '', 'g')), '');
  v_coupon coupons%rowtype;
  v_problem text;
  v_discount numeric := 0;
begin
  -- Datos mínimos y fecha: entrega desde mañana (hora de Colombia).
  begin
    v_delivery_date := (p_order->>'delivery_date')::date;
    v_client_subtotal := coalesce((p_order->>'subtotal')::numeric, 0);
    v_client_shipping := greatest(coalesce((p_order->>'shipping_cost')::numeric, 0), 0);
  exception when others then
    raise exception 'invalid_order' using errcode = '22023', detail = 'Datos del pedido inválidos.';
  end;
  if v_phone is null or length(v_phone) < 7 or coalesce(trim(p_order->>'customer_name'), '') = ''
     or coalesce(trim(p_order->>'address'), '') = '' then
    raise exception 'invalid_order' using errcode = '22023', detail = 'Faltan datos del cliente.';
  end if;
  if v_delivery_date is null or v_delivery_date <= v_today then
    raise exception 'delivery_date_too_soon'
      using errcode = '22023',
            detail = 'La fecha de entrega debe ser a partir de mañana.';
  end if;

  -- Límites contra el abuso.
  if exists (
    select 1
      from orders
     where phone_key(customer_phone) = v_phone
       and status = 'pending_payment'
       and created_at > now() - interval '2 days'
    having count(*) >= 3
  ) then
    raise exception 'too_many_pending'
      using errcode = '22023',
            detail = 'Ya tienes pedidos pendientes de pago con este celular.';
  end if;
  if hit_rate_limit('create_order', request_ip(), 6, interval '1 hour') then
    raise exception 'rate_limited'
      using errcode = '22023',
            detail = 'Demasiados pedidos seguidos desde esta conexión.';
  end if;

  select * into v_settings from business_settings where id = 1;

  -- Productos con su precio actual.
  for v_item in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb))
  loop
    begin
      v_product_id := (v_item->>'product_id')::uuid;
      v_qty := coalesce((v_item->>'quantity')::int, 0);
    exception when others then
      raise exception 'invalid_order' using errcode = '22023', detail = 'Producto inválido.';
    end;
    -- Las líneas sin producto (servicio de freír) las arma el servidor.
    continue when v_product_id is null;

    if v_qty < 1 or v_qty > 30 then
      raise exception 'invalid_order' using errcode = '22023', detail = 'Cantidad inválida.';
    end if;

    select * into v_product from products where id = v_product_id;
    if not found
       or v_product.deleted
       or not v_product.available
       or (v_product.campaign_id is not null and not exists (
             select 1 from campaigns c
              where c.id = v_product.campaign_id
                and c.active
                and c.starts_on <= v_today
                and c.ends_on >= v_today)) then
      raise exception 'product_unavailable'
        using errcode = '22023',
              detail = coalesce(v_product.name, nullif(trim(v_item->>'product_name'), ''), 'Un producto');
    end if;

    v_subtotal := v_subtotal + v_product.price * v_qty;
    if v_product.category = 'party' then
      v_party_units := v_party_units + coalesce(v_product.units, 0) * v_qty;
    end if;
    v_lines := v_lines || jsonb_build_object(
      'product_id', v_product.id,
      'name', case when v_product.category = 'breakfast' then 'Desayuno · ' else '' end
              || v_product.name
              || coalesce(' · ' || nullif(trim(v_product.description), ''), ''),
      'quantity', v_qty,
      'unit_price', v_product.price,
      'subtotal', v_product.price * v_qty,
      'units', nullif(v_product.units, 0),
      'category', v_product.category
    );
  end loop;

  if jsonb_array_length(v_lines) = 0 then
    raise exception 'invalid_order' using errcode = '22023', detail = 'El pedido no tiene productos.';
  end if;

  -- Servicio de freír: valor completo por cada 100 und de fiesta o fracción.
  if coalesce((p_order->>'fried')::boolean, false) and v_party_units > 0 then
    v_fry := ceil(v_party_units / 100.0) * coalesce(v_settings.fry_price_per_100, 0);
    v_subtotal := v_subtotal + v_fry;
  end if;

  -- Domicilio con las coordenadas de la dirección (dentro del Atlántico).
  begin
    v_lat := nullif(p_order->>'delivery_lat', '')::float8;
    v_lng := nullif(p_order->>'delivery_lng', '')::float8;
  exception when others then
    v_lat := null;
    v_lng := null;
  end;
  if v_lat between 10.2 and 11.15 and v_lng between -75.35 and -74.55 then
    v_shipping := shipping_cost_at(v_lat, v_lng);
  end if;
  if v_shipping is null then
    v_shipping := least(v_client_shipping, coalesce(v_settings.shipping_max_cost, v_client_shipping));
  end if;

  -- Lo que vio el cliente debe ser lo que se cobra.
  if v_client_subtotal <> v_subtotal or v_client_shipping <> v_shipping then
    raise exception 'price_changed'
      using errcode = '22023',
            detail = jsonb_build_object('subtotal', v_subtotal, 'shipping', v_shipping, 'fry', v_fry)::text;
  end if;

  -- Cupón: solo si hay domicilio que regalar.
  if v_code is not null and v_shipping > 0 then
    select * into v_coupon from coupons where code = v_code for update;
    v_problem := coupon_problem(v_coupon, v_subtotal);
    if v_problem is null and coupon_used_by_phone(v_coupon.code, v_phone) then
      v_problem := 'already_used';
    end if;
    -- Debe haberse validado antes para este celular (consulta con límite).
    if v_problem is null and not exists (
      select 1 from rate_limit_hits
       where action = 'coupon_ok'
         and key = v_coupon.code || ':' || v_phone
         and created_at > now() - interval '6 hours'
    ) then
      v_problem := 'not_found';
    end if;
    if v_problem is not null then
      raise exception 'coupon_invalid'
        using errcode = '22023', detail = v_problem;
    end if;

    v_discount := v_shipping;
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
    trim(p_order->>'customer_name'),
    p_order->>'customer_phone',
    trim(p_order->>'address'),
    nullif(p_order->>'notes', ''),
    v_delivery_date,
    p_order->>'delivery_time',
    v_subtotal,
    v_shipping - v_discount,
    v_subtotal + v_shipping - v_discount,
    'pending_payment',
    nullif(trim(p_order->>'shipping_label'), ''),
    v_fry > 0,
    v_code,
    v_discount
  );

  for v_line in select * from jsonb_array_elements(v_lines)
  loop
    insert into order_items (order_id, product_id, product_name, quantity, unit_price, subtotal, units, category)
    values (
      v_order_id,
      (v_line->>'product_id')::uuid,
      v_line->>'name',
      (v_line->>'quantity')::int,
      (v_line->>'unit_price')::numeric,
      (v_line->>'subtotal')::numeric,
      (v_line->>'units')::int,
      v_line->>'category'
    );
  end loop;

  if v_fry > 0 then
    insert into order_items (order_id, product_id, product_name, quantity, unit_price, subtotal, units, category)
    values (v_order_id, null, 'Picadas fritas (' || v_party_units || ' und)', 1, v_fry, v_fry, null, 'party');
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
