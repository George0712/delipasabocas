-- =====================================================================
-- Prueba de 20270104_orden_productos.sql
-- Correr en el SQL Editor DESPUÉS de la migración. No deja datos: todo
-- ocurre dentro de una transacción que se deshace al final.
-- Si todo está bien, termina con «Pruebas de orden de productos: OK».
-- =====================================================================
begin;

-- Actúa como un administrador existente (solo en esta transacción).
select set_config('request.jwt.claims', json_build_object('sub', id, 'role', 'authenticated')::text, true),
       set_config('request.jwt.claim.sub', id::text, true)
  from public.profiles where role = 'admin' limit 1;

-- Los productos de la prueba, por su letra, como los muestra la tienda.
create or replace function pg_temp.orden() returns text language sql as $$
  select string_agg(right(name, 1), '' order by sort_order nulls last, created_at, id)
  from public.products where name like 'TEST-ORDEN-%' and not deleted;
$$;
create or replace function pg_temp.p(p_letters text) returns uuid[] language sql as $$
  select array_agg((select id from public.products where name = 'TEST-ORDEN-' || l) order by n)
  from unnest(string_to_array(p_letters, null)) with ordinality as t(l, n);
$$;

do $$
declare
  v_others text;
  v_count int;
begin
  assert public.is_admin(), 'la prueba necesita un perfil administrador';

  -- Nadie ha ordenado estos: salen por fecha.
  insert into public.products (name, price, created_at)
  select 'TEST-ORDEN-' || l, 1000, now() + n * interval '1 minute'
  from unnest(string_to_array('ABCDE', null)) with ordinality as t(l, n);
  assert pg_temp.orden() = 'ABCDE', 'sin orden propio, por fecha';
  select string_agg(id::text, ',' order by sort_order nulls last, created_at, id) into v_others
    from public.products where name not like 'TEST-ORDEN-%' and not deleted;

  perform public.admin_order_products(pg_temp.p('CABED'));
  assert pg_temp.orden() = 'CABED', 'el orden elegido';

  -- Solo una parte: los demás se quedan donde estaban.
  perform public.admin_order_products(pg_temp.p('DC'));
  assert pg_temp.orden() = 'DABEC', 'los de la lista cambian de lugar entre ellos';
  assert v_others is not distinct from (
    select string_agg(id::text, ',' order by sort_order nulls last, created_at, id)
    from public.products where name not like 'TEST-ORDEN-%' and not deleted), 'los demás productos no se mueven';

  -- Mientras tanto otra persona creó F y borró B; la lista trae un repetido,
  -- uno que no existe y un vacío.
  insert into public.products (name, price, created_at) values ('TEST-ORDEN-F', 1000, now() - interval '9 years');
  assert pg_temp.orden() = 'DABECF', 'lo nuevo sale al final, aunque su fecha sea vieja';
  assert public.product_soft_delete((pg_temp.p('B'))[1]), 'borrar';
  perform public.admin_order_products(pg_temp.p('ABAEDC') || gen_random_uuid() || null::uuid);
  assert pg_temp.orden() = 'AEDCF', 'nada se pierde ni se repite';

  select count(*) - count(distinct sort_order) into v_count from public.products where not deleted;
  assert v_count = 0, 'cada producto con su lugar, sin empates';

  -- Una lista vacía no cambia nada, y repetir la misma tampoco.
  perform public.admin_order_products(array[]::uuid[]);
  perform public.admin_order_products(null);
  perform public.admin_order_products(pg_temp.p('AEDCF'));
  assert pg_temp.orden() = 'AEDCF', 'igual';

  -- Solo quien administra.
  assert not has_function_privilege('anon', 'public.admin_order_products(uuid[])', 'execute'), 'la tienda no puede llamarla';
  perform set_config('request.jwt.claims', '{}', true), set_config('request.jwt.claim.sub', '', true);
  begin
    perform public.admin_order_products(pg_temp.p('FA'));
    assert false, 'debía rechazar';
  exception when raise_exception then null;
  end;
  assert pg_temp.orden() = 'AEDCF', 'y no cambió nada';

  raise notice 'Pruebas de orden de productos: OK';
end $$;

rollback;
