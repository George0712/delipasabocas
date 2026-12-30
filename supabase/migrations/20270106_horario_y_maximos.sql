-- =====================================================================
-- Horario, anticipación y máximo por producto desde el panel.
-- Correr después de 20270102_dias_cerrados.sql.
-- Es seguro correrla más de una vez: no borra lo que ya hayas elegido.
--
-- 1. business_settings guarda la primera y la última hora de entrega, los
--    días de anticipación y el máximo de cada producto por pedido. Empiezan
--    como hoy: 7:00 a. m. a 8:00 p. m., un día y 30 unidades.
-- 2. create_order los aplica: rechaza una hora fuera del horario
--    (delivery_time_closed), un día demasiado pronto (delivery_date_too_soon)
--    y una cantidad mayor (quantity_over_max). Los pedidos ya creados no
--    cambian.
--
-- Prueba: supabase/tests/20270106_horario_y_maximos.test.sql
-- =====================================================================

-- Va después de esta: si falta, no sigue y no cambia nada.
do $$
begin
  if not exists (select 1 from public.app_migrations where name = '20270102_dias_cerrados') then
    raise exception 'Falta correr primero: 20270102_dias_cerrados.sql';
  end if;
end $$;

alter table public.business_settings
  add column if not exists delivery_first_time time not null default '07:00',
  add column if not exists delivery_last_time time not null default '20:00',
  add column if not exists min_lead_days int not null default 1,
  add column if not exists max_per_product int not null default 30;

-- Los mismos límites que ofrece el panel.
alter table public.business_settings
  drop constraint if exists business_settings_delivery_hours,
  drop constraint if exists business_settings_min_lead_days,
  drop constraint if exists business_settings_max_per_product;
alter table public.business_settings
  add constraint business_settings_delivery_hours check (
    delivery_first_time between '05:00' and '22:00'
    and delivery_last_time between delivery_first_time and '22:00'
    and extract(epoch from delivery_first_time)::int % 1800 = 0
    and extract(epoch from delivery_last_time)::int % 1800 = 0),
  add constraint business_settings_min_lead_days check (min_lead_days between 1 and 15),
  add constraint business_settings_max_per_product check (max_per_product between 1 and 200);

-- ---------------------------------------------------------------------
-- Crear pedido: la función de 20270102 con el cambio 2.
-- ---------------------------------------------------------------------
create or replace function public.create_order_core(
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
  v_request_id uuid;
  v_time text := left(p_order->>'delivery_time', 40);
begin
  -- El mismo intento otra vez (se perdió la respuesta por mala señal): se
  -- devuelve el pedido ya guardado, sin gastar límites ni el cupón. Va antes
  -- que todo lo demás. El candado hace esperar a dos envíos simultáneos.
  begin
    v_request_id := nullif(p_order->>'request_id', '')::uuid;
  exception when others then
    raise exception 'invalid_order' using errcode = '22023', detail = 'Identificador inválido.';
  end;
  if v_request_id is not null then
    perform pg_advisory_xact_lock(hashtextextended('create_order:' || v_request_id, 0));
    select order_number into v_order_number from orders where request_id = v_request_id;
    if found then
      return v_order_number;
    end if;
  end if;

  select * into v_settings from business_settings where id = 1;

  -- Datos mínimos y fecha, con la anticipación de Ajustes (hora de Colombia).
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
  -- Topes holgados: la app limita antes. Un texto enorme haría fallar el aviso.
  if length(p_order->>'customer_name') > 200 or length(p_order->>'customer_phone') > 40
     or length(p_order->>'address') > 500 or length(coalesce(p_order->>'notes', '')) > 2000 then
    raise exception 'invalid_order' using errcode = '22023', detail = 'Un texto del pedido es demasiado largo.';
  end if;
  if v_delivery_date > v_today + 366 then
    raise exception 'invalid_order' using errcode = '22023', detail = 'La fecha de entrega es demasiado lejana.';
  end if;
  if jsonb_typeof(coalesce(p_items, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_items, '[]'::jsonb)) > 60 then
    raise exception 'invalid_order' using errcode = '22023', detail = 'Productos inválidos.';
  end if;
  if v_delivery_date is null or v_delivery_date < v_today + coalesce(v_settings.min_lead_days, 1) then
    raise exception 'delivery_date_too_soon'
      using errcode = '22023',
            detail = 'No alcanzamos a preparar tu pedido para ese día. Elige otra fecha.';
  end if;
  if v_delivery_date = any(v_settings.closed_dates) then
    raise exception 'delivery_date_closed'
      using errcode = '22023',
            detail = 'Ese día no hacemos entregas. Elige otra fecha.';
  end if;
  -- Un texto que no es una hora se acepta, como siempre.
  if v_time ~ '^\d{2}:\d{2}$' and (
       v_time < to_char(v_settings.delivery_first_time, 'HH24:MI')
       or v_time > to_char(v_settings.delivery_last_time, 'HH24:MI')) then
    raise exception 'delivery_time_closed'
      using errcode = '22023',
            detail = 'A esa hora no hacemos entregas. Elige otra hora.';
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
  if hit_rate_limit('create_order', request_ip(), 40, interval '1 hour') then
    raise exception 'rate_limited'
      using errcode = '22023',
            detail = 'Demasiados pedidos seguidos desde esta conexión.';
  end if;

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

    if v_qty < 1 then
      raise exception 'invalid_order' using errcode = '22023', detail = 'Cantidad inválida.';
    end if;
    if v_qty > coalesce(v_settings.max_per_product, 30) then
      raise exception 'quantity_over_max'
        using errcode = '22023', detail = coalesce(v_settings.max_per_product, 30)::text;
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
      v_party_units := v_party_units + product_units(v_product.units, v_product.name, v_product.description) * v_qty;
    end if;
    v_lines := v_lines || jsonb_build_object(
      'product_id', v_product.id,
      'name', case when v_product.category = 'breakfast' then 'Desayuno · ' else '' end
              || v_product.name
              || coalesce(' · ' || nullif(trim(v_product.description), ''), ''),
      'quantity', v_qty,
      'unit_price', v_product.price,
      'subtotal', v_product.price * v_qty,
      'units', nullif(product_units(v_product.units, v_product.name, v_product.description), 0),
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
    -- Debe haberse validado antes para este celular (consulta con límite). Va
    -- primero: sin eso la respuesta es la misma exista o no el cupón.
    if not exists (
      select 1 from rate_limit_hits
       where action = 'coupon_ok'
         and key = v_code || ':' || v_phone
         and created_at > now() - interval '6 hours'
    ) then
      v_problem := 'not_found';
    else
      select * into v_coupon from coupons where code = v_code for update;
      v_problem := coupon_problem(v_coupon, v_subtotal);
      if v_problem is null and coupon_used_by_phone(v_coupon.code, v_phone) then
        v_problem := 'already_used';
      end if;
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
    shipping_label, fried, coupon_code, shipping_discount, request_id
  ) values (
    v_order_id,
    v_order_number,
    trim(p_order->>'customer_name'),
    p_order->>'customer_phone',
    trim(p_order->>'address'),
    nullif(p_order->>'notes', ''),
    v_delivery_date,
    v_time,
    v_subtotal,
    v_shipping - v_discount,
    v_subtotal + v_shipping - v_discount,
    'pending_payment',
    nullif(left(trim(p_order->>'shipping_label'), 200), ''),
    v_fry > 0,
    v_code,
    v_discount,
    v_request_id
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

revoke all on function public.create_order_core(jsonb, jsonb, text) from public, anon, authenticated;

insert into public.app_migrations (name) values ('20270106_horario_y_maximos') on conflict (name) do nothing;
