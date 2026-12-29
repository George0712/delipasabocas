-- =====================================================================
-- Prueba de 20270101_limites_y_arreglos.sql
-- Correr en el SQL Editor DESPUÉS de la migración. No deja datos: todo
-- ocurre dentro de una transacción que se deshace al final.
-- Si todo está bien, termina con «Pruebas de límites y arreglos: OK».
-- =====================================================================
begin;

do $$
declare
  v_product uuid := gen_random_uuid();
  v_order jsonb;
  v_items jsonb;
  v_res jsonb;
  v_ok jsonb;
  v_id uuid;
  v_admin uuid;
  c record;
begin
  update public.business_settings set shipping_malambo_cost = 4000, fry_price_per_100 = 10000 where id = 1;
  -- Sin unidades: se toman del nombre.
  insert into public.products (id, name, price, category, available, units)
  values (v_product, 'Caja x 150 de prueba', 30000, 'party', true, null);
  insert into public.coupons (code, max_uses, min_subtotal, expires_on)
  values ('PRUEBAVENCIDO', 5, 0, '2020-01-01'), ('PRUEBAMINIMO', 5, 900000, null), ('PRUEBABUENO', 5, 0, null);

  v_order := jsonb_build_object(
    'customer_name', 'Prueba', 'customer_phone', '3009990002', 'address', 'Calle 1',
    'delivery_date', ((now() at time zone 'America/Bogota')::date + 2)::text, 'delivery_time', '10:00',
    'subtotal', 30000, 'shipping_cost', 4000, 'request_id', gen_random_uuid());
  v_items := jsonb_build_array(jsonb_build_object('product_id', v_product, 'quantity', 1));

  -- Unidades: igual que la tienda.
  assert public.product_units(null, 'Caja x 50', 'algo 12') = 50, 'del nombre';
  assert public.product_units(null, 'Mixta', '6 empanadas + 6 deditos') = 12, 'de la descripción';
  assert public.product_units(null, 'Mixta', null) = 0 and public.product_units(0, 'x 50', '') = 0, 'sin número, o puestas en 0';

  -- Fuera de la API el error se lanza como siempre.
  begin
    perform public.create_order(v_order || '{"customer_name": ""}', v_items, 'nequi');
    assert false, 'debió lanzarse';
  exception when invalid_parameter_value then null;
  end;

  -- Como lo llama la tienda: se responde, y el intento queda contado.
  perform set_config('request.headers', '{"cf-connecting-ip": "203.0.113.77"}', true);
  for c in
    select * from (values
      (jsonb_build_object('customer_name', repeat('a', 201)), 'invalid_order'),
      (jsonb_build_object('address', repeat('a', 501)), 'invalid_order'),
      (jsonb_build_object('notes', repeat('a', 2001)), 'invalid_order'),
      ('{"delivery_date": "2099-01-01"}'::jsonb, 'invalid_order'),
      ('{"delivery_date": "2020-01-01"}'::jsonb, 'delivery_date_too_soon'),
      ('{"subtotal": 1}'::jsonb, 'price_changed'),
      -- No se validaron antes: no se distingue si existen.
      ('{"coupon_code": "PRUEBAVENCIDO"}'::jsonb, 'coupon_invalid'),
      ('{"coupon_code": "PRUEBAMINIMO"}'::jsonb, 'coupon_invalid'),
      ('{"coupon_code": "PRUEBABUENO"}'::jsonb, 'coupon_invalid'),
      ('{"coupon_code": "NOEXISTE99"}'::jsonb, 'coupon_invalid')
    ) as t(cambio, motivo)
  loop
    v_res := public.create_order(v_order || c.cambio, v_items, 'nequi');
    assert v_res->>'message' = c.motivo and v_res->>'code' = '22023', format('%s: %s', c.motivo, v_res);
    assert c.motivo <> 'coupon_invalid' or v_res->>'details' = 'not_found', format('cupón: %s', v_res);
    assert current_setting('response.status', true) = '400', 'estado 400';
  end loop;
  assert (select count(*) from public.rate_limit_hits
           where action = 'create_order_failed' and key = '203.0.113.77') = 10, 'los fallos cuentan';
  assert not exists (select 1 from public.orders where customer_phone = '3009990002'), 'no quedó ningún pedido';

  -- Un pedido bueno devuelve su número; con fritos usa las unidades del nombre.
  v_ok := public.create_order(v_order || '{"fried": true, "subtotal": 50000}', v_items, 'nequi');
  assert v_ok #>> '{}' ~ '^DPB-\d{6}$', format('número: %s', v_ok);
  assert (select subtotal from public.orders where order_number = v_ok #>> '{}') = 50000, '150 und = 2 bloques';

  -- Tras 20 fallos se corta, aunque los datos sean buenos; el ya guardado sí responde.
  for i in 1..10 loop
    perform public.create_order(v_order || '{"subtotal": 1}' || jsonb_build_object('request_id', gen_random_uuid()), v_items, 'nequi');
  end loop;
  v_res := public.create_order(v_order || jsonb_build_object('request_id', gen_random_uuid()), v_items, 'nequi');
  assert v_res->>'message' = 'rate_limited', format('límite: %s', v_res);
  assert public.create_order(v_order, v_items, 'nequi') = v_ok, 'el mismo intento sigue respondiendo';
  perform set_config('request.headers', '{"cf-connecting-ip": "203.0.113.78"}', true);
  v_res := public.create_order(v_order || jsonb_build_object('request_id', gen_random_uuid()), v_items, 'nequi');
  assert jsonb_typeof(v_res) = 'string', 'otra conexión no se afecta';
  perform set_config('request.headers', '', true);

  -- Cupón: vuelve al cancelar aunque el domicilio quedara en 0.
  update public.coupons set used_count = 1 where code = 'PRUEBABUENO';
  update public.orders set coupon_code = 'PRUEBABUENO', shipping_cost = 0, shipping_discount = 0
   where order_number = v_ok #>> '{}' returning id into v_id;
  update public.orders set status = 'cancelled' where id = v_id;
  assert (select used_count from public.coupons where code = 'PRUEBABUENO') = 0, 'el cupón vuelve';

  -- Saldo de un cancelado: solo lo que hay que devolver.
  select id into v_admin from public.profiles where role = 'admin' limit 1;
  assert v_admin is not null, 'la prueba necesita un perfil administrador';
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  update public.orders set balance_due = 5000 where id = v_id;
  assert not public.admin_settle_order_balance(v_id, 5000), 'de un cancelado no se cobra';
  update public.orders set balance_due = -5000 where id = v_id;
  assert public.admin_settle_order_balance(v_id, -5000), 'pero sí se registra la devolución';

  -- Avisos: sin la clave anterior no se cambia la suscripción.
  insert into public.admin_push_subscriptions (user_id, endpoint, p256dh, auth)
  values (v_admin, 'https://fcm.googleapis.com/prueba-1', 'x', 'clave');
  perform public.push_rotate_subscription('https://fcm.googleapis.com/prueba-1', 'https://fcm.googleapis.com/prueba-2', 'y', 'z');
  perform public.push_rotate_subscription('https://fcm.googleapis.com/prueba-1', 'https://fcm.googleapis.com/prueba-2', 'y', 'z', 'otra');
  assert exists (select 1 from public.admin_push_subscriptions where endpoint = 'https://fcm.googleapis.com/prueba-1'), 'no cambia';
  perform public.push_rotate_subscription('https://fcm.googleapis.com/prueba-1', 'https://fcm.googleapis.com/prueba-2', 'y', 'z', 'clave');
  assert exists (select 1 from public.admin_push_subscriptions where endpoint = 'https://fcm.googleapis.com/prueba-2'), 'con la clave sí';

  -- Permisos.
  assert (select column_default is null from information_schema.columns
           where table_schema = 'public' and table_name = 'profiles' and column_name = 'role'), 'sin rol por defecto';
  assert not has_function_privilege('anon', 'public.create_order_core(jsonb,jsonb,text)', 'execute')
     and not has_function_privilege('authenticated', 'public.create_order_core(jsonb,jsonb,text)', 'execute'), 'función interna';
  assert has_function_privilege('anon', 'public.create_order(jsonb,jsonb,text)', 'execute'), 'la usa la tienda';
  update public.products set available = false where id = v_product;
end $$;

-- Lo que ve la tienda sin sesión.
set local role anon;
do $$
begin
  assert not exists (select 1 from public.products where name = 'Caja x 150 de prueba'), 'un producto oculto no se lee';
  assert not exists (select 1 from public.campaigns where not active), 'una campaña pausada no se lee';
end $$;
reset role;

select 'Pruebas de límites y arreglos: OK' as resultado;

rollback;
