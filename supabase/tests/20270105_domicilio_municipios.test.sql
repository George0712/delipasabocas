-- =====================================================================
-- Prueba de 20270105_domicilio_municipios.sql
-- Correr en el SQL Editor DESPUÉS de la migración. No deja datos.
-- Si todo está bien, termina con «Pruebas de municipios: OK».
-- =====================================================================
begin;

do $$
declare
  c record;
begin
  update public.business_settings
     set shipping_malambo_cost = 4000, shipping_soledad_cost = 8000, shipping_far_cost = 12000
   where id = 1;

  for c in
    select * from (values
      ('Calle 10 #9-39, Sabanalarga', 12000),
      ('Calle 10 #9-39, Centro, USIACURÍ', 12000),
      ('Calle 10 #5-20, Santo Tomás', 12000),
      ('Calle 10 #5-20, Baranoa', 12000),
      ('Calle 1, Juan de Acosta, Atlántico', 12000),
      -- Vías y colegios con ese nombre.
      ('Vía Sabanalarga #9-39, Malambo', null),
      ('Colegio Santo Tomas', null),
      -- Como antes.
      ('Cra 20 #30-10, Soledad', 8000),
      ('Calle 84 #50-20, Barranquilla', 12000),
      ('Calle 10 #9-39, Centro, Malambo', null)
    ) t(address, expected)
  loop
    assert public.shipping_cost_written(c.address) is not distinct from c.expected::numeric,
      format('%s: %s en vez de %s', c.address, public.shipping_cost_written(c.address), c.expected);
  end loop;

  assert not has_function_privilege('anon', 'public.shipping_cost_written(text)', 'execute'), 'función interna';
  raise notice 'Pruebas de municipios: OK';
end $$;

select 'Pruebas de municipios: OK' as resultado;

rollback;
