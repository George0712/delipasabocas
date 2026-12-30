import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Campaign, campaignOrders, campaignsOverlap, campaignStatus, findActiveOverlap } from '../src/app/core/models/campaign.model';
import { calculateFryCost } from '../src/app/core/models/frying.model';
import { nequiQrMatches, paymentAccount } from '../src/app/core/models/payment-account.model';
import { inferUnits, Product, shortDescription } from '../src/app/core/models/product.model';
import {
  addDaysIso,
  businessTodayIso,
  earliestDeliveryIso,
  firstOpenDeliveryIso,
  isDeliveryDateAllowed,
  mergeClosedDates,
  nearbyHolidays,
  upcomingClosedDates,
} from '../src/app/shared/utils/delivery-dates';
import { environment } from '../src/environments/environment';

test('entrega: «hoy» es el de Colombia y se agenda desde mañana', () => {
  // 11 p. m. del 31 en Colombia ya es 1 de enero en UTC.
  const noche = new Date('2027-01-01T04:00:00Z');
  assert.equal(businessTodayIso(noche), '2026-12-31');
  assert.equal(earliestDeliveryIso(noche), '2027-01-01');
  assert.equal(isDeliveryDateAllowed('2026-12-31', noche), false);
  assert.equal(isDeliveryDateAllowed('2027-01-01', noche), true);
  assert.equal(isDeliveryDateAllowed('', noche), false);
  assert.equal(addDaysIso('2028-02-28', 1), '2028-02-29');
  // Con tres días de anticipación, y el tercero cerrado.
  assert.equal(isDeliveryDateAllowed('2027-01-02', noche, 3), false);
  assert.equal(isDeliveryDateAllowed('2027-01-03', noche, 3), true);
  assert.equal(firstOpenDeliveryIso(['2027-01-01', '2027-01-03'], noche, 3), '2027-01-04');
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

test('días cerrados: guardar no deshace lo que cerraron desde otro celular', () => {
  const now = new Date('2026-12-29T15:00:00Z');
  const merge = (saved: string[], seen: string[], mine: string[]) => mergeClosedDates(saved, seen, mine, now);
  // Otra persona cerró el 6 mientras esta cerraba el 1.
  assert.deepEqual(merge(['2027-01-06'], [], ['2027-01-01']), ['2027-01-01', '2027-01-06']);
  // Lo que esta quitó, se quita; lo que quitó la otra no vuelve.
  assert.deepEqual(merge(['2027-01-01', '2027-01-06'], ['2027-01-01'], []), ['2027-01-06']);
  assert.deepEqual(merge([], ['2027-01-01'], ['2027-01-01', '2027-01-06']), ['2027-01-06']);
});

test('campaña: la fecha límite es el último día en que el pedido aún llega dentro de ella', () => {
  const orders = (endsOn: string, now: string, closed: string[] = []) => {
    const { open, lastOrderDay, label } = campaignOrders({ endsOn }, closed, new Date(now));
    return [open, lastOrderDay, label];
  };
  // Con dos días de anticipación hay que pedir antes.
  assert.equal(campaignOrders({ endsOn: '2026-12-31' }, [], new Date('2026-12-28T15:00:00Z'), 2).label, 'Pide hasta el 29 y recibe el 31');
  // Termina el 31: lo último que alcanza a llegar se pide el 30.
  assert.deepEqual(orders('2026-12-31', '2026-12-29T15:00:00Z'), [true, '2026-12-30', 'Pide hasta el 30 y recibe el 31']);
  assert.deepEqual(orders('2026-12-31', '2026-12-30T15:00:00Z'), [true, '2026-12-30', 'Pide hoy y recibe mañana']);
  // 11:59 p. m. del 30 en Colombia (ya 31 en UTC) todavía alcanza; un minuto después, no.
  assert.equal(orders('2026-12-31', '2026-12-31T04:59:00Z')[2], 'Pide hoy y recibe mañana');
  assert.deepEqual(orders('2026-12-31', '2026-12-31T05:00:00Z').slice(0, 1), [false]);
  assert.equal(orders('2026-12-31', '2026-12-31T15:00:00Z')[2], 'Entregas desde mañana');
  // Cambio de mes y de año.
  assert.equal(orders('2027-01-01', '2026-12-30T15:00:00Z')[2], 'Pide hasta el 31 dic y recibe el 1 ene');
  assert.equal(orders('2027-01-01', '2026-12-31T15:00:00Z')[2], 'Pide hoy y recibe mañana');
  assert.equal(orders('2027-01-06', '2027-01-01T04:59:00Z')[2], 'Pide hasta el 5 ene y recibe el 6 ene');
  assert.equal(orders('2027-01-06', '2027-01-01T05:00:00Z')[2], 'Pide hasta el 5 y recibe el 6');
  // Un día cerrado no se promete: ni el de cierre de la campaña ni el siguiente.
  assert.deepEqual(orders('2026-12-31', '2026-12-28T15:00:00Z', ['2026-12-31']), [true, '2026-12-29', 'Pide hasta el 29 y recibe el 30']);
  assert.equal(orders('2026-12-31', '2026-12-30T15:00:00Z', ['2026-12-31', '2027-01-01'])[2], 'Entregas desde el 2 ene');
  assert.equal(orders('2027-01-03', '2026-12-31T15:00:00Z', ['2027-01-01', '2027-01-03'])[2], 'Pide hasta el 1 ene y recibe el 2 ene');
});

test('el QR de Nequi solo vale para su número, escrito como sea', () => {
  const own = environment.business.nequiQrNumber;
  assert.equal(nequiQrMatches(own), true);
  assert.equal(nequiQrMatches(`+57 ${own.slice(0, 3)} ${own.slice(3, 6)} ${own.slice(6)}`), true);
  assert.equal(nequiQrMatches('3001112222'), false);
  assert.equal(nequiQrMatches(''), false);
});

test('una cuenta sin configurar, o con los datos de ejemplo, no se ofrece para pagar', () => {
  const settings = { nequi: '300 111 2222', bancolombiaAccount: '111 222 33344', bancolombiaHolder: ' Titular Prueba ' };
  assert.equal(paymentAccount(settings, 'nequi')?.number, '300 111 2222');
  assert.equal(paymentAccount(settings, 'bancolombia')?.holder, 'Titular Prueba');
  assert.equal(paymentAccount(null, 'nequi'), null);
  for (const bancolombiaAccount of ['', '  ', 'pendiente', '123 456 78910']) {
    assert.equal(paymentAccount({ ...settings, bancolombiaAccount }, 'bancolombia'), null, bancolombiaAccount);
  }
  assert.equal(paymentAccount({ ...settings, nequi: '3009999999' }, 'nequi'), null);
});

test('«Tu pedido» distingue dos bandejas con el mismo nombre por lo que traen', () => {
  const detail = (description?: string) => shortDescription({ name: 'Bandeja 25', description } as Product);
  assert.deepEqual([detail('Deditos de queso'), detail('Queso costeño · tamaño grande'), detail()], ['Deditos de queso', 'Queso costeño', '']);
});
