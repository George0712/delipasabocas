-- =====================================================================
-- DelisAna · Migración 2026-12-08
-- Fotos propias de los productos, subidas desde el panel:
--   · bucket público "product-images" en Supabase Storage (máx. 5 MB,
--     solo imágenes). El panel las comprime a WebP antes de subirlas.
--   · cualquiera puede verlas por su enlace (la tienda las muestra);
--     solo un administrador puede subir, reemplazar, listar o borrar.
-- Solo se puede repetir mientras no se haya corrido una posterior.
-- =====================================================================

-- No se repite: devolvería funciones o valores a una versión anterior.
do $$
begin
  if to_regclass('public.app_migrations') is not null then
    raise exception 'Ya se aplicaron migraciones posteriores: esta no se vuelve a correr.';
  end if;
end $$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'product-images',
  'product-images',
  true,
  5242880,
  array['image/webp', 'image/jpeg', 'image/png']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

-- Las fotos se ven por su URL pública (bucket público, sin pasar por RLS).
-- Listar el bucket por la API queda solo para el admin (lo necesita para
-- borrar o reemplazar fotos).
drop policy if exists "product_images_public_read" on storage.objects;
drop policy if exists "product_images_admin_select" on storage.objects;
create policy "product_images_admin_select" on storage.objects
  for select to authenticated
  using (bucket_id = 'product-images' and public.is_admin());

drop policy if exists "product_images_admin_insert" on storage.objects;
create policy "product_images_admin_insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'product-images' and public.is_admin());

drop policy if exists "product_images_admin_update" on storage.objects;
create policy "product_images_admin_update" on storage.objects
  for update to authenticated
  using (bucket_id = 'product-images' and public.is_admin())
  with check (bucket_id = 'product-images' and public.is_admin());

drop policy if exists "product_images_admin_delete" on storage.objects;
create policy "product_images_admin_delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'product-images' and public.is_admin());
