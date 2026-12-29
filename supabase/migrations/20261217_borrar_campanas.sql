-- =====================================================================
-- Borrar campañas con cuidado.
-- Correr después de 20261216_ventas_confirmadas.sql.
-- Solo se puede repetir mientras no se haya corrido una posterior.
--
-- 1. No se puede borrar una campaña activa que no ha terminado (vigente,
--    anunciada o programada): primero hay que pausarla. Las pausadas y
--    las finalizadas sí se pueden borrar.
-- 2. Al borrarla, sus combos se ocultan de la tienda. Antes quedaban como
--    productos normales visibles (la llave pasa a null al borrar).
-- =====================================================================

-- No se repite: devolvería funciones o valores a una versión anterior.
do $$
begin
  if to_regclass('public.app_migrations') is not null then
    raise exception 'Ya se aplicaron migraciones posteriores: esta no se vuelve a correr.';
  end if;
end $$;

create or replace function public.campaign_before_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.active and old.ends_on >= (now() at time zone 'America/Bogota')::date then
    raise exception 'campaign_active'
      using errcode = 'P0001', hint = 'Pausa la campaña antes de eliminarla.';
  end if;
  update products set available = false where campaign_id = old.id;
  return old;
end;
$$;

revoke all on function public.campaign_before_delete() from public, anon, authenticated;

drop trigger if exists campaign_before_delete on public.campaigns;
create trigger campaign_before_delete
  before delete on public.campaigns
  for each row execute function public.campaign_before_delete();
