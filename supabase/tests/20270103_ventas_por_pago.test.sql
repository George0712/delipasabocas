-- =====================================================================
-- Prueba de 20270103_ventas_por_pago.sql
-- Correr en el SQL Editor DESPUÉS de la migración. No deja datos: todo
-- ocurre dentro de una transacción que se deshace al final.
-- Si todo está bien, termina con «Pruebas de ventas por pago: OK».
-- =====================================================================
begin;

-- Actúa como un administrador existente (solo en esta transacción).
select set_config('request.jwt.claims', json_build_object('sub', id, 'role', 'authenticated')::text, true),
       set_config('request.jwt.claim.sub', id::text, true)
  from public.profiles where role = 'admin' limit 1;

create or replace function pg_temp.dia(m json, p_day date) returns numeric language sql as $$
  select coalesce((select (s->>'total')::numeric from json_array_elements(m->'sales_7d') s where s->>'day' = p_day::text), -1);
$$;

do $$
declare
  v_today date := (now() at time zone 'America/Bogota')::date;
  v_month timestamptz := date_trunc('month', now() at time zone 'America/Bogota') at time zone 'America/Bogota';
  v_noon timestamptz := (v_today + time '12:00') at time zone 'America/Bogota';
  v_a uuid := gen_random_uuid();
  v_b uuid := gen_random_uuid();
  v_c uuid := gen_random_uuid();
  m0 json;
  m json;
begin
  assert public.is_admin(), 'la prueba necesita un perfil administrador';
  m0 := public.admin_dashboard_metrics();
  assert (m0->>'sales_by_payment')::boolean, 'dice que cuenta por pago';
  assert json_array_length(m0->'sales_7d') = 7, 'siete días, contando hoy';

  -- Pedido de hace dos meses que se paga hoy: cuenta hoy, no entonces.
  insert into public.orders (id, order_number, customer_name, customer_phone, address, delivery_date,
                             subtotal, shipping_cost, total, status, created_at)
  values (v_a, 'TEST-PAGO-1', 'Prueba', '3000000001', 'Calle 1', v_today + 1, 60000, 4000, 64000, 'pending_payment', v_month - interval '40 days');
  insert into public.payments (order_id, method, validated) values (v_a, 'nequi', false);
  m := public.admin_dashboard_metrics();
  assert (m->>'revenue')::numeric = (m0->>'revenue')::numeric, 'sin pagar no es venta';

  assert public.admin_set_order_status(v_a, 'payment_validated', 'pending_payment'), 'confirmar';
  m := public.admin_dashboard_metrics();
  assert pg_temp.dia(m, v_today) = pg_temp.dia(m0, v_today) + 64000, 'cuenta hoy';
  assert (m->>'revenue_month')::numeric = (m0->>'revenue_month')::numeric + 64000, 'cuenta este mes';
  assert (m->>'shipping_month')::numeric = (m0->>'shipping_month')::numeric + 4000, 'su domicilio también';
  assert (m->>'revenue_prev_month')::numeric = (m0->>'revenue_prev_month')::numeric, 'no el mes pasado';

  -- Seguir el pedido no lo cambia de día.
  update public.payments set validated_at = v_noon - interval '3 days' where order_id = v_a;
  assert public.admin_set_order_status(v_a, 'preparing', 'payment_validated'), 'preparar';
  m := public.admin_dashboard_metrics();
  assert pg_temp.dia(m, v_today - 3) = pg_temp.dia(m0, v_today - 3) + 64000, 'cuenta el día del pago';
  assert pg_temp.dia(m, v_today) = pg_temp.dia(m0, v_today), 'ya no hoy';

  -- El último minuto del mes pasado y el primero de este, en hora de Colombia.
  insert into public.orders (id, order_number, customer_name, customer_phone, address, delivery_date,
                             subtotal, shipping_cost, total, status, created_at)
  values (v_b, 'TEST-PAGO-2', 'Prueba', '3000000002', 'Calle 2', v_today + 1, 10000, 0, 10000, 'delivered', v_month - interval '5 days'),
         (v_c, 'TEST-PAGO-3', 'Prueba', '3000000003', 'Calle 3', v_today + 1, 20000, 0, 20000, 'delivered', v_month - interval '5 days');
  insert into public.payments (order_id, method, validated, validated_at)
  values (v_b, 'nequi', true, v_month - interval '1 minute'), (v_c, 'nequi', true, v_month);
  update public.payments set validated_at = v_month where order_id = v_a;
  m := public.admin_dashboard_metrics();
  assert (m->>'revenue_prev_month')::numeric = (m0->>'revenue_prev_month')::numeric + 10000, 'último minuto del mes pasado';
  assert (m->>'revenue_month')::numeric = (m0->>'revenue_month')::numeric + 84000, 'primer minuto de este mes';
  assert (m->>'revenue')::numeric = (m0->>'revenue')::numeric + 94000, 'el total no depende del día';

  -- Pagos viejos sin fecha: vale el historial y, si no hay, el día del pedido.
  update public.payments set validated_at = null where order_id = v_b;
  insert into public.status_history (order_id, status, created_at) values (v_b, 'payment_validated', v_noon);
  m := public.admin_dashboard_metrics();
  assert pg_temp.dia(m, v_today) >= pg_temp.dia(m0, v_today) + 10000, 'el del historial';
  delete from public.payments where order_id = v_c;
  m := public.admin_dashboard_metrics();
  assert (m->>'revenue_prev_month')::numeric = (m0->>'revenue_prev_month')::numeric + 20000, 'el día del pedido';

  -- Cancelar lo quita de las ventas.
  assert public.admin_set_order_status(v_a, 'cancelled', 'preparing'), 'cancelar';
  m := public.admin_dashboard_metrics();
  assert (m->>'revenue')::numeric = (m0->>'revenue')::numeric + 30000, 'cancelado no cuenta';

  -- Solo quien administra.
  perform set_config('request.jwt.claims', '{}', true), set_config('request.jwt.claim.sub', '', true);
  begin
    perform public.admin_dashboard_metrics();
    assert false, 'debía rechazar';
  exception when raise_exception then null;
  end;

  raise notice 'Pruebas de ventas por pago: OK';
end $$;

rollback;
