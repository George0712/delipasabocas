// Pasar a cocina los pedidos pagados de un día, con otro teléfono y mala señal de por medio.
import { Base, openScreen, settle } from './panel-falso';
import { OrdersServer } from './servidor-pedidos';
import { InputSignal } from '@angular/core';
import { SIGNAL } from '@angular/core/primitives/signals';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Order, OrderStatus } from '../src/app/core/models/order.model';
import { batchProblem, KitchenMoveSheet } from '../src/app/features/admin/orders/kitchen-move-sheet';

const DAY = '2099-12-30';
const order = (id: string, status: OrderStatus = 'payment_validated', deliveryDate = DAY): Order => ({
  id, orderNumber: `DPB-${id}`, customerName: `Cliente ${id}`, customerPhone: '3001112222', address: 'Calle 1 # 2-3',
  deliveryDate, deliveryTime: `1${id}:00`, items: [], subtotal: 0, shippingCost: 0, total: 62000, status, paymentMethod: 'nequi',
});

async function open(orders: Order[]) {
  const server = new OrdersServer(orders);
  const sheet = await openScreen(new Base({}), KitchenMoveSheet, server.providers);
  const store = server.store;
  const node = (sheet.day as InputSignal<string>)[SIGNAL];
  node.applyValueToInputSignal(node, DAY);
  let closed = false;
  Object.assign(sheet, { sheet: () => ({ dismiss: () => (closed = true) }) });
  const undone: number[] = [];
  sheet.undone.subscribe((n) => undone.push(n));
  await store.load();
  const ids = (results: { order: Order }[]) => results.map((r) => r.order.id).join(' ');
  return { server, sheet, store, undone, ids, isClosed: () => closed };
}

test('pasa a cocina solo los pagados de ese día, diciendo antes cuántos son, y se deshace', async () => {
  const { server, sheet, store, undone, isClosed } = await open([
    order('1'), order('2'), order('3', 'pending_payment'), order('4', 'payment_validated', '2099-12-31'), order('5', 'cancelled'), order('6', 'on_the_way'),
  ]);
  assert.equal(sheet.title(), '¿Pasar 2 pedidos a cocina?');
  assert.equal(sheet.detail(), 'Entrega: miércoles 30 de diciembre. Con el pago ya confirmado.');
  assert.deepEqual(server.tried, []);

  await sheet.move();
  assert.deepEqual(server.tried, ['1', '2']);
  assert.equal(server.statuses(), '1 preparing, 2 preparing, 3 pending_payment, 4 payment_validated, 5 cancelled, 6 on_the_way');
  assert.deepEqual([sheet.title(), sheet.missing().length, sheet.toMove().length], ['2 pedidos en cocina', 0, 0]);
  // Cada cliente tiene su aviso, y sigue en el pedido si no se manda ahora.
  assert.match(decodeURIComponent(sheet.messageLink(sheet.moved()[1].order)), /wa\.me\/573001112222\?text=.*Ya estamos preparando tu pedido #DPB-2\./);

  await sheet.undo();
  assert.equal(server.statuses().slice(0, 40), '1 payment_validated, 2 payment_validated');
  assert.deepEqual([undone, isClosed()], [[2], true]);
  await settle();
  assert.equal(store.counts().payment_validated, 3);
});

test('no pisa lo que cambió otro teléfono y dice cuál no pasó y por qué', async () => {
  const { server, sheet, ids } = await open([order('1'), order('2'), order('3'), order('4')]);
  // Ya habían cambiado al tocar el botón…
  server.rows.get('1')!.status = 'cancelled';
  server.rows.get('2')!.deliveryDate = '2100-01-05';
  // …y este, justo antes de guardarse.
  server.next.set('3', () => (server.rows.get('3')!.status = 'cancelled'));
  await sheet.move();
  assert.equal(server.statuses(), '1 cancelled, 2 payment_validated, 3 cancelled, 4 preparing');
  assert.deepEqual([sheet.title(), sheet.detail(), ids(sheet.moved())], ['1 pedido en cocina', '3 no pasaron. Abajo ves por qué.', '4']);
  assert.deepEqual(sheet.missing().map((r) => [r.order.id, batchProblem(r)]), [
    ['1', 'Lo cambiaron desde otro teléfono: ahora está «Cancelado».'],
    ['2', 'Lo cambiaron desde otro teléfono: se entrega el 5 ene.'],
    ['3', 'Lo cambiaron desde otro teléfono: ahora está «Cancelado».'],
  ]);
  // Reintentar no los toca.
  assert.equal(sheet.toMove().length, 0);
});

test('con mala señal dice cuál faltó, se puede repetir y no da por perdido lo que sí se guardó', async () => {
  const { server, sheet, ids } = await open([order('1'), order('2'), order('3')]);
  server.next.set('1', 'lost');
  server.next.set('2', 'lost-answer');
  await sheet.move();
  assert.deepEqual([ids(sheet.moved()), ids(sheet.missing())], ['2 3', '1']);
  assert.equal(batchProblem(sheet.missing()[0]), 'No hubo respuesta. Revisa la conexión e inténtalo de nuevo.');
  await sheet.move();
  assert.deepEqual([ids(sheet.moved()), sheet.missing().length], ['2 3 1', 0]);

  // Sin señal del todo no cambia nada, y al volver se repite.
  const other = await open([order('1'), order('2')]);
  other.server.offline = true;
  await other.sheet.move();
  assert.deepEqual([other.sheet.title(), other.server.tried.length, other.sheet.toMove().length], ['Ninguno pasó a cocina', 0, 2]);
  other.server.offline = false;
  await other.sheet.move();
  assert.equal(other.server.statuses(), '1 preparing, 2 preparing');
});

test('«Deshacer» no devuelve el que ya siguió su camino, y se repite con el que no tuvo respuesta', async () => {
  const { server, sheet, ids, undone, isClosed } = await open([order('1'), order('2'), order('3')]);
  await sheet.move();
  server.rows.get('1')!.status = 'on_the_way';
  server.next.set('2', 'lost');
  await sheet.undo();
  assert.equal(server.statuses(), '1 on_the_way, 2 preparing, 3 payment_validated');
  assert.deepEqual([sheet.title(), sheet.detail(), isClosed()], ['1 pedido volvió a «Por preparar»', '2 no volvieron. Abajo ves por qué.', false]);
  assert.equal(batchProblem(sheet.missing()[0]), 'Lo cambiaron desde otro teléfono: ahora está «En camino».');
  assert.deepEqual([sheet.toUndo().map((o) => o.id), sheet.toMove().length], [['2'], 0]);
  await sheet.undo();
  assert.equal(server.statuses(), '1 on_the_way, 2 payment_validated, 3 payment_validated');
  assert.deepEqual([sheet.title(), ids(sheet.missing()), undone], ['2 pedidos volvieron a «Por preparar»', '1', []]);
});

test('el que ya pasó a cocina otro teléfono no es un fallo, y «Deshacer» no lo toca', async () => {
  const { server, sheet, ids, undone } = await open([order('1'), order('2')]);
  server.rows.get('1')!.status = 'preparing';
  await sheet.move();
  assert.deepEqual([sheet.title(), sheet.detail()], ['1 pedido en cocina', 'Entrega: miércoles 30 de diciembre.']);
  assert.deepEqual([ids(sheet.already()), ids(sheet.missing()), sheet.toMove().length], ['1', '', 0]);
  await sheet.undo();
  assert.deepEqual([server.statuses(), undone], ['1 preparing, 2 payment_validated', [1]]);

  // Si solo quedaba ese, terminó bien y no hay nada que deshacer.
  const other = await open([order('1'), order('2')]);
  other.server.rows.forEach((o) => (o.status = 'preparing'));
  await other.sheet.move();
  assert.deepEqual([other.sheet.title(), other.sheet.missing().length], ['2 pedidos ya estaban en cocina', 0]);
  assert.deepEqual([other.sheet.toUndo().length, other.sheet.toMove().length], [0, 0]);

  // El que no tuvo respuesta y pasó otro teléfono antes de repetir tampoco se deshace.
  const again = await open([order('1'), order('2')]);
  again.server.next.set('1', 'lost');
  await again.sheet.move();
  again.server.rows.get('1')!.status = 'preparing';
  await again.sheet.move();
  assert.deepEqual([ids(again.sheet.moved()), ids(again.sheet.already()), again.sheet.missing().length], ['2', '1', 0]);
  await again.sheet.undo();
  assert.equal(again.server.statuses(), '1 preparing, 2 payment_validated');
});

test('aunque le pidan pasar a cocina uno sin pagar, no lo toca', async () => {
  const { server, store } = await open([order('1'), order('2', 'pending_payment'), order('3', 'on_the_way')]);
  const results = await store.startPreparing(store.orders());
  assert.deepEqual([results.map((r) => r.order.id), server.tried], [['1'], ['1']]);
  assert.equal(server.statuses(), '1 preparing, 2 pending_payment, 3 on_the_way');
});
