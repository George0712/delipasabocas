-- =====================================================================
-- Prueba de 20261228_seguimiento_sin_datos.sql
-- Correr en el SQL Editor DESPUÉS de la migración. No deja datos: todo
-- ocurre dentro de una transacción que se deshace al final.
-- Si todo está bien, termina con «Pruebas del seguimiento: OK».
-- =====================================================================
begin;

do $$
declare
  v_id uuid := gen_random_uuid();
  r json;
begin
  insert into public.orders (id, order_number, customer_name, customer_phone, address, notes, delivery_date,
                             delivery_time, subtotal, shipping_cost, total, status)
  values (v_id, 'TEST-SEG-1', 'Ana María Pérez', '3001234567', 'Calle 45 #12-30', 'Timbre dañado', current_date + 1,
          '10:00', 60000, 4000, 64000, 'preparing');
  insert into public.order_items (order_id, product_name, quantity, unit_price, subtotal)
  values (v_id, 'Bandeja 50', 1, 60000, 60000);
  insert into public.status_history (order_id, status) values (v_id, 'preparing');

  set local role anon;
  r := public.get_order_status(' test-seg-1 ');
  assert public.get_order_status('TEST-NO-EXISTE') is null, 'número que no existe';
  reset role;

  assert r->>'status' = 'preparing' and r->>'delivery_time' = '10:00', 'estado y entrega';
  assert json_array_length(r->'history') >= 1, 'recorrido';
  -- La lista completa: un campo nuevo tiene que pasar por aquí.
  assert (select array_agg(k order by k) from json_object_keys(r) k)
       = array['created_at', 'delivery_date', 'delivery_time', 'history', 'order_number', 'status'], 'solo estos campos';
  assert r::text !~ 'Ana|3001234567|Calle|Timbre|Bandeja|60000|64000', 'nada del cliente ni del pedido';
  assert (select count(*) from pg_proc where proname = 'get_order_status') = 1, 'una sola versión de la función';

  raise notice 'Pruebas del seguimiento: OK';
end $$;

select 'Pruebas del seguimiento: OK' as resultado;

rollback;
