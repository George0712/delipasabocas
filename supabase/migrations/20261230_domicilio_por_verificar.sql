-- =====================================================================
-- Marca los pedidos cuyo domicilio hay que verificar.
-- Correr después de 20261229_pedidos_sin_duplicar.sql.
-- Es seguro correrla más de una vez.
--
-- La tienda ubica la dirección en el mapa y cotiza el domicilio; a veces el
-- mapa se equivoca. Al entrar un pedido, la base compara lo cobrado con el
-- municipio que dice la dirección y, si no cuadra o la zona quedó por
-- confirmar, lo deja marcado para revisarlo en el panel. No rechaza nada.
-- Al guardar la dirección o el domicilio desde el panel se quita la marca.
--
-- No cambia create_order ni los pedidos que ya existen.
-- Prueba: supabase/tests/20261230_domicilio_por_verificar.test.sql
-- =====================================================================
alter table public.orders add column if not exists shipping_review boolean not null default false;

-- ---------------------------------------------------------------------
-- Tarifa del municipio que nombra la dirección; null si no nombra ninguno
-- fuera de Malambo. Mismos nombres que CITY_HINTS en shipping.service.ts:
-- si nombra varios, manda el más lejano.
-- ---------------------------------------------------------------------
create or replace function public.shipping_cost_written(p_address text)
returns numeric
language sql
stable
set search_path = public
as $$
  select case
      when a.t ~ '(barranquilla|bquilla|b/quilla|sabanagrande|palmar|puerto colombia|tubara)' then s.shipping_far_cost
      when a.t ~ 'soledad' then s.shipping_soledad_cost
      when a.t ~ 'galapa' then s.shipping_far_cost
    end
    from business_settings s,
         (select regexp_replace(translate(lower(coalesce(p_address, '')), 'áéíóúü', 'aeiouu'), '\s+', ' ', 'g') as t) a
   where s.id = 1;
$$;

revoke all on function public.shipping_cost_written(text) from public, anon, authenticated;

create or replace function public.orders_mark_shipping_review()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' then
    -- Alguien del negocio ya revisó la entrega.
    new.shipping_review := false;
    return new;
  end if;
  new.shipping_review :=
    coalesce(new.shipping_label, '') ~* '(confirmar|no se pudo)'
    or coalesce(
         coalesce(new.shipping_cost, 0) + coalesce(new.shipping_discount, 0) < shipping_cost_written(new.address),
         false);
  return new;
end;
$$;

revoke all on function public.orders_mark_shipping_review() from public, anon, authenticated;

drop trigger if exists orders_shipping_review_insert on public.orders;
create trigger orders_shipping_review_insert
  before insert on public.orders
  for each row execute function public.orders_mark_shipping_review();

drop trigger if exists orders_shipping_review_update on public.orders;
create trigger orders_shipping_review_update
  before update of address, shipping_cost, shipping_discount, shipping_label on public.orders
  for each row execute function public.orders_mark_shipping_review();
