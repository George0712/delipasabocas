-- =====================================================================
-- El orden de los productos en la tienda lo decide quien administra.
-- Correr después de 20270103_ventas_por_pago.sql.
-- Es seguro correrla más de una vez. No cambia el orden de hoy: mientras
-- nadie ordene nada, los productos siguen saliendo por fecha de creación.
--
-- 1. products.sort_order: el lugar en la tienda. Sin lugar (un producto
--    recién creado) sale al final, por fecha.
-- 2. admin_order_products: guarda el orden de una lista de productos.
--
-- Prueba: supabase/tests/20270104_orden_productos.test.sql
-- =====================================================================

-- Va después de esta: si falta, no sigue y no cambia nada.
do $$
begin
  if to_regclass('public.app_migrations') is null
     or not exists (select 1 from public.app_migrations where name = '20270103_ventas_por_pago') then
    raise exception 'Falta correr primero: 20270103_ventas_por_pago.sql';
  end if;
end $$;

alter table public.products add column if not exists sort_order integer;

-- ---------------------------------------------------------------------
-- admin_order_products: los productos de la lista se reparten, en ese
-- orden, los lugares que ya ocupaban entre ellos. Los demás no se mueven:
-- ordenar los desayunos no toca las bandejas, y lo que otra persona haya
-- creado mientras tanto sigue al final. Lo borrado, lo desconocido y lo
-- repetido de la lista no cuenta. Todos quedan numerados, sin empates.
-- ---------------------------------------------------------------------
create or replace function public.admin_order_products(p_ids uuid[])
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_admin() then
    raise exception 'No autorizado';
  end if;

  -- Si dos personas ordenan a la vez, una espera a la otra: no se mezclan.
  perform pg_advisory_xact_lock(hashtextextended('admin_order_products', 0));

  with wanted as (
    select t.id, min(t.n) as n
    from unnest(p_ids) with ordinality as t(id, n)
    group by t.id
  ),
  current_order as (
    select p.id, w.n,
           row_number() over (order by p.sort_order nulls last, p.created_at, p.id) as place
    from products p
    left join wanted w on w.id = p.id
    where not p.deleted
  ),
  places as (
    select place, row_number() over (order by place) as k from current_order where n is not null
  ),
  listed as (
    select id, row_number() over (order by n) as k from current_order where n is not null
  ),
  new_order as (
    select listed.id, places.place from listed join places using (k)
    union all
    select id, place from current_order where n is null
  )
  update products p
     set sort_order = o.place
    from new_order o
   where o.id = p.id
     and p.sort_order is distinct from o.place;
end;
$$;

revoke all on function public.admin_order_products(uuid[]) from public, anon;
grant execute on function public.admin_order_products(uuid[]) to authenticated;

insert into public.app_migrations (name) values ('20270104_orden_productos') on conflict (name) do nothing;
