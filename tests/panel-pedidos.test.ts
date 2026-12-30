import '@angular/compiler';
import { Injector } from '@angular/core';
import { createClient } from '@supabase/supabase-js';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Order } from '../src/app/core/models/order.model';
import { OrderChangedError, OrderService } from '../src/app/core/services/order.service';
import { SupabaseService } from '../src/app/core/services/supabase.service';
import { groupByStage, matchingOrders, searchText } from '../src/app/features/admin/orders/order-stages';
import { kitchenDetail, kitchenList, kitchenText, unitsLabel } from '../src/app/features/admin/shared/kitchen-list';
import { customerMessage, deliveryChangeMessage, rescheduleMessage, toOrderView } from '../src/app/features/admin/shared/order-view';
import { DEFAULT_RULES, deliverySlots } from '../src/app/shared/utils/delivery-slots';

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

test('un «Deshacer» a medias no deja un pedido por pagar como cobrado', async () => {
  const { base, service } = open();
  // Se guardó el estado y se cayó la señal antes de tocar el pago.
  base.network = ['ok', 'lost'];
  await assert.rejects(service.undoStatus(pending, 'payment_validated'));
  assert.deepEqual([base.order['status'], base.paid], ['pending_payment', true]);
  const half = { ...pending, paymentValidated: true, orderNumber: 'DPB-1', customerName: 'Ana', customerPhone: '', address: '', items: [] };
  assert.equal(toOrderView(half as unknown as Order).paid, false);
  // Si lo vuelven a confirmar y a deshacer, queda bien.
  base.order['status'] = 'payment_validated';
  await service.undoStatus({ ...pending, paymentValidated: true }, 'payment_validated');
  assert.deepEqual([base.order['status'], base.paid], ['pending_payment', false]);
});

const view = (number: string, customerName: string, status: Order['status'], extra: Partial<Order> = {}) =>
  toOrderView({
    id: number, orderNumber: `DPB-${number}`, customerName, customerPhone: '+57 300 111 2222', address: 'Calle 1 # 2-3',
    deliveryDate: '2099-01-10', deliveryTime: '15:00', items: [], subtotal: 0, shippingCost: 0, total: 0, status, ...extra,
  });

test('la búsqueda mira todas las pestañas y dice dónde está cada pedido', () => {
  const views = [
    view('100001', 'Ana Prueba', 'delivered', { updatedAt: '2099-01-01' }),
    view('100002', 'Ana Prueba', 'preparing'),
    view('100003', 'Luis Prueba', 'pending_payment', { customerPhone: '310 999 8877' }),
    view('100004', 'Ana Prueba', 'cancelled', { updatedAt: '2099-01-02' }),
  ];
  const search = (query: string, limit = 24) =>
    groupByStage(matchingOrders(views, searchText(query)), limit).map((g) => [g.label, ...g.views.map((v) => v.order.id)].join(' '));
  assert.deepEqual(search('ana'), ['En cocina 100002', 'Historial 100004 100001']);
  assert.deepEqual(search('#DPB-100001'), ['Historial 100001']);
  assert.deepEqual(search('9998877'), ['Verificar pago 100003']);
  assert.deepEqual(search('nadie'), []);
  const [, history] = groupByStage(matchingOrders(views, 'ana'), 1);
  assert.deepEqual([history.views.length, history.total], [1, 2]);
});

test('la búsqueda entiende nombres sin tildes, el valor del comprobante y el celular con +57', () => {
  const views = [
    view('100001', 'Lucía Gómez', 'pending_payment', { total: 68000, customerPhone: '3015550008' }),
    view('100002', 'Andrés  Núñez', 'pending_payment', { total: 168000, customerPhone: '3024440009' }),
    // Pagó 50.000 y después le subieron el domicilio.
    view('100003', 'Rosa Prueba', 'preparing', { total: 54000, balanceDue: 4000 }),
  ];
  const search = (query: string) => matchingOrders(views, searchText(query)).map((v) => v.order.id).join(' ');
  for (const [query, found] of [
    ['gomez', '100001'], ['Lucia Gómez', '100001'], ['andres nunez', '100002'],
    ['68000', '100001'], ['68.000', '100001'], ['$68.000', '100001'], ['$ 68.000,00', '100001'],
    ['50.000', '100003'], ['54000', '100003'], ['8000', ''],
    ['+57 301 555 0008', '100001'], ['573015550008', '100001'], ['+57 3024', '100002'], ['555 0008', '100001'],
    ['dpb 100002', '100002'], ['DPB100002', '100002'], ['# 100002', '100002'],
  ]) {
    assert.equal(search(query), found, query);
  }
});

test('cambiar la fecha guarda día y hora, y no pisa otra fecha puesta desde otro teléfono', async () => {
  const { base, service } = open();
  const seen = { ...pending, status: 'payment_validated' } as Order;
  const move = (order: Order, date: string) => service.updateDelivery(order, { when: { date, time: '09:30' }, place: null });
  await move(seen, '2099-01-12');
  assert.deepEqual([base.order['delivery_date'], base.order['delivery_time'], base.order['status']], ['2099-01-12', '09:30', 'payment_validated']);
  await assert.rejects(move(seen, '2099-01-20'), OrderChangedError);
  assert.equal(base.order['delivery_date'], '2099-01-12');
  // Un pedido viejo sin hora también se puede mover, aunque se pierda la primera respuesta.
  base.order['delivery_time'] = null;
  const noTime = { ...seen, deliveryDate: '2099-01-12', deliveryTime: null } as unknown as Order;
  base.network = ['lost-answer'];
  await assert.rejects(move(noTime, '2099-01-15'), (err) => !(err instanceof OrderChangedError));
  await move(noTime, '2099-01-15');
  assert.deepEqual([base.order['delivery_date'], base.order['delivery_time']], ['2099-01-15', '09:30']);
});

test('horas de entrega: cada 30 minutos, con la primera y la última', () => {
  const slots = deliverySlots(DEFAULT_RULES);
  assert.deepEqual([slots[0], slots[1], slots.at(-1), slots.length], ['07:00', '07:30', '20:00', 27]);
  assert.deepEqual(deliverySlots({ firstTime: '09:30', lastTime: '10:30' }), ['09:30', '10:00', '10:30']);
  assert.deepEqual(deliverySlots({ firstTime: '09:00', lastTime: '09:00' }), ['09:00']);
});

test('el aviso de pago confirmado no termina la hora con dos puntos', () => {
  const paid = view('100005', 'Ana Prueba', 'payment_validated');
  assert.match(customerMessage(paid, 'payment_validated', 58000), /para el sábado 10 de enero a las 3:00 p\. m\. Puedes/);
  assert.match(customerMessage({ ...paid, deliveryPhrase: '' }, 'payment_validated', 58000), /para la fecha acordada\. Puedes/);
});

test('el aviso al cliente dice la fecha nueva', () => {
  const moved = view('100005', 'Ana Prueba', 'preparing');
  assert.match(rescheduleMessage(moved), /^¡Hola Ana! Tu pedido #DPB-100005 quedó para el sábado 10 de enero a las 3:00 p\. m\. Puedes/);
  assert.match(deliveryChangeMessage(moved, 0, true), /Calle 1 # 2-3\. La entrega queda para el sábado 10 de enero a las 3:00 p\. m\. El domicilio/);
  assert.doesNotMatch(deliveryChangeMessage(moved, 0), /La entrega queda/);
});

test('la lista de cocina suma por producto y separa lo que está por pagar', () => {
  const items = (quantity: number, productName = 'Combo 50', category = 'party') =>
    [{ productId: 'p', productName, quantity, units: 50, unitPrice: 1, subtotal: 1, category }] as unknown as Order['items'];
  const views = [
    view('1', 'Ana Prueba', 'preparing', { items: items(2), fried: true, deliveryTime: '16:00', notes: 'Sin\npicante' }),
    view('2', 'Luis Prueba', 'payment_validated', { items: items(1), fried: true, deliveryTime: '09:00' }),
    view('3', 'Eva Prueba', 'payment_validated', { items: items(1), fried: false }),
    view('4', 'Paz Prueba', 'pending_payment', { items: items(8), fried: true }),
    // No se cocinan: ya salió, cancelado y de otro día.
    view('5', 'Sol Prueba', 'on_the_way', { items: items(9) }),
    view('6', 'Mar Prueba', 'cancelled', { items: items(9) }),
    view('7', 'Gil Prueba', 'preparing', { items: items(9), deliveryDate: '2099-01-11' }),
  ];
  const list = kitchenList(views, '2099-01-10', '2098-12-01');
  const lines = (part: typeof list.confirmed) => part.map((l) => `${l.quantity} ${l.name} ${kitchenDetail(l)}`);
  assert.deepEqual(lines(list.confirmed), ['3 Combo 50 150 unidades · fritos', '1 Combo 50 50 unidades · congelados']);
  assert.deepEqual(lines(list.unpaid), ['8 Combo 50 400 unidades · fritos']);
  assert.deepEqual(list.orders.map((v) => v.order.id), ['2', '3', '4', '1']);
  assert.equal(unitsLabel(list.units), '200 confirmadas · 400 por pagar');
  assert.equal(unitsLabel({ confirmed: 0, unpaid: 50 }), '50 por pagar');
  assert.equal(
    kitchenText(list),
    [
      'Para preparar: Sábado 10 de enero',
      '',
      'CONFIRMADO: 200 unidades',
      '• 3× Combo 50 (150 unidades · fritos)',
      '• 1× Combo 50 (50 unidades · congelados)',
      '',
      'POR PAGAR: 400 unidades',
      '• 8× Combo 50 (400 unidades · fritos)',
      '',
      'PEDIDOS',
      '• 9:00 a. m., Luis Prueba: 1× Combo 50, fritos',
      '• 3:00 p. m., Eva Prueba: 1× Combo 50',
      '• 3:00 p. m., Paz Prueba (por pagar): 8× Combo 50, fritos',
      '• 4:00 p. m., Ana Prueba: 2× Combo 50, fritos',
      '  Nota: Sin picante',
    ].join('\n'),
  );

  // Lo atrasado sin cocinar entra en la lista de hoy, y solo en la de hoy.
  const late = [...views, view('8', 'Leo Prueba', 'preparing', { items: items(2), deliveryDate: '2020-01-09' })];
  assert.equal(kitchenList(late, '2099-01-10', '2098-12-01').units.confirmed, 200);
  const today = kitchenList(late, '2099-01-10', '2099-01-10');
  assert.deepEqual([today.units.confirmed, today.orders[0].order.id], [300, '8']);
  assert.match(kitchenText(today), /• Atrasado, jue 9 · 3:00 p\. m\., Leo Prueba/);
});
