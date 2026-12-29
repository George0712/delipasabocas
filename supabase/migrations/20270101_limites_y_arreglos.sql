-- =====================================================================
-- Límites, topes y arreglos pequeños de pedidos.
-- Correr después de 20261231_avisos_por_celular.sql.
-- Solo se puede repetir mientras no se haya corrido una posterior.
--
-- 1. Los intentos fallidos de crear un pedido también cuentan: máximo 20
--    por hora desde una misma conexión. Antes, al rechazar un pedido se
--    deshacía también el registro del intento.
--    Para que el registro se conserve, create_order ya no lanza el error:
--    lo devuelve con el mismo formato y estado HTTP 400. Para la tienda es
--    igual, también para la que ya está publicada.
-- 2. Un cupón que no se validó antes para ese celular responde siempre
--    «no existe».
-- 3. Topes de longitud en los textos y de un año en la fecha de entrega.
-- 4. Un producto sin unidades las toma del nombre, como hace la tienda.
-- 5. Cancelar un pedido devuelve el cupón aunque el domicilio se haya
--    corregido a $ 0.
-- 6. El saldo por devolver de un pedido cancelado se puede saldar.
-- 7. Renovar la suscripción de avisos exige también la clave anterior.
-- 8. Un perfil nuevo ya no nace administrador (los que hay no cambian).
-- 9. La API pública solo entrega productos visibles y campañas activas.
-- 10. Índices para consultar productos, pagos e historial de un pedido.
-- 11. app_migrations: registro de migraciones aplicadas. Las anteriores al
--     29 de diciembre se niegan a correr otra vez, porque repetirlas
--     devolvía funciones y tarifas a una versión vieja.
--
-- Prueba: supabase/tests/20270101_limites_y_arreglos.test.sql
-- =====================================================================

-- No se repite: devolvería funciones o valores a una versión anterior.
do $$
begin
  if to_regclass('public.app_migrations') is not null then
    if exists (select 1 from public.app_migrations where name >= '20270102') then
      raise exception 'Ya se aplicaron migraciones posteriores: esta no se vuelve a correr.';
    end if;
  end if;
end $$;

-- Va después de estas: si falta alguna, no sigue y no cambia nada.
do $$
declare
  v_missing text;
begin
  select string_agg(m.file, ', ' order by m.file) into v_missing
    from (values
      ('20261223_corregir_domicilio.sql', 'orders', 'balance_due'),
      ('20261229_pedidos_sin_duplicar.sql', 'orders', 'request_id'),
      ('20261230_domicilio_por_verificar.sql', 'orders', 'shipping_review'),
      ('20261231_avisos_por_celular.sql', 'push_jobs', 'delivered')
    ) as m(file, tbl, col)
   where not exists (
     select 1 from information_schema.columns c
      where c.table_schema = 'public' and c.table_name = m.tbl and c.column_name = m.col
   );
  if not exists (
    select 1 from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname = 'get_order_status' and p.prosrc not ilike '%customer%'
  ) then
    v_missing := concat_ws(', ', v_missing, '20261228_seguimiento_sin_datos.sql');
  end if;
  if v_missing is not null then
    raise exception 'Falta correr primero: %', v_missing;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Unidades de un producto: igual que inferUnits en product.model.ts
-- ---------------------------------------------------------------------
create or replace function public.product_units(p_units int, p_name text, p_description text)
returns int
language sql
immutable
set search_path = public
as $$
  select coalesce(
    p_units,
    left(substring(p_name from '\d+'), 6)::int,
    (select sum(left(m[1], 6)::int)::int from regexp_matches(coalesce(p_description, ''), '(\d+)', 'g') m),
    0
  );
$$;

-- ---------------------------------------------------------------------
-- Crear pedido. create_order_core es la función de 20261229 con los
-- cambios 2, 3 y 4; create_order la llama y cuenta los intentos fallidos.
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
    left(p_order->>'delivery_time', 40),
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

-- Cambia lo que devuelve (text → jsonb): hay que borrarla primero. Por la
-- API el número de pedido llega igual.
drop function if exists public.create_order(jsonb, jsonb, text);

create or replace function public.create_order(
  p_order jsonb,
  p_items jsonb,
  p_payment_method text default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ip text := request_ip();
  v_number text;
  v_code text;
  v_message text;
  v_detail text;
  v_hint text;
begin
  -- Demasiados fallos. Un pedido que ya quedó guardado sí se responde.
  if v_ip is not null and (
    select count(*) from rate_limit_hits
     where action = 'create_order_failed' and key = v_ip and created_at > now() - interval '1 hour'
  ) >= 20 then
    select order_number into v_number from orders
     where request_id::text = lower(p_order->>'request_id');
    if found then
      return to_jsonb(v_number);
    end if;
    perform set_config('response.status', '400', true);
    return jsonb_build_object('code', '22023', 'message', 'rate_limited',
      'details', 'Demasiados intentos desde esta conexión.', 'hint', null);
  end if;

  begin
    return to_jsonb(create_order_core(p_order, p_items, p_payment_method));
  exception when others then
    get stacked diagnostics
      v_code = returned_sqlstate,
      v_message = message_text,
      v_detail = pg_exception_detail,
      v_hint = pg_exception_hint;
    -- Fuera de la API (SQL Editor) y en las fallas que no son del pedido, el
    -- error sale como siempre.
    if nullif(current_setting('request.headers', true), '') is null or left(v_code, 2) not in ('22', '23') then
      raise;
    end if;
  end;

  if v_ip is not null then
    insert into rate_limit_hits (action, key) values ('create_order_failed', v_ip);
  end if;
  perform set_config('response.status', '400', true);
  return jsonb_build_object('code', v_code, 'message', v_message,
    'details', nullif(v_detail, ''), 'hint', nullif(v_hint, ''));
end;
$$;

revoke all on function public.create_order(jsonb, jsonb, text) from public;
grant execute on function public.create_order(jsonb, jsonb, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Cancelar devuelve el cupón. Un pedido solo guarda el código si lo gastó,
-- así que basta con que lo tenga.
-- ---------------------------------------------------------------------
create or replace function public.release_coupon_on_cancel()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'cancelled'
     and old.status is distinct from 'cancelled'
     and new.coupon_code is not null then
    update coupons
       set used_count = greatest(used_count - 1, 0)
     where code = new.coupon_code;
  end if;
  return new;
end;
$$;

revoke all on function public.release_coupon_on_cancel() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Saldar. En un pedido cancelado solo lo que hay que devolverle al cliente:
-- lo que faltaba por cobrar ya no se cobra.
-- ---------------------------------------------------------------------
create or replace function public.admin_settle_order_balance(p_order uuid, p_balance numeric)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;
  update orders
     set balance_due = 0
   where id = p_order
     and balance_due = p_balance
     and balance_due <> 0
     and (status <> 'cancelled' or balance_due < 0);
  return found;
end;
$$;

revoke all on function public.admin_settle_order_balance(uuid, numeric) from public, anon;
grant execute on function public.admin_settle_order_balance(uuid, numeric) to authenticated;

-- ---------------------------------------------------------------------
-- Renovar la suscripción de avisos
-- ---------------------------------------------------------------------
drop function if exists public.push_rotate_subscription(text, text, text, text);

create or replace function public.push_rotate_subscription(
  p_old_endpoint text,
  p_endpoint text,
  p_p256dh text,
  p_auth text,
  -- Sin la clave anterior no cambia nada: el panel lo corrige al abrirse.
  p_old_auth text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_push_endpoint(p_endpoint) or coalesce(p_p256dh, '') = '' or coalesce(p_auth, '') = '' then
    return;
  end if;
  update admin_push_subscriptions
     set endpoint = p_endpoint, p256dh = p_p256dh, auth = p_auth, last_seen_at = now()
   where endpoint = p_old_endpoint
     and auth = p_old_auth
     and not exists (select 1 from admin_push_subscriptions where endpoint = p_endpoint);
end;
$$;

revoke all on function public.push_rotate_subscription(text, text, text, text, text) from public;
grant execute on function public.push_rotate_subscription(text, text, text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Permisos
-- ---------------------------------------------------------------------
alter table public.profiles alter column role drop default;

drop policy if exists "public_read_products" on public.products;
create policy "public_read_products" on public.products
  for select to anon using (deleted = false and available);

-- Activas y anunciadas (el aviso «Próximamente» sale máximo 30 días antes;
-- un día de margen por la hora del teléfono). El panel usa su propia política.
drop policy if exists "public_read_campaigns" on public.campaigns;
create policy "public_read_campaigns" on public.campaigns
  for select to anon using (
    active and starts_on <= (now() at time zone 'America/Bogota')::date + 31
  );

-- ---------------------------------------------------------------------
-- Índices
-- ---------------------------------------------------------------------
create index if not exists order_items_order_id_idx on public.order_items (order_id);
create index if not exists payments_order_id_idx on public.payments (order_id);
create index if not exists status_history_order_id_idx on public.status_history (order_id);

-- ---------------------------------------------------------------------
-- Registro de migraciones. Cada migración nueva termina agregando la suya.
-- ---------------------------------------------------------------------
create table if not exists public.app_migrations (
  name text primary key,
  applied_at timestamptz not null default now()
);
alter table public.app_migrations enable row level security;
revoke all on table public.app_migrations from anon, authenticated;

insert into public.app_migrations (name)
values
  ('20261205_categorias_fritas_campanas'),
  ('20261206_pedidos_info_admin'),
  ('20261207_fritas_por_bloque'),
  ('20261208_fotos_productos'),
  ('20261209_notificaciones_push'),
  ('20261210_cupones_domicilio'),
  ('20261211_endurecer_pedidos_y_push'),
  ('20261212_precios_y_limites'),
  ('20261213_reintentos_push_y_estados'),
  ('20261214_campanas_anuncio_una_a_la_vez'),
  ('20261215_domicilio_tarifas_fijas'),
  ('20261216_ventas_confirmadas'),
  ('20261217_borrar_campanas'),
  ('20261223_corregir_domicilio'),
  ('20261228_seguimiento_sin_datos'),
  ('20261229_pedidos_sin_duplicar'),
  ('20261230_domicilio_por_verificar'),
  ('20261231_avisos_por_celular'),
  ('20270101_limites_y_arreglos')
on conflict (name) do nothing;
