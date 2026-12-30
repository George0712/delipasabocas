-- =====================================================================
-- Más municipios al revisar el domicilio de un pedido.
-- Correr después de 20261230_domicilio_por_verificar.sql.
-- Es seguro correrla más de una vez. No cambia los pedidos que ya existen
-- ni rechaza ninguno: solo marca «por verificar» en el panel.
--
-- Prueba: supabase/tests/20270105_domicilio_municipios.test.sql
-- =====================================================================
do $$
begin
  if to_regprocedure('public.shipping_cost_written(text)') is null then
    raise exception 'Falta correr primero: 20261230_domicilio_por_verificar.sql';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Mismos nombres que CITY_HINTS en shipping.service.ts. Los que también
-- son nombre de vías, barrios o colegios solo valen tras la coma.
-- ---------------------------------------------------------------------
create or replace function public.shipping_cost_written(p_address text)
returns numeric
language sql
stable
set search_path = public
as $$
  select case
      when a.t ~ '(barranquilla|bquilla|b/quilla|sabanagrande|palmar|puerto colombia|tubara)' then s.shipping_far_cost
      when a.t ~ ',.*(santo tomas|polonuevo|baranoa|ponedera|usiacuri|juan de acosta|sabanalarga|piojo|campo de la cruz|manati|luruaco|repelon)' then s.shipping_far_cost
      when a.t ~ 'soledad' then s.shipping_soledad_cost
      when a.t ~ 'galapa' then s.shipping_far_cost
    end
    from business_settings s,
         (select regexp_replace(lower(translate(coalesce(p_address, ''), 'áéíóúüÁÉÍÓÚÜ', 'aeiouuAEIOUU')), '\s+', ' ', 'g') as t) a
   where s.id = 1;
$$;

revoke all on function public.shipping_cost_written(text) from public, anon, authenticated;

insert into public.app_migrations (name) values ('20270105_domicilio_municipios') on conflict (name) do nothing;
