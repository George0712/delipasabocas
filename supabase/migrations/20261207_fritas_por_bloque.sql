-- =====================================================================
-- DelisAna · Migración 2026-12-07
-- Picadas fritas: $10.000 por cada bloque de 100 unidades o fracción
-- (50 und = $10.000, 100 und = $10.000, 200 und = $20.000).
-- El cálculo por bloques vive en la app (frying.model.ts); aquí solo se
-- ajusta el valor por bloque. Después se puede cambiar desde
-- Configuración › Picadas fritas.
-- Solo se puede repetir mientras no se haya corrido una posterior.
-- =====================================================================

-- No se repite: devolvería funciones o valores a una versión anterior.
do $$
begin
  if to_regclass('public.app_migrations') is not null then
    raise exception 'Ya se aplicaron migraciones posteriores: esta no se vuelve a correr.';
  end if;
end $$;

alter table public.business_settings
  alter column fry_price_per_100 set default 10000;

update public.business_settings
set fry_price_per_100 = 10000
where fry_price_per_100 is distinct from 10000;
