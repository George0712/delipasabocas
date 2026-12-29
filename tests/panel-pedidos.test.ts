import '@angular/compiler';
import { Injector } from '@angular/core';
import { createClient } from '@supabase/supabase-js';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Order } from '../src/app/core/models/order.model';
import { OrderChangedError, OrderService } from '../src/app/core/services/order.service';
import { SupabaseService } from '../src/app/core/services/supabase.service';

type Row = Record<string, string | number | boolean | null>;

/** La base vista por el panel: filtra y cambia filas con las peticiones reales del cliente. */
class Base {
  readonly tables: Record<string, Row[]> = {
    orders: [{ id: 'p1', status: 'payment_validated', total: 120000, delivery_date: '2099-01-10', delivery_time: '15:00' }],
    payments: [{ id: 'g1', order_id: 'p1', validated: true, validated_at: '2099-01-08' }],
  };
  /** Qué le pasa a cada cambio: no llega, o llega y se pierde la respuesta. */
  network: ('ok' | 'lost' | 'lost-answer')[] = [];

  readonly client = createClient('http://localhost', 'prueba', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (input, init) => this.answer(new URL(String(input)), init) },
  });

  private async answer(url: URL, init?: RequestInit): Promise<Response> {
    const network = init?.method === 'PATCH' ? (this.network.shift() ?? 'ok') : 'ok';
    if (network === 'lost') {
      throw new TypeError('Failed to fetch');
    }
    const rows = this.tables[url.pathname.split('/').pop() ?? ''].filter((row) =>
      [...url.searchParams].every(([column, filter]) =>
        column === 'select' || (filter === 'is.null' ? row[column] === null : row[column] !== null && filter === `eq.${row[column]}`),
      ),
    );
    if (init?.method === 'PATCH') {
      rows.forEach((row) => Object.assign(row, JSON.parse(String(init.body))));
    }
    if (network === 'lost-answer') {
      throw new TypeError('Failed to fetch');
    }
    return new Response(JSON.stringify(rows), { status: 200, headers: { 'content-type': 'application/json' } });
  }

  get order(): Row {
    return this.tables['orders'][0];
  }

  get paid(): unknown {
    return this.tables['payments'][0]['validated'];
  }
}

function open() {
  const base = new Base();
  const injector = Injector.create({
    providers: [
      { provide: SupabaseService, useValue: base },
      { provide: OrderService, useClass: OrderService, deps: [] },
    ],
  });
  return { base, service: injector.get(OrderService) };
}

/** El pedido como se veía antes de confirmar su pago. */
const pending = {
  id: 'p1',
  status: 'pending_payment',
  total: 120000,
  paymentValidated: false,
  deliveryDate: '2099-01-10',
  deliveryTime: '15:00',
} as Order;

test('deshacer devuelve el estado y el pago', async () => {
  const { base, service } = open();
  await service.undoStatus(pending, 'payment_validated');
  assert.deepEqual([base.order['status'], base.paid], ['pending_payment', false]);
});

test('deshacer un paso posterior no toca el pago', async () => {
  const { base, service } = open();
  base.order['status'] = 'delivered';
  await service.undoStatus({ ...pending, status: 'on_the_way', paymentValidated: true }, 'delivered');
  assert.deepEqual([base.order['status'], base.paid], ['on_the_way', true]);
});

test('deshacer no pisa lo que se cambió desde otro teléfono', async () => {
  const { base, service } = open();
  base.order['status'] = 'preparing';
  await assert.rejects(service.undoStatus(pending, 'payment_validated'), OrderChangedError);
  assert.deepEqual([base.order['status'], base.paid], ['preparing', true]);
  // Le corrigieron el domicilio a un pedido ya pagado: tiene un saldo que no se puede perder.
  Object.assign(base.order, { status: 'payment_validated', total: 124000 });
  await assert.rejects(service.undoStatus(pending, 'payment_validated'), OrderChangedError);
  assert.deepEqual([base.order['status'], base.paid], ['payment_validated', true]);
});

test('deshacer con mala señal se puede repetir', async () => {
  const { base, service } = open();
  base.network = ['lost'];
  await assert.rejects(service.undoStatus(pending, 'payment_validated'), (err) => !(err instanceof OrderChangedError));
  assert.equal(base.order['status'], 'payment_validated');
  // El estado se guardó pero se perdió la respuesta: al repetir termina con el pago.
  base.network = ['lost-answer'];
  await assert.rejects(service.undoStatus(pending, 'payment_validated'), (err) => !(err instanceof OrderChangedError));
  assert.deepEqual([base.order['status'], base.paid], ['pending_payment', true]);
  await service.undoStatus(pending, 'payment_validated');
  assert.deepEqual([base.order['status'], base.paid], ['pending_payment', false]);
});
