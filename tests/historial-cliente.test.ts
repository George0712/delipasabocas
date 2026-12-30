// Cuántos pedidos lleva esa persona, como se lee en el pedido abierto.
import { Base, openScreen } from './panel-falso';
import { inject } from '@angular/core';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CustomerOrder, OrderService } from '../src/app/core/services/order.service';
import { customerSummary } from '../src/app/features/admin/orders/order-customer';

const other = (id: string, status: CustomerOrder['status'], createdAt: string): CustomerOrder => ({ id, orderNumber: `DPB-${id}`, status, createdAt });
const say = (...others: CustomerOrder[]) => {
  const { title, text, last } = customerSummary(others, '2027-01-10');
  return [title, text, last?.id];
};

test('dice cuántos otros pedidos tiene y cuándo hizo el último', () => {
  assert.deepEqual(say(), ['Es su primer pedido', 'Con este celular no hay otros.', undefined]);
  assert.deepEqual(say(other('1', 'delivered', '2027-01-05T15:00:00Z')), ['Tiene otro pedido', 'El último lo hizo el 5 ene · Entregado', '1']);
  // A las 11 de la noche en Colombia ya es otro día en el servidor; y el de otro año lo dice.
  assert.deepEqual(say(other('1', 'delivered', '2026-11-20T15:00:00Z'), other('2', 'on_the_way', '2026-12-13T04:00:00Z')), [
    'Tiene otros 2 pedidos', 'El último lo hizo el 12 dic 2026 · En camino', '2',
  ]);
});

test('los cancelados se cuentan aparte', () => {
  assert.equal(say(other('1', 'cancelled', '2027-01-05T15:00:00Z'))[0], 'Otros pedidos: 1 cancelado');
  assert.equal(say(other('1', 'cancelled', '2027-01-05T15:00:00Z'), other('2', 'delivered', '2027-01-02T15:00:00Z'))[0], 'Tiene otro pedido y 1 cancelado');
});

test('encuentra sus pedidos aunque haya escrito el celular de otra forma', async () => {
  class Screen {
    readonly service = inject(OrderService);
  }
  const phones = ['3001112222', '300 111 2222', '+57 300-111-2222', '3001112223', '13001112222 ext 5', ''];
  const base = new Base({ orders: phones.map((customer_phone, i) => ({ id: String(i), order_number: `DPB-${i}`, status: 'delivered', created_at: '2027-01-01', customer_phone })) });
  const { service } = await openScreen(base, Screen);
  assert.deepEqual((await service.listByPhone('57 3001112222')).map((o) => o.id), ['0', '1', '2']);
  assert.deepEqual(await service.listByPhone(''), []);
});
