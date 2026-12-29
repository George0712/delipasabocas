-- =====================================================================
-- Prueba de 20261229_pedidos_sin_duplicar.sql
-- Correr en el SQL Editor DESPUÉS de la migración. No deja datos: todo
-- ocurre dentro de una transacción que se deshace al final.
-- Si todo está bien, termina con «Pruebas de pedidos sin duplicar: OK».
-- =====================================================================
begin;

do $$
declare
  v_product uuid := gen_random_uuid();
  v_request uuid := gen_random_uuid();
  v_order jsonb;
  v_items jsonb;
  v_first text;
  v_other text;
begin
  update public.business_settings
     set shipping_malambo_cost = 4000, fry_price_per_100 = 10000 where id = 1;
  insert into public.products (id, name, price, category, available, units)
  values (v_product, 'Caja de prueba', 30000, 'party', true, 50);
  insert into public.coupons (code, max_uses) values ('PRUEBASEG', 1);
  -- Cupón ya validado para este celular, como lo hace la tienda.
  insert into public.rate_limit_hits (action, key) values ('coupon_ok', 'PRUEBASEG:3009990001');

  v_order := jsonb_build_object(
    'customer_name', 'Prueba', 'customer_phone', '3009990001', 'address', 'Calle 1',
    'delivery_date', ((now() at time zone 'America/Bogota')::date + 2)::text, 'delivery_time', '10:00',
    'subtotal', 30000, 'shipping_cost', 4000, 'coupon_code', 'PRUEBASEG', 'request_id', v_request);
  v_items := jsonb_build_array(jsonb_build_object('product_id', v_product, 'quantity', 1));

  -- (desde 20270101 devuelve jsonb: se quitan las comillas)
  v_first := trim('"' from public.create_order(v_order, v_items, 'nequi')::text);
  -- El mismo intento devuelve el mismo pedido, aunque el cupón ya se gastó
  -- y aunque el precio haya cambiado entre uno y otro.
  update public.products set price = 35000 where id = v_product;
  for i in 1..10 loop
    assert trim('"' from public.create_order(v_order, v_items, 'nequi')::text) = v_first, 'el mismo intento da el mismo pedido';
  end loop;
  update public.products set price = 30000 where id = v_product;

  assert (select count(*) from public.orders where customer_phone = '3009990001') = 1, 'un solo pedido';
  assert (select count(*) from public.order_items i join public.orders o on o.id = i.order_id
           where o.order_number = v_first) = 1, 'una sola línea';
  assert (select count(*) from public.payments p join public.orders o on o.id = p.order_id
           where o.order_number = v_first) = 1, 'un solo pago';
  assert (select used_count from public.coupons where code = 'PRUEBASEG') = 1, 'el cupón se gasta una vez';
  assert (select total from public.orders where order_number = v_first) = 30000, 'conserva el domicilio gratis';

  -- Otro intento, o ninguno (la tienda anterior), sí crea otro pedido.
  v_order := (v_order - 'coupon_code') || jsonb_build_object('request_id', gen_random_uuid());
  v_other := trim('"' from public.create_order(v_order, v_items, 'nequi')::text);
  assert v_other <> v_first, 'otro intento es otro pedido';
  assert trim('"' from public.create_order(v_order - 'request_id', v_items, 'nequi')::text) not in (v_first, v_other), 'sin identificador';

  -- Un identificador que no es válido se rechaza.
  begin
    perform public.create_order(v_order || '{"request_id": "abc"}', v_items, 'nequi');
    assert false, 'debió rechazarse';
  exception when invalid_parameter_value then
    null;
  end;

  raise notice 'Pruebas de pedidos sin duplicar: OK';
end $$;

select 'Pruebas de pedidos sin duplicar: OK' as resultado;

rollback;
