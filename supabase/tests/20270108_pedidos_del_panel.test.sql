-- =====================================================================
-- Prueba de 20270108_pedidos_del_panel.sql
-- Correr en el SQL Editor DESPUÉS de la migración. No deja datos ni manda
-- avisos: todo ocurre dentro de una transacción que se deshace al final.
-- Si todo está bien, termina con «Pruebas de pedidos del panel: OK».
-- =====================================================================
begin;

do $$
declare
  v_admin uuid := (select id from public.profiles where role = 'admin' limit 1);
  v_party uuid := gen_random_uuid();
  v_breakfast uuid := gen_random_uuid();
  v_gone uuid := gen_random_uuid();
  v_today date := (now() at time zone 'America/Bogota')::date;
  v_order jsonb;
  v_items jsonb;
  v_number text;
  v_o public.orders%rowtype;
  v_line uuid;
  v_ship numeric;
  v_sales numeric;
  v_detail text;
begin
  assert v_admin is not null, 'la prueba necesita un perfil administrador';
  update public.push_config set function_url = null;
  delete from public.push_jobs;
  update public.business_settings set fry_price_per_100 = 5000 where id = 1;
  insert into public.products (id, name, description, price, category, units, available, deleted) values
    (v_party, 'Bandeja 60 de prueba', 'Queso', 20000, 'party', 60, true, false),
    (v_breakfast, 'Deditos de prueba', '20 und', 15000, 'breakfast', 20, true, false),
    (v_gone, 'Borrado de prueba', null, 1000, 'party', 10, false, true);
  v_order := jsonb_build_object(
    'request_id', gen_random_uuid(), 'customer_name', ' Rosa Prueba ', 'customer_phone', '3009990008',
    'address', 'Calle 10 #1-2, Soledad', 'notes', '', 'delivery_date', v_today::text, 'delivery_time', '06:30',
    'shipping_cost', 1000, 'shipping_label', 'Domicilio acordado', 'fried', true);
  v_items := jsonb_build_array(
    jsonb_build_object('product_id', v_party, 'quantity', 2), jsonb_build_object('product_id', v_breakfast, 'quantity', 1));

  -- Sin ser del panel, nada.
  begin
    perform public.admin_create_order(v_order, v_items, 'nequi', 66000);
    raise exception 'sin sesión no debió crearse';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_admin::text, true);

  -- 2×20.000 + 15.000 + freír 120 und (2×5.000) + 1.000 de domicilio. Para hoy: decide quien atiende.
  begin
    perform public.admin_create_order(v_order, v_items, 'nequi', 60000);
    raise exception 'con otro total no debió crearse';
  exception when sqlstate '22023' then
    get stacked diagnostics v_detail = pg_exception_detail;
    assert sqlerrm = 'price_changed' and v_detail::numeric = 66000, format('%s %s', sqlerrm, v_detail);
  end;
  v_number := public.admin_create_order(v_order, v_items, 'nequi', 66000);
  select * into strict v_o from public.orders where order_number = v_number;
  assert v_o.status = 'pending_payment' and v_o.subtotal = 65000 and v_o.total = 66000 and v_o.fried and v_o.from_panel
     and v_o.customer_name = 'Rosa Prueba' and v_o.notes is null and not v_o.shipping_review, format('%s', v_o);
  assert (select count(*) = 3 and sum(subtotal) = 65000 from public.order_items where order_id = v_o.id), 'dos productos y freír';
  assert (select product_name = 'Desayuno · Deditos de prueba · 20 und' from public.order_items where order_id = v_o.id and product_id = v_breakfast), 'nombre como en la tienda';
  assert (select count(*) = 1 and not bool_or(validated) from public.payments where order_id = v_o.id), 'el pago, por verificar';
  assert not exists (select 1 from public.push_jobs), 'no avisa a quien lo creó';
  assert public.admin_create_order(v_order, v_items, 'nequi', 66000) = v_number, 'repetir el intento no lo duplica';

  -- Datos que no sirven.
  declare
    v_bad jsonb;
  begin
    foreach v_bad in array array[
      '{"customer_name": " "}', '{"customer_phone": "6053001122"}', '{"address": "x"}', '{"delivery_time": "tarde"}', '{"delivery_time": "25:00"}',
      jsonb_build_object('delivery_date', (v_today - 1)::text), '{"shipping_cost": 200000}', '{"shipping_cost": 10.5}', '{"shipping_cost": null}']::jsonb[]
    loop
      begin
        perform public.admin_create_order(v_order || jsonb_build_object('request_id', gen_random_uuid()) || v_bad, v_items, 'nequi', 66000);
        raise exception 'no debió crearse con %', v_bad using errcode = 'P0001';
      exception when sqlstate '22023' then
        assert sqlerrm in ('invalid_order', 'invalid_shipping'), sqlerrm;
      end;
    end loop;
    foreach v_bad in array array[
      '[]'::jsonb, 'null'::jsonb, jsonb_build_array(jsonb_build_object('product_id', v_party, 'quantity', 0)),
      jsonb_build_array(jsonb_build_object('product_id', v_party, 'quantity', 201)),
      jsonb_build_array(jsonb_build_object('product_id', v_party, 'quantity', 1), jsonb_build_object('product_id', v_party, 'quantity', 1)),
      jsonb_build_array(jsonb_build_object('product_id', v_gone, 'quantity', 1)),
      jsonb_build_array(jsonb_build_object('item_id', gen_random_uuid(), 'quantity', 1))]
    loop
      begin
        perform public.admin_create_order(v_order || jsonb_build_object('request_id', gen_random_uuid()), v_bad, 'nequi', 66000);
        raise exception 'no debió crearse con %', v_bad using errcode = 'P0001';
      exception when sqlstate '22023' then null;
      end;
    end loop;
  end;

  -- Cambiar productos sin pagar: lo que ya tenía conserva su precio, lo nuevo va al de hoy.
  update public.products set price = 25000 where id = v_party;
  update public.products set price = 18000 where id = v_breakfast;
  update public.business_settings set fry_price_per_100 = 9000 where id = 1;
  select id into v_line from public.order_items where order_id = v_o.id and product_id = v_party;
  -- 3×20.000 + freír 180 und (siguen siendo 2 bloques: lo ya cobrado) + 1.000; el desayuno se quita.
  v_items := jsonb_build_array(jsonb_build_object('item_id', v_line, 'quantity', 3));
  assert public.admin_set_order_items(v_o.id, v_items, true, 71000, 'pending_payment', 66000, v_o.updated_at), 'guarda';
  select * into v_o from public.orders where id = v_o.id;
  assert v_o.subtotal = 70000 and v_o.total = 71000 and v_o.balance_due = 0 and v_o.balance_products = 0, format('%s', v_o);
  assert (select count(*) = 2 and sum(subtotal) = 70000 from public.order_items where order_id = v_o.id), 'bandejas y freír';
  assert exists (select 1 from public.order_items where id = v_line and quantity = 3 and unit_price = 20000 and subtotal = 60000), 'misma línea, mismo precio';

  -- Repetir lo que ya quedó (se perdió la respuesta) está bien y no cambia nada.
  assert public.admin_set_order_items(v_o.id, v_items, true, 71000, 'pending_payment', 66000, v_o.updated_at - interval '1 second'), 'ya quedó así';
  assert (select count(*) = 2 and sum(subtotal) = 70000 from public.order_items where order_id = v_o.id), 'repetirlo no cambia nada';

  -- Desde otro celular ya cambió, o con un total que no es.
  assert not public.admin_set_order_items(v_o.id, jsonb_build_array(jsonb_build_object('item_id', v_line, 'quantity', 4)), true, 100000, 'pending_payment', 66000, v_o.updated_at), 'otro total';
  assert not public.admin_set_order_items(v_o.id, jsonb_build_array(jsonb_build_object('item_id', v_line, 'quantity', 2)), true, 71000, 'pending_payment', 71000, v_o.updated_at - interval '1 second'), 'otra versión, otra cantidad';
  assert not public.admin_set_order_items(v_o.id, v_items || jsonb_build_array(jsonb_build_object('product_id', v_breakfast, 'quantity', 1)), true, 71000, 'pending_payment', 66000, v_o.updated_at), 'otra versión, otros productos';
  assert not public.admin_set_order_items(v_o.id, jsonb_build_array(jsonb_build_object('item_id', gen_random_uuid(), 'quantity', 1)), true, 1, 'pending_payment', 71000, v_o.updated_at), 'una línea que ya no está';
  begin
    perform public.admin_set_order_items(v_o.id, v_items, true, 70000, 'pending_payment', 71000, v_o.updated_at);
    raise exception 'con otro total no debió guardarse';
  exception when sqlstate '22023' then assert sqlerrm = 'price_changed', sqlerrm;
  end;

  -- Con el pago confirmado, la diferencia queda como saldo de productos y no toca el domicilio de las ventas.
  assert public.admin_set_order_status(v_o.id, 'payment_validated', 'pending_payment'), 'se confirma el pago';
  select * into v_o from public.orders where id = v_o.id;
  v_ship := (public.admin_dashboard_metrics()->>'shipping_total')::numeric;
  v_sales := (public.admin_dashboard_metrics()->>'revenue')::numeric;
  v_items := v_items || jsonb_build_array(jsonb_build_object('product_id', v_breakfast, 'quantity', 1));
  assert public.admin_set_order_items(v_o.id, v_items, true, 89000, 'payment_validated', 71000, v_o.updated_at), 'agrega uno';
  select * into v_o from public.orders where id = v_o.id;
  assert v_o.total = 89000 and v_o.balance_due = 18000 and v_o.balance_products = 18000, format('%s', v_o);
  assert public.admin_set_order_items(v_o.id, v_items, true, 89000, 'payment_validated', 71000, v_o.updated_at), 'repetido con un producto nuevo';
  assert (select balance_due = 18000 from public.orders where id = v_o.id), 'el saldo no se suma dos veces';
  assert (public.admin_dashboard_metrics()->>'shipping_total')::numeric = v_ship
     and (public.admin_dashboard_metrics()->>'revenue')::numeric = v_sales, 'lo que falta no se cuenta como venta ni se descuenta del domicilio';

  -- El domicilio también cambia: el saldo suma los dos y solo su parte se descuenta del domicilio.
  assert public.admin_set_order_delivery(v_o.id, v_o.address, 4000, 'Domicilio a Soledad', v_o.status, v_o.total), 'domicilio';
  select * into v_o from public.orders where id = v_o.id;
  assert v_o.balance_due = 21000 and v_o.balance_products = 18000, format('%s', v_o);
  assert (public.admin_dashboard_metrics()->>'shipping_total')::numeric = v_ship, 'faltan 3.000 de domicilio';
  assert public.admin_settle_order_balance(v_o.id, 21000), 'se recibió';
  select * into v_o from public.orders where id = v_o.id;
  assert v_o.balance_due = 0 and v_o.balance_products = 0, 'a paz y salvo';
  assert (public.admin_dashboard_metrics()->>'shipping_total')::numeric = v_ship + 3000
     and (public.admin_dashboard_metrics()->>'revenue')::numeric = v_sales + 21000, 'ya cuenta';

  -- Sin freír y sin las bandejas: hay que devolver. El desayuno conserva sus 18.000.
  select id into v_line from public.order_items where order_id = v_o.id and product_id = v_breakfast;
  assert public.admin_set_order_items(v_o.id, jsonb_build_array(jsonb_build_object('item_id', v_line, 'quantity', 1)), true, 22000, v_o.status, v_o.total, v_o.updated_at), 'quita';
  select * into v_o from public.orders where id = v_o.id;
  assert v_o.balance_due = -70000 and not v_o.fried and (select count(*) = 1 from public.order_items where order_id = v_o.id), format('%s', v_o);

  -- Un pedido terminado no se cambia.
  update public.orders set status = 'delivered' where id = v_o.id;
  assert not public.admin_set_order_items(v_o.id, v_items, true, 1, 'delivered', v_o.total, v_o.updated_at), 'entregado';

  -- Los de la tienda siguen avisando.
  insert into public.orders (order_number, customer_name, customer_phone, address, delivery_date, delivery_time, subtotal, shipping_cost, total)
  values ('DPB-000008', 'Tienda', '3009990009', 'Calle 1', v_today, '10:00', 1, 0, 1);
  assert (select count(*) = 1 from public.push_jobs), 'el de la tienda avisa';

  assert not has_function_privilege('anon', 'public.admin_create_order(jsonb,jsonb,text,numeric)', 'execute'), 'solo con sesión';
  assert not has_function_privilege('anon', 'public.admin_set_order_items(uuid,jsonb,boolean,numeric,order_status,numeric,timestamptz)', 'execute'), 'solo con sesión';
  assert not has_function_privilege('authenticated', 'public.panel_order_lines(uuid,jsonb)', 'execute'), 'función interna';
end $$;

select 'Pruebas de pedidos del panel: OK' as resultado;

rollback;
