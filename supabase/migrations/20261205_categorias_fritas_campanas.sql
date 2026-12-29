-- =====================================================================
-- DeliPasabocas · Migración 2026-12-05
--   1. Categorías de producto: desayunos (congeladas, tamaño grande) y
--      fiestas (congeladas o fritas) + unidades por producto.
--   2. Parámetros editables por el admin: valor del domicilio en la zona
--      local y valor de las picadas fritas por cada 100 unidades.
--   3. Campañas para fechas especiales con combos propios y banner.
-- Solo se puede repetir mientras no se haya corrido una posterior.
-- =====================================================================

-- No se repite: devolvería funciones o valores a una versión anterior.
do $$
begin
  if to_regclass('public.app_migrations') is not null then
    raise exception 'Ya se aplicaron migraciones posteriores: esta no se vuelve a correr.';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 1. products: categoría, unidades y campaña
-- ---------------------------------------------------------------------
alter table public.products
  add column if not exists category text not null default 'party';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'products_category_check'
  ) then
    alter table public.products
      add constraint products_category_check check (category in ('breakfast', 'party'));
  end if;
end $$;

alter table public.products add column if not exists units integer;

-- Unidades a partir del nombre ("Bandeja 25", "Combo 100") o de la
-- descripción ("25 empanadas + 25 deditos" → 50).
update public.products p
set units = coalesce(
  (substring(p.name from '\d+'))::int,
  (select sum(m[1]::int) from regexp_matches(coalesce(p.description, ''), '(\d+)', 'g') as m),
  0
)
where p.units is null;

-- ---------------------------------------------------------------------
-- 2. business_settings: domicilio local y fritas
-- ---------------------------------------------------------------------
alter table public.business_settings
  add column if not exists shipping_local_cost numeric not null default 0;
alter table public.business_settings
  add column if not exists fry_price_per_100 numeric not null default 20000;
alter table public.business_settings
  add column if not exists fry_min_units integer not null default 100;

-- ---------------------------------------------------------------------
-- 3. campaigns: fechas especiales
-- ---------------------------------------------------------------------
create table if not exists public.campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  headline text not null,
  message text,
  emoji text default '🎁',
  theme text not null default 'wine',
  starts_on date not null,
  ends_on date not null,
  active boolean not null default true,
  created_at timestamptz default now(),
  constraint campaigns_dates_check check (ends_on >= starts_on)
);

alter table public.products
  add column if not exists campaign_id uuid references public.campaigns (id) on delete set null;

create index if not exists products_campaign_id_idx on public.products (campaign_id);

alter table public.campaigns enable row level security;

drop policy if exists "public_read_campaigns" on public.campaigns;
create policy "public_read_campaigns" on public.campaigns
  for select to anon, authenticated using (true);

drop policy if exists "admin_full_campaigns" on public.campaigns;
create policy "admin_full_campaigns" on public.campaigns
  for all to authenticated using (is_admin()) with check (is_admin());

-- ---------------------------------------------------------------------
-- 4. Picadas de desayuno iniciales (OCULTAS: revisa precios y
--    actívalas desde el panel → Productos → Mostrar).
-- ---------------------------------------------------------------------
insert into public.products (name, description, price, available, kind, category, units, tray_count)
select * from (values
  ('Empanadas de desayuno', 'Tamaño grande · congeladas, listas para freír', 24000::numeric, false, 'tray'::product_kind, 'breakfast', 12, 1),
  ('Deditos de desayuno', 'Queso costeño · tamaño grande, congelados', 30000::numeric, false, 'tray'::product_kind, 'breakfast', 12, 1),
  ('Mixta de desayuno', '6 empanadas + 6 deditos grandes, congelados', 27000::numeric, false, 'tray'::product_kind, 'breakfast', 12, 1)
) as v(name, description, price, available, kind, category, units, tray_count)
where not exists (select 1 from public.products where category = 'breakfast');
