-- =====================================================================
-- Prueba de 20261215_domicilio_por_recorrido.sql
-- Correr en el SQL Editor DESPUÉS de la migración. No deja datos: todo
-- ocurre dentro de una transacción que se deshace al final.
-- Si algo falla, el editor muestra el error con la regla que no se
-- cumplió. Si todo está bien, termina con «Pruebas de domicilio: OK».
-- Usa una configuración fija para que los valores no dependan de Ajustes.
-- =====================================================================
begin;

-- Configuración conocida (se deshace al final).
update public.business_settings
set shipping_origin_lat = 10.859,
    shipping_origin_lng = -74.774,
    shipping_free_radius_km = 1.5,
    shipping_local_cost = 0,
    shipping_reference_cost = 3500,
    shipping_per_km = 450,
    shipping_max_cost = 22000,
    shipping_round_to = 500
where id = 1;

do $$
begin
  -- En el local y a ~1,3 km (El Concorde): gratis.
  assert public.shipping_cost_at(10.859, -74.774) = 0, 'en el local debe ser gratis';
  assert public.shipping_cost_at(10.8710, -74.7776) = 0, 'El Concorde (~1,3 km) debe ser gratis';

  -- Caracolí (~6,9 km en línea recta, ~9,7 km de recorrido): se cobra.
  -- 3500 + (6,9 × 1,4 − 1,5) × 450 ≈ 7.170 → 7.000
  assert public.shipping_cost_at(10.8572, -74.8368) = 7000,
    format('Caracolí debe costar 7000 y dio %s', public.shipping_cost_at(10.8572, -74.8368));

  -- Barranquilla, calle 72 con carrera 45 (~14,6 km en línea recta): bastante más que antes.
  assert public.shipping_cost_at(10.9930, -74.8130) >= 11000,
    format('Barranquilla debe costar 11000 o más y dio %s', public.shipping_cost_at(10.9930, -74.8130));

  -- Muy lejos: nunca pasa del tope.
  assert public.shipping_cost_at(10.40, -75.50) = 22000, 'lejos debe quedar en el tope';

  raise notice 'Pruebas de domicilio: OK';
end;
$$;

rollback;
