-- =====================================================================
-- DelisAna · Limpieza para empezar en producción
--
-- BORRA DE FORMA PERMANENTE:
--   · todos los pedidos, con sus ítems, pagos e historial de estados
--   · todos los productos (también los ocultos y los eliminados)
--
-- NO TOCA:
--   · usuarios y administradores (auth.users, profiles)
--   · celulares con notificaciones activas (admin_push_subscriptions)
--   · configuración del negocio (pagos, contacto, domicilios, fritos)
--   · campañas (ver el bloque opcional al final)
--   · cupones: se conservan, pero su contador de usos vuelve a 0
--
-- Cómo usarlo:
--   1. Supabase → SQL Editor → pega todo el script → Run.
--   2. Revisa el resultado final: todo debe quedar en 0.
--   No tiene vuelta atrás. Si quieres respaldo, antes exporta las tablas
--   desde Table Editor → (tabla) → Export to CSV.
--
-- Después de correrlo NO vuelvas a correr schema.sql ni la migración
-- 20261205_categorias_fritas_campanas.sql: crean productos de ejemplo.
-- =====================================================================

begin;

-- Pedidos (con ítems, pagos e historial) y productos en una sola
-- instrucción: Postgres exige vaciar juntas las tablas que se referencian.
-- "cascade" vacía también los avisos push ya enviados de esos pedidos
-- (push_jobs); las suscripciones de tus celulares se conservan.
truncate table
  public.status_history,
  public.payments,
  public.order_items,
  public.orders,
  public.products
cascade;

-- Los cupones siguen, pero sin los usos de los pedidos de prueba.
do $$
begin
  if to_regclass('public.coupons') is not null then
    update public.coupons set used_count = 0 where used_count <> 0;
  end if;
  -- Intentos de las pruebas (límites por IP y cupones ya validados).
  if to_regclass('public.rate_limit_hits') is not null then
    delete from public.rate_limit_hits;
  end if;
end;
$$;

commit;

-- ---------------------------------------------------------------------
-- Opcional: borrar también las campañas (fechas especiales).
-- Quita los dos guiones del inicio de la línea siguiente si lo quieres.
-- ---------------------------------------------------------------------
-- delete from public.campaigns;

-- ---------------------------------------------------------------------
-- Verificación: todo debe quedar en 0 (campañas solo si la vaciaste).
-- ---------------------------------------------------------------------
select 'pedidos' as tabla, count(*) as filas from public.orders
union all select 'items de pedidos', count(*) from public.order_items
union all select 'pagos', count(*) from public.payments
union all select 'historial de estados', count(*) from public.status_history
union all select 'productos', count(*) from public.products
union all select 'campañas', count(*) from public.campaigns;
