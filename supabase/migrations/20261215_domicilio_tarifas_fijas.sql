-- =====================================================================
-- Domicilio: gratis en el centro de Malambo y tarifas fijas por municipio
--
-- Antes: gratis hasta 10 km en línea recta y el resto a $ 450 por km. Así
-- salían gratis Caracolí y parte de Soledad, y Barranquilla costaba unos
-- $ 5.000.
--
-- Ahora:
--   * Gratis dentro de 2,5 km en línea recta desde el local (el centro de
--     Malambo hasta El Concorde).
--   * Fuera de esa zona, tarifa fija según el municipio de la dirección:
--     resto de Malambo $ 4.000, Soledad $ 8.000, Barranquilla y los demás
--     $ 12.000. Se cambian en Ajustes del panel.
--
-- El municipio lo decide la tienda con el mapa; el servidor comprueba que
-- solo sea gratis dentro de la zona y que fuera de ella se cobre una de
-- las tarifas.
--
-- Solo se puede repetir mientras no se haya corrido una posterior (vuelve a
-- dejar el radio en 2,5 km). Las columnas viejas del cobro por km
-- (shipping_reference_cost, shipping_per_km, shipping_max_cost,
-- shipping_round_to) quedan sin uso.
-- Prueba: supabase/tests/20261215_domicilio_tarifas_fijas.test.sql
-- =====================================================================

-- No se repite: devolvería funciones o valores a una versión anterior.
do $$
begin
  if to_regclass('public.app_migrations') is not null then
    raise exception 'Ya se aplicaron migraciones posteriores: esta no se vuelve a correr.';
  end if;
end $$;

alter table public.business_settings
  add column if not exists shipping_malambo_cost numeric not null default 4000,
  add column if not exists shipping_soledad_cost numeric not null default 8000,
  add column if not exists shipping_far_cost numeric not null default 12000;

alter table public.business_settings alter column shipping_free_radius_km set default 2.5;
update public.business_settings set shipping_free_radius_km = 2.5 where id = 1;

-- ---------------------------------------------------------------------
-- Domicilio que se cobra (misma regla que shipping.service.ts).
-- Con coordenadas dentro de la zona: el valor local (gratis). Fuera de la
-- zona o sin coordenadas: el que mandó la tienda si es una de las tarifas;
-- si no, la del resto de Malambo (el pedido se rechaza con ese valor).
-- ---------------------------------------------------------------------
create or replace function public.shipping_cost_check(
  p_lat double precision,
  p_lng double precision,
  p_client numeric
) returns numeric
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
begin
  select * into s from business_settings where id = 1;
  if not found then
    return p_client;
  end if;

  if p_lat between 10.2 and 11.15 and p_lng between -75.35 and -74.55 then
    v_lat1 := s.shipping_origin_lat::float8 * pi() / 180;
    v_lat2 := p_lat * pi() / 180;
    v_dlat := (p_lat - s.shipping_origin_lat::float8) * pi() / 180;
    v_dlng := (p_lng - s.shipping_origin_lng::float8) * pi() / 180;
    v_a := sin(v_dlat / 2) ^ 2 + cos(v_lat1) * cos(v_lat2) * sin(v_dlng / 2) ^ 2;
    v_km := 6371 * 2 * atan2(sqrt(v_a), sqrt(1 - v_a));
    if v_km <= s.shipping_free_radius_km::float8 then
      return greatest(0, coalesce(s.shipping_local_cost, 0));
    end if;
  end if;

  if p_client in (s.shipping_malambo_cost, s.shipping_soledad_cost, s.shipping_far_cost) then
    return p_client;
  end if;
  return s.shipping_malambo_cost;
end;
$$;

revoke all on function public.shipping_cost_check(double precision, double precision, numeric) from public, anon, authenticated;

-- La regla anterior (cobro por km) ya no se usa.
drop function if exists public.shipping_cost_at(double precision, double precision);

-- ---------------------------------------------------------------------
-- create_order: igual que en 20261212_precios_y_limites.sql salvo el
-- domicilio, que ahora usa shipping_cost_check.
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
  -- Gratis solo dentro de la zona del centro; fuera, una tarifa fija.
  v_shipping := shipping_cost_check(v_lat, v_lng, v_client_shipping);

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
