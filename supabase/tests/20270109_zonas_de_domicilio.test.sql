-- =====================================================================
-- Prueba de 20270109_zonas_de_domicilio.sql
-- Correr en el SQL Editor DESPUÉS de la migración. No deja datos.
-- Si todo está bien, termina con «Pruebas de zonas: OK».
-- =====================================================================
begin;

do $$
declare
  c record;
  v_bad text;
  v_got boolean;
  v_center double precision[];
begin
  update public.business_settings
     set shipping_local_cost = 0, shipping_malambo_cost = 4000, shipping_soledad_cost = 8000, shipping_far_cost = 12000,
         shipping_zones = '[]'
   where id = 1;

  -- Sin zonas, como antes.
  assert public.shipping_cost_written('Calle 10 #5-20, El Concorde, Malambo') is null, 'sin zonas: Malambo';
  assert public.shipping_cost_written('Calle 10 #5-20, Galapa') = 12000, 'sin zonas: Galapa';
  assert public.shipping_cost_check(null, null, 3000) = 4000, 'sin zonas: 3000 no es una tarifa';

  update public.business_settings
     set shipping_zones = '[
       {"name": "El Concorde", "town": "Malambo", "cost": 3000},
       {"name": "Villa Rica", "town": "Malambo", "cost": 5000},
       {"name": "Villa Rica II", "town": "Malambo", "cost": 5500},
       {"name": "San José", "town": "Malambo", "cost": 2000},
       {"name": "Peñón de Oro", "town": "Malambo", "cost": 6000},
       {"name": "Rebolo", "town": "Barranquilla", "cost": 15000},
       {"name": "San José", "town": "Soledad", "cost": 9000},
       {"name": "Galapa", "town": "", "cost": 10000},
       {"name": "Suan", "town": "", "cost": 25000},
       {"name": "Centro", "town": "Suan", "cost": 26000}
     ]'
   where id = 1;

  -- La tienda se prueba con estas mismas direcciones (tests/zonas.test.ts).
  for c in
    select * from (values
      -- casos
      ('Calle 10 #5-20, El Concorde, Malambo', 3000),
      ('Calle 10 #5-20, concorde', 3000),
      ('calle 10 5 20 el concorde malambo', 3000),
      ('Cra 3 # 4-5 Barrio El Concorde', 3000),
      ('Mz B casa C El Concorde', 3000),
      ('EL CONCORDE CASA AZUL, CALLE 3 #4-5', 3000),
      ('Calle 10 #5-20, El Concorde frente a la cancha, Malambo', 3000),
      ('Calle 10 #5-20, Sector El Concorde', 3000),
      -- Otro barrio, una vía o una referencia que se parecen.
      ('Calle 10 #5-20, Villa Concorde, Malambo', null),
      ('Calle 10 #5-20, Concorde Real, Malambo', null),
      ('Tienda El Concorde, Calle 10 #5-20', null),
      ('Calle 10 #5-20 frente a El Concorde', null),
      ('Avenida El Concorde #5-20, Malambo', null),
      -- El nombre más largo.
      ('Calle 10 #5-20, Villa Rica, Malambo', 5000),
      ('Calle 10 #5-20, Villa Rica II, Malambo', 5500),
      ('Calle 10 #5-20, Villa Rica 3, Malambo', 5000),
      -- Tildes, eñes y signos.
      ('Calle 10 #5-20, PENON DE ORO', 6000),
      ('Calle 10 #5-20, Peñón  de  Oro.', 6000),
      -- El mismo barrio en dos municipios, y en uno sin tarifa propia.
      ('Calle 10 #5-20, San José, Malambo', 2000),
      ('Calle 10 #5-20, San Jose', 2000),
      ('Calle 10 #5-20, San José, Soledad', 9000),
      ('Calle 10 #5-20 san jose soledad', 9000),
      ('Calle 10 #5-20, San José, Barranquilla', 12000),
      ('Calle 10 #5-20, San José, Galapa', 10000),
      ('Calle 17 #5-20, Rebolo, Barranquilla', 15000),
      ('Calle 17 #5-20, Rebolo', null),
      -- Municipios.
      ('Calle 10 #5-20, Galapa', 10000),
      ('Calle 10 #5-20, Suan', 25000),
      ('Calle 10 #5-20 Suan Atlántico', 25000),
      ('Calle 10 #5-20, Centro, Suan', 26000),
      ('Calle 10 #5-20, Centro, Malambo', null),
      ('Calle 10 #5-20, Suan, Malambo', null),
      ('Calle 10 #5-20, Suanes', null),
      ('Calle 10 #5-20, Baranoa', 12000),
      ('Cra 20 #30-10, Soledad', 8000),
      ('Cra 20 #30-10, Centro, Malambo', null),
      ('', null)
      -- fin
    ) t(address, expected)
  loop
    assert public.shipping_cost_written(c.address) is not distinct from c.expected::numeric,
      format('%s: %s en vez de %s', c.address, public.shipping_cost_written(c.address), c.expected);
  end loop;

  -- Lo que se cobra: las tarifas de las zonas también valen, dentro y fuera del centro.
  select array[shipping_origin_lat, shipping_origin_lng] into v_center from public.business_settings where id = 1;
  assert public.shipping_cost_check(v_center[1], v_center[2], 3000) = 3000, 'zona en el centro';
  assert public.shipping_cost_check(v_center[1], v_center[2], 0) = 0, 'centro';
  assert public.shipping_cost_check(v_center[1], v_center[2], 4000) = 0, 'centro con la tarifa de Malambo';
  assert public.shipping_cost_check(null, null, 15000) = 15000, 'zona sin punto';
  assert public.shipping_cost_check(null, null, 12000) = 12000, 'municipio';
  assert public.shipping_cost_check(null, null, 3500) = 4000, 'una tarifa que ya no existe';

  -- «Por verificar»: solo cuando se cobró menos de lo que dice la dirección.
  for c in
    select * from (values
      ('Calle 10 #5-20, El Concorde, Malambo', 3000, false),
      ('Calle 10 #5-20, El Concorde, Malambo', 0, true),
      ('Calle 10 #5-20, Villa Rica, Malambo', 4000, true),
      ('Calle 10 #5-20, Villa Rica, Malambo', 5000, false),
      ('Calle 10 #5-20, Galapa', 10000, false),
      ('Calle 10 #5-20, Suan', 4000, true),
      ('Calle 10 #5-20, Centro, Malambo', 0, false),
      ('Calle 10 #5-20, Mesolandia, Malambo', 4000, false),
      -- La tarifa barata de una zona, en una dirección que no la nombra.
      ('Calle 10 #5-20, Mesolandia, Malambo', 3000, true)
    ) t(address, charged, review)
  loop
    insert into public.orders (order_number, customer_name, customer_phone, address, delivery_date,
                               subtotal, shipping_cost, total, status, shipping_label)
    values ('TEST-ZONA', 'Prueba', '3000000000', c.address, current_date + 2, 10000, c.charged, 10000 + c.charged, 'pending_payment', 'Domicilio')
    returning shipping_review into v_got;
    assert v_got = c.review, format('%s con %s: por verificar = %s', c.address, c.charged, v_got);
    delete from public.orders where order_number = 'TEST-ZONA';
  end loop;

  -- La base no guarda zonas que después dañarían un pedido.
  foreach v_bad in array array[
    '{}', 'null', '"x"', '[1]', '[{"name": "El Concorde", "cost": 3000}]', '[{"name": "El Concorde", "town": "Malambo", "cost": "3000"}]',
    '[{"name": "El Concorde", "town": "Malambo", "cost": null}]', '[{"name": "El Concorde", "town": "Malambo", "cost": -1}]',
    '[{"name": "El Concorde", "town": "Malambo", "cost": 3000.5}]', '[{"name": "El Concorde", "town": "Malambo", "cost": 100001}]',
    '[{"name": "El La", "town": "Malambo", "cost": 3000}]', '[{"name": "", "town": "Malambo", "cost": 3000}]'
  ] loop
    begin
      update public.business_settings set shipping_zones = v_bad::jsonb where id = 1;
      raise exception 'guardó %', v_bad;
    exception when check_violation then null;
    end;
  end loop;

  assert not has_function_privilege('anon', 'public.shipping_cost_written(text)', 'execute'), 'función interna';
  assert not has_function_privilege('anon', 'public.shipping_cost_check(double precision, double precision, numeric)', 'execute'), 'función interna';
  assert not has_function_privilege('anon', 'public.shipping_names_zone(text, text, text)', 'execute'), 'función interna';
  raise notice 'Pruebas de zonas: OK';
end $$;

-- La sesión del panel puede guardarlas; una visita, no.
do $$
begin
  assert has_function_privilege('authenticated', 'public.shipping_zones_valid(jsonb)', 'execute'), 'el panel no podría guardar';
  assert has_function_privilege('authenticated', 'public.shipping_zone_key(text)', 'execute'), 'el panel no podría guardar';
end $$;

select 'Pruebas de zonas: OK' as resultado;

rollback;
