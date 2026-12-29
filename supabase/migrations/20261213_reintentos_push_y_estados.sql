-- =====================================================================
-- Reintento de avisos push y cambio de estado de pedidos en un solo paso.
-- Correr después de 20261212_precios_y_limites.sql.
-- Solo se puede repetir mientras no se haya corrido una posterior.
--
-- 1. Avisos que no llegaron se reintentan solos (pg_cron, cada minuto):
--    - el envío no arrancó (la función no respondió o faltaban llaves);
--    - el envío quedó a medias (la función se cayó después de reclamarlo);
--    - ningún dispositivo lo recibió por un error pasajero.
--    Hasta 5 intentos dentro de la primera hora del pedido. Un aviso
--    repetido no molesta: el celular reemplaza la notificación del mismo
--    pedido (tag) en vez de mostrar otra.
--    Cada hora limpia trabajos de más de 30 días e intentos viejos.
--
--    Requiere la extensión pg_cron. Si no está activa, la migración lo
--    avisa: actívala en Supabase → Database → Extensions → pg_cron y
--    vuelve a correr este archivo.
--
-- 2. admin_set_order_status: cambia el estado, guarda el historial y marca
--    el pago como verificado en una sola transacción (antes eran tres
--    escrituras separadas que podían quedar a medias). Solo permite el
--    paso siguiente o cancelar, y solo si el pedido sigue en el estado que
--    se veía en pantalla.
-- =====================================================================

-- No se repite: devolvería funciones o valores a una versión anterior.
do $$
begin
  if to_regclass('public.app_migrations') is not null then
    raise exception 'Ya se aplicaron migraciones posteriores: esta no se vuelve a correr.';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 1. Reintento de avisos
-- ---------------------------------------------------------------------
alter table public.push_jobs add column if not exists attempts int not null default 0;
alter table public.push_jobs add column if not exists dispatched_at timestamptz;

-- Igual que antes, pero registra cada intento.
create or replace function public.dispatch_push_job(p_job uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_url text;
  v_token text;
begin
  select function_url into v_url from push_config where id = 1;
  select token into v_token from push_jobs where id = p_job;
  if v_url is null or v_token is null then
    return;
  end if;
  update push_jobs
     set attempts = attempts + 1,
         dispatched_at = now()
   where id = p_job;
  perform net.http_post(
    url := v_url,
    body := jsonb_build_object('action', 'send', 'job', p_job, 'token', v_token),
    headers := jsonb_build_object('Content-Type', 'application/json'),
    timeout_milliseconds := 15000
  );
end;
$$;

revoke all on function public.dispatch_push_job(uuid) from public, anon, authenticated;

-- Vuelve a enviar los avisos que no llegaron. Devuelve cuántos reintentó.
create or replace function public.retry_push_jobs()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_job record;
  v_count int := 0;
begin
  for v_job in
    select id
      from push_jobs
     where kind = 'new_order'
       and created_at > now() - interval '1 hour'
       and attempts < 5
       and (
         -- No arrancó: espera 1, 2, 3… minutos entre intentos.
         (claimed_at is null
           and coalesce(dispatched_at, created_at) < now() - make_interval(mins => greatest(attempts, 1)))
         -- Quedó a medias: se reclamó pero nunca terminó.
         or (claimed_at is not null and finished_at is null
           and claimed_at < now() - interval '3 minutes')
         -- Terminó sin entregarse a ningún dispositivo por errores pasajeros.
         or (finished_at is not null and coalesce(sent, 0) = 0 and coalesce(failed, 0) > 0
           and finished_at < now() - make_interval(mins => greatest(attempts, 1)))
       )
     for update skip locked
  loop
    update push_jobs set claimed_at = null, finished_at = null where id = v_job.id;
    perform dispatch_push_job(v_job.id);
    v_count := v_count + 1;
  end loop;

  -- Limpieza una vez por hora.
  if extract(minute from now()) = 0 then
    delete from push_jobs where created_at < now() - interval '30 days';
    if to_regclass('public.rate_limit_hits') is not null then
      execute 'delete from public.rate_limit_hits where created_at < now() - interval ''2 days''';
    end if;
    begin
      execute 'delete from cron.job_run_details where end_time < now() - interval ''3 days''';
    exception when others then
      null;
    end;
  end if;

  return v_count;
end;
$$;

revoke all on function public.retry_push_jobs() from public, anon, authenticated;

-- Programa el reintento cada minuto (si pg_cron está disponible).
do $$
begin
  begin
    create extension if not exists pg_cron;
  exception when others then
    raise notice 'No se pudo activar pg_cron (%). Actívalo en Database → Extensions y vuelve a correr esta migración.', sqlerrm;
  end;

  if exists (select 1 from pg_namespace where nspname = 'cron') then
    -- Con el mismo nombre, cron.schedule reemplaza la tarea: no se duplica.
    execute $cron$select cron.schedule('delisana-reintentar-avisos', '* * * * *', 'select public.retry_push_jobs()')$cron$;
  else
    raise notice 'pg_cron no está activo: los avisos no se reintentarán hasta activarlo.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 2. Cambio de estado en un solo paso
-- ---------------------------------------------------------------------

-- Siguiente paso del flujo (null si ya terminó).
create or replace function public.order_status_next(p_status order_status)
returns order_status
language sql
immutable
as $$
  select case p_status
    when 'pending_payment' then 'payment_validated'::order_status
    when 'payment_validated' then 'preparing'::order_status
    when 'preparing' then 'on_the_way'::order_status
    when 'on_the_way' then 'delivered'::order_status
    else null
  end;
$$;

-- Devuelve false si el pedido ya no estaba en p_from (otro dispositivo lo
-- cambió) o si el paso no es válido desde su estado actual.
create or replace function public.admin_set_order_status(
  p_order uuid,
  p_status order_status,
  p_from order_status default null
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_current order_status;
begin
  if not is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;

  select status into v_current from orders where id = p_order for update;
  if not found or (p_from is not null and v_current is distinct from p_from) then
    return false;
  end if;

  -- Solo el paso siguiente o cancelar un pedido que no ha terminado.
  -- (coalesce: en un pedido terminado el siguiente paso es null)
  if not (
    coalesce(p_status = order_status_next(v_current), false)
    or (p_status = 'cancelled' and v_current not in ('delivered', 'cancelled'))
  ) then
    return false;
  end if;

  update orders set status = p_status, updated_at = now() where id = p_order;
  insert into status_history (order_id, status) values (p_order, p_status);
  if p_status = 'payment_validated' then
    update payments set validated = true, validated_at = now() where order_id = p_order;
  end if;
  return true;
end;
$$;

revoke all on function public.admin_set_order_status(uuid, order_status, order_status) from public, anon;
grant execute on function public.admin_set_order_status(uuid, order_status, order_status) to authenticated;
