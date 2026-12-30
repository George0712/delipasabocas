// Días cerrados en los ajustes, también con una base que todavía no los tiene.
import '@angular/compiler';
import { Injector } from '@angular/core';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { BusinessSettingsService } from '../src/app/core/services/business-settings.service';
import { SupabaseService } from '../src/app/core/services/supabase.service';

(globalThis as unknown as Record<string, unknown>)['window'] = { addEventListener: () => undefined };

/** Los ajustes sobre una fila guardada: solo acepta las columnas que ya tiene. */
function open(row: Record<string, unknown>) {
  const answer = () => Promise.resolve({ data: row, error: null });
  const client = {
    from: () => ({
      select: () => ({ eq: () => ({ abortSignal: () => ({ maybeSingle: answer }) }) }),
      upsert: (change: Record<string, unknown>) => ({
        select: () => ({
          single: () => {
            const unknown = Object.keys(change).find((column) => !(column in row));
            if (unknown) {
              return Promise.resolve({ data: null, error: { message: `Could not find the '${unknown}' column` } });
            }
            Object.assign(row, change);
            return answer();
          },
        }),
      }),
    }),
  };
  return Injector.create({
    providers: [
      { provide: SupabaseService, useValue: { client } },
      { provide: BusinessSettingsService, useClass: BusinessSettingsService, deps: [] },
    ],
  }).get(BusinessSettingsService);
}

const base = {
  id: 1, nequi: '1', bancolombia_account: '1', bancolombia_holder: 'x', whatsapp_number: '573001112222',
  shipping_origin_lat: 0, shipping_origin_lng: 0, shipping_origin_label: 'x', shipping_free_radius_km: 1,
  shipping_local_cost: 0, shipping_malambo_cost: 1, shipping_soledad_cost: 1, shipping_far_cost: 1,
  fry_price_per_100: 1, updated_at: '',
};

test('sin la columna: no hay días cerrados y los demás ajustes se guardan', async () => {
  const service = open({ ...base });
  await service.ready;
  const settings = await service.refresh();
  assert.equal(settings.closedDates, null);
  assert.deepEqual(service.closedDates(), []);
  assert.equal((await service.save({ ...settings, nequi: '2' })).nequi, '2');
});

test('los días cerrados se guardan solo si se cambiaron', async () => {
  const service = open({ ...base, closed_dates: ['2027-01-01'] });
  const settings = await service.refresh();
  assert.deepEqual(service.closedDates(), ['2027-01-01']);
  await service.save({ ...settings, closedDates: null });
  assert.deepEqual(service.closedDates(), ['2027-01-01']);
  await service.save({ ...settings, closedDates: [] });
  assert.deepEqual(service.closedDates(), []);
});

test('sin las columnas del horario: vale el de siempre y los demás ajustes se guardan', async () => {
  const service = open({ ...base });
  const settings = await service.refresh();
  assert.deepEqual([settings.savesRules, service.rules()], [false, { firstTime: '07:00', lastTime: '20:00', leadDays: 1, maxPerProduct: 30 }]);
  assert.equal((await service.save({ ...settings, nequi: '2' })).nequi, '2');
});

test('el horario y los máximos se leen como los devuelve la base', async () => {
  const service = open({ ...base, delivery_first_time: '09:00:00', delivery_last_time: '17:30:00', min_lead_days: 3, max_per_product: 40 });
  const settings = await service.refresh();
  assert.deepEqual([settings.savesRules, service.rulesKnown(), service.rules()], [true, true, { firstTime: '09:00', lastTime: '17:30', leadDays: 3, maxPerProduct: 40 }]);
});
