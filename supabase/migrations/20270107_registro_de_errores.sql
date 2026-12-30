-- =====================================================================
-- Registro de errores de la tienda.
-- Correr después de 20270101_limites_y_arreglos.sql.
-- Es seguro correrla más de una vez.
--
-- 1. app_errors: qué pantalla y qué falló, una fila por error y día con las
--    veces que pasó. No recibe nombre, celular, dirección ni pedido.
--    Solo la lee el panel y se borra a los 30 días.
-- 2. report_error: la llama la tienda, sin sesión. Con topes: 40 por hora
--    desde una conexión y 200 errores distintos al día.
-- 3. Si uno se repite 3 veces en el día, avisa a los celulares del panel:
--    una vez por error al día y máximo 3 avisos en 24 horas.
--
-- Prueba: supabase/tests/20270107_registro_de_errores.test.sql
-- =====================================================================

-- Va después de esta: si falta, no sigue y no cambia nada.
do $$
begin
  if to_regclass('public.app_migrations') is null then
    raise exception 'Falta correr primero: 20270101_limites_y_arreglos.sql';
  end if;
end $$;

create table if not exists public.app_errors (
  id bigint generated always as identity primary key,
  day date not null,
  screen text not null,
  what text not null,
  message text not null,
  place text not null default '',
  version text not null default '',
  times int not null default 1,
  first_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  unique (day, screen, what, message, place)
);

alter table public.app_errors enable row level security;
revoke all on table public.app_errors from anon, authenticated;
grant select on table public.app_errors to authenticated;
drop policy if exists "admin_read_app_errors" on public.app_errors;
create policy "admin_read_app_errors" on public.app_errors
  for select to authenticated using (is_admin() and last_at > now() - interval '30 days');

-- ---------------------------------------------------------------------
-- Avisos: además de los pedidos, los errores van a todos los celulares.
-- ---------------------------------------------------------------------
alter table public.push_jobs drop constraint if exists push_jobs_kind_check;
alter table public.push_jobs add constraint push_jobs_kind_check check (kind in ('new_order', 'test', 'store_error'));

-- La función de 20261231, solo con el tipo nuevo.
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
       where (v_job.kind in ('new_order', 'store_error') or s.user_id = v_job.user_id)
         and is_push_endpoint(s.endpoint)
         and s.endpoint <> all (v_job.delivered)
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.claim_push_job(uuid, text) from public;
grant execute on function public.claim_push_job(uuid, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Anota un error. Cualquiera puede llamarla: la pantalla y lo que falló
-- salen de una lista fija (son lo único que se lee en el aviso) y del
-- mensaje se quitan números largos, correos y lo citado, por si trajera un dato.
-- ---------------------------------------------------------------------
create or replace function public.report_error(
  p_screen text,
  p_what text,
  p_message text,
  p_place text default '',
  p_version text default ''
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today date := (now() at time zone 'America/Bogota')::date;
  v_screens constant jsonb := '{"inicio": "Menú", "entrega": "Entrega y pago", "confirmacion": "Confirmación", "seguimiento": "Seguimiento", "panel": "Panel"}';
  v_whats constant jsonb := '{"order": "No se pudo hacer un pedido", "payment": "No cargaron los datos de pago", "menu": "No cargó el menú", "tracking": "No se pudo consultar un pedido", "coupon": "No se pudo revisar un cupón", "open": "No abrió una pantalla", "unexpected": "Error inesperado"}';
  v_message text;
  v_place text := case when p_place ~ '^[A-Za-z0-9_.-]{1,60}:\d{1,7}:\d{1,7}$' then p_place else '' end;
  v_version text := case when p_version ~ '^main-[A-Za-z0-9_-]{4,20}\.js$' then p_version else '' end;
  v_times int;
  v_tag text;
  v_job uuid;
begin
  if not v_screens ? coalesce(p_screen, '') or not v_whats ? coalesce(p_what, '') then
    return;
  end if;
  if hit_rate_limit('report_error', coalesce(request_ip(), 'sin conexión conocida'), 40, interval '1 hour') then
    return;
  end if;

  v_message := left(coalesce(p_message, ''), 1000);
  -- Estos mensajes citan entre comillas lo que se escribió.
  if v_message ~* 'json|invalid input|out of range' then
    v_message := regexp_replace(v_message, '".*$', '#');
  end if;
  v_message := regexp_replace(v_message, '[^[:space:]@]+@[^[:space:]@]+', '#', 'g');
  v_message := regexp_replace(v_message, '\d[\d .()-]{2,}\d', '#', 'g');
  v_message := left(trim(regexp_replace(v_message, '\s+', ' ', 'g')), 300);

  -- De a uno: dos a la vez podrían pasar los topes o avisar dos veces.
  perform pg_advisory_xact_lock(hashtext('report_error'));
  update app_errors
     set times = times + 1, last_at = now(), version = v_version
   where day = v_today and screen = p_screen and what = p_what and message = v_message and place = v_place
  returning times into v_times;
  if not found then
    delete from app_errors where last_at < now() - interval '30 days';
    if (select count(*) from app_errors where day = v_today) >= 200 then
      return;
    end if;
    insert into app_errors (day, screen, what, message, place, version)
    values (v_today, p_screen, p_what, v_message, v_place, v_version);
    return;
  end if;

  -- En el panel, a quien le falla ya lo ve.
  if v_times < 3 or p_screen = 'panel' then
    return;
  end if;
  v_tag := format('error-%s-%s-%s', to_char(v_today, 'YYYYMMDD'), p_screen, p_what);
  if exists (select 1 from push_jobs where kind = 'store_error' and payload->>'tag' = v_tag)
     or (select count(*) from push_jobs where kind = 'store_error' and created_at > now() - interval '1 day') >= 3 then
    return;
  end if;
  -- Un aviso al día por conexión: una sola no gasta los de todos.
  if hit_rate_limit('store_error_push', coalesce(request_ip(), 'sin conexión conocida'), 1, interval '1 day') then
    return;
  end if;
  begin
    insert into push_jobs (kind, payload)
    values ('store_error', jsonb_build_object(
      'title', 'Algo falla en la tienda',
      'body', format('%s · %s · %s veces hoy', v_whats->>p_what, v_screens->>p_screen, v_times),
      'tag', v_tag,
      'path', '/admin/configuracion?seccion=errors'))
    returning id into v_job;
    perform dispatch_push_job(v_job);
  exception when others then
    -- Sin aviso, el error queda anotado igual.
    raise warning 'report_error: %', sqlerrm;
  end;
end;
$$;

revoke all on function public.report_error(text, text, text, text, text) from public;
grant execute on function public.report_error(text, text, text, text, text) to anon, authenticated;

-- Borra cada madrugada los de hace más de 30 días, aunque no llegue ninguno nuevo.
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    -- Con el mismo nombre, cron.schedule reemplaza la tarea: no se duplica.
    execute $cron$select cron.schedule('delisana-borrar-errores', '20 8 * * *', 'delete from public.app_errors where last_at < now() - interval ''30 days''')$cron$;
  else
    raise notice 'pg_cron no está activo: los errores viejos se borran cuando llegue uno nuevo.';
  end if;
end $$;

insert into public.app_migrations (name) values ('20270107_registro_de_errores') on conflict (name) do nothing;
