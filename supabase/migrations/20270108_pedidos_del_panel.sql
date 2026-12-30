-- =====================================================================
-- Crear un pedido desde el panel y cambiar los productos de uno que ya está.
-- Correr después de 20270103_ventas_por_pago.sql.
-- Es seguro correrla más de una vez.
--
-- 1. admin_create_order: para lo que piden por WhatsApp. Precios de hoy; el
--    día, la hora y el domicilio los decide quien atiende. Queda pendiente de
--    pago, como los de la tienda, y no manda el aviso de pedido nuevo.
-- 2. admin_set_order_items: lo que ya estaba conserva su precio y lo que se
--    agrega va al de hoy. Si el pago ya estaba confirmado, la diferencia queda
--    en balance_due, igual que al corregir el domicilio (20261223).
-- 3. orders.balance_products: qué parte de ese saldo es de productos, para que
--    las ventas no la descuenten del domicilio.
--
-- Prueba: supabase/tests/20270108_pedidos_del_panel.test.sql
-- =====================================================================

-- Va después de esa: si falta, no sigue y no cambia nada.
do $$
begin
  if to_regclass('public.app_migrations') is null
     or not exists (select 1 from public.app_migrations where name = '20270103_ventas_por_pago') then
    raise exception 'Falta correr primero: 20270103_ventas_por_pago.sql';
  end if;
end $$;

alter table public.orders add column if not exists balance_products numeric not null default 0;
alter table public.orders add column if not exists from_panel boolean not null default false;

-- Quien lo crea ya lo sabe.
drop trigger if exists orders_new_order_push on public.orders;
create trigger orders_new_order_push
  after insert on public.orders
  for each row when (not new.from_panel) execute function public.notify_new_order_push();

-- ---------------------------------------------------------------------
-- Piezas de fiesta de unas líneas: lo que se cobra por freír.
-- ---------------------------------------------------------------------
create or replace function public.panel_party_units(p_lines jsonb)
returns int
language sql
immutable
set search_path = public
as $$
  select coalesce(sum((l->>'units')::int * (l->>'quantity')::int), 0)::int
    from jsonb_array_elements(p_lines) l
   where l->>'category' = 'party';
$$;

-- ---------------------------------------------------------------------
-- Líneas de un pedido a partir de lo que manda el panel:
--   {item_id, quantity}     una que ya tenía ese pedido: su precio
--   {product_id, quantity}  una nueva: el precio de hoy
-- Devuelve null si una de las que tenía ya no está: el pedido cambió.
-- ---------------------------------------------------------------------
create or replace function public.panel_order_lines(p_order uuid, p_items jsonb)
returns jsonb
language plpgsql
stable
set search_path = public
as $$
declare
  v_item jsonb;
  v_qty int;
  v_old order_items%rowtype;
  v_product products%rowtype;
  v_lines jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 60 then
    raise exception 'invalid_order' using errcode = '22023', detail = 'El pedido no tiene productos.';
  end if;
  if (select count(*) <> count(distinct coalesce(x->>'item_id', x->>'product_id')) from jsonb_array_elements(p_items) x) then
    raise exception 'invalid_order' using errcode = '22023', detail = 'Un producto está repetido.';
  end if;
  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_qty := (v_item->>'quantity')::int;
    -- El tope evita un cero de más.
    if v_qty is null or v_qty not between 1 and 200 then
      raise exception 'invalid_order' using errcode = '22023', detail = 'Cantidad inválida.';
    end if;
    if v_item->>'item_id' is not null then
      select * into v_old from order_items where id = (v_item->>'item_id')::uuid and order_id = p_order;
      if not found then
        return null;
      end if;
      v_lines := v_lines || jsonb_build_object(
        'item_id', v_old.id,
        'quantity', v_qty,
        'unit_price', v_old.unit_price,
        'units', coalesce(v_old.units, (select product_units(p.units, p.name, p.description) from products p where p.id = v_old.product_id),
                          product_units(null, v_old.product_name, null)),
        'category', coalesce(v_old.category, (select p.category from products p where p.id = v_old.product_id),
                             case when v_old.product_name ilike 'desayuno ·%' then 'breakfast' else 'party' end)
      );
    else
      select * into v_product from products where id = (v_item->>'product_id')::uuid and not deleted;
      if not found then
        raise exception 'product_unavailable' using errcode = '22023', detail = 'Un producto ya no existe.';
      end if;
      v_lines := v_lines || jsonb_build_object(
        'product_id', v_product.id,
        'name', case when v_product.category = 'breakfast' then 'Desayuno · ' else '' end
                || v_product.name
                || coalesce(' · ' || nullif(trim(v_product.description), ''), ''),
        'quantity', v_qty,
        'unit_price', v_product.price,
        'units', product_units(v_product.units, v_product.name, v_product.description),
        'category', v_product.category
      );
    end if;
  end loop;
  return v_lines;
end;
$$;

-- Guarda las líneas nuevas y la de freír.
create or replace function public.panel_add_lines(p_order uuid, p_lines jsonb, p_fry numeric)
returns void
language sql
set search_path = public
as $$
  insert into order_items (order_id, product_id, product_name, quantity, unit_price, subtotal, units, category)
  select p_order, (l->>'product_id')::uuid, l->>'name', (l->>'quantity')::int, (l->>'unit_price')::numeric,
         (l->>'unit_price')::numeric * (l->>'quantity')::int, nullif((l->>'units')::int, 0), l->>'category'
    from jsonb_array_elements(p_lines) l
   where l->>'item_id' is null;
  insert into order_items (order_id, product_id, product_name, quantity, unit_price, subtotal, units, category)
  select p_order, null, 'Picadas fritas (' || panel_party_units(p_lines) || ' und)', 1, p_fry, p_fry, null, 'party'
   where p_fry > 0;
$$;

revoke all on function public.panel_party_units(jsonb) from public, anon, authenticated;
revoke all on function public.panel_order_lines(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.panel_add_lines(uuid, jsonb, numeric) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Crea un pedido desde el panel y devuelve su número. p_total es el que se
-- veía: si no es ese (cambió un precio), no guarda y dice cuál es.
-- ---------------------------------------------------------------------
create or replace function public.admin_create_order(
  p_order jsonb,
  p_items jsonb,
  p_payment_method text,
  p_total numeric
) returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_request uuid := (p_order->>'request_id')::uuid;
  v_today date := (now() at time zone 'America/Bogota')::date;
  v_date date;
  v_time text := p_order->>'delivery_time';
  v_shipping numeric := (p_order->>'shipping_cost')::numeric;
  v_lines jsonb;
  v_fry numeric := 0;
  v_subtotal numeric;
  v_id uuid := gen_random_uuid();
  v_number text;
begin
  if not is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;
  if v_request is null then
    raise exception 'invalid_order' using errcode = '22023', detail = 'Falta el identificador.';
  end if;
  -- El mismo intento otra vez (se perdió la respuesta): el pedido ya guardado.
  perform pg_advisory_xact_lock(hashtextextended('create_order:' || v_request, 0));
  select order_number into v_number from orders where request_id = v_request;
  if found then
    return v_number;
  end if;

  if coalesce(trim(p_order->>'customer_name'), '') = '' or length(p_order->>'customer_name') > 200
     or coalesce(p_order->>'customer_phone', '') !~ '^3\d{9}$'
     or length(trim(coalesce(p_order->>'address', ''))) not between 5 and 500
     or length(coalesce(p_order->>'notes', '')) > 2000 then
    raise exception 'invalid_order' using errcode = '22023', detail = 'Revisa el nombre, el celular y la dirección.';
  end if;
  v_date := (p_order->>'delivery_date')::date;
  if v_date is null or v_date not between v_today and v_today + 366 or coalesce(v_time, '') !~ '^([01]\d|2[0-3]):[0-5]\d$' then
    raise exception 'invalid_order' using errcode = '22023', detail = 'Revisa el día y la hora.';
  end if;
  if v_shipping is null or v_shipping not between 0 and 100000 or v_shipping <> trunc(v_shipping) then
    raise exception 'invalid_shipping' using errcode = '22023', detail = 'Valor de domicilio inválido.';
  end if;

  v_lines := panel_order_lines(null, p_items);
  if v_lines is null then
    raise exception 'invalid_order' using errcode = '22023', detail = 'Producto inválido.';
  end if;
  if (p_order->>'fried')::boolean then
    select ceil(panel_party_units(v_lines) / 100.0) * coalesce(fry_price_per_100, 0) into v_fry from business_settings where id = 1;
  end if;
  select sum((l->>'unit_price')::numeric * (l->>'quantity')::int) + v_fry into v_subtotal from jsonb_array_elements(v_lines) l;
  if v_subtotal + v_shipping is distinct from p_total then
    raise exception 'price_changed' using errcode = '22023', detail = (v_subtotal + v_shipping)::text;
  end if;

  loop
    v_number := 'DPB-' || lpad(((floor(random() * 900000) + 100000)::int)::text, 6, '0');
    exit when not exists (select 1 from orders where order_number = v_number);
  end loop;
  insert into orders (
    id, order_number, customer_name, customer_phone, address, notes, delivery_date, delivery_time,
    subtotal, shipping_cost, total, status, shipping_label, fried, request_id, from_panel
  ) values (
    v_id, v_number, trim(p_order->>'customer_name'), p_order->>'customer_phone', trim(p_order->>'address'),
    nullif(trim(p_order->>'notes'), ''), v_date, v_time, v_subtotal, v_shipping, v_subtotal + v_shipping, 'pending_payment',
    coalesce(nullif(left(trim(p_order->>'shipping_label'), 200), ''), 'Domicilio verificado'), v_fry > 0, v_request, true
  );
  -- El domicilio lo escogió quien atiende: que no salga «por verificar» (20261230).
  update orders set shipping_label = shipping_label where id = v_id;
  perform panel_add_lines(v_id, v_lines, v_fry);
  if p_payment_method is not null then
    insert into payments (order_id, method, validated) values (v_id, p_payment_method::payment_method, false);
  end if;
  return v_number;
end;
$$;

revoke all on function public.admin_create_order(jsonb, jsonb, text, numeric) from public, anon;
grant execute on function public.admin_create_order(jsonb, jsonb, text, numeric) to authenticated;

-- ---------------------------------------------------------------------
-- Cambia los productos. Devuelve false si el pedido cambió en otro
-- dispositivo desde que se abrió, o si ya terminó. p_total es el total nuevo
-- que se veía: si no es ese, no guarda y dice cuál es.
-- ---------------------------------------------------------------------
create or replace function public.admin_set_order_items(
  p_order uuid,
  p_items jsonb,
  p_fried boolean,
  p_total numeric,
  p_from order_status,
  p_from_total numeric,
  p_from_updated timestamptz
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order orders%rowtype;
  v_lines jsonb;
  v_before jsonb;
  v_fry_before numeric;
  v_fry numeric := 0;
  v_blocks int;
  v_subtotal numeric;
  v_total numeric;
  v_difference numeric;
  v_fry_line constant text := '(servicio\s*fritas|picadas?\s*fritas|^fritas\M)';
begin
  if not is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;
  select * into v_order from orders where id = p_order for update;
  if not found or v_order.status is distinct from p_from or v_order.status in ('delivered', 'cancelled') then
    return false;
  end if;
  if v_order.total is distinct from p_from_total or v_order.updated_at is distinct from p_from_updated then
    -- Ya quedó como se pidió (se guardó, pero se perdió la respuesta): repetirlo no es un error.
    return v_order.total = p_total
       and (select count(*) from order_items where order_id = p_order and not (product_id is null and product_name ~* v_fry_line)) = jsonb_array_length(p_items)
       and not exists (
         select 1 from jsonb_array_elements(p_items) x
          where not exists (
            select 1 from order_items i
             where i.order_id = p_order
               and i.quantity = (x->>'quantity')::int
               and case when x->>'item_id' is not null then i.id = (x->>'item_id')::uuid else i.product_id = (x->>'product_id')::uuid end));
  end if;
  v_lines := panel_order_lines(p_order, p_items);
  if v_lines is null then
    return false;
  end if;

  if p_fried then
    v_blocks := ceil(panel_party_units(v_lines) / 100.0);
    select v_blocks * coalesce(fry_price_per_100, 0) into v_fry from business_settings where id = 1;
    -- Si se fríe lo mismo que antes, vale lo que ya se cobró.
    select sum(subtotal) into v_fry_before from order_items
     where order_id = p_order and product_id is null and product_name ~* v_fry_line;
    if v_fry_before is not null then
      select jsonb_agg(jsonb_build_object('item_id', id, 'quantity', quantity)) into v_before from order_items
       where order_id = p_order and not (product_id is null and product_name ~* v_fry_line);
      if v_before is not null and ceil(panel_party_units(panel_order_lines(p_order, v_before)) / 100.0) = v_blocks then
        v_fry := v_fry_before;
      end if;
    end if;
  end if;

  select sum((l->>'unit_price')::numeric * (l->>'quantity')::int) + v_fry into v_subtotal from jsonb_array_elements(v_lines) l;
  v_total := v_subtotal + v_order.shipping_cost;
  if v_total is distinct from p_total then
    raise exception 'price_changed' using errcode = '22023', detail = v_total::text;
  end if;
  v_difference := case when v_order.status = 'pending_payment' then 0 else v_total - v_order.total end;

  -- Lo que no viene se quitó (también la línea de freír, que se arma de nuevo).
  delete from order_items
   where order_id = p_order
     and id not in (select (l->>'item_id')::uuid from jsonb_array_elements(v_lines) l where l->>'item_id' is not null);
  update order_items i
     set quantity = (l->>'quantity')::int, subtotal = i.unit_price * (l->>'quantity')::int
    from jsonb_array_elements(v_lines) l
   where i.id = (l->>'item_id')::uuid and i.quantity <> (l->>'quantity')::int;
  perform panel_add_lines(p_order, v_lines, v_fry);

  update orders
     set subtotal = v_subtotal,
         total = v_total,
         fried = v_fry > 0,
         balance_due = balance_due + v_difference,
         balance_products = balance_products + v_difference,
         updated_at = now()
   where id = p_order;
  return true;
end;
$$;

revoke all on function public.admin_set_order_items(uuid, jsonb, boolean, numeric, order_status, numeric, timestamptz) from public, anon;
grant execute on function public.admin_set_order_items(uuid, jsonb, boolean, numeric, order_status, numeric, timestamptz) to authenticated;

-- Al quedar sin saldo (se cobró, se devolvió o se corrigió) tampoco queda parte de productos.
create or replace function public.orders_clear_balance_products()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.balance_products := 0;
  return new;
end;
$$;

revoke all on function public.orders_clear_balance_products() from public, anon, authenticated;
drop trigger if exists orders_balance_settled on public.orders;
create trigger orders_balance_settled
  before update of balance_due on public.orders
  for each row when (new.balance_due = 0 and new.balance_products <> 0) execute function public.orders_clear_balance_products();

-- ---------------------------------------------------------------------
-- Métricas: la función de 20270103; solo cambia «shipping», que ya no
-- descuenta la parte del saldo que es de productos.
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
  v_month date := date_trunc('month', now() at time zone 'America/Bogota')::date;
begin
  if not is_admin() then
    raise exception 'No autorizado';
  end if;

  with sales as materialized (
    select o.id,
           o.total - o.balance_due as amount,
           o.shipping_cost - (o.balance_due - o.balance_products) as shipping,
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

insert into public.app_migrations (name) values ('20270108_pedidos_del_panel') on conflict (name) do nothing;
