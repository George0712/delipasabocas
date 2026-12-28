-- =====================================================================
-- Prueba de 20261230_domicilio_por_verificar.sql
-- Correr en el SQL Editor DESPUÉS de la migración. No deja datos: todo
-- ocurre dentro de una transacción que se deshace al final.
-- Si todo está bien, termina con «Pruebas de domicilio por verificar: OK».
-- =====================================================================
begin;

do $$
declare
  c record;
  v_id uuid;
  v_got boolean;
begin
  update public.business_settings
     set shipping_malambo_cost = 4000, shipping_soledad_cost = 8000, shipping_far_cost = 12000
   where id = 1;

  for c in
    select * from (values
      -- dirección, cobrado, regalado con cupón, zona, ¿por verificar?
      ('Calle 10 #9-39, Centro, Malambo', 0, 0, 'Gratis en Malambo', false),
      ('Calle 10 #9-39', 4000, 0, 'Domicilio en Malambo', false),
      ('Cra 20 #30-10, Soledad', 8000, 0, 'Domicilio a Soledad', false),
      ('Cra 20 #30-10, SOLEDAD', 4000, 0, 'Domicilio en Malambo', true),
      ('Calle 84 #50-20, Barranquilla', 12000, 0, 'Domicilio a Barranquilla', false),
      ('Calle 84 #50-20, Barranquilla', 4000, 0, 'Domicilio en Malambo', true),
      ('Calle 84 #50-20, Barranquilla', 0, 0, 'Gratis en Malambo', true),
      ('Calle 1, Tubará', 8000, 0, 'Domicilio a Soledad', true),
      ('Vía Soledad - Barranquilla km 3', 8000, 0, 'Domicilio a Soledad', true),
      ('Calle 2, Galapa', 12000, 0, 'Domicilio a Galapa', false),
      -- Con cupón cuenta el valor regalado.
      ('Cra 20 #30-10, Soledad', 0, 8000, 'Domicilio a Soledad', false),
      ('Cra 20 #30-10, Soledad', 0, 4000, 'Domicilio en Malambo', true),
      -- El mapa no la ubicó.
      ('Por el parque', 4000, 0, 'Zona por confirmar', true),
      ('Por el parque', 4000, 0, 'No se pudo estimar el domicilio', true),
      -- Sin zona (pedidos cargados a mano).
      ('Calle 3', 4000, 0, null, false)
    ) t(address, cost, discount, label, expected)
  loop
    v_id := gen_random_uuid();
    insert into public.orders (id, order_number, customer_name, customer_phone, address, delivery_date,
                               subtotal, shipping_cost, shipping_discount, total, status, shipping_label)
    values (v_id, 'TEST-' || left(v_id::text, 12), 'Prueba', '3009990002', c.address, current_date + 1,
            60000, c.cost, c.discount, 60000 + c.cost, 'pending_payment', c.label)
    returning shipping_review into v_got;
    assert v_got = c.expected, format('%s con %s: se esperaba %s', c.address, c.cost + c.discount, c.expected);
  end loop;

  -- Cambiar el estado no quita la marca; revisar la entrega, sí.
  update public.orders set status = 'payment_validated' where id = v_id;
  insert into public.orders (id, order_number, customer_name, customer_phone, address, delivery_date,
                             subtotal, shipping_cost, total, status, shipping_label)
  values (gen_random_uuid(), 'TEST-REVISAR', 'Prueba', '3009990002', 'Calle 84, Barranquilla', current_date + 1,
          60000, 4000, 64000, 'pending_payment', 'Domicilio en Malambo');
  update public.orders set status = 'preparing' where order_number = 'TEST-REVISAR';
  assert (select shipping_review from public.orders where order_number = 'TEST-REVISAR'), 'el estado no quita la marca';
  -- Aunque se deje el mismo valor.
  update public.orders set shipping_cost = 4000 where order_number = 'TEST-REVISAR';
  assert not (select shipping_review from public.orders where order_number = 'TEST-REVISAR'), 'revisado';

  assert not has_function_privilege('anon', 'public.shipping_cost_written(text)', 'execute'), 'función interna';
  raise notice 'Pruebas de domicilio por verificar: OK';
end $$;

select 'Pruebas de domicilio por verificar: OK' as resultado;

rollback;
