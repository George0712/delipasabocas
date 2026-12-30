-- =====================================================================
-- Barrios y municipios con su propia tarifa de domicilio, desde el panel.
-- Correr después de 20270108_pedidos_del_panel.sql.
-- Es seguro correrla más de una vez: no borra las zonas que ya tengas.
--
-- 1. business_settings guarda las zonas: nombre, municipio donde queda
--    (vacío si la zona es el municipio mismo) y valor. Empieza sin ninguna:
--    hasta que añadas una, todo se cobra como hoy.
-- 2. create_order acepta también esas tarifas. No rechaza ningún pedido por
--    el nombre del barrio: si lo cobrado no cuadra con la dirección, el
--    pedido entra marcado «por verificar» en el panel, como hasta ahora.
--    Los pedidos que ya existen no cambian.
--
-- Prueba: supabase/tests/20270109_zonas_de_domicilio.test.sql
-- =====================================================================
do $$
begin
  if not exists (select 1 from public.app_migrations where name = '20270108_pedidos_del_panel') then
    raise exception 'Falta correr primero: 20270108_pedidos_del_panel.sql';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Cómo se compara un nombre: sin tildes, signos ni artículos.
-- Igual que zoneKey en src/app/shared/utils/delivery-zones.ts.
-- ---------------------------------------------------------------------
create or replace function public.shipping_zone_key(p_text text)
returns text
language sql
immutable
set search_path = public
as $$
  select btrim(regexp_replace(
    ' ' || regexp_replace(
      lower(translate(coalesce(p_text, ''), 'áéíóúüñÁÉÍÓÚÜÑ', 'aeiouunAEIOUUN')), '[^a-z0-9]+', ' ', 'g') || ' ',
    '( (el|la|los|las|de|del))+(?= )', '', 'g'));
$$;

-- Lo que puede haber en la columna: lo que ofrece el panel.
create or replace function public.shipping_zones_valid(p_zones jsonb)
returns boolean
language plpgsql
immutable
set search_path = public
as $$
declare
  z jsonb;
begin
  if p_zones is null or jsonb_typeof(p_zones) <> 'array' or jsonb_array_length(p_zones) > 60 then
    return false;
  end if;
  for z in select * from jsonb_array_elements(p_zones)
  loop
    if jsonb_typeof(z) <> 'object'
       or jsonb_typeof(z->'name') is distinct from 'string'
       or jsonb_typeof(z->'town') is distinct from 'string'
       or jsonb_typeof(z->'cost') is distinct from 'number' then
      return false;
    end if;
    if length(z->>'name') > 60 or length(z->>'town') > 60 or length(shipping_zone_key(z->>'name')) < 3
       or (z->>'cost')::numeric not between 0 and 100000 or (z->>'cost')::numeric % 1 <> 0 then
      return false;
    end if;
  end loop;
  return true;
end;
$$;

alter table public.business_settings
  add column if not exists shipping_zones jsonb not null default '[]'::jsonb;
alter table public.business_settings
  drop constraint if exists business_settings_shipping_zones;
alter table public.business_settings
  add constraint business_settings_shipping_zones check (public.shipping_zones_valid(shipping_zones));

-- ---------------------------------------------------------------------
-- ¿La dirección dice que queda en ese barrio o municipio? El nombre va al
-- comienzo, tras la coma o tras el número de la casa: «Villa del Carmen» y
-- «tienda El Carmen» no son El Carmen. Igual que namesZone en
-- delivery-zones.ts (una prueba revisa que las dos reglas sean la misma).
-- ---------------------------------------------------------------------
create or replace function public.shipping_names_zone(p_address text, p_name text, p_town text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select exists (
    select 1
      from unnest(string_to_array(coalesce(p_address, ''), ',')) part,
           lateral (select string_to_array(' ' || shipping_zone_key(part) || ' ', ' ' || shipping_zone_key(p_name) || ' ') as bits) b,
           lateral generate_series(1, array_length(b.bits, 1) - 1) i,
           lateral (select b.bits[i] || ' ' as before, ' ' || b.bits[i + 1] as after) s
     where (btrim(s.before) = '' or s.before ~ ' (?:[^ ]*[0-9][^ ]*|[b-df-np-xz]|barrio|barr|sector|urbanizacion|urb|conjunto|vereda|municipio) $')
       and (btrim(s.after) = ''
            or s.after ~ '^ (?:[^ ]*[0-9][^ ]*|[a-z]|casa|cs|apto|apartamento|torre|bloque|manzana|mz|lote|local|piso|etapa|sector|segunda|primera|frente|cerca|diagonal|detras|junto|por|en|con|entre|esquina|atlantico|colombia) '
            or (shipping_zone_key(p_town) <> '' and starts_with(s.after, ' ' || shipping_zone_key(p_town) || ' ')))
  );
$$;

-- ---------------------------------------------------------------------
-- Municipio que nombra la dirección (el más lejano si nombra varios); null
-- si ninguno. Mismos nombres que CITY_HINTS en shipping.service.ts: los que
-- también son nombre de vías, barrios o colegios solo valen tras la coma.
-- ---------------------------------------------------------------------
create or replace function public.shipping_town_written(p_address text)
returns text
language sql
immutable
set search_path = public
as $$
  select t.town
    from (select regexp_replace(lower(translate(coalesce(p_address, ''), 'áéíóúüÁÉÍÓÚÜ', 'aeiouuAEIOUU')), '\s+', ' ', 'g') as text) a,
         (values
           ('Malambo', 'malambo', 0),
           ('Galapa', 'galapa', 12),
           ('Soledad', 'soledad', 16),
           ('Palmar de Varela', 'palmar', 18),
           ('Sabanagrande', 'sabanagrande', 22),
           ('Santo Tomás', ',.*santo tomas(?! de aquino)', 24),
           ('Polonuevo', ',.*polonuevo', 25),
           ('Baranoa', ',.*baranoa', 26),
           ('Barranquilla', '(barranquilla|bquilla|b/quilla)', 28),
           ('Ponedera', ',.*ponedera', 30),
           ('Puerto Colombia', 'puerto colombia', 32),
           ('Tubará', 'tubara', 35),
           ('Usiacurí', ',.*usiacuri', 35),
           ('Juan de Acosta', ',.*juan de acosta', 45),
           ('Sabanalarga', ',.*sabanalarga', 45),
           ('Piojó', ',.*piojo', 55),
           ('Campo de la Cruz', ',.*campo de la cruz', 60),
           ('Manatí', ',.*manati', 65),
           ('Luruaco', ',.*luruaco', 70),
           ('Repelón', ',.*repelon', 75)
         ) t(town, pattern, km)
   where a.text ~ t.pattern
   order by t.km desc
   limit 1;
$$;

-- ---------------------------------------------------------------------
-- Tarifa que dice la dirección: la de la zona que nombra o la de su
-- municipio; null si es Malambo o no nombra ninguno. Igual que zoneFor y
-- townQuote en la tienda.
-- ---------------------------------------------------------------------
create or replace function public.shipping_cost_written(p_address text)
returns numeric
language plpgsql
stable
set search_path = public
as $$
declare
  s business_settings%rowtype;
  v_town text := shipping_town_written(p_address);
  v_cost numeric;
begin
  select * into s from business_settings where id = 1;
  if not found then
    return null;
  end if;

  -- Un municipio que solo está en las zonas del negocio.
  if v_town is null then
    select z->>'name' into v_town
      from jsonb_array_elements(s.shipping_zones) z
     where z->>'town' = '' and shipping_names_zone(p_address, z->>'name', '')
     order by length(shipping_zone_key(z->>'name')) desc, (z->>'cost')::numeric desc
     limit 1;
  end if;

  -- El barrio manda sobre el municipio.
  select (z->>'cost')::numeric into v_cost
    from jsonb_array_elements(s.shipping_zones) z
   where (z->>'town' <> ''
          and shipping_zone_key(z->>'town') = shipping_zone_key(coalesce(v_town, 'Malambo'))
          and shipping_names_zone(p_address, z->>'name', z->>'town'))
      or (z->>'town' = '' and shipping_zone_key(z->>'name') = shipping_zone_key(v_town))
   order by (z->>'town' <> '') desc, length(shipping_zone_key(z->>'name')) desc, (z->>'cost')::numeric desc
   limit 1;
  if found then
    return v_cost;
  end if;

  return case
    when v_town is null or v_town = 'Malambo' then null
    when v_town = 'Soledad' then s.shipping_soledad_cost
    else s.shipping_far_cost
  end;
end;
$$;

-- ---------------------------------------------------------------------
-- Domicilio de un pedido de la tienda: como en 20261215, y además acepta la
-- tarifa de una zona, también dentro del centro.
-- ---------------------------------------------------------------------
create or replace function public.shipping_cost_check(
  p_lat double precision,
  p_lng double precision,
  p_client numeric
) returns numeric
language plpgsql
stable
set search_path = public
as $$
declare
  s business_settings%rowtype;
  v_lat1 double precision;
  v_lat2 double precision;
  v_dlat double precision;
  v_dlng double precision;
  v_a double precision;
  v_km double precision;
begin
  select * into s from business_settings where id = 1;
  if not found then
    return p_client;
  end if;

  -- Si la dirección no nombra esa zona, el pedido queda por verificar.
  if exists (select 1 from jsonb_array_elements(s.shipping_zones) z where (z->>'cost')::numeric = p_client) then
    return p_client;
  end if;

  if p_lat between 10.2 and 11.15 and p_lng between -75.35 and -74.55 then
    v_lat1 := s.shipping_origin_lat::float8 * pi() / 180;
    v_lat2 := p_lat * pi() / 180;
    v_dlat := (p_lat - s.shipping_origin_lat::float8) * pi() / 180;
    v_dlng := (p_lng - s.shipping_origin_lng::float8) * pi() / 180;
    v_a := sin(v_dlat / 2) ^ 2 + cos(v_lat1) * cos(v_lat2) * sin(v_dlng / 2) ^ 2;
    v_km := 6371 * 2 * atan2(sqrt(v_a), sqrt(1 - v_a));
    if v_km <= s.shipping_free_radius_km::float8 then
      return greatest(0, coalesce(s.shipping_local_cost, 0));
    end if;
  end if;

  if p_client in (s.shipping_malambo_cost, s.shipping_soledad_cost, s.shipping_far_cost) then
    return p_client;
  end if;
  return s.shipping_malambo_cost;
end;
$$;

-- ---------------------------------------------------------------------
-- «Por verificar»: como en 20261230, y también si se cobró menos que la
-- tarifa de Malambo con el valor de una zona que la dirección no nombra.
-- ---------------------------------------------------------------------
create or replace function public.orders_mark_shipping_review()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_charged numeric;
  v_written numeric;
begin
  if tg_op = 'UPDATE' then
    -- Alguien del negocio ya revisó la entrega.
    new.shipping_review := false;
    return new;
  end if;
  v_charged := coalesce(new.shipping_cost, 0) + coalesce(new.shipping_discount, 0);
  v_written := shipping_cost_written(new.address);
  new.shipping_review :=
    coalesce(new.shipping_label, '') ~* '(confirmar|no se pudo)'
    or coalesce(v_charged < v_written, false)
    or (v_written is null and exists (
          select 1 from business_settings s, jsonb_array_elements(s.shipping_zones) z
           where s.id = 1
             and (z->>'cost')::numeric = v_charged
             and v_charged < s.shipping_malambo_cost
             and v_charged <> s.shipping_local_cost));
  return new;
end;
$$;

revoke all on function public.shipping_names_zone(text, text, text) from public, anon, authenticated;
revoke all on function public.shipping_town_written(text) from public, anon, authenticated;
revoke all on function public.shipping_cost_written(text) from public, anon, authenticated;
revoke all on function public.shipping_cost_check(double precision, double precision, numeric) from public, anon, authenticated;
revoke all on function public.orders_mark_shipping_review() from public, anon, authenticated;

insert into public.app_migrations (name) values ('20270109_zonas_de_domicilio') on conflict (name) do nothing;
