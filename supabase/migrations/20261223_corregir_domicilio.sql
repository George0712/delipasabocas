-- =====================================================================
-- Corregir la dirección y cobrar el domicilio de un pedido ya creado.
-- Correr después de 20261217_borrar_campanas.sql.
-- Solo se puede repetir mientras no se haya corrido una posterior.
--
-- Caso: el pedido entró sin domicilio (o con uno equivocado) porque la
-- dirección estaba por verificar. Desde el panel se corrige la dirección y
-- el valor del domicilio:
--   - Si aún no se ha confirmado el pago, el domicilio se suma al total.
--   - Si el pago ya estaba confirmado, la diferencia queda en balance_due:
--     positivo = falta cobrarle al cliente; negativo = hay que devolverle.
--     Se pone en 0 desde el panel cuando se recibe (o se devuelve).
--   - Con cupón de domicilio gratis, el cliente sigue sin pagarlo: cambia
--     el valor regalado (shipping_discount).
--
-- Las ventas del panel cuentan solo lo recibido: total - balance_due.
-- Prueba: supabase/tests/20261223_corregir_domicilio.test.sql
-- =====================================================================

-- No se repite: devolvería funciones o valores a una versión anterior.
do $$
begin
  if to_regclass('public.app_migrations') is not null then
    raise exception 'Ya se aplicaron migraciones posteriores: esta no se vuelve a correr.';
  end if;
end $$;

alter table public.orders add column if not exists balance_due numeric not null default 0;

-- ---------------------------------------------------------------------
-- Corrige dirección y domicilio. Devuelve false si el pedido cambió en
-- otro dispositivo (estado o total distintos a los que se veían) o si ya
-- terminó.
-- ---------------------------------------------------------------------
create or replace function public.admin_set_order_delivery(
  p_order uuid,
  p_address text,
  p_shipping numeric,
  p_label text,
  p_from order_status,
  p_total numeric
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order orders%rowtype;
  v_address text := trim(coalesce(p_address, ''));
  v_discount numeric := 0;
  v_shipping numeric;
  v_total numeric;
begin
  if not is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;
  if length(v_address) < 5 then
    raise exception 'invalid_address' using errcode = '22023', detail = 'Escribe la dirección.';
  end if;
  -- El tope evita un cero de más al escribir otro valor.
  if p_shipping is null or p_shipping < 0 or p_shipping > 100000 or p_shipping <> trunc(p_shipping) then
    raise exception 'invalid_shipping' using errcode = '22023', detail = 'Valor de domicilio inválido.';
  end if;

  select * into v_order from orders where id = p_order for update;
  if not found
     or v_order.status is distinct from p_from
     or v_order.total is distinct from p_total
     or v_order.status in ('delivered', 'cancelled') then
    return false;
  end if;

  if v_order.coupon_code is not null then
    v_discount := p_shipping;
  end if;
  v_shipping := p_shipping - v_discount;
  v_total := v_order.subtotal + v_shipping;

  update orders
     set address = v_address,
         shipping_label = coalesce(nullif(trim(p_label), ''), 'Domicilio verificado'),
         shipping_cost = v_shipping,
         shipping_discount = v_discount,
         total = v_total,
         balance_due = case
           when v_order.status = 'pending_payment' then 0
           else v_order.balance_due + v_total - v_order.total
         end,
         updated_at = now()
   where id = p_order;
  return true;
end;
$$;

revoke all on function public.admin_set_order_delivery(uuid, text, numeric, text, order_status, numeric) from public, anon;
grant execute on function public.admin_set_order_delivery(uuid, text, numeric, text, order_status, numeric) to authenticated;

-- ---------------------------------------------------------------------
-- El saldo ya se recibió (o se devolvió). p_balance es el que se veía en
-- pantalla: si cambió, devuelve false. También sirve en un pedido entregado.
-- ---------------------------------------------------------------------
create or replace function public.admin_settle_order_balance(p_order uuid, p_balance numeric)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;
  update orders
     set balance_due = 0
   where id = p_order
     and balance_due = p_balance
     and balance_due <> 0
     and status <> 'cancelled';
  return found;
end;
$$;

revoke all on function public.admin_settle_order_balance(uuid, numeric) from public, anon;
grant execute on function public.admin_settle_order_balance(uuid, numeric) to authenticated;

-- ---------------------------------------------------------------------
-- Métricas: igual que en 20261216_ventas_confirmadas.sql, pero las ventas
-- y el domicilio descuentan lo que falta por cobrar.
-- ---------------------------------------------------------------------
create or replace function public.admin_dashboard_metrics()
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  result json;
  v_today date := (now() at time zone 'America/Bogota')::date;
begin
  if not is_admin() then
    raise exception 'No autorizado';
  end if;

  select json_build_object(
    'orders_total', (select count(*) from orders),
    'pending', (select count(*) from orders where status = 'pending_payment'),
    'validated', (select count(*) from orders where status = 'payment_validated'),
    'preparing', (select count(*) from orders where status = 'preparing'),
    'on_the_way', (select count(*) from orders where status = 'on_the_way'),
    'delivered', (select count(*) from orders where status = 'delivered'),
    'cancelled', (select count(*) from orders where status = 'cancelled'),
    'active', (select count(*) from orders where status not in ('delivered', 'cancelled')),
    'revenue', (select coalesce(sum(total - balance_due), 0) from orders where order_is_sale(status)),
    'revenue_month', (
      select coalesce(sum(total - balance_due), 0) from orders
       where order_is_sale(status)
         and date_trunc('month', created_at at time zone 'America/Bogota') = date_trunc('month', v_today::timestamp)
    ),
    'avg_ticket', (select coalesce(round(avg(total - balance_due)), 0) from orders where order_is_sale(status)),
    'shipping_total', (select coalesce(sum(shipping_cost - balance_due), 0) from orders where order_is_sale(status)),
    'shipping_month', (
      select coalesce(sum(shipping_cost - balance_due), 0) from orders
       where order_is_sale(status)
         and date_trunc('month', created_at at time zone 'America/Bogota') = date_trunc('month', v_today::timestamp)
    ),
    -- Mismo celular escrito distinto ("+57 300…" y "300…") es un solo cliente.
    'customers', (select count(distinct phone_key(customer_phone)) from orders where order_is_sale(status)),
    'pending_revenue', (select coalesce(sum(total), 0) from orders where status = 'pending_payment'),
    'pending_orders', (select count(*) from orders where status = 'pending_payment'),
    'sales_7d', (
      select coalesce(json_agg(s order by s.day), '[]'::json) from (
        select to_char(d, 'YYYY-MM-DD') as day,
          coalesce((select sum(o.total - o.balance_due) from orders o
                     where (o.created_at at time zone 'America/Bogota')::date = d::date
                       and order_is_sale(o.status)), 0) as total,
          coalesce((select count(*) from orders o
                     where (o.created_at at time zone 'America/Bogota')::date = d::date
                       and order_is_sale(o.status)), 0) as count
        from generate_series((v_today - 6)::timestamp, v_today::timestamp, interval '1 day') d
      ) s
    ),
    'top_products', (
      select coalesce(json_agg(tp), '[]'::json) from (
        select coalesce(nullif(trim(p.name || ' ' || coalesce(p.description, '')), ''), 'Producto') as name,
               sum(oi.quantity) as qty
        from order_items oi
        join products p on p.id = oi.product_id
        join orders o on o.id = oi.order_id and order_is_sale(o.status)
        group by 1
        order by qty desc
        limit 5
      ) tp
    )
  ) into result;

  return result;
end;
$$;

revoke all on function public.admin_dashboard_metrics() from public, anon;
grant execute on function public.admin_dashboard_metrics() to authenticated;
