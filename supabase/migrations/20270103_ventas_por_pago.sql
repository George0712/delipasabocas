-- =====================================================================
-- Ventas del panel por el día del pago, y el total del mes pasado.
-- Correr después de 20270102_dias_cerrados.sql.
-- Es seguro correrla más de una vez. No cambia ningún pedido.
--
-- 1. Cada venta cuenta el día en que se confirmó su pago, no el día en que
--    se hizo el pedido: confirmar hoy un pedido del viernes suma hoy.
--    Si un pago viejo no tiene fecha, vale la del historial del pedido y,
--    si tampoco hay, el día del pedido.
-- 2. admin_dashboard_metrics trae además revenue_prev_month (el mes pasado)
--    y sales_by_payment (para que el panel explique qué día cuenta).
--
-- Los totales de siempre (ventas, promedio, clientes) no cambian.
--
-- Prueba: supabase/tests/20270103_ventas_por_pago.test.sql
-- =====================================================================

-- Va después de esta: si falta, no sigue y no cambia nada.
do $$
begin
  if to_regclass('public.app_migrations') is null
     or not exists (select 1 from public.app_migrations where name = '20270102_dias_cerrados') then
    raise exception 'Falta correr primero: 20270102_dias_cerrados.sql';
  end if;
end $$;

create or replace function public.admin_dashboard_metrics()
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  result json;
  v_today date := (now() at time zone 'America/Bogota')::date;
  v_month date := date_trunc('month', now() at time zone 'America/Bogota')::date;
begin
  if not is_admin() then
    raise exception 'No autorizado';
  end if;

  with sales as materialized (
    select o.id,
           o.total - o.balance_due as amount,
           o.shipping_cost - o.balance_due as shipping,
           o.customer_phone,
           (coalesce(
              (select max(p.validated_at) from payments p where p.order_id = o.id),
              (select max(h.created_at) from status_history h where h.order_id = o.id and h.status = 'payment_validated'),
              o.created_at
            ) at time zone 'America/Bogota')::date as day
      from orders o
     where order_is_sale(o.status)
  )
  select json_build_object(
    'orders_total', (select count(*) from orders),
    'pending', (select count(*) from orders where status = 'pending_payment'),
    'validated', (select count(*) from orders where status = 'payment_validated'),
    'preparing', (select count(*) from orders where status = 'preparing'),
    'on_the_way', (select count(*) from orders where status = 'on_the_way'),
    'delivered', (select count(*) from orders where status = 'delivered'),
    'cancelled', (select count(*) from orders where status = 'cancelled'),
    'active', (select count(*) from orders where status not in ('delivered', 'cancelled')),
    'sales_by_payment', true,
    'revenue', (select coalesce(sum(amount), 0) from sales),
    'revenue_month', (select coalesce(sum(amount), 0) from sales where day >= v_month),
    'revenue_prev_month', (
      select coalesce(sum(amount), 0) from sales
       where day >= (v_month - interval '1 month')::date and day < v_month
    ),
    'avg_ticket', (select coalesce(round(avg(amount)), 0) from sales),
    'shipping_total', (select coalesce(sum(shipping), 0) from sales),
    'shipping_month', (select coalesce(sum(shipping), 0) from sales where day >= v_month),
    -- Mismo celular escrito distinto ("+57 300…" y "300…") es un solo cliente.
    'customers', (select count(distinct phone_key(customer_phone)) from sales),
    'pending_revenue', (select coalesce(sum(total), 0) from orders where status = 'pending_payment'),
    'pending_orders', (select count(*) from orders where status = 'pending_payment'),
    'sales_7d', (
      select coalesce(json_agg(s order by s.day), '[]'::json) from (
        select to_char(d, 'YYYY-MM-DD') as day,
               coalesce(sum(sales.amount), 0) as total,
               count(sales.id) as count
          from generate_series((v_today - 6)::timestamp, v_today::timestamp, interval '1 day') d
          left join sales on sales.day = d::date
         group by d
      ) s
    ),
    'top_products', (
      select coalesce(json_agg(tp), '[]'::json) from (
        select coalesce(nullif(trim(p.name || ' ' || coalesce(p.description, '')), ''), 'Producto') as name,
               sum(oi.quantity) as qty
        from order_items oi
        join products p on p.id = oi.product_id
        join sales on sales.id = oi.order_id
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

insert into public.app_migrations (name) values ('20270103_ventas_por_pago') on conflict (name) do nothing;
