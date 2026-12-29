-- =====================================================================
-- Ventas del panel: solo pedidos con pago confirmado, por día de Colombia.
-- Correr después de 20261215_domicilio_tarifas_fijas.sql.
-- Solo se puede repetir mientras no se haya corrido una posterior.
--
-- Antes, admin_dashboard_metrics sumaba como venta todo pedido no
-- cancelado: un pedido recién creado (pendiente de pago) ya contaba en
-- "Ventas del mes", "Ventas totales", ticket promedio, gráfica de 7 días y
-- productos más vendidos, aunque nunca se pagara. Además agrupaba por día
-- y mes en UTC: un pedido de las 8 p. m. caía en el día siguiente.
--
-- Ahora:
--   - Venta = pedido con pago validado o más adelante (validado, en
--     preparación, en camino o entregado).
--   - Días y meses en hora de Colombia (America/Bogota).
--   - Nuevos campos pending_revenue / pending_orders: lo que está por
--     confirmar, para verlo aparte sin mezclarlo con las ventas.
--   - Nuevos campos shipping_month / shipping_total: cuánto de las ventas
--     es domicilio (las ventas siguen siendo el total cobrado).
--   - Clientes: solo quienes compraron, contando un celular una vez
--     aunque se haya escrito distinto (phone_key, de 20261212).
--   - Mismas claves de antes: el panel actual sigue funcionando.
-- =====================================================================

-- No se repite: devolvería funciones o valores a una versión anterior.
do $$
begin
  if to_regclass('public.app_migrations') is not null then
    raise exception 'Ya se aplicaron migraciones posteriores: esta no se vuelve a correr.';
  end if;
end $$;

create or replace function public.order_is_sale(p_status order_status)
returns boolean
language sql
immutable
as $$
  select p_status in ('payment_validated', 'preparing', 'on_the_way', 'delivered');
$$;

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
    'revenue', (select coalesce(sum(total), 0) from orders where order_is_sale(status)),
    'revenue_month', (
      select coalesce(sum(total), 0) from orders
       where order_is_sale(status)
         and date_trunc('month', created_at at time zone 'America/Bogota') = date_trunc('month', v_today::timestamp)
    ),
    'avg_ticket', (select coalesce(round(avg(total)), 0) from orders where order_is_sale(status)),
    'shipping_total', (select coalesce(sum(shipping_cost), 0) from orders where order_is_sale(status)),
    'shipping_month', (
      select coalesce(sum(shipping_cost), 0) from orders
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
          coalesce((select sum(o.total) from orders o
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
