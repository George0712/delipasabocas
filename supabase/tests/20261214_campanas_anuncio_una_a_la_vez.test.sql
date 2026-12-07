-- =====================================================================
-- Prueba de 20261214_campanas_anuncio_una_a_la_vez.sql
-- Correr en el SQL Editor DESPUÉS de la migración. No deja datos: todo
-- ocurre dentro de una transacción que se deshace al final.
-- Si algo falla, el editor muestra el error con la regla que no se
-- cumplió. Si todo está bien, termina con «Pruebas de campañas: OK».
-- Usa fechas de 2099 para no tropezar con campañas reales.
-- =====================================================================
begin;

do $$
declare
  v_id uuid;
  v_paused uuid;
begin
  -- Días de aviso: 7 por defecto.
  insert into public.campaigns (name, headline, starts_on, ends_on)
  values ('Prueba Navidad', 'Prueba', '2099-12-01', '2099-12-24')
  returning id into v_id;
  assert (select teaser_days from public.campaigns where id = v_id) = 7,
    'teaser_days debe ser 7 por defecto';

  -- Días de aviso fuera de rango.
  begin
    update public.campaigns set teaser_days = 31 where id = v_id;
    raise exception 'debió rechazar teaser_days = 31';
  exception when check_violation then
    null;
  end;
  begin
    update public.campaigns set teaser_days = -1 where id = v_id;
    raise exception 'debió rechazar teaser_days = -1';
  exception when check_violation then
    null;
  end;
  update public.campaigns set teaser_days = 0 where id = v_id;
  update public.campaigns set teaser_days = 30 where id = v_id;

  -- Dos activas que se cruzan: rechazado.
  begin
    insert into public.campaigns (name, headline, starts_on, ends_on)
    values ('Prueba cruce', 'Prueba', '2099-12-20', '2099-12-31');
    raise exception 'debió rechazar dos campañas activas que se cruzan';
  exception when exclusion_violation then
    null;
  end;

  -- El último día de una y el primero de otra también se cruzan.
  begin
    insert into public.campaigns (name, headline, starts_on, ends_on)
    values ('Prueba mismo día', 'Prueba', '2099-12-24', '2099-12-31');
    raise exception 'debió rechazar una campaña que empieza el día en que termina otra';
  exception when exclusion_violation then
    null;
  end;

  -- Al día siguiente sí se puede.
  insert into public.campaigns (name, headline, starts_on, ends_on)
  values ('Prueba Fin de año', 'Prueba', '2099-12-25', '2099-12-31');

  -- Una pausada puede cruzarse...
  insert into public.campaigns (name, headline, starts_on, ends_on, active)
  values ('Prueba pausada', 'Prueba', '2099-12-10', '2099-12-12', false)
  returning id into v_paused;

  -- ...pero no activarse mientras se cruce.
  begin
    update public.campaigns set active = true where id = v_paused;
    raise exception 'debió rechazar activar una campaña que se cruza';
  exception when exclusion_violation then
    null;
  end;

  -- Ni moverse encima de otra activa al cambiar fechas.
  begin
    update public.campaigns
       set starts_on = '2099-12-26', ends_on = '2099-12-27', active = true
     where id = v_paused;
    raise exception 'debió rechazar mover una campaña encima de otra activa';
  exception when exclusion_violation then
    null;
  end;

  -- Si se pausa la otra, ya se puede activar.
  update public.campaigns set active = false where id = v_id;
  update public.campaigns set active = true where id = v_paused;

  raise notice 'Pruebas de campañas: OK';
end $$;

rollback;
