-- =====================================================================
-- Avisos de pedidos nuevos: el resultado se guarda por celular.
-- Correr después de 20261213_reintentos_push_y_estados.sql.
-- Es seguro correrla más de una vez.
--
-- Antes un aviso solo se reintentaba si no llegó a ningún celular: con dos,
-- si uno fallaba ese pedido nunca le sonaba. Ahora se guarda a cuáles llegó
-- y se reintenta solo con los que faltan (hasta 5 intentos en la primera
-- hora, como antes).
--
-- La función de Netlify publicada antes de este cambio sigue sirviendo.
-- Prueba: supabase/tests/20261231_avisos_por_celular.test.sql
-- =====================================================================
alter table public.push_jobs add column if not exists delivered text[] not null default '{}';

-- ---------------------------------------------------------------------
-- Reclama el trabajo una sola vez. Igual que en 20261211, pero sin los
-- celulares que ya recibieron este aviso.
-- ---------------------------------------------------------------------
create or replace function public.claim_push_job(p_job uuid, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_job push_jobs%rowtype;
begin
  update push_jobs
     set claimed_at = now()
   where id = p_job
     and token = p_token
     and claimed_at is null
     and created_at > now() - interval '1 day'
  returning * into v_job;

  if not found then
    return null;
  end if;

  return jsonb_build_object(
    'kind', v_job.kind,
    'payload', v_job.payload,
    'subscriptions', coalesce((
      select jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth))
        from admin_push_subscriptions s
        join profiles p on p.id = s.user_id and p.role = 'admin'
       where (v_job.kind = 'new_order' or s.user_id = v_job.user_id)
         and is_push_endpoint(s.endpoint)
         and s.endpoint <> all (v_job.delivered)
    ), '[]'::jsonb)
  );
end;
$$;

-- ---------------------------------------------------------------------
-- Cierra el trabajo. p_delivered (nuevo): a qué celulares llegó en este
-- intento. sent suma todos los intentos.
-- ---------------------------------------------------------------------
drop function if exists public.finish_push_job(uuid, text, int, int, text[]);

create or replace function public.finish_push_job(
  p_job uuid,
  p_token text,
  p_sent int,
  p_failed int,
  p_dead text[],
  p_delivered text[] default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update push_jobs
     set finished_at = now(),
         sent = cardinality(delivered) + p_sent,
         failed = p_failed,
         delivered = delivered || coalesce(p_delivered, '{}')
   where id = p_job
     and token = p_token
     and claimed_at is not null
     and finished_at is null;

  if found and coalesce(array_length(p_dead, 1), 0) > 0 then
    delete from admin_push_subscriptions where endpoint = any (p_dead);
  end if;
end;
$$;

revoke all on function public.claim_push_job(uuid, text) from public;
revoke all on function public.finish_push_job(uuid, text, int, int, text[], text[]) from public;
grant execute on function public.claim_push_job(uuid, text) to anon, authenticated;
grant execute on function public.finish_push_job(uuid, text, int, int, text[], text[]) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Reintento. Igual que en 20261213 salvo la última condición: también
-- cuando llegó a unos celulares y a otros no.
-- ---------------------------------------------------------------------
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
         -- Terminó con algún celular sin recibirlo. Si llegó a otros y no se
         -- sabe a cuáles (función anterior), no se repite a todos.
         or (finished_at is not null and coalesce(failed, 0) > 0
           and (coalesce(sent, 0) = 0 or cardinality(delivered) > 0)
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
