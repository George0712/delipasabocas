import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Campaign, campaignsOverlap, campaignStatus, findActiveOverlap } from '../src/app/core/models/campaign.model';
import { calculateFryCost } from '../src/app/core/models/frying.model';
import { inferUnits } from '../src/app/core/models/product.model';
import {
  addDaysIso,
  businessTodayIso,
  earliestDeliveryIso,
  firstOpenDeliveryIso,
  isDeliveryDateAllowed,
  nearbyHolidays,
  upcomingClosedDates,
} from '../src/app/shared/utils/delivery-dates';

test('entrega: «hoy» es el de Colombia y se agenda desde mañana', () => {
  // 11 p. m. del 31 en Colombia ya es 1 de enero en UTC.
  const noche = new Date('2027-01-01T04:00:00Z');
  assert.equal(businessTodayIso(noche), '2026-12-31');
  assert.equal(earliestDeliveryIso(noche), '2027-01-01');
  assert.equal(isDeliveryDateAllowed('2026-12-31', noche), false);
  assert.equal(isDeliveryDateAllowed('2027-01-01', noche), true);
  assert.equal(isDeliveryDateAllowed('', noche), false);
  assert.equal(addDaysIso('2028-02-28', 1), '2028-02-29');
});

test('días cerrados: la primera fecha los salta y los pasados no se guardan', () => {
  const hoy = new Date('2026-12-30T15:00:00Z');
  assert.equal(firstOpenDeliveryIso([], hoy), '2026-12-31');
  assert.equal(firstOpenDeliveryIso(['2027-01-01'], hoy), '2026-12-31');
  assert.equal(firstOpenDeliveryIso(['2027-01-01', '2026-12-31'], hoy), '2027-01-02');
  assert.deepEqual(upcomingClosedDates(['2027-01-01', '2026-12-25', '2026-12-31', '2027-01-01'], hoy), ['2026-12-31', '2027-01-01']);
});

test('fiestas cercanas para cerrar de un toque', () => {
  const en = (dia: string, cerrados: string[] = []) => nearbyHolidays(cerrados, new Date(`${dia}T15:00:00Z`));
  assert.deepEqual(en('2026-12-29'), ['2026-12-31', '2027-01-01']);
  assert.deepEqual(en('2026-12-29', ['2026-12-31']), ['2027-01-01']);
  assert.deepEqual(en('2026-12-01'), ['2026-12-25', '2026-12-31', '2027-01-01']);
  assert.deepEqual(en('2026-12-31'), ['2027-01-01']);
  assert.deepEqual(en('2027-03-10'), []);
});

test('freír: valor completo por cada 100 unidades o fracción', () => {
  const cost = (units: number) => calculateFryCost(units, { pricePer100: 10000 });
  assert.deepEqual([0, 25, 100, 101, 200].map(cost), [0, 10000, 10000, 20000, 20000]);
});

test('unidades de un producto sin el dato: del nombre o de la descripción', () => {
  assert.equal(inferUnits('Combo 100', '50 empanadas + 50 deditos'), 100);
  assert.equal(inferUnits('Bandeja Mixta', '25 empanadas + 25 deditos'), 50);
  assert.equal(inferUnits('Bandeja Mixta', null), 0);
});

test('campañas: estado por fecha y una sola activa a la vez', () => {
  const base = { active: true, startsOn: '2027-02-10', endsOn: '2027-02-14', teaserDays: 5 } as Campaign;
  const en = (day: string, extra: Partial<Campaign> = {}) => campaignStatus({ ...base, ...extra }, day);
  assert.equal(en('2027-02-04'), 'scheduled');
  assert.equal(en('2027-02-05'), 'announced');
  assert.equal(en('2027-02-10'), 'live');
  assert.equal(en('2027-02-14'), 'live');
  assert.equal(en('2027-02-15'), 'ended');
  assert.equal(en('2027-02-10', { active: false }), 'paused');
  assert.equal(campaignsOverlap(base, { startsOn: '2027-02-14', endsOn: '2027-02-20' }), true);
  assert.equal(campaignsOverlap(base, { startsOn: '2027-02-15', endsOn: '2027-02-20' }), false);
  const a = { ...base, id: 'a' } as Campaign;
  assert.equal(findActiveOverlap({ ...base, id: 'b' }, [a])?.id, 'a');
  assert.equal(findActiveOverlap({ ...base, id: 'a' }, [a]), null);
  assert.equal(findActiveOverlap({ ...base, id: 'b', active: false }, [a]), null);
});
