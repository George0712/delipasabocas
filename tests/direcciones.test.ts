import '@angular/compiler';
import { Injector, runInInjectionContext } from '@angular/core';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock, test } from 'node:test';

import { AddressSearchService } from '../src/app/core/services/address-search.service';
import { BusinessSettingsService } from '../src/app/core/services/business-settings.service';
import { ShippingService } from '../src/app/core/services/shipping.service';
import {
  AddressData,
  addressFromSuggestion,
  buildAddressIndex,
  matchesPlace,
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

test('una dirección de otro municipio se cobra con su tarifa', async () => {
  // El mapa solo la encuentra al buscarla en todo el Atlántico.
  const only = (display_name: string, lat: number, lon: number) => (q: string) =>
    /Malambo|Soledad,|Barranquilla,/.test(q) ? [] : [{ lat: `${lat}`, lon: `${lon}`, display_name }];
  const cost = async (address: string, answer: (q: string) => unknown[]) => (await (await quoteWith(answer))(address)).cost;
  assert.equal(await cost('Calle 45 #5-20, Ciudad Bolívar', only('Calle 45, Ciudad Bolívar, Soledad, Atlántico', 10.9, -74.8)), 10_000);
  assert.equal(await cost('Calle 10 #5-20, Rebolo', only('Calle 10, Rebolo, Barranquilla, Atlántico', 10.97, -74.78)), 15_000);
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

/** Cotiza con la lista real y un mapa simulado. */
async function quoteWith(answer: (query: string) => unknown[]) {
  const shippingConfig = () =>
    ({ origin: local, freeRadiusKm: 2.5, localCost: 0, malamboCost: 5000, soledadCost: 10_000, farCost: 15_000 });
  globalThis.fetch = (async (url: string) =>
    Response.json(url === '/direcciones.json' ? data : answer(new URL(url).searchParams.get('q') ?? ''))) as typeof fetch;
  const injector = Injector.create({
    providers: [
      { provide: BusinessSettingsService, useValue: { shippingConfig } },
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
