-- =====================================================================
-- Endurece pedidos y avisos push (revisión del 6 de diciembre de 2026).
-- Solo se puede repetir mientras no se haya corrido una posterior.
--
-- 1. Los pedidos solo entran por create_order. Quedaban permisos de
--    inserción directa para anon (schema.sql) con los que se podía crear un
--    pedido saltándose la fecha mínima, el cupón y los demás controles.
--    create_order es SECURITY DEFINER: no necesita esos permisos.
-- 2. is_admin() fija su search_path (lo usan todas las políticas).
-- 3. Los avisos de pedidos nuevos solo llegan a dispositivos de usuarios que
--    siguen siendo administradores.
-- 4. Una suscripción renovada solo puede apuntar a un servicio de push
--    conocido (Google, Mozilla, Apple, Microsoft).
-- 5. Cancelar un pedido devuelve el uso de su cupón de domicilio gratis.
-- =====================================================================

-- No se repite: devolvería funciones o valores a una versión anterior.
do $$
begin
  if to_regclass('public.app_migrations') is not null then
    raise exception 'Ya se aplicaron migraciones posteriores: esta no se vuelve a correr.';
  end if;
end $$;

-- 1. Sin inserción directa de anon -----------------------------------
drop policy if exists "public_insert_orders" on public.orders;
drop policy if exists "public_insert_order_items" on public.order_items;
drop policy if exists "public_insert_payments" on public.payments;
revoke insert on table public.orders, public.order_items, public.payments from anon;

-- 2. is_admin con search_path fijo -----------------------------------
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from profiles
    where id = auth.uid() and role = 'admin'
  );
$$;

-- 3 y 4. Servicios de push permitidos --------------------------------
create or replace function public.is_push_endpoint(p_endpoint text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select coalesce(p_endpoint, '') ~* (
    '^https://('
    || 'fcm\.googleapis\.com|android\.googleapis\.com'
    || '|([a-z0-9-]+\.)*push\.services\.mozilla\.com'
    || '|([a-z0-9-]+\.)*push\.apple\.com'
    || '|([a-z0-9-]+\.)*notify\.windows\.com'
    || ')/'
  );
$$;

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
    ), '[]'::jsonb)
  );
end;
$$;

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
  if not is_push_endpoint(p_endpoint) or coalesce(p_p256dh, '') = '' or coalesce(p_auth, '') = '' then
    return;
  end if;
  update admin_push_subscriptions
     set endpoint = p_endpoint, p256dh = p_p256dh, auth = p_auth, last_seen_at = now()
   where endpoint = p_old_endpoint
     and not exists (select 1 from admin_push_subscriptions where endpoint = p_endpoint);
end;
$$;

revoke all on function public.claim_push_job(uuid, text) from public;
revoke all on function public.push_rotate_subscription(text, text, text, text) from public;
grant execute on function public.claim_push_job(uuid, text) to anon, authenticated;
grant execute on function public.push_rotate_subscription(text, text, text, text) to anon, authenticated;

-- 5. Un pedido cancelado devuelve el uso de su cupón -----------------
-- (cancelar es definitivo en el panel, así que no hay que volver a sumarlo).
create or replace function public.release_coupon_on_cancel()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'cancelled'
     and old.status is distinct from 'cancelled'
     and new.coupon_code is not null
     and coalesce(new.shipping_discount, 0) > 0 then
    update coupons
       set used_count = greatest(used_count - 1, 0)
     where code = new.coupon_code;
  end if;
  return new;
end;
$$;

revoke all on function public.release_coupon_on_cancel() from public, anon, authenticated;

drop trigger if exists orders_release_coupon on public.orders;
create trigger orders_release_coupon
  after update of status on public.orders
  for each row execute function public.release_coupon_on_cancel();
