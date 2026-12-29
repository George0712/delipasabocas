-- =====================================================================
-- Seguimiento de pedidos: solo el estado, el recorrido y la entrega.
-- Correr después de 20261223_corregir_domicilio.sql.
-- Solo se puede repetir mientras no se haya corrido una posterior.
--
-- El número de un pedido es corto y cualquiera puede consultarlo, así que
-- esta función no devuelve nada del cliente ni de lo que pidió: ni nombre,
-- dirección, celular, notas, productos o valores. No agregar esos campos
-- aquí, ni siquiera detrás de un dato corto como los últimos dígitos del
-- celular: por la API se pueden probar todos.
-- =====================================================================

-- No se repite: devolvería funciones o valores a una versión anterior.
do $$
begin
  if to_regclass('public.app_migrations') is not null then
    raise exception 'Ya se aplicaron migraciones posteriores: esta no se vuelve a correr.';
  end if;
end $$;
create or replace function public.get_order_status(p_order_number text)
returns json
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select json_build_object(
    'order_number', o.order_number,
    'status', o.status,
    'delivery_date', o.delivery_date,
    'delivery_time', o.delivery_time,
    'created_at', o.created_at,
    'history', coalesce((
      select json_agg(
        json_build_object('status', sh.status, 'created_at', sh.created_at)
        order by sh.created_at
      )
      from status_history sh where sh.order_id = o.id
    ), '[]'::json)
  )
  from orders o
  where o.order_number = upper(trim(p_order_number));
$$;

revoke all on function public.get_order_status(text) from public;
grant execute on function public.get_order_status(text) to anon, authenticated;
