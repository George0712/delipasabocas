-- =====================================================================
-- Prueba de 20270106_horario_y_maximos.sql
-- Correr en el SQL Editor DESPUÉS de la migración. No deja datos: todo
-- ocurre dentro de una transacción que se deshace al final.
-- Si todo está bien, termina con «Pruebas de horario y máximos: OK».
-- =====================================================================
begin;

do $$
declare
  v_product uuid := gen_random_uuid();
  v_today date := (now() at time zone 'America/Bogota')::date;
  v_order jsonb;
  v_res jsonb;
  v_first jsonb;
  v_ip int := 90;
  v_bad text;
begin
  assert (select count(*) = 4 from information_schema.columns
           where table_schema = 'public' and table_name = 'business_settings' and is_nullable = 'NO'
             and column_name in ('delivery_first_time', 'delivery_last_time', 'min_lead_days', 'max_per_product')),
    'las cuatro columnas, nunca nulas';

  -- Como estaba antes de la migración.
  update public.business_settings
     set shipping_malambo_cost = 4000, closed_dates = '{}',
         delivery_first_time = '07:00', delivery_last_time = '20:00', min_lead_days = 1, max_per_product = 30
   where id = 1;
  insert into public.products (id, name, price, category, available) values (v_product, 'Caja x 50 de prueba', 1000, 'party', true);
  v_order := jsonb_build_object(
    'customer_name', 'Prueba', 'customer_phone', '3009990006', 'address', 'Calle 1',
    'delivery_date', (v_today + 1)::text, 'delivery_time', '07:00',
    'subtotal', 30000, 'shipping_cost', 4000, 'request_id', gen_random_uuid());
  perform set_config('request.headers', '{"cf-connecting-ip": "203.0.113.90"}', true);

  v_first := public.create_order(v_order, jsonb_build_array(jsonb_build_object('product_id', v_product, 'quantity', 30)), 'nequi');
  assert jsonb_typeof(v_first) = 'string', format('mañana a las 7 y 30 unidades: %s', v_first);
  v_res := public.create_order(v_order || jsonb_build_object('request_id', gen_random_uuid(), 'subtotal', 31000),
    jsonb_build_array(jsonb_build_object('product_id', v_product, 'quantity', 31)), 'nequi');
  assert v_res->>'message' = 'quantity_over_max' and v_res->>'details' = '30', format('31 unidades: %s', v_res);

  -- Otro horario, otra anticipación y otro máximo.
  update public.business_settings
     set delivery_first_time = '09:00', delivery_last_time = '17:30', min_lead_days = 3, max_per_product = 40
   where id = 1;

  -- El que ya quedó guardado sigue en pie, aunque hoy no se podría pedir.
  assert public.create_order(v_order, '[]'::jsonb, 'nequi') = v_first, 'el mismo intento devuelve el pedido guardado';

  v_order := v_order || jsonb_build_object('delivery_date', (v_today + 3)::text, 'subtotal', 40000);
  declare
    v_case record;
  begin
    for v_case in select * from (values
      (3, '09:00', 40, null), (3, '17:30', 40, null), (3, '', 40, null), (3, 'en la tarde', 40, null),
      (3, '08:30', 40, 'delivery_time_closed'), (3, '18:00', 40, 'delivery_time_closed'),
      (2, '10:00', 40, 'delivery_date_too_soon'), (0, '10:00', 40, 'delivery_date_too_soon'),
      (3, '10:00', 41, 'quantity_over_max'), (3, '10:00', 0, 'invalid_order')
    ) c(days, hour, qty, problem) loop
      v_ip := v_ip + 1;
      perform set_config('request.headers', format('{"cf-connecting-ip": "203.0.113.%s"}', v_ip), true);
      v_res := public.create_order(
        v_order || jsonb_build_object(
          'delivery_date', (v_today + v_case.days)::text, 'delivery_time', v_case.hour, 'subtotal', 1000 * v_case.qty,
          'customer_phone', '3008881' || lpad(v_ip::text, 3, '0'), 'request_id', gen_random_uuid()),
        jsonb_build_array(jsonb_build_object('product_id', v_product, 'quantity', v_case.qty)), 'nequi');
      assert case when v_case.problem is null then jsonb_typeof(v_res) = 'string' else v_res->>'message' = v_case.problem end,
        format('%s: %s', v_case, v_res);
    end loop;
  end;
  perform set_config('request.headers', '', true);

  -- Lo que el panel no ofrece tampoco se guarda.
  foreach v_bad in array array[
    'delivery_first_time = ''18:00''', 'delivery_first_time = ''04:30''', 'delivery_last_time = ''22:30''',
    'delivery_last_time = ''17:15''', 'min_lead_days = 0', 'min_lead_days = 16', 'max_per_product = 0', 'max_per_product = 201'
  ] loop
    begin
      execute 'update public.business_settings set ' || v_bad || ' where id = 1';
      raise exception 'debió rechazarse: %', v_bad;
    exception when check_violation then null;
    end;
  end loop;

  assert not has_function_privilege('anon', 'public.create_order_core(jsonb,jsonb,text)', 'execute')
     and not has_function_privilege('authenticated', 'public.create_order_core(jsonb,jsonb,text)', 'execute'), 'función interna';
end $$;

-- La tienda, sin sesión, lo lee pero no lo cambia.
set local role anon;
do $$
declare
  v_rows int;
begin
  assert (select max_per_product = 40 from public.business_settings where id = 1), 'la tienda lo lee';
  update public.business_settings set max_per_product = 1 where id = 1;
  get diagnostics v_rows = row_count;
  assert v_rows = 0, 'sin sesión no se cambia';
exception when insufficient_privilege then null;
end $$;
reset role;

select 'Pruebas de horario y máximos: OK' as resultado;

rollback;
