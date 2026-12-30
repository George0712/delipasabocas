// Dos personas con Ajustes abierto a la vez: guardar una no deshace lo de la otra.
import { answerWith, asked, Base, comeBack, openScreen, Row, settle } from './panel-falso';
import { ActivatedRoute, Router } from '@angular/router';
import { signal } from '@angular/core';
import { EMPTY } from 'rxjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { mapBusinessSettingsRow } from '../src/app/core/models/business-settings.model';
import { AdminOrdersStore } from '../src/app/core/services/admin-orders.store';
import { AdminPushService } from '../src/app/core/services/admin-push.service';
import { AdminThemeService } from '../src/app/core/services/admin-theme.service';
import { AuthService } from '../src/app/core/services/auth.service';
import { Settings } from '../src/app/features/admin/settings/settings';

const row = (): Row => ({
  id: 1, nequi: '3001112222', bancolombia_account: '111', bancolombia_holder: 'Ana Prueba', whatsapp_number: '573001112222',
  shipping_origin_lat: 10, shipping_origin_lng: -74, shipping_origin_label: 'Local', shipping_free_radius_km: 2.5,
  shipping_local_cost: 0, shipping_malambo_cost: 4000, shipping_soledad_cost: 8000, shipping_far_cost: 12000,
  fry_price_per_100: 5000, closed_dates: [], updated_at: '',
});

async function twoPhones(changes: Row = {}) {
  const base = new Base({ business_settings: [{ ...row(), ...changes }] });
  const open = () =>
    openScreen(base, Settings, [
      { provide: Router, useValue: { events: EMPTY, getCurrentNavigation: () => null } },
      { provide: ActivatedRoute, useValue: { queryParamMap: EMPTY, snapshot: { queryParamMap: new Map() } } },
      { provide: AuthService, useValue: {} },
      { provide: AdminPushService, useValue: {} },
      { provide: AdminThemeService, useValue: { choice: signal('auto') } },
      { provide: AdminOrdersStore, useValue: { orders: signal([]) } },
    ]);
  return { base, saved: base.tables['business_settings'][0], a: await open(), b: await open() };
}

function type(screen: Settings, control: string, value: unknown): void {
  // En este orden, como al escribir en el campo.
  screen.form.get(control)?.markAsDirty();
  screen.form.get(control)?.setValue(value);
}

test('guardar las fritas no devuelve el Nequi que cambió otra persona', async () => {
  const { base, saved, a, b } = await twoPhones();
  type(a, 'payments.nequi', '3105556666');
  answerWith('Guardar');
  await a.save();
  type(b, 'frying.pricePer100', 6000);
  answerWith('Guardar');
  await b.save();
  assert.deepEqual([saved['nequi'], saved['fry_price_per_100']], ['3105556666', 6000]);
  assert.deepEqual(base.writes, [['nequi', 'updated_at'], ['fry_price_per_100', 'updated_at']]);
  // Quien guardó de último también ve el Nequi nuevo.
  assert.equal(b.form.value.payments?.nequi, '3105556666');
  assert.equal(b.form.dirty, false);
});

test('si las dos cambian lo mismo, se elige cuál queda', async () => {
  for (const [choice, expected] of [['El suyo', '3105556666'], ['El mío', '3207778888']]) {
    const { saved, a, b } = await twoPhones();
    type(a, 'payments.nequi', '3105556666');
    answerWith('Guardar');
    await a.save();
    type(b, 'payments.nequi', '3207778888');
    answerWith('Guardar', choice);
    await b.save();
    assert.equal(asked[1].title, 'Otra persona cambió el Nequi');
    assert.match(asked[1].text, /3105556666.*3207778888/);
    assert.equal(saved['nequi'], expected);
    assert.equal(b.form.value.payments?.nequi, expected);
  }
});

test('al volver a la app se trae lo nuevo sin pisar lo que está a medias', async () => {
  const { saved, a, b } = await twoPhones();
  type(b, 'shipping.soledadCost', 9000);
  type(b, 'closedDates', ['2099-01-01']);
  Object.assign(saved, { nequi: '3105556666', shipping_soledad_cost: 7000, closed_dates: ['2099-02-02'] });
  comeBack();
  await settle();
  assert.equal(a.form.value.shipping?.soledadCost, 7000);
  assert.equal(b.form.value.payments?.nequi, '3105556666');
  assert.equal(b.form.value.shipping?.soledadCost, 9000);
  assert.deepEqual(b.form.value.closedDates, ['2099-01-01', '2099-02-02']);
  // Y al guardar todavía avisa de que la otra persona cambió lo mismo.
  answerWith('Guardar', 'El mío');
  await b.save();
  assert.equal(asked[1].title, 'Otra persona cambió el domicilio a Soledad');
  assert.equal(saved['shipping_soledad_cost'], 9000);
  assert.deepEqual(saved['closed_dates'], ['2099-01-01', '2099-02-02']);
});

test('un WhatsApp guardado que no sirve no impide cambiar lo demás', async () => {
  const base = await twoPhones({ whatsapp_number: '12345' });
  type(base.a, 'payments.nequi', '3105556666');
  answerWith('Guardar');
  await base.a.save();
  assert.deepEqual([base.saved['nequi'], base.saved['whatsapp_number']], ['3105556666', '12345']);
  // Al tocarlo sí se exige uno bueno.
  type(base.a, 'contact.whatsappNumber', '1234');
  assert.equal(base.a.form.invalid, true);
});

test('WhatsApp: el 57 se agrega solo y no se acepta lo que no es un celular colombiano', async () => {
  const { base, saved, a } = await twoPhones();
  for (const wrong of ['', '300123456', '6053331122', '13055551234']) {
    type(a, 'contact.whatsappNumber', wrong);
    await a.save();
    assert.equal(base.writes.length, 0, wrong);
  }
  type(a, 'contact.whatsappNumber', '310 555 6666');
  answerWith('Guardar');
  await a.save();
  assert.equal(saved['whatsapp_number'], '573105556666');
  // Uno que ya estaba guardado sin el 57 también sirve para los enlaces.
  assert.equal(mapBusinessSettingsRow({ ...saved, whatsapp_number: '3105556666' } as never).whatsappNumber, '573105556666');
});

const rules = { delivery_first_time: '07:00:00', delivery_last_time: '20:00:00', min_lead_days: 1, max_per_product: 30 };

test('el horario se guarda solo si se cambió, y al revés no deja guardar', async () => {
  const { base, saved, a } = await twoPhones(rules);
  assert.ok(a.sections().some((s) => s.id === 'hours'));
  type(a, 'rules.lastTime', '06:00');
  assert.deepEqual([a.form.invalid, a.invalidText()], [true, 'La última hora de entrega no puede ser antes de la primera.']);
  type(a, 'rules.lastTime', '18:00');
  type(a, 'rules.leadDays', 2);
  answerWith('Guardar');
  await a.save();
  assert.deepEqual([saved['delivery_last_time'], saved['min_lead_days'], a.form.dirty], ['18:00', 2, false]);
  assert.deepEqual(base.writes, [['delivery_last_time', 'min_lead_days', 'updated_at']]);
  for (const wrong of [0, 201, 1.5, null]) {
    type(a, 'rules.maxPerProduct', wrong);
    assert.equal(a.form.invalid, true, String(wrong));
  }
});

test('una base sin el horario no muestra esa sección ni le manda sus columnas', async () => {
  const { base, a } = await twoPhones();
  assert.ok(!a.sections().some((s) => s.id === 'hours'));
  type(a, 'payments.nequi', '3105556666');
  answerWith('Guardar');
  await a.save();
  assert.deepEqual(base.writes, [['nequi', 'updated_at']]);
});
