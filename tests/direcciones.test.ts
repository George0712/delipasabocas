import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  AddressData,
  addressFromSuggestion,
  buildAddressIndex,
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

test('punto de un barrio o de una vía dentro de él, solo en ese municipio', () => {
  const caracoli = pointInIndex(index, { words: ['caracoli'], town: 'malambo' }, local);
  const street = pointInIndex(index, { words: ['caracoli'], street: streetName('Cll 10 #24-32, Caracolí'), town: 'malambo' }, local);
  assert.ok(caracoli && street);
  assert.ok(Math.hypot(caracoli.lat - street.lat, caracoli.lng - street.lng) < 0.03);
  assert.equal(pointInIndex(index, { words: ['caracoli'], town: 'barranquilla' }, local), null);
});

test('al elegir una calle se conserva el número escrito', () => {
  const [street] = search('Calle 10 #24-32, Caracolí');
  assert.equal(addressFromSuggestion(street, 'Calle 10 #24-32').value, 'Calle 10 # 24-32, Caracolí, Malambo');
});
