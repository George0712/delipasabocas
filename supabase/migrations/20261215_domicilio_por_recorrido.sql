-- =====================================================================
-- Domicilio por recorrido y zona gratis de 1,5 km
--
-- Antes: gratis hasta 10 km en línea recta y el resto a $ 450 por km en
-- línea recta. Así salían gratis Caracolí y parte de Soledad, y
-- Barranquilla costaba unos $ 5.000.
--
-- Ahora:
--   * Gratis solo hasta 1,5 km del local (el centro de Malambo hasta
--     El Concorde).
--   * Fuera de esa zona se cobra la base más cada km de recorrido extra.
--     El recorrido real en moto se estima como 1,4 veces la línea recta
--     (las calles no van derecho y hay que salir a la vía).
--
-- Debe coincidir con ROAD_FACTOR en src/app/core/services/shipping.service.ts.
-- Prueba: supabase/tests/20261215_domicilio_por_recorrido.test.sql
-- =====================================================================

create or replace function public.shipping_cost_at(p_lat double precision, p_lng double precision)
returns numeric
language plpgsql
stable
set search_path = public
as $$
declare
  -- Recorrido en moto ≈ 1,4 × la línea recta.
  c_road_factor constant double precision := 1.4;
  s business_settings%rowtype;
  v_lat1 double precision;
  v_lat2 double precision;
  v_dlat double precision;
  v_dlng double precision;
  v_a double precision;
  v_km double precision;
  v_step double precision;
  v_raw double precision;
begin
  select * into s from business_settings where id = 1;
  if not found then
    return null;
  end if;

  v_lat1 := s.shipping_origin_lat::float8 * pi() / 180;
  v_lat2 := p_lat * pi() / 180;
  v_dlat := (p_lat - s.shipping_origin_lat::float8) * pi() / 180;
  v_dlng := (p_lng - s.shipping_origin_lng::float8) * pi() / 180;
  v_a := sin(v_dlat / 2) ^ 2 + cos(v_lat1) * cos(v_lat2) * sin(v_dlng / 2) ^ 2;
  v_km := 6371 * 2 * atan2(sqrt(v_a), sqrt(1 - v_a));

  -- La zona gratis se mide en línea recta desde el local.
  if v_km <= s.shipping_free_radius_km::float8 then
    return greatest(0, coalesce(s.shipping_local_cost, 0));
  end if;

  v_step := nullif(s.shipping_round_to::float8, 0);
  v_raw := s.shipping_reference_cost::float8
         + greatest(0, v_km * c_road_factor - s.shipping_free_radius_km::float8) * s.shipping_per_km::float8;
  -- Math.round de JavaScript: redondea .5 hacia arriba.
  if v_step is not null then
    v_raw := floor(v_raw / v_step + 0.5) * v_step;
  end if;
  return least(s.shipping_max_cost, v_raw::numeric);
end;
$$;

-- Zona gratis: 1,5 km (antes 10). Se puede ajustar luego en Ajustes del panel.
alter table public.business_settings alter column shipping_free_radius_km set default 1.5;
update public.business_settings set shipping_free_radius_km = 1.5 where id = 1;
