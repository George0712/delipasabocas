// Barrios y municipios con su propia tarifa: la regla (la misma de la base), la cotización y el panel.
import { openScreen, answerWith, asked, Base, comeBack, Row, settle } from './panel-falso';
import { Injector, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { EMPTY } from 'rxjs';

import { DeliveryZone } from '../src/app/core/models/shipping.model';
import { AddressSearchService } from '../src/app/core/services/address-search.service';
import { AdminOrdersStore } from '../src/app/core/services/admin-orders.store';
import { AdminPushService } from '../src/app/core/services/admin-push.service';
import { AdminThemeService } from '../src/app/core/services/admin-theme.service';
import { AuthService } from '../src/app/core/services/auth.service';
import { BusinessSettingsService } from '../src/app/core/services/business-settings.service';
import { ShippingService } from '../src/app/core/services/shipping.service';
import { Settings } from '../src/app/features/admin/settings/settings';
import { checkZone } from '../src/app/features/admin/settings/zone-sheet';
import { mergeZones, ZONE_AFTER, ZONE_BEFORE } from '../src/app/shared/utils/delivery-zones';

const migration = readFileSync('supabase/migrations/20270109_zonas_de_domicilio.sql', 'utf8');
const sqlTest = readFileSync('supabase/tests/20270109_zonas_de_domicilio.test.sql', 'utf8');

const local = { lat: 10.852982, lng: -74.78122 };
const far = { lat: 10.9, lng: -74.9 };
const data = readFileSync('public/direcciones.json', 'utf8');

/** La cotización de la tienda con estas zonas y un mapa que ubica todo en `point`. */
function shop(zones: DeliveryZone[], point: { lat: number; lng: number } | null = null) {
  globalThis.fetch = (async (url: string) =>
    new Response(url === '/direcciones.json' ? data : JSON.stringify(point ? [{ lat: `${point.lat}`, lon: `${point.lng}`, display_name: 'x' }] : []))) as typeof fetch;
  const shippingConfig = () => ({ origin: local, freeRadiusKm: 2.5, localCost: 0, malamboCost: 4000, soledadCost: 8000, farCost: 12_000 });
  return Injector.create({
    providers: [
      { provide: BusinessSettingsService, useValue: { shippingConfig, zones: () => zones } },
      { provide: AddressSearchService, useClass: AddressSearchService, deps: [] },
      { provide: ShippingService, useClass: ShippingService, deps: [] },
    ],
  }).get(ShippingService);
}

const zone = (name: string, town: string, cost: number): DeliveryZone => ({ name, town, cost });

test('la tienda y la base leen igual cada dirección', async () => {
  const zones = JSON.parse(/shipping_zones = '(\[\s+\{[^']+\])'/.exec(sqlTest)![1]) as DeliveryZone[];
  const cases = [.../-- casos\n([\s\S]+?)-- fin/.exec(sqlTest.replaceAll('\r', ''))![1].matchAll(/\('(.*)', (null|\d+)\)/g)];
  assert.ok(cases.length > 35, `${cases.length} casos`);
  const service = shop(zones, null);
  for (const [, address, expected] of cases) {
    const quote = await service.estimate(address);
    // Donde la base no dice nada, la tienda cobra la tarifa de Malambo, el centro o «por confirmar».
    const got = quote.cost === 4000 || quote.zone === 'malambo' || quote.zone === 'unknown' ? 'null' : String(quote.cost);
    assert.equal(got, expected, `${address}: ${quote.label} ${quote.cost}`);
  }
});

test('la base usa los mismos textos para reconocer un nombre', () => {
  for (const rule of [ZONE_BEFORE, ZONE_AFTER]) {
    assert.ok(migration.includes(`'${rule}'`), rule);
  }
});

test('la zona manda también dentro del centro, y conserva el punto', async () => {
  const service = shop([zone('El Concorde', 'Malambo', 3000), zone('Mesolandia', 'Malambo', 0)], local);
  const own = await service.estimate('Calle 10 #5-20, El Concorde, Malambo');
  assert.deepEqual([own.cost, own.zone, own.label], [3000, 'own', 'Domicilio a El Concorde']);
  assert.ok(own.point && own.distanceKm! < 2.5, 'queda en el centro');
  assert.equal((await service.estimate('Calle 10 #5-20, Mesolandia')).label, 'Gratis en Mesolandia');
  // Las demás del centro siguen igual.
  assert.deepEqual((await service.estimate('Calle 10 #5-20, Centro, Malambo')).cost, 0);
});

test('una sugerencia elegida usa la zona de su barrio y su municipio', () => {
  const service = shop([zone('San José', 'Soledad', 9000), zone('Rebolo', 'Barranquilla', 15_000)]);
  const at = (city: string, address: string) => {
    const { cost, label } = service.estimateAt(far, city, address);
    return [cost, label];
  };
  assert.deepEqual(at('Soledad', 'Calle 3 # 4-5, San José, Soledad'), [9000, 'Domicilio a San José, Soledad']);
  assert.deepEqual(at('Malambo', 'Calle 3 # 4-5, San José, Malambo'), [4000, 'Domicilio en Malambo']);
  assert.deepEqual(at('Barranquilla', 'Calle 3 # 4-5, Rebolo, Barranquilla'), [15_000, 'Domicilio a Rebolo, Barranquilla']);
});

test('si la tarifa de la zona cambia mientras el cliente pide, se vuelve a cotizar con la nueva', async () => {
  const zones = [zone('El Concorde', 'Malambo', 3000)];
  const service = shop(zones, local);
  const address = 'Calle 10 #5-20, El Concorde, Malambo';
  const { point, town } = await service.estimate(address);
  zones[0] = { ...zones[0], cost: 3500 };
  assert.equal(service.requote(point, town, address).cost, 3500);
  zones.pop();
  assert.equal(service.requote(point, town, address).cost, 0, 'ya sin zona, la del centro');
});

test('qué le falta a una zona para poder guardarla', () => {
  const check = (kind: 'barrio' | 'municipio', name: string, cost: number | null = 3000, others: DeliveryZone[] = []) =>
    checkZone({ kind, name, town: 'Malambo', cost }, others);
  assert.deepEqual(check('barrio', '  Barrio El  Concorde '), zone('El Concorde', 'Malambo', 3000));
  assert.deepEqual(check('municipio', 'palmar'), zone('Palmar de Varela', '', 3000));
  assert.deepEqual(check('municipio', 'Suan', 0), zone('Suan', '', 0));
  assert.match(String(check('barrio', 'Galapa')), /Galapa es un municipio/);
  assert.match(String(check('municipio', 'soledad')), /Soledad ya tiene su tarifa/);
  assert.match(String(check('barrio', 'El')), /nombre completo del barrio/);
  assert.match(String(check('barrio', 'El Concorde, Malambo')), /sin comas/);
  assert.match(String(check('barrio', 'El Concorde', null)), /pon 0/);
  assert.match(String(check('barrio', 'El Concorde', 100_001)), /100\.000/);
  assert.match(String(check('barrio', 'concorde', 1, [zone('El Concorde', 'Malambo', 3000)])), /ya está en la lista/);
  // El mismo nombre en otro municipio es otra zona.
  assert.equal(typeof check('barrio', 'San José', 1, [zone('San José', 'Soledad', 3000)]), 'object');
});

test('al guardar se conservan las zonas que se tocaron desde otro celular', () => {
  const [a, b, c, d] = ['A uno', 'B dos', 'C tres', 'D cuatro'].map((name) => zone(name, 'Malambo', 1000));
  // Aquí: cambié A, quité B y añadí C. Allá: cambiaron B… que ya no está, y añadieron D.
  assert.deepEqual(mergeZones([a, b, d], [a, b], [{ ...a, cost: 2000 }, c]), [{ ...a, cost: 2000 }, c, d]);
  // La que quitaron allá y yo no toqué no vuelve; la que yo cambié sí.
  assert.deepEqual(mergeZones([], [a, b], [a, { ...b, cost: 5 }]), [{ ...b, cost: 5 }]);
});

const settingsRow = (extra: Row = {}): Row => ({
  id: 1, nequi: '3001112222', bancolombia_account: '1', bancolombia_holder: 'x', whatsapp_number: '573001112222',
  shipping_origin_lat: 10, shipping_origin_lng: -74, shipping_origin_label: 'Local', shipping_free_radius_km: 2.5,
  shipping_local_cost: 0, shipping_malambo_cost: 4000, shipping_soledad_cost: 8000, shipping_far_cost: 12000,
  fry_price_per_100: 5000, closed_dates: [], updated_at: '', ...extra,
});

async function openSettings(row: Row) {
  const base = new Base({ business_settings: [row] });
  const open = () => openScreen(base, Settings, [
    { provide: Router, useValue: { events: EMPTY, getCurrentNavigation: () => null } },
    { provide: ActivatedRoute, useValue: { queryParamMap: EMPTY, snapshot: { queryParamMap: new Map() } } },
    { provide: AuthService, useValue: {} },
    { provide: AdminPushService, useValue: {} },
    { provide: AdminThemeService, useValue: { choice: signal('auto') } },
    { provide: AdminOrdersStore, useValue: { orders: signal([]) } },
  ]);
  return { base, saved: base.tables['business_settings'][0], open, screen: await open() };
}

test('en Ajustes se añade, se cambia y se quita una zona, y solo se escribe esa columna', async () => {
  const { base, saved, screen } = await openSettings(settingsRow({ shipping_zones: [] }));
  screen.putZone(zone('El Concorde', 'Malambo', 3000), null);
  assert.equal(screen.form.dirty, true);
  answerWith('Guardar');
  await screen.save();
  assert.deepEqual(saved['shipping_zones'], [zone('El Concorde', 'Malambo', 3000)]);
  assert.deepEqual(base.writes, [['shipping_zones', 'updated_at']]);
  assert.equal(screen.form.dirty, false);

  screen.putZone(zone('Concorde Real', 'Malambo', 3500), screen.zones()[0]);
  answerWith('Guardar');
  await screen.save();
  assert.deepEqual(saved['shipping_zones'], [zone('Concorde Real', 'Malambo', 3500)]);

  screen.removeZone(screen.zones()[0]);
  answerWith('Guardar');
  await screen.save();
  assert.deepEqual(saved['shipping_zones'], []);
});

test('dos celulares añaden zonas a la vez y quedan las dos', async () => {
  const { saved, open, screen } = await openSettings(settingsRow({ shipping_zones: [] }));
  const other = await open();
  screen.putZone(zone('El Concorde', 'Malambo', 3000), null);
  other.putZone(zone('Suan', '', 25_000), null);
  answerWith('Guardar');
  await screen.save();
  comeBack();
  await settle();
  assert.equal(other.zones().length, 2, 'al volver a la app se ve la del otro, sin perder la propia');
  answerWith('Guardar');
  await other.save();
  assert.deepEqual((saved['shipping_zones'] as DeliveryZone[]).map((z) => z.name), ['El Concorde', 'Suan']);
  assert.equal(asked.length, 1);
});

test('con una base sin la actualización, Ajustes guarda lo demás y no manda zonas', async () => {
  const { base, screen } = await openSettings(settingsRow());
  assert.deepEqual(screen.zones(), []);
  assert.equal((screen as unknown as { canSetZones(): boolean }).canSetZones(), false);
  screen.form.get('frying.pricePer100')?.markAsDirty();
  screen.form.get('frying.pricePer100')?.setValue(6000);
  answerWith('Guardar');
  await screen.save();
  assert.deepEqual(base.writes, [['fry_price_per_100', 'updated_at']]);
});
