// Crear un pedido desde el panel y cambiar los productos de uno que ya está.
import { answerWith, asked, Base, openScreen, Row, settle } from './panel-falso';
import { signal } from '@angular/core';
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

import { Order } from '../src/app/core/models/order.model';
import { AdminOrderNotifyService } from '../src/app/core/services/admin-order-notify.service';
import { AdminOrdersStore } from '../src/app/core/services/admin-orders.store';
import { OrderLiveService } from '../src/app/core/services/order-live.service';
import { ItemsChange, OrderChangedError, OrderRejectedError, OrderService, OrderUnconfirmedError, PanelOrder } from '../src/app/core/services/order.service';
import { ShippingService } from '../src/app/core/services/shipping.service';
import { AddressSearchService } from '../src/app/core/services/address-search.service';
import { NewOrderSheet } from '../src/app/features/admin/orders/new-order-sheet';
import { OrderItemsSheet } from '../src/app/features/admin/orders/order-items-sheet';
import { panelTimes, whenProblem } from '../src/app/features/admin/orders/order-place';
import { balanceMessage, itemsChangeMessage, paymentNote, toOrderView } from '../src/app/features/admin/shared/order-view';
import { DEFAULT_RULES } from '../src/app/shared/utils/delivery-slots';

mock.method(console, 'error', () => undefined);

const product = (id: string, change: Row = {}): Row => ({
  id, name: id, description: null, price: 20000, stock: null, image_url: null, available: true, deleted: false,
  kind: 'tray', category: 'party', units: 60, reference_price: null, tray_count: 1, campaign_id: null, ...change,
});
const shop = () =>
  new Base({
    business_settings: [{ id: 1, whatsapp_number: '3001112222', fry_price_per_100: 5000 }],
    products: [product('Bandeja 60'), product('Deditos', { category: 'breakfast', units: 20, price: 15000 }), product('Caja', { units: 50, price: 30000, available: false })],
  });
const quiet = [
  { provide: ShippingService, useValue: { estimate: () => Promise.reject(new Error('sin mapa')) } },
  { provide: AddressSearchService, useValue: { preload: () => undefined, search: () => Promise.resolve([]) } },
];
const pick = (sheet: { edit: NewOrderSheet['edit'] }, id: string) => sheet.edit.add(sheet.edit.products().find((p) => p.id === id)!);
const plain = (text: string) => text.replaceAll('\u00a0', ' ');

/** 2 bandejas a 18.000 (hoy valen 20.000), fritas a 8.000 los dos bloques, y 4.000 de domicilio. */
const order = (extra: Partial<Order> = {}): Order => ({
  id: 'p1', orderNumber: 'DPB-1', customerName: 'Ana Prueba', customerPhone: '3001112222', address: 'Calle 1', deliveryDate: '2099-01-10', deliveryTime: '15:00',
  subtotal: 44000, shippingCost: 4000, total: 48000, status: 'pending_payment', paymentMethod: 'nequi', fried: true, updatedAt: '2098-12-30T10:00:00.123456+00:00',
  items: [
    { id: 'i1', productId: 'Bandeja 60', productName: 'Bandeja 60', quantity: 2, unitPrice: 18000, subtotal: 36000, units: 60, category: 'party' },
    { id: 'i2', productId: null, productName: 'Picadas fritas (120 und)', quantity: 1, unitPrice: 8000, subtotal: 8000, units: null, category: 'party' },
  ],
  ...extra,
});

async function openItems(base: Base, seen = order()) {
  const saved: ItemsChange[] = [];
  class Sheet extends OrderItemsSheet {
    override readonly view = signal(toOrderView(seen)) as never;
  }
  const sheet = await openScreen(base, Sheet, quiet);
  sheet.save.subscribe((change) => saved.push(change));
  return { sheet, saved };
}

test('cambiar productos: lo que estaba conserva su precio y lo nuevo va al de hoy', async () => {
  const { sheet, saved } = await openItems(shop());
  assert.deepEqual([sheet.total(), sheet.edit.changed(), sheet.canClose()], [48000, false, true]);
  assert.deepEqual(sheet.edit.addable().map((p) => p.id), ['Deditos', 'Caja']);

  sheet.edit.step(sheet.edit.lines()[0], 1);
  // 180 unidades siguen siendo 2 bloques: vale lo que ya se cobró por freír, no los 10.000 de hoy.
  assert.deepEqual([sheet.edit.fryCost(), sheet.total(), sheet.difference()], [8000, 66000, 18000]);
  sheet.edit.step(sheet.edit.lines()[0], 1);
  assert.deepEqual([sheet.edit.fryCost(), sheet.total()], [15000, 91000]);
  pick(sheet, 'Deditos');
  sheet.submit();
  assert.deepEqual(saved, [{
    lines: [{ itemId: 'i1', productId: 'Bandeja 60', quantity: 4 }, { itemId: undefined, productId: 'Deditos', quantity: 1 }], fried: true, total: 106000,
  }]);

  // Volver a como estaba es no cambiar nada.
  sheet.edit.step(sheet.edit.lines()[1], -1);
  sheet.edit.step(sheet.edit.lines()[0], -1);
  sheet.edit.step(sheet.edit.lines()[0], -1);
  assert.equal(sheet.edit.changed(), false);
});

test('cambiar productos: no deja el pedido vacío y pregunta antes de descartar', async () => {
  const { sheet, saved } = await openItems(shop());
  sheet.edit.step(sheet.edit.lines()[0], -1);
  sheet.edit.step(sheet.edit.lines()[0], -1);
  // Sigue a la vista, por si fue sin querer.
  assert.deepEqual(sheet.edit.lines().map((l) => l.quantity), [0]);
  sheet.submit();
  assert.deepEqual([saved.length, /al menos un producto/.test(sheet.error() ?? '')], [0, true]);
  answerWith('Cancelar');
  assert.equal(await sheet.canClose(), false);
  assert.equal(asked.length, 1);
});

test('cambiar productos: si un precio cambió, lo nuevo pasa al de ahora y lo que estaba no', async () => {
  const base = shop();
  const { sheet } = await openItems(base);
  pick(sheet, 'Deditos');
  pick(sheet, 'Caja');
  base.tables['products'][1]['price'] = 16000;
  base.tables['products'].splice(2, 1);
  sheet.pricesChanged();
  await settle();
  assert.deepEqual(sheet.edit.lines().map((l) => [l.name, l.price]), [['Bandeja 60', 18000], ['Desayuno · Deditos', 16000]]);
  assert.match(sheet.error() ?? '', /precio cambió/);
});

test('el servidor recibe las líneas, el total y la versión que se vieron; y dice si ya cambió', async () => {
  const base = shop();
  const calls: Row[] = [];
  let answer: unknown = true;
  base.functions['admin_set_order_items'] = (args: Row) => (calls.push(args), answer);
  const service = await openScreen(base, OrderService);
  const change: ItemsChange = { lines: [{ itemId: 'i1', productId: 'Bandeja 60', quantity: 3 }, { productId: 'Deditos', quantity: 1 }], fried: true, total: 81000 };
  await service.updateItems(order(), change);
  assert.deepEqual(calls, [{
    p_order: 'p1', p_items: [{ item_id: 'i1', quantity: 3 }, { product_id: 'Deditos', quantity: 1 }], p_fried: true, p_total: 81000,
    p_from: 'pending_payment', p_from_total: 48000, p_from_updated: '2098-12-30T10:00:00.123456+00:00',
  }]);
  answer = false;
  await assert.rejects(service.updateItems(order(), change), OrderChangedError);
});

async function openNew(createOrder: (draft: PanelOrder, id: string) => Promise<string>) {
  const sheet = await openScreen(shop(), NewOrderSheet, [...quiet, { provide: AdminOrdersStore, useValue: { createOrder } }]);
  const created: string[] = [];
  sheet.created.subscribe((number) => created.push(number));
  return { sheet, created };
}
const fill = (sheet: NewOrderSheet) => {
  sheet.set(sheet.name, ' Ana Prueba ');
  sheet.set(sheet.phone, '+57 300 111 2222');
  pick(sheet, 'Bandeja 60');
  sheet.edit.fry(true);
  sheet.set(sheet.date, sheet.today);
  sheet.set(sheet.time, '06:30');
  sheet.place.address.set('Calle 10 #1-2, Soledad');
  sheet.place.choose({ key: 'soledad', name: 'Soledad', cost: 6000, label: 'Domicilio a Soledad' });
};

test('nuevo pedido: dice qué falta, en el orden en que se ve, y no envía nada', async () => {
  const sent: PanelOrder[] = [];
  const { sheet } = await openNew((draft) => (sent.push(draft), Promise.resolve('DPB-9')));
  const missing = async () => {
    await sheet.submit();
    return [sheet.missing(), sheet.error()];
  };
  assert.equal(sheet.canClose(), true);
  assert.equal((await missing())[0], 'name');
  sheet.set(sheet.name, 'Ana');
  sheet.set(sheet.phone, '605 300 1122');
  assert.equal((await missing())[0], 'phone');
  sheet.set(sheet.phone, '3001112222');
  assert.match(String((await missing())[1]), /al menos un producto/);
  pick(sheet, 'Deditos');
  assert.equal((await missing())[0], 'date');
  sheet.set(sheet.date, sheet.today);
  assert.equal((await missing())[0], 'time');
  sheet.set(sheet.time, '10:00');
  assert.match(String((await missing())[1]), /dirección/);
  sheet.place.address.set('Calle 10');
  assert.match(String((await missing())[1]), /valor del domicilio/);
  assert.equal(sent.length, 0);
});

test('nuevo pedido: se manda lo que se ve, y con mala señal se reenvía lo mismo sin duplicar', async () => {
  const sent: [PanelOrder, string][] = [];
  const results = [() => Promise.reject(new OrderUnconfirmedError()), () => Promise.resolve('DPB-9')];
  const { sheet, created } = await openNew((draft, id) => (sent.push([draft, id]), results.shift()!()));
  fill(sheet);
  await sheet.submit();
  assert.deepEqual(sent[0][0], {
    lines: [{ itemId: undefined, productId: 'Bandeja 60', quantity: 1 }], fried: true, name: 'Ana Prueba', phone: '3001112222', notes: '', date: sheet.today,
    time: '06:30', method: 'nequi', total: 31000, address: 'Calle 10 #1-2, Soledad', shipping: 6000, label: 'Domicilio a Soledad',
  });
  assert.deepEqual([sheet.unsure(), created.length], [true, 0]);
  answerWith('Volver');
  assert.equal(await sheet.canClose(), false);
  assert.match(asked[0].text, /mira si ya está en la lista/);
  await sheet.submit();
  assert.equal(sent[1][0], sent[0][0]);
  assert.equal(sent[1][1], sent[0][1]);
  assert.deepEqual([sheet.unsure(), created], [false, ['DPB-9']]);
});

test('nuevo pedido: si un precio cambió lo dice y deja corregir', async () => {
  const { sheet, created } = await openNew(() => Promise.reject(new OrderRejectedError('price_changed', '99')));
  fill(sheet);
  await sheet.submit();
  await settle();
  assert.deepEqual([sheet.unsure(), sheet.saving(), created.length], [false, false, 0]);
  assert.match(sheet.error() ?? '', /Un precio cambió/);
});

test('un pedido creado en el panel no suena como nuevo; el de la tienda sí', async () => {
  let live: (change: unknown) => void = () => undefined;
  const alerts = await openScreen(shop(), AdminOrderNotifyService, [
    { provide: OrderLiveService, useValue: { watchAdminOrders: (fn: typeof live) => ((live = fn), () => undefined) } },
  ]);
  const seen: unknown[] = [];
  const stop = alerts.onChange((change) => seen.push(change));
  live({ eventType: 'INSERT', record: { id: 'a', order_number: 'DPB-1', from_panel: true } });
  assert.equal(alerts.alerts().length, 0);
  live({ eventType: 'INSERT', record: { id: 'b', order_number: 'DPB-2', from_panel: false } });
  assert.deepEqual([alerts.alerts().map((a) => a.id), seen.length], [['b'], 2]);
  alerts.dismiss('b');
  stop();
});

test('lo que se le dice al cliente y a quien atiende después de cambiar los productos', () => {
  const payments = { nequi: '3005550000', bancolombiaAccount: '', bancolombiaHolder: '' };
  const message = (change: Partial<Order>, before = 48000) => plain(itemsChangeMessage(toOrderView(order(change), '2099-01-01', payments), before));
  assert.match(message({ total: 66000 }), /quedó así: 2× Bandeja 60 \(fritos\)\. El total queda en \$ 66\.000, con el domicilio\. Puedes transferirlo por Nequi .*Si ya habías transferido \$ 48\.000, solo faltan \$ 18\.000\.$/);
  assert.match(message({ total: 66000, status: 'preparing', balanceDue: 18000, balanceProducts: 18000 }), /solo falta transferir \$ 18\.000 a la misma cuenta/);
  assert.match(message({ total: 30000, status: 'preparing', balanceDue: -18000, balanceProducts: -18000 }), /te devolveremos \$ 18\.000\.$/);
  assert.match(message({}), /El total sigue siendo \$ 48\.000\.$/);

  const paid = (balanceDue: number, balanceProducts?: number) => toOrderView(order({ status: 'preparing', balanceDue, balanceProducts }));
  assert.match(balanceMessage(paid(4000)), /pendiente el domicilio/);
  assert.match(balanceMessage(paid(4000, 3000)), /pendiente la diferencia/);
  assert.match(plain(paymentNote(paid(0), 5000, 'cambia los productos')), /«Falta cobrar \$ 5\.000» hasta que lo recibas\.$/);
  assert.equal(paymentNote(paid(5000), -5000, 'cambia los productos'), 'Queda a paz y salvo.');
  assert.match(paymentNote(toOrderView(order()), 5000, 'cambia los productos'), /confirma primero el pago y luego cambia los productos/);
});

test('horas del panel: de 7 a 8 como mínimo, y la que ya tenga el pedido', () => {
  const short = { ...DEFAULT_RULES, firstTime: '10:00', lastTime: '12:00' };
  const times = panelTimes(short, '05:15', 'Sin hora').map((t) => t.value);
  assert.deepEqual([times[0], times[1], times.at(-1), times.length], ['05:15', '07:00', '20:00', 28]);
  assert.equal(panelTimes(short, '', 'Escoger')[0].label, 'Escoger');
  assert.equal(whenProblem('2099-01-02', '10:00', '2099-01-01', '2099-12-31'), null);
  assert.match(whenProblem('2098-12-31', '10:00', '2099-01-01', '2099-12-31') ?? '', /ya pasó/);
});
