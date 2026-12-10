-- =====================================================================
-- Prueba de 20261215_domicilio_tarifas_fijas.sql
-- Correr en el SQL Editor DESPUÉS de la migración. No deja datos: todo
-- ocurre dentro de una transacción que se deshace al final.
-- Si algo falla, el editor muestra el error con la regla que no se
-- cumplió. Si todo está bien, termina con «Pruebas de domicilio: OK».
-- Usa una configuración fija para que los valores no dependan de Ajustes.
-- =====================================================================
begin;

-- Configuración conocida (se deshace al final).
update public.business_settings
set shipping_origin_lat = 10.852982,
    shipping_origin_lng = -74.78122,
    shipping_free_radius_km = 2.5,
    shipping_local_cost = 0,
    shipping_malambo_cost = 4000,
    shipping_soledad_cost = 8000,
    shipping_far_cost = 12000
where id = 1;

do $$
begin
  -- Dentro de la zona (centro y El Concorde): gratis, diga lo que diga la tienda.
  assert public.shipping_cost_check(10.8584, -74.7744, 0) = 0, 'el centro debe ser gratis';
  assert public.shipping_cost_check(10.8712, -74.7776, 0) = 0, 'El Concorde (~2,1 km) debe ser gratis';
  assert public.shipping_cost_check(10.8712, -74.7776, 4000) = 0, 'dentro de la zona siempre es gratis';

  -- Fuera de la zona se acepta una de las tarifas fijas.
  assert public.shipping_cost_check(10.8598, -74.8373, 4000) = 4000, 'Caracolí con tarifa de Malambo';
  assert public.shipping_cost_check(10.9220, -74.7767, 8000) = 8000, 'Soledad con su tarifa';
  assert public.shipping_cost_check(10.9930, -74.8130, 12000) = 12000, 'Barranquilla con su tarifa';

  -- Fuera de la zona no puede ser gratis ni un valor inventado.
  assert public.shipping_cost_check(10.9930, -74.8130, 0) = 4000, 'fuera de la zona no es gratis';
  assert public.shipping_cost_check(10.9930, -74.8130, 5000) = 4000, 'un valor que no es tarifa se rechaza';

  -- Sin coordenadas: solo tarifas fijas.
  assert public.shipping_cost_check(null, null, 12000) = 12000, 'sin coordenadas se acepta una tarifa';
  assert public.shipping_cost_check(null, null, 0) = 4000, 'sin coordenadas no es gratis';

  -- La regla vieja ya no existe.
  assert to_regprocedure('public.shipping_cost_at(double precision, double precision)') is null,
    'shipping_cost_at debió eliminarse';

  raise notice 'Pruebas de domicilio: OK';
end;
$$;

rollback;
