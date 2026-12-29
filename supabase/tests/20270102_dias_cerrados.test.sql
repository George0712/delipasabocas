-- =====================================================================
-- Prueba de 20270102_dias_cerrados.sql
-- Correr en el SQL Editor DESPUÉS de la migración. No deja datos: todo
-- ocurre dentro de una transacción que se deshace al final.
-- Si todo está bien, termina con «Pruebas de días cerrados: OK».
-- =====================================================================
begin;

do $$
declare
  v_product uuid := gen_random_uuid();
  v_today date := (now() at time zone 'America/Bogota')::date;
  v_order jsonb;
  v_items jsonb;
  v_res jsonb;
  v_first jsonb;
begin
  assert (select is_nullable = 'NO' and column_default like '''{}''%' from information_schema.columns
           where table_schema = 'public' and table_name = 'business_settings' and column_name = 'closed_dates'),
    'lista vacía por defecto y nunca nula';

  update public.business_settings
     set shipping_malambo_cost = 4000, closed_dates = array[v_today + 3, v_today + 4]
   where id = 1;
  insert into public.products (id, name, price, category, available) values (v_product, 'Caja x 50 de prueba', 30000, 'party', true);

  v_order := jsonb_build_object(
    'customer_name', 'Prueba', 'customer_phone', '3009990003', 'address', 'Calle 1',
    'delivery_date', (v_today + 2)::text, 'delivery_time', '10:00',
    'subtotal', 30000, 'shipping_cost', 4000, 'request_id', gen_random_uuid());
  v_items := jsonb_build_array(jsonb_build_object('product_id', v_product, 'quantity', 1));

  perform set_config('request.headers', '{"cf-connecting-ip": "203.0.113.80"}', true);

  -- Un día abierto se agenda; uno cerrado, no.
  v_first := public.create_order(v_order, v_items, 'nequi');
  assert jsonb_typeof(v_first) = 'string', format('día abierto: %s', v_first);
  for i in 3..4 loop
    v_res := public.create_order(
      v_order || jsonb_build_object('delivery_date', (v_today + i)::text, 'request_id', gen_random_uuid()), v_items, 'nequi');
    assert v_res->>'message' = 'delivery_date_closed' and v_res->>'code' = '22023', format('día cerrado: %s', v_res);
    assert v_res->>'details' like 'Ese día no hacemos entregas%', format('explica el motivo: %s', v_res);
    assert current_setting('response.status', true) = '400', 'estado 400';
  end loop;
  assert (select count(*) from public.orders where customer_phone = '3009990003') = 1, 'no quedó pedido en un día cerrado';

  -- Se cerró el día después de guardar el pedido: el mismo intento lo devuelve.
  update public.business_settings set closed_dates = array[v_today + 2] where id = 1;
  assert public.create_order(v_order, v_items, 'nequi') = v_first, 'el pedido ya guardado sigue en pie';

  -- Al quitarlo de la lista se vuelve a agendar.
  update public.business_settings set closed_dates = '{}' where id = 1;
  v_res := public.create_order(
    v_order || jsonb_build_object('delivery_date', (v_today + 3)::text, 'request_id', gen_random_uuid()), v_items, 'nequi');
  assert jsonb_typeof(v_res) = 'string', format('día abierto de nuevo: %s', v_res);

  -- Tope de la lista.
  update public.business_settings
     set closed_dates = (select array_agg(v_today + n) from generate_series(1, 60) n) where id = 1;
  begin
    update public.business_settings
       set closed_dates = (select array_agg(v_today + n) from generate_series(1, 61) n) where id = 1;
    assert false, 'más de 60 días debió rechazarse';
  exception when check_violation then null;
  end;
  update public.business_settings set closed_dates = '{}' where id = 1;

  -- Clientes distintos con la misma conexión: 40 pedidos por hora.
  perform set_config('request.headers', '{"cf-connecting-ip": "203.0.113.81"}', true);
  for i in 1..41 loop
    v_res := public.create_order(
      v_order || jsonb_build_object('customer_phone', '30088800' || lpad(i::text, 2, '0'), 'request_id', gen_random_uuid()),
      v_items, 'nequi');
    assert case when i <= 40 then jsonb_typeof(v_res) = 'string' else v_res->>'message' = 'rate_limited' end,
      format('pedido %s: %s', i, v_res);
  end loop;

  -- El límite por celular no cambia: tres pendientes de pago.
  perform set_config('request.headers', '{"cf-connecting-ip": "203.0.113.82"}', true);
  for i in 1..4 loop
    v_res := public.create_order(
      v_order || jsonb_build_object('customer_phone', '3007770001', 'request_id', gen_random_uuid()), v_items, 'nequi');
    assert case when i <= 3 then jsonb_typeof(v_res) = 'string' else v_res->>'message' = 'too_many_pending' end,
      format('mismo celular %s: %s', i, v_res);
  end loop;
  perform set_config('request.headers', '', true);

  assert not has_function_privilege('anon', 'public.create_order_core(jsonb,jsonb,text)', 'execute')
     and not has_function_privilege('authenticated', 'public.create_order_core(jsonb,jsonb,text)', 'execute'), 'función interna';
end $$;

-- La tienda, sin sesión, lee la lista pero no la cambia.
set local role anon;
do $$
declare
  v_rows int;
begin
  assert (select closed_dates is not null from public.business_settings where id = 1), 'la tienda la lee';
  update public.business_settings set closed_dates = array[current_date + 1] where id = 1;
  get diagnostics v_rows = row_count;
  assert v_rows = 0, 'sin sesión no se cambia';
exception when insufficient_privilege then null;
end $$;
reset role;

select 'Pruebas de días cerrados: OK' as resultado;

rollback;
