-- =====================================================================
-- Prueba de 20261223_corregir_domicilio.sql
-- Correr en el SQL Editor DESPUÉS de la migración. No deja datos: todo
-- ocurre dentro de una transacción que se deshace al final.
-- Si todo está bien, termina con «Pruebas de corregir domicilio: OK».
-- =====================================================================
begin;

-- Actúa como un administrador existente (solo en esta transacción).
select set_config('request.jwt.claims', json_build_object('sub', id, 'role', 'authenticated')::text, true),
       set_config('request.jwt.claim.sub', id::text, true)
  from public.profiles where role = 'admin' limit 1;

do $$
declare
  v_id uuid := gen_random_uuid();
  o public.orders%rowtype;
  v_before numeric;
  v_ship_before numeric;
  v_failed boolean;
begin
  assert public.is_admin(), 'la prueba necesita un perfil administrador';
  v_before := (public.admin_dashboard_metrics()->>'revenue')::numeric;
  v_ship_before := (public.admin_dashboard_metrics()->>'shipping_total')::numeric;

  insert into public.orders (id, order_number, customer_name, customer_phone, address, delivery_date,
                             subtotal, shipping_cost, total, status, shipping_label)
  values (v_id, 'TEST-DOM-1', 'Prueba', '3000000000', 'Calle 10', current_date + 1,
          60000, 0, 60000, 'pending_payment', 'Zona por confirmar');

  -- Sin pagar: el domicilio se suma al total y no deja saldo.
  assert public.admin_set_order_delivery(v_id, ' Calle 10 #1-2, Mesolandia ', 4000, 'Domicilio en Malambo', 'pending_payment', 60000), 'debe corregir';
  select * into o from public.orders where id = v_id;
  assert o.total = 64000 and o.shipping_cost = 4000 and o.balance_due = 0, 'total sin pagar';
  assert o.address = 'Calle 10 #1-2, Mesolandia' and o.shipping_label = 'Domicilio en Malambo', 'dirección y zona';

  -- Una pantalla vieja (total o estado distintos) no cambia nada.
  assert not public.admin_set_order_delivery(v_id, 'Calle 99', 8000, null, 'pending_payment', 60000), 'total viejo';
  assert not public.admin_set_order_delivery(v_id, 'Calle 99', 8000, null, 'preparing', 64000), 'estado viejo';

  -- Pagado: la diferencia queda por cobrar y no cuenta como venta.
  update public.orders set status = 'payment_validated' where id = v_id;
  assert public.admin_set_order_delivery(v_id, 'Calle 10, Soledad', 8000, 'Domicilio a Soledad', 'payment_validated', 64000), 'pagado';
  select * into o from public.orders where id = v_id;
  assert o.total = 68000 and o.balance_due = 4000, 'saldo por cobrar';
  assert (public.admin_dashboard_metrics()->>'revenue')::numeric = v_before + 64000, 'la venta es lo recibido';
  assert (public.admin_dashboard_metrics()->>'shipping_total')::numeric = v_ship_before + 4000, 'domicilio recibido';

  -- Cobrar: solo con el saldo que se veía, y una sola vez.
  assert not public.admin_settle_order_balance(v_id, 3000), 'saldo distinto';
  assert public.admin_settle_order_balance(v_id, 4000), 'cobrar';
  assert not public.admin_settle_order_balance(v_id, 4000), 'no se cobra dos veces';
  assert (public.admin_dashboard_metrics()->>'revenue')::numeric = v_before + 68000, 'ya cobrado cuenta';

  -- Bajar el domicilio de un pedido pagado: hay que devolver.
  assert public.admin_set_order_delivery(v_id, 'Calle 10, Malambo', 0, 'Gratis en Malambo', 'payment_validated', 68000), 'bajar';
  select * into o from public.orders where id = v_id;
  assert o.balance_due = -8000 and o.total = 60000, 'saldo por devolver';
  assert public.admin_settle_order_balance(v_id, -8000), 'devolver';

  -- Con cupón de domicilio gratis el cliente no paga el cambio.
  update public.orders set coupon_code = 'TEST' where id = v_id;
  assert public.admin_set_order_delivery(v_id, 'Calle 10, Soledad', 8000, null, 'payment_validated', 60000), 'cupón';
  select * into o from public.orders where id = v_id;
  assert o.total = 60000 and o.shipping_cost = 0 and o.shipping_discount = 8000 and o.balance_due = 0, 'cupón cubre';

  -- Valores inválidos.
  v_failed := false;
  begin
    perform public.admin_set_order_delivery(v_id, 'Calle 10, Soledad', 800000, null, 'payment_validated', 60000);
  exception when others then v_failed := sqlerrm = 'invalid_shipping';
  end;
  assert v_failed, 'tope del domicilio';

  -- Terminado: ya no se corrige.
  update public.orders set status = 'delivered' where id = v_id;
  assert not public.admin_set_order_delivery(v_id, 'Calle 10, Soledad', 4000, null, 'delivered', 60000), 'entregado';

  -- Sin ser administrador no se puede.
  perform set_config('request.jwt.claims', '{}', true), set_config('request.jwt.claim.sub', '', true);
  v_failed := false;
  begin
    perform public.admin_settle_order_balance(v_id, 1);
  exception when insufficient_privilege then v_failed := true;
  end;
  assert v_failed, 'solo administradores';

  raise notice 'Pruebas de corregir domicilio: OK';
end;
$$;

rollback;
