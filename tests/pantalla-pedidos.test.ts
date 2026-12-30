// La pantalla de Pedidos y lo que lleva a ella, sobre una base en memoria.
import { Base, openScreen, settle } from './panel-falso';
import { signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Order } from '../src/app/core/models/order.model';
import { AdminOrdersStore } from '../src/app/core/services/admin-orders.store';
import { Orders } from '../src/app/features/admin/orders/orders';
import { closedDayRow } from '../src/app/features/admin/settings/settings';

const order = (number: string, status: Order['status'], deliveryDate: string, extra: Partial<Order> = {}): Order => ({
  id: number, orderNumber: `DPB-${number}`, customerName: `Cliente ${number}`, customerPhone: '3001112222', address: 'Calle 1 # 2-3',
  deliveryDate, deliveryTime: '15:00', items: [], subtotal: 0, shippingCost: 0, total: 62000, status, paymentMethod: 'nequi', ...extra,
});

/** Los parámetros de la dirección, que la pantalla lee y cambia. */
class Url {
  readonly params = new BehaviorSubject(new Map<string, string>());
  readonly route = { queryParamMap: this.params, snapshot: { queryParamMap: { get: (key: string) => this.params.value.get(key) ?? null } } };
  readonly router = {
    navigate: (_: unknown, { queryParams }: { queryParams: Record<string, string | null> }) => {
      const next = new Map(this.params.value);
      Object.entries(queryParams).forEach(([key, value]) => (value === null ? next.delete(key) : next.set(key, value)));
      this.params.next(next);
      return Promise.resolve(true);
    },
  };

  constructor(params: Record<string, string>) {
    this.params.next(new Map(Object.entries(params)));
  }
}

async function open(params: Record<string, string>, orders: Order[], actions: Partial<AdminOrdersStore> = {}) {
  const store = {
    orders: signal(orders), loaded: signal(true), loading: signal(false), failed: signal(false), hasMoreHistory: signal(false),
    start: () => undefined, load: () => Promise.resolve(), ...actions,
  };
  const url = new Url(params);
  const screen = await openScreen(new Base({ business_settings: [{ id: 1 }] }), Orders, [
    { provide: AdminOrdersStore, useValue: store },
    { provide: ActivatedRoute, useValue: url.route },
    { provide: Router, useValue: url.router },
  ]);
  const seen = () => screen.groups().map((g) => [g.label, ...g.views.map((v) => v.order.id)].join(' '));
  return { screen, store, url, seen };
}

test('un día cerrado cuenta los mismos pedidos que abre', async () => {
  const orders = [
    order('1', 'pending_payment', '2099-12-31'),
    order('2', 'preparing', '2099-12-31T00:00:00'),
    order('3', 'delivered', '2099-12-31'),
    order('4', 'cancelled', '2099-12-31'),
    order('5', 'preparing', '2098-12-31'),
    order('6', 'payment_validated', '2099-12-30'),
  ];
  const row = closedDayRow('2099-12-31', orders);
  assert.equal(row.link?.text, 'Ver los 2 pedidos de ese día');
  const { screen, url, seen } = await open(row.link.params, orders);
  assert.deepEqual(seen(), ['Verificar pago 1', 'En cocina 2']);
  assert.equal(screen.dayLabel(screen.day()), 'Entrega: jueves 31 de diciembre');
  // Buscar mira todos los pedidos; quitar el día vuelve a la lista completa.
  screen.setQuery('cliente 5');
  assert.deepEqual([seen(), url.params.value.has('dia')], [['En cocina 5'], false]);
  screen.setQuery('');
  await url.router.navigate([], { queryParams: row.link.params });
  screen.showAll();
  assert.equal(screen.groups().flatMap((g) => g.views).length, 4);

  assert.equal(closedDayRow('2099-12-30', orders).link?.text, 'Ver el pedido de ese día');
  assert.equal(closedDayRow('2099-01-01', orders).link, null);
});

test('en «Por preparar» el botón de cocina sale por día, desde dos pedidos y nunca en los atrasados', async () => {
  const { screen } = await open({ ver: 'preparar' }, [
    order('1', 'payment_validated', '2020-01-01'), order('2', 'payment_validated', '2020-01-01'),
    order('3', 'payment_validated', '2099-12-30'), order('4', 'payment_validated', '2099-12-30'),
    order('5', 'pending_payment', '2099-12-30'), order('6', 'payment_validated', '2099-12-31'),
  ]);
  assert.deepEqual(screen.groups().map((g) => [g.label, g.views.length, g.day]), [
    ['Atrasados', 2, undefined], ['Miércoles 30 de diciembre', 2, '2099-12-30'], ['Jueves 31 de diciembre', 1, undefined],
  ]);
  screen.setTab('activos');
  assert.ok(screen.groups().every((g) => !g.day));
});
