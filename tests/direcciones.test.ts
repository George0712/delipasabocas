import '@angular/compiler';
import { Injector, runInInjectionContext } from '@angular/core';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock, test } from 'node:test';

import { AddressSearchService } from '../src/app/core/services/address-search.service';
import { BusinessSettingsService } from '../src/app/core/services/business-settings.service';
import { DeliveryZone } from '../src/app/core/models/shipping.model';
import { ShippingService } from '../src/app/core/services/shipping.service';
import {
  AddressData,
  addressFromSuggestion,
  buildAddressIndex,
  matchesPlace,
  namesOtherTownBarrio,
  namesPlaceOutside,
  namesVereda,
  onlyNamesPlace,
  pointInIndex,
  searchAddresses,
  streetName,
} from '../src/app/shared/utils/address-index';

const data = JSON.parse(readFileSync('public/direcciones.json', 'utf8')) as AddressData;
const index = buildAddressIndex(data);
const local = { lat: 10.8593, lng: -74.7736 };
const search = (text: string) => searchAddresses(index, text, local);
const labels = (text: string) => search(text).map((s) => `${s.title}, ${s.subtitle}`);

test('la lista trae las vías y los barrios de la zona de entrega', () => {
  assert.deepEqual(data.municipios.slice(0, 3), ['Malambo', 'Soledad', 'Barranquilla']);
  assert.ok(index.length > 10_000, `${index.length} entradas`);
  assert.ok(index.every((e) => e.lat > 10.6 && e.lat < 11.2 && e.lng > -75.1 && e.lng < -74.6));
});

test('una calle: Malambo primero, sin acaparar la lista', () => {
  const found = search('cll 10 #9-39');
  assert.equal(found.length, 6);
  assert.ok(found.every((s) => s.title === 'Calle 10' && s.kind === 'street'));
  assert.equal(found[0].city, 'Malambo');
  assert.ok(found.some((s) => s.city !== 'Malambo'));
});

test('el barrio o el municipio después de la coma mandan', () => {
  assert.deepEqual(labels('Calle 10, Caracolí'), ['Calle 10, Caracolí, Malambo']);
  assert.ok(search('Carrera 20, Soledad').every((s) => s.city === 'Soledad'));
  assert.deepEqual(search('Calle 10, barrio que no existe'), []);
});

test('«Calle 13 A» y «calle 13a» son la misma vía; escribir a medias sugiere', () => {
  assert.deepEqual(labels('Calle 13 A'), labels('cll 13a'));
  assert.ok(search('Calle 1').every((s) => s.title.startsWith('Calle 1')));
  assert.deepEqual(search('ca'), []);
});

test('barrios y sitios por nombre, con o sin tildes', () => {
  assert.equal(labels('caracoli')[0], 'Caracolí, Malambo');
  assert.equal(labels('barrio el concorde')[0], 'El Concorde, Malambo');
  assert.ok(search('hospital santa maria').some((s) => s.city === 'Malambo'));
});

test('el municipio a medio escribir o sin coma también ubica', () => {
  assert.ok(search('Calle 10, sole').some((s) => s.city === 'Soledad'));
  assert.ok(search('Calle 10, mala').length > 0);
  for (const text of ['calle 10 soledad', 'calle10, soledad', 'Calle 10 numero 9-39, Soledad', 'calle 10 con carrera 9, soledad']) {
    const found = search(text);
    assert.ok(found.length > 0 && found[0].title === 'Calle 10' && found.every((s) => s.city === 'Soledad'), text);
  }
  assert.equal(labels('concorde malambo')[0], 'El Concorde, Malambo');
  assert.ok(search('Carrera 46, Barranquilla').some((s) => s.title === 'Avenida Carrera 46'));
});

test('punto de un barrio o de una vía dentro de él, solo en ese municipio', () => {
  const caracoli = pointInIndex(index, { words: ['caracoli'], town: 'malambo' }, local);
  const street = pointInIndex(index, { words: ['caracoli'], street: streetName('Cll 10 #24-32, Caracolí'), town: 'malambo' }, local);
  assert.ok(caracoli && street);
  assert.ok(Math.hypot(caracoli.lat - street.lat, caracoli.lng - street.lng) < 0.03);
  assert.equal(pointInIndex(index, { words: ['caracoli'], town: 'barranquilla' }, local), null);
});

// Los tramos de una misma calle caen dentro y fuera de la zona gratis: sin
// ubicar la dirección, el domicilio queda por confirmar y nunca sale gratis.
test('sin mapa, una dirección sin barrio no se cobra como zona gratis', async () => {
  const quote = await quoteWith(() => []);
  for (const address of ['Calle 5 #30-10', 'Calle 10 #24-32', 'Calle 13A #40-10', 'Calle 10 #5-20, Santo Tomás']) {
    const result = await quote(address);
    assert.ok(result.cost > 0 && result.point === null, `${address}: ${result.cost} ${result.label}`);
  }
  assert.equal((await quote('Calle 10 #24-32, Caracolí')).label, 'Domicilio en Malambo');
});

test('otro municipio se cobra solo si está escrito; si no, queda por confirmar', async () => {
  // El mapa solo la encuentra al buscarla en todo el Atlántico.
  const only = (display_name: string, lat: number, lon: number) => (q: string) =>
    /Malambo|Soledad,|Barranquilla,/.test(q) ? [] : [{ lat: `${lat}`, lon: `${lon}`, display_name }];
  const cost = async (address: string, answer: (q: string) => unknown[]) => (await (await quoteWith(answer))(address)).cost;
  const soledad = only('Calle 45, Ciudad Bolívar, Soledad, Atlántico', 10.9, -74.8);
  const barranquilla = only('Calle 10, Rebolo, Barranquilla, Atlántico', 10.97, -74.78);
  assert.equal(await cost('Calle 45 #5-20, Ciudad Bolívar, Soledad', soledad), 10_000);
  assert.equal(await cost('Calle 10 #5-20, Rebolo, Barranquilla', barranquilla), 15_000);
  for (const address of ['Calle 45 #5-20, Ciudad Bolívar', 'Calle 10 #5-20, Rebolo', 'calle 10 9 39', 'calle 10 9 39 rebolo', 'Calle 1 #2-3, I.E. Santo Tomás de Aquino']) {
    const quote = await (await quoteWith(barranquilla))(address);
    assert.deepEqual([quote.cost, quote.label, quote.point], [5000, 'Zona por confirmar', null], address);
  }
  assert.equal(await cost('Calle 10 #5-20, Baranoa', only('Calle 10, Baranoa, Atlántico', 10.795, -74.916)), 15_000);
});

test('un municipio que no está en la lista de direcciones no se busca en Malambo', async () => {
  // «Calle 10» también existe en Malambo, dentro de la zona gratis.
  const quote = await quoteWith((q) => (/Malambo/.test(q) ? [{ lat: `${local.lat}`, lon: `${local.lng}`, display_name: 'Calle 10, Malambo' }] : []));
  for (const town of ['Sabanalarga', 'Usiacurí', 'Juan de Acosta', 'Ponedera', 'Repelón']) {
    assert.equal((await quote(`Calle 10 #9-39, ${town}`)).cost, 15_000, town);
    assert.equal((await quote(`Calle 10 #9-39, Centro, ${town}`)).cost, 15_000, `Centro, ${town}`);
  }
  // Como nombre de vía no manda.
  assert.equal((await quote('Vía Sabanalarga #9-39, Malambo')).cost, 0);
});

/** Las vías numeradas de Malambo se cruzan junto al local, en la zona gratis; el centro también cae allí. */
const downtown = (q: string) => {
  const hit = { lat: `${local.lat}`, lon: `${local.lng}`, display_name: q };
  if (/^centro, Malambo,/.test(q)) {
    return [hit];
  }
  return /^(Calle|Carrera) \d+\w?, Malambo,/.test(q)
    ? [{ ...hit, geojson: { type: 'LineString', coordinates: [[local.lng, local.lat], [local.lng + 0.001, local.lat]] } }]
    : [];
};

test('sin «#» o sin la coma del barrio, la dirección se entiende igual', async () => {
  const quote = await quoteWith(downtown);
  for (const address of [
    'calle 10 9 39', 'cra 14 9-20', 'calle 10 9 39 centro', 'calle 10a 9b 39 centro malambo', 'calle 10 bis 9 39', 'cra 14 9-20 apto 2 centro',
    'Calle 10 9-39, Centro', 'calle 10 9 39, centro, apto 2', 'calle 10 9 39 villa rosa',
  ]) {
    assert.equal((await quote(address)).cost, 0, address);
  }
  // Sin cruce en el mapa, el barrio sin coma ubica como con ella.
  const noMap = await quoteWith((q) => (/^centro, Malambo,/.test(q) ? downtown(q) : []));
  assert.equal((await noMap('Carrera 14 #9-20 Centro')).cost, 0);
  assert.equal((await noMap('Carrera 14 #9-20 villa rosa')).cost, 0);
  assert.equal((await noMap('Calle 10 #24-32 Caracolí')).label, 'Domicilio en Malambo');
});

test('una lectura sin «#» que no cuadra con lo escrito no sale gratis', async () => {
  const quote = await quoteWith(downtown);
  // Caracolí queda fuera de la zona gratis; Rebolo no es de Malambo; lo demás no se entiende.
  for (const address of ['calle 10 9 39 caracoli', 'calle 10 9 39 rebolo', 'calle 10 9 39, rebolo', 'calle 10 9 39 barrio atlantico', 'calle 10 9 39, conjunto 4', 'calle 10 9 39, la fe', 'calle 10 9 39 frente al centro de salud', '10 9 39']) {
    const result = await quote(address);
    assert.deepEqual([result.cost, result.label], [5000, 'Zona por confirmar'], address);
  }
  assert.equal((await quote('calle 10 9 39 soledad')).cost, 10_000);
  assert.equal((await quote('calle 10 9 39 baranoa')).cost, 15_000);
  assert.equal((await quote('Calle 10 #9-39 Puerto Colombia')).cost, 15_000);
  assert.equal((await quote('Calle 10 #9-39 centro baranoa')).cost, 15_000);
});

test('un barrio de otro municipio no sale gratis porque el cruce exista en Malambo', async () => {
  const quote = await quoteWith(downtown);
  for (const address of ['Calle 10 #5-20, Rebolo', 'Calle 10 #5-20 rebolo', 'Cra 14 #9-20, barrio Ciudad Bolívar, apto 2', 'Calle 10 #5-20, Hipódromo']) {
    const result = await quote(address);
    assert.deepEqual([result.cost, result.label, result.point], [5000, 'Zona por confirmar', null], address);
  }
  // Si dice Malambo, manda. Los nombres que se repiten o que no sabemos no cambian.
  for (const address of ['Calle 10 #5-20, Rebolo, Malambo', 'Calle 10 #5-20, Centro', 'Calle 10 #5-20, El Carmen', 'Calle 10 #5-20, Villa Rosa', 'Calle 10 #5-20, Bellavista', 'Calle 10 #5-20, San José']) {
    assert.equal((await quote(address)).cost, 0, address);
  }
  assert.equal((await quote('Calle 10 #5-20, Rebolo, Barranquilla')).cost, 15_000);
  // Nada de Malambo en la lista (barrios, vías ni sitios) cae en esos nombres.
  assert.deepEqual(index.filter((e) => e.city === 'Malambo' && namesOtherTownBarrio(`${e.title}, ${e.zone}`)).map((e) => e.title), []);
  assert.ok(index.some((e) => e.city === 'Soledad' && namesOtherTownBarrio(e.title)));
});

test('un barrio de otro municipio no cuenta si solo es una referencia', async () => {
  const quote = await quoteWith(downtown);
  for (const address of [
    'Calle 10 # 9-39 diagonal a la tienda La Chinita', 'Calle 7 # 12-33 al lado de Riomar pescaderia', 'cll 4 # 3-2 no me quejo', 'Calle 10 #9-39, frente a Riomar',
    'Calle 10 #9-39, a dos cuadras de la panadería Rebolo', 'Calle 10 #9-39 cerca de La Chinita',
  ]) {
    assert.equal(namesOtherTownBarrio(address), false, address);
  }
  assert.equal((await quote('Calle 10 # 9-39 diagonal a la tienda La Chinita')).cost, 0);
  // Donde va el barrio, o si no está claro, cuenta.
  for (const address of [
    'Calle 10 #5-20 Rebolo', 'Calle 10 #5-20 local 3 Rebolo', 'Calle 10 #5-20 esquina Rebolo', 'Calle 10 #5-20 frente al parque, La Chinita', 'Calle 10 No. 5-20 Rebolo',
    'Calle 10 #5-20 Rebolo, frente a la tienda Rebolo', 'Calle 10 #5-20 Rebolo frente a la tienda Rebolo', 'Calle 10 #5-20 frente al parque de Rebolo', 'Calle 10 #5-20 tienda azul en Rebolo',
    'Calle 10 #5-20 frente al parque barrio Rebolo', 'Calle 10 #5-20 casa azul Riomar', 'Cra 14 #9-20 barrio la chinita, casa 2', 'Rebolo, Calle 10 #5-20',
  ]) {
    assert.equal(namesOtherTownBarrio(address), true, address);
  }
});

test('ninguna sugerencia que no sea un barrio, una vereda o un municipio pide más datos', () => {
  const plain = (text: string) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/^(el|la|los|las) /, '');
  const zones = new Set(data.zonas.map(([zone, town]) => `${plain(zone)}|${data.municipios[town]}`));
  const wrong: string[] = [];
  let blocked = 0;
  for (const { title, zone, city, kind } of index) {
    const street = kind === 'street';
    const { value } = addressFromSuggestion({ id: '', title, subtitle: [zone, city].filter(Boolean).join(', '), city, lat: 0, lng: 0, kind }, street ? 'Calle 1 #2-3' : '');
    if (!onlyNamesPlace(index, value)) {
      continue;
    }
    blocked++;
    // En Malambo, los lugares sin zona son sus barrios y veredas.
    if (street || zone || (city !== 'Malambo' && !zones.has(`${plain(title)}|${city}`))) {
      wrong.push(value);
    }
  }
  assert.deepEqual(wrong, []);
  assert.ok(blocked > 0);
  for (const text of [
    'Colegio Marymount, Puerto Colombia', 'Caribe Plaza, Barranquilla', 'C.C. Muelle 1888, Puerto Colombia', 'Club Lagunamar, Baranoa',
    'Conjunto Residencial Coralina, Barranquilla', 'Hospital de Tubará, Tubará',
  ]) {
    assert.equal(onlyNamesPlace(index, text), false, text);
  }
});

test('fuera de Malambo, un barrio o un edificio solo se avisa; el municipio solo no alcanza', () => {
  for (const text of ['Rebolo, Barranquilla', 'Aquanova, Puerto Colombia', 'centro soledad', 'Villa Katanga, Soledad, Atlántico']) {
    assert.deepEqual([onlyNamesPlace(index, text), namesPlaceOutside(text)], [true, true], text);
  }
  for (const text of ['Soledad', 'barranquilla, atlántico', 'Puerto Colombia', 'El Concorde, Malambo', 'Malambo']) {
    assert.deepEqual([onlyNamesPlace(index, text), namesPlaceOutside(text)], [true, false], text);
  }
});

test('en una vereda basta una referencia', () => {
  for (const text of ['Vereda La Bonga, Malambo', 'La Bonga, Malambo', 'vereda tamarindo']) {
    assert.deepEqual([onlyNamesPlace(index, text), namesVereda(index, text)], [true, true], text);
  }
  for (const text of ['Vereda La Bonga, Malambo, frente a la escuela', 'Vereda La Bonga finca San José, Malambo', 'Vereda La Bonga km 2']) {
    assert.equal(onlyNamesPlace(index, text), false, text);
  }
  assert.equal(namesVereda(index, 'El Carmen, Malambo'), false);
  assert.equal(namesVereda(index, 'El Concorde, Malambo'), false);
});

test('solo el municipio, el barrio o la vía no alcanza para salir gratis', async () => {
  // El mapa ubica cualquier cosa junto al local.
  const quote = await quoteWith((q) => [{ lat: `${local.lat}`, lon: `${local.lng}`, display_name: q }]);
  for (const address of ['Malambo', 'Villa Rosa, Malambo', 'barrio centro malambo', 'Calle 10', 'calle 10 malambo']) {
    assert.equal((await quote(address)).cost, 5000, address);
  }
  assert.equal((await quote('Rebolo, Barranquilla')).cost, 15_000);
});

test('se pide algo más que el barrio, sin exigir calle y número', () => {
  for (const text of ['Malambo', 'malambo, atlantico', 'El Carmen, Malambo', 'Barrio El Concorde', 'centro malambo', 'Villa Rica', 'Rebolo, Barranquilla']) {
    assert.equal(onlyNamesPlace(index, text), true, text);
  }
  for (const text of [
    '', 'Calle 10 #9-39', 'calle 10 9 39 centro', 'Mz 3 casa 4 Ciudadela Real del Caribe', 'Manzana B lote 8, Villa Esperanza', 'Lote 4, Vereda Tamarindo',
    'Finca La Esperanza, vía Caracolí', 'Km 3 vía Caracolí', 'Hospital Santa María Magdalena', 'Olímpica, Villa Rosa', 'El Concorde, Malambo mz 3 casa 4',
  ]) {
    assert.equal(onlyNamesPlace(index, text), false, text);
  }
  assert.equal(onlyNamesPlace([], 'Malambo'), true, 'sin la lista, el municipio se reconoce igual');
});

/** Cotiza con la lista real y un mapa simulado. */
async function quoteWith(answer: (query: string) => unknown[], zones: DeliveryZone[] = []) {
  const shippingConfig = () =>
    ({ origin: local, freeRadiusKm: 2.5, localCost: 0, malamboCost: 5000, soledadCost: 10_000, farCost: 15_000 });
  globalThis.fetch = (async (url: string) =>
    Response.json(url === '/direcciones.json' ? data : answer(new URL(url).searchParams.get('q') ?? ''))) as typeof fetch;
  const injector = Injector.create({
    providers: [
      { provide: BusinessSettingsService, useValue: { shippingConfig, zones: () => zones } },
      { provide: AddressSearchService, useClass: AddressSearchService, deps: [] },
      { provide: ShippingService, useClass: ShippingService, deps: [] },
    ],
  });
  const service = runInInjectionContext(injector, () => injector.get(ShippingService));
  return (address: string) => service.estimate(address);
}

test('al elegir una calle se conserva el número escrito', () => {
  const [street] = search('Calle 10 #24-32, Caracolí');
  assert.equal(addressFromSuggestion(street, 'Calle 10 #24-32').value, 'Calle 10 # 24-32, Caracolí, Malambo');
  assert.equal(addressFromSuggestion(street, 'calle 10 24-32').value, 'Calle 10 # 24-32, Caracolí, Malambo');
  assert.equal(addressFromSuggestion(street, 'calle 10 24 32').value, 'Calle 10 # 24-32, Caracolí, Malambo');
});

test('con el mapa lento o colgado hay valor en 5 segundos, y lo que llegue después no lo cambia', async () => {
  const quote = await quoteWith(() => []);
  const real = globalThis.fetch;
  /** Cada consulta al mapa tarda esto; la lista de la tienda llega enseguida. */
  let delay = Infinity;
  const pending = new Set<string>();
  globalThis.fetch = ((url: string, init?: RequestInit) =>
    url === '/direcciones.json'
      ? real(url)
      : new Promise((resolve, reject) => {
          pending.add(url);
          const done = () => pending.delete(url);
          const cancel = () => (done(), reject(new Error('cancelada')));
          if (init?.signal?.aborted) {
            cancel();
          }
          init?.signal?.addEventListener('abort', cancel);
          if (delay < Infinity) {
            // Un punto al lado del local: si contara, saldría gratis.
            const hit = { lat: `${local.lat}`, lon: `${local.lng}`, display_name: 'Malambo, Atlántico' };
            setTimeout(() => (done(), resolve(Response.json([hit]))), delay);
          }
        })) as typeof fetch;
  await quote('Calle 10, Caracolí');
  mock.timers.enable({ apis: ['setTimeout'] });
  const settle = async () => {
    for (let i = 0; i < 5; i++) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  const after = async (address: string, ms: number) => {
    const got: string[] = [];
    void quote(address).then((q) => got.push(`${q.label} ${q.cost}`));
    for (let t = 0; t < ms; t += 500) {
      await settle();
      mock.timers.tick(500);
    }
    await settle();
    return got;
  };
  try {
    // Ni el cruce ni la dirección responden: por confirmar, con la tarifa de Malambo.
    assert.deepEqual(await after('Calle 10 #9-39', 5000), ['Zona por confirmar 5000']);
    assert.deepEqual(await after('Calle 10 #9-39, Malambo', 5000), ['Zona por confirmar 5000']);
    assert.equal(pending.size, 0, 'no quedan consultas abiertas');
    // Con el municipio o el barrio escritos no hace falta el mapa.
    assert.deepEqual(await after('Calle 10 #9-39, Soledad', 5000), ['Domicilio a Soledad 10000']);
    assert.deepEqual(await after('Calle 10 #24-32, Caracolí', 5000), ['Domicilio en Malambo 5000']);
    // Responde, pero cada consulta tarda 3 s: la segunda ya no alcanza y no cambia el valor.
    delay = 3000;
    assert.deepEqual(await after('Calle 10 #9-39', 12_000), ['Zona por confirmar 5000']);
  } finally {
    mock.timers.reset();
  }
});

test('si la lista de barrios no llega, el domicilio tampoco espera más de 5 segundos', async () => {
  const quote = await quoteWith(() => []);
  const real = globalThis.fetch;
  globalThis.fetch = ((url: string, init?: RequestInit) =>
    url === '/direcciones.json' ? new Promise(() => undefined) : real(url, init)) as typeof fetch;
  mock.timers.enable({ apis: ['setTimeout'] });
  const after = async (address: string) => {
    const got: string[] = [];
    void quote(address).then((q) => got.push(`${q.label} ${q.cost}`));
    for (let t = 0; t < 5000; t += 500) {
      for (let i = 0; i < 5; i++) {
        await new Promise((resolve) => setImmediate(resolve));
      }
      mock.timers.tick(500);
    }
    for (let i = 0; i < 5; i++) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    return got;
  };
  try {
    assert.deepEqual(await after('Calle 10 #9-39'), ['Zona por confirmar 5000']);
    assert.deepEqual(await after('Calle 10 #24-32, Caracolí, Malambo'), ['Zona por confirmar 5000']);
    assert.deepEqual(await after('Calle 10 #9-39, Soledad'), ['Domicilio a Soledad 10000']);
  } finally {
    mock.timers.reset();
  }
});

test('las coordenadas de la calle elegida solo valen en su barrio', () => {
  const [street] = search('Calle 10 #24-32, Caracolí');
  const place = { title: street.title, area: street.subtitle, city: street.city };
  assert.equal(matchesPlace('Calle 10 # 24-32, Caracolí, Malambo', place), true);
  assert.equal(matchesPlace('calle 10 # 24-32 apto 301, caracoli, malambo, frente al parque', place), true);
  assert.equal(matchesPlace('Calle 10 # 24-32, El Concorde, Malambo', place), false);
  assert.equal(matchesPlace('Calle 10 # 24-32, Malambo', place), false);
  assert.equal(matchesPlace('Calle 10 # 24-32, Caracolí, Soledad', place), false);
  assert.equal(matchesPlace('Calle 100 # 24-32, Caracolí, Malambo', place), false);
  // Lo guardado antes no trae el barrio: se compara como entonces.
  assert.equal(matchesPlace('Calle 10 # 24-32, Malambo', { title: street.title, city: street.city }), true);
});

test('recién elegida, cualquier sugerencia conserva sus coordenadas', () => {
  for (const text of ['calle 1', 'carrera 2', 'diagonal', 'transversal', 'barrio', 'conjunto', 'villa', 'san', 'la ', 'soledad', 'colegio', 'parque']) {
    for (const s of search(text)) {
      const { value } = addressFromSuggestion(s, text);
      assert.equal(matchesPlace(value, { title: s.title, area: s.subtitle, city: s.city }), true, value);
    }
  }
});
