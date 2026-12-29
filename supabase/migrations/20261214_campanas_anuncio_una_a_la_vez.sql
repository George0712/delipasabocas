-- =====================================================================
-- Aviso «Próximamente» de campañas y una sola campaña activa a la vez.
-- Correr después de 20261213_reintentos_push_y_estados.sql.
-- Solo se puede repetir mientras no se haya corrido una posterior.
-- Prueba: supabase/tests/20261214_campanas_anuncio_una_a_la_vez.test.sql
--
-- 1. campaigns.teaser_days: cuántos días antes de empezar se anuncia la
--    campaña en la tienda como «Próximamente» (0 = sin aviso, máximo 30).
--    Durante el aviso sus combos se ven, pero no se venden: create_order
--    ya rechaza los productos de campañas que todavía no empiezan.
-- 2. Dos campañas activas no pueden cruzar sus fechas (inicio y fin
--    cuentan como días de campaña). Una pausada sí puede cruzarse, pero
--    no se puede activar mientras se cruce con otra activa.
--    Si ya hay campañas activas que se cruzan, la migración se detiene y
--    dice cuáles: pausa una (o cambia sus fechas) y vuelve a correrla.
-- =====================================================================

-- No se repite: devolvería funciones o valores a una versión anterior.
do $$
begin
  if to_regclass('public.app_migrations') is not null then
    raise exception 'Ya se aplicaron migraciones posteriores: esta no se vuelve a correr.';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 1. Días de aviso
-- ---------------------------------------------------------------------
alter table public.campaigns
  add column if not exists teaser_days integer not null default 7;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'campaigns_teaser_days_check'
  ) then
    alter table public.campaigns
      add constraint campaigns_teaser_days_check check (teaser_days between 0 and 30);
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 2. Una campaña activa a la vez
-- ---------------------------------------------------------------------
do $$
declare
  v_conflicts text;
begin
  if exists (
    select 1 from pg_constraint where conname = 'campaigns_one_active_at_a_time'
  ) then
    return;
  end if;

  select string_agg(
           format('«%s» (%s a %s) con «%s» (%s a %s)',
                  a.name, a.starts_on, a.ends_on, b.name, b.starts_on, b.ends_on),
           '; ')
    into v_conflicts
    from public.campaigns a
    join public.campaigns b on a.id < b.id
   where a.active
     and b.active
     and daterange(a.starts_on, a.ends_on, '[]') && daterange(b.starts_on, b.ends_on, '[]');

  if v_conflicts is not null then
    raise exception 'Hay campañas activas que se cruzan: %', v_conflicts
      using hint = 'Pausa una de ellas o cambia sus fechas en el panel y vuelve a correr este archivo.';
  end if;

  alter table public.campaigns
    add constraint campaigns_one_active_at_a_time
    exclude using gist (daterange(starts_on, ends_on, '[]') with &&)
    where (active);
end $$;
