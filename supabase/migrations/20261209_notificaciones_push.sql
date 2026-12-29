-- =====================================================================
-- DelisAna · Migración 2026-12-09
-- Notificaciones push de pedidos nuevos, aunque el panel esté cerrado.
--
-- Cómo funciona:
--   1. Cada celular/computador del admin que activa las notificaciones
--      guarda su suscripción Web Push (admin_push_subscriptions).
--   2. Al entrar un pedido, un trigger crea UN trabajo de envío por pedido
--      (push_jobs, único por pedido: nunca se notifica dos veces) y llama
--      a la función de Netlify con pg_net (no frena la creación del pedido).
--   3. La función reclama el trabajo con su token de un solo uso, envía el
--      push firmado con las llaves VAPID y reporta las suscripciones vencidas
--      para borrarlas.
--
-- Solo se puede repetir mientras no se haya corrido una posterior.
-- Si cambias el dominio de la tienda, actualiza push_config.function_url.
-- =====================================================================

-- No se repite: devolvería funciones o valores a una versión anterior.
do $$
begin
  if to_regclass('public.app_migrations') is not null then
    raise exception 'Ya se aplicaron migraciones posteriores: esta no se vuelve a correr.';
  end if;
end $$;

create extension if not exists pg_net;

-- ---------------------------------------------------------------------
-- Configuración (una sola fila). Sin acceso desde la app.
-- ---------------------------------------------------------------------
create table if not exists public.push_config (
  id int primary key default 1 check (id = 1),
  function_url text,
  updated_at timestamptz not null default now()
);

insert into public.push_config (id, function_url)
values (1, 'https://delisana.netlify.app/.netlify/functions/push')
on conflict (id) do update set function_url = excluded.function_url, updated_at = now();

alter table public.push_config enable row level security;
revoke all on table public.push_config from anon, authenticated;

-- ---------------------------------------------------------------------
-- Suscripciones de los dispositivos del admin
-- ---------------------------------------------------------------------
create table if not exists public.admin_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

alter table public.admin_push_subscriptions enable row level security;
revoke all on table public.admin_push_subscriptions from anon, authenticated;

-- ---------------------------------------------------------------------
-- Trabajos de envío: uno por pedido (o por prueba)
-- ---------------------------------------------------------------------
create table if not exists public.push_jobs (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('new_order', 'test')),
  order_id uuid unique references public.orders (id) on delete cascade,
  user_id uuid references auth.users (id) on delete cascade,
  token text not null default encode(extensions.gen_random_bytes(24), 'hex'),
  payload jsonb not null,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  finished_at timestamptz,
  sent int,
  failed int
);

create index if not exists push_jobs_created_idx on public.push_jobs (created_at desc);

alter table public.push_jobs enable row level security;
revoke all on table public.push_jobs from anon, authenticated;

-- ---------------------------------------------------------------------
-- Funciones internas
-- ---------------------------------------------------------------------

-- Llama a la función de Netlify con el id y el token del trabajo.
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
  perform net.http_post(
    url := v_url,
    body := jsonb_build_object('action', 'send', 'job', p_job, 'token', v_token),
    headers := jsonb_build_object('Content-Type', 'application/json'),
    timeout_milliseconds := 15000
  );
end;
$$;

revoke all on function public.dispatch_push_job(uuid) from public, anon, authenticated;

-- "$45.000"
create or replace function public.push_cop(p_value numeric)
returns text
language sql
immutable
as $$
  select '$' || replace(to_char(round(coalesce(p_value, 0)), 'FM999,999,999,990'), ',', '.');
$$;

-- "sáb 12 dic"
create or replace function public.push_short_date(p_date date)
returns text
language sql
immutable
as $$
  select (array['dom','lun','mar','mié','jue','vie','sáb'])[extract(dow from p_date)::int + 1]
    || ' ' || extract(day from p_date)::int
    || ' ' || (array['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'])[extract(month from p_date)::int];
$$;

-- Trigger: cada pedido nuevo genera un único trabajo de envío.
create or replace function public.notify_new_order_push()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_job uuid;
  v_when text;
begin
  begin
    v_when := public.push_short_date(new.delivery_date)
      || coalesce(', ' || nullif(trim(new.delivery_time), ''), '');

    insert into push_jobs (kind, order_id, payload)
    values (
      'new_order',
      new.id,
      jsonb_build_object(
        'title', 'Nuevo pedido #' || new.order_number,
        'body', coalesce(nullif(trim(new.customer_name), ''), 'Cliente')
          || ' · ' || public.push_cop(new.total)
          || ' · Entrega ' || v_when,
        'tag', 'pedido-' || new.id,
        'path', '/admin/pedidos?pedido=' || new.order_number,
        'order', jsonb_build_object(
          'id', new.id,
          'orderNumber', new.order_number,
          'customerName', new.customer_name,
          'total', new.total
        )
      )
    )
    on conflict (order_id) do nothing
    returning id into v_job;

    if v_job is not null then
      perform public.dispatch_push_job(v_job);
    end if;
  exception when others then
    -- Una falla del aviso nunca debe impedir que entre el pedido.
    raise warning 'notify_new_order_push: %', sqlerrm;
  end;
  return new;
end;
$$;

revoke all on function public.notify_new_order_push() from public, anon, authenticated;

drop trigger if exists orders_new_order_push on public.orders;
create trigger orders_new_order_push
  after insert on public.orders
  for each row execute function public.notify_new_order_push();

-- ---------------------------------------------------------------------
-- RPC del panel (solo administradores)
-- ---------------------------------------------------------------------
create or replace function public.admin_save_push_subscription(
  p_endpoint text,
  p_p256dh text,
  p_auth text,
  p_user_agent text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if coalesce(p_endpoint, '') !~ '^https://' or coalesce(p_p256dh, '') = '' or coalesce(p_auth, '') = '' then
    raise exception 'invalid subscription' using errcode = '22023';
  end if;

  insert into admin_push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth, left(p_user_agent, 300))
  on conflict (endpoint) do update
    set user_id = excluded.user_id,
        p256dh = excluded.p256dh,
        auth = excluded.auth,
        user_agent = excluded.user_agent,
        last_seen_at = now();
end;
$$;

create or replace function public.admin_delete_push_subscription(p_endpoint text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  delete from admin_push_subscriptions where endpoint = p_endpoint;
end;
$$;

-- Envía una notificación de prueba a los dispositivos del admin que la pide.
create or replace function public.admin_test_push()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_job uuid;
  v_devices int;
begin
  if not public.is_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select count(*) into v_devices from admin_push_subscriptions where user_id = auth.uid();
  if v_devices = 0 then
    return 0;
  end if;

  insert into push_jobs (kind, user_id, payload)
  values (
    'test',
    auth.uid(),
    jsonb_build_object(
      'title', 'Notificaciones activas',
      'body', 'Así te avisaremos cuando entre un pedido nuevo.',
      'tag', 'prueba-' || extract(epoch from now())::bigint,
      'path', '/admin/pedidos'
    )
  )
  returning id into v_job;

  perform public.dispatch_push_job(v_job);
  return v_devices;
end;
$$;

revoke all on function public.admin_save_push_subscription(text, text, text, text) from public, anon;
revoke all on function public.admin_delete_push_subscription(text) from public, anon;
revoke all on function public.admin_test_push() from public, anon;
grant execute on function public.admin_save_push_subscription(text, text, text, text) to authenticated;
grant execute on function public.admin_delete_push_subscription(text) to authenticated;
grant execute on function public.admin_test_push() to authenticated;

-- ---------------------------------------------------------------------
-- RPC de la función de Netlify (protegidas por el token de cada trabajo)
-- ---------------------------------------------------------------------

-- Reclama el trabajo una sola vez: un reintento o una llamada duplicada no
-- vuelve a notificar. Trabajos de más de un día ya no se envían.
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
       where v_job.kind = 'new_order' or s.user_id = v_job.user_id
    ), '[]'::jsonb)
  );
end;
$$;

-- Cierra el trabajo y borra las suscripciones que el servicio de push
-- reportó como vencidas (el celular desinstaló la app o revocó el permiso).
create or replace function public.finish_push_job(
  p_job uuid,
  p_token text,
  p_sent int,
  p_failed int,
  p_dead text[]
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update push_jobs
     set finished_at = now(), sent = p_sent, failed = p_failed
   where id = p_job
     and token = p_token
     and claimed_at is not null
     and finished_at is null;

  if found and coalesce(array_length(p_dead, 1), 0) > 0 then
    delete from admin_push_subscriptions where endpoint = any (p_dead);
  end if;
end;
$$;

-- El navegador renovó la suscripción por su cuenta: se reemplaza la vieja.
-- Conocer el endpoint anterior (secreto) es la prueba de que es el dueño.
create or replace function public.push_rotate_subscription(
  p_old_endpoint text,
  p_endpoint text,
  p_p256dh text,
  p_auth text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(p_endpoint, '') !~ '^https://' or coalesce(p_p256dh, '') = '' or coalesce(p_auth, '') = '' then
    return;
  end if;
  update admin_push_subscriptions
     set endpoint = p_endpoint, p256dh = p_p256dh, auth = p_auth, last_seen_at = now()
   where endpoint = p_old_endpoint
     and not exists (select 1 from admin_push_subscriptions where endpoint = p_endpoint);
end;
$$;

revoke all on function public.claim_push_job(uuid, text) from public;
revoke all on function public.finish_push_job(uuid, text, int, int, text[]) from public;
revoke all on function public.push_rotate_subscription(text, text, text, text) from public;
grant execute on function public.claim_push_job(uuid, text) to anon, authenticated;
grant execute on function public.finish_push_job(uuid, text, int, int, text[]) to anon, authenticated;
grant execute on function public.push_rotate_subscription(text, text, text, text) to anon, authenticated;

-- Limpieza: los trabajos de más de 30 días ya no sirven.
delete from public.push_jobs where created_at < now() - interval '30 days';
