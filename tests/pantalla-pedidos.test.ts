// La pantalla de Pedidos y lo que lleva a ella, sobre una base en memoria.
import { Base, openScreen, settle } from './panel-falso';
import { OrdersServer } from './servidor-pedidos';
import { signal, WritableSignal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Order } from '../src/app/core/models/order.model';
import { AdminOrdersStore } from '../src/app/core/services/admin-orders.store';
import { OrderChangedError, OrderRejectedError } from '../src/app/core/services/order.service';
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

/** Guarda los cambios de estado como el servidor: solo si el pedido sigue como se veía. */
function saving(orders: WritableSignal<Order[]>) {
  const move = (id: string | undefined, from: Order['status'], to: Order['status']) => {
    if (orders().find((o) => o.id === id)?.status !== from) {
      return Promise.reject(new OrderChangedError());
    }
    orders.update((list) => list.map((o) => (o.id === id ? { ...o, status: to } : o)));
    return Promise.resolve();
  };
  return {
    orders,
    setStatus: (o: Order, to: Order['status']) => move(o.id, o.status, to),
    confirmPayment: (o: Order) => move(o.id, o.status, 'payment_validated').then(() => 'done', () => 'changed'),
    undoStatus: (o: Order, applied: Order['status']) => move(o.id, applied, o.status),
  };
}

test('verificar pagos seguidos: cada uno queda en su sitio con su aviso y su «Deshacer»', async () => {
  const orders = signal([
    order('1', 'pending_payment', '2099-12-30', { deliveryTime: '09:00' }),
    order('2', 'pending_payment', '2099-12-30', { deliveryTime: '10:00' }),
    order('3', 'pending_payment', '2099-12-31'),
    order('4', 'payment_validated', '2099-12-30'),
  ]);
  const { screen, seen, url } = await open({ ver: 'verificar' }, [], saving(orders) as unknown as Partial<AdminOrdersStore>);
  const card = (id: string) => screen.groups().flatMap((g) => g.views).find((v) => v.order.id === id)!;
  const confirm = (id: string) => screen.advance(card(id), 'payment_validated');
  const statuses = () => orders().map((o) => o.status);
  const inPlace = ['Miércoles 30 de diciembre 1 2', 'Jueves 31 de diciembre 3'];

  await confirm('1');
  await confirm('2');
  assert.deepEqual(seen(), inPlace);
  assert.deepEqual(screen.groups().map((g) => g.total), [0, 1]);
  assert.deepEqual(statuses(), ['payment_validated', 'payment_validated', 'pending_payment', 'payment_validated']);
  assert.equal(screen.toast(), null);
  assert.match(decodeURIComponent(card('1').whatsappHref), /Confirmamos el pago de tu pedido #DPB-1 /);

  // El primero también se puede deshacer, aunque ya se confirmó otro.
  await screen.undoStatus(screen.justConfirmed(card('1'))!, 'payment_validated');
  assert.equal(statuses()[0], 'pending_payment');
  assert.deepEqual([seen(), screen.justConfirmed(card('1')), screen.toast()?.title], [inPlace, null, 'Cambio deshecho']);

  // Si otro teléfono lo movió, ya no está aquí y «Deshacer» no lo devuelve.
  const before = screen.justConfirmed(card('2'))!;
  orders.update((list) => list.map((o) => (o.id === '2' ? { ...o, status: 'preparing' } : o)));
  assert.deepEqual(seen(), ['Miércoles 30 de diciembre 1', 'Jueves 31 de diciembre 3']);
  await screen.undoStatus(before, 'payment_validated');
  assert.deepEqual([statuses()[1], screen.toast()?.title], ['preparing', 'El pedido #DPB-2 ya había cambiado']);

  // Al salir de la pestaña se van los confirmados, y en las demás sigue el aviso de siempre.
  await confirm('3');
  screen.setTab('activos');
  await settle();
  screen.setTab('verificar');
  assert.deepEqual(seen(), ['Miércoles 30 de diciembre 1']);
  url.params.next(new Map());
  await confirm('1');
  assert.deepEqual([screen.toast()?.title, typeof screen.toast()?.undo], ['Marcado como Pago validado', 'function']);
  screen.dismissToast();
});

test('con dos pagos confirmándose a la vez, ninguna tarjeta salta ni se puede enviar otra vez', async () => {
  const orders = signal([order('1', 'pending_payment', '2099-12-30'), order('2', 'pending_payment', '2099-12-31')]);
  const answers = new Map<string, () => void>();
  const sent: string[] = [];
  // La lista en vivo trae el cambio antes que la respuesta.
  const confirmPayment = (o: Order) => {
    sent.push(o.id!);
    orders.update((list) => list.map((x) => (x.id === o.id ? { ...x, status: 'payment_validated' } : x)));
    return new Promise((resolve) => answers.set(o.id!, () => resolve('done')));
  };
  const { screen, seen } = await open({ ver: 'verificar' }, [], { ...saving(orders), confirmPayment } as unknown as Partial<AdminOrdersStore>);
  const inPlace = ['Miércoles 30 de diciembre 1', 'Jueves 31 de diciembre 2'];
  const [first, second] = screen.groups().flatMap((g) => g.views);

  const waiting = [screen.advance(first, 'payment_validated'), screen.advance(second, 'payment_validated')];
  assert.deepEqual([seen(), screen.isBusy(first), screen.isBusy(second)], [inPlace, true, true]);
  await screen.advance(first, 'payment_validated');
  assert.deepEqual(sent, ['1', '2']);
  answers.get('2')!();
  await waiting[1];
  assert.deepEqual([seen(), screen.isBusy(first), screen.isBusy(second)], [inPlace, true, false]);
  answers.get('1')!();
  await waiting[0];
  assert.deepEqual([seen(), screen.isBusy(first)], [inPlace, false]);
});

test('al confirmar un pago sin respuesta se mira cómo quedó, y lo de otro teléfono no se toma como propio', async () => {
  const start = async () => {
    const server = new OrdersServer(['1', '2'].map((id) => order(id, 'pending_payment', '2099-12-30')));
    const url = new Url({ ver: 'verificar' });
    const screen = await openScreen(new Base({ business_settings: [{ id: 1 }] }), Orders, [
      ...server.providers, { provide: ActivatedRoute, useValue: url.route }, { provide: Router, useValue: url.router },
    ]);
    await server.store.load();
    const card = () => screen.groups().flatMap((g) => g.views).find((v) => v.order.id === '1');
    const before = card()!;
    const confirm = () => screen.advance(before, 'payment_validated');
    const undoable = () => !!card() && !!screen.justConfirmed(card()!);
    return { server, screen, card, before, confirm, undoable };
  };

  // Se guardó y se perdió la respuesta: su tarjeta queda como cualquier confirmada, aunque la lista no recargue.
  const saved = await start();
  saved.server.service.listForAdmin = () => Promise.reject(new Error('Failed to fetch'));
  saved.server.next.set('1', 'lost-answer');
  await saved.confirm();
  assert.deepEqual([saved.screen.toast(), saved.card()?.paid, saved.undoable()], [null, true, true]);
  await saved.screen.undoStatus(saved.screen.justConfirmed(saved.card()!)!, 'payment_validated');
  assert.equal(saved.server.statuses(), '1 pending_payment, 2 pending_payment');
  saved.screen.dismissToast();

  // No llegó: sigue pendiente.
  const lost = await start();
  lost.server.next.set('1', 'lost');
  await lost.confirm();
  assert.deepEqual([lost.screen.toast()?.title, lost.undoable()], ['El pago no quedó confirmado', false]);
  lost.screen.dismissToast();

  // Tampoco se pudo mirar: no afirma que falló, y repetir no lo confirma dos veces.
  const blind = await start();
  blind.server.next.set('1', 'lost-answer');
  blind.server.thenOffline = true;
  await blind.confirm();
  assert.deepEqual([blind.screen.toast()?.title, blind.undoable()], ['No sabemos si el pago quedó confirmado', false]);
  blind.server.offline = false;
  await blind.confirm();
  assert.deepEqual([blind.screen.toast()?.title, blind.server.tried], ['El pedido #DPB-1 ya había cambiado', ['1']]);
  blind.screen.dismissToast();

  // No se pudo mirar, pero la lista alcanzó a recargar y ya lo trae: vale lo que dice la lista.
  for (const [status, title, undoable] of [['payment_validated', undefined, true], ['cancelled', 'El pedido #DPB-1 ya había cambiado', false]] as const) {
    const listed = await start();
    listed.server.next.set('1', 'lost-answer');
    const { readStages } = listed.server.service;
    let reads = 0;
    let meanwhile: unknown[] = [];
    listed.server.service.readStages = async (ids) => {
      if (reads++ === 0) return readStages(ids);
      await listed.server.store.load(); // La que ya iba en marcha.
      listed.server.rows.get('1')!.status = status;
      await listed.server.store.load();
      meanwhile = [listed.card()?.order.status, listed.undoable()];
      throw new Error('Failed to fetch');
    };
    await listed.confirm();
    assert.deepEqual(meanwhile, [status, false]); // Seguía en su sitio mientras se sabía.
    assert.deepEqual([listed.screen.toast()?.title, listed.undoable()], [title, undoable]);
    listed.screen.dismissToast();
  }

  // Lo había confirmado otro teléfono: aquí no sale «Deshacer», aunque también falle la señal.
  const other = await start();
  other.server.rows.get('1')!.status = 'payment_validated';
  other.server.next.set('1', 'lost');
  await other.confirm();
  assert.deepEqual([other.screen.toast()?.title, other.undoable(), other.server.tried], ['El pedido #DPB-1 ya había cambiado', false, []]);
  other.screen.dismissToast();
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

test('llegar a un pedido desde un aviso no borra sin preguntar el que se está escribiendo', async () => {
  const { screen } = await open({}, [order('1', 'preparing', '2099-12-31')]);
  const answers = [false, true];
  let dismissed = 0;
  Object.assign(screen, { newSheet: () => ({ canClose: () => Promise.resolve(answers.shift()!), dismiss: () => void dismissed++ }) });
  for (const expected of [0, 1]) {
    screen['afterClosing'](() => undefined);
    await settle();
    assert.equal(dismissed, expected);
  }
});

test('si un producto cambió mientras se guardaba, se dice en la hoja y no se cierra', async () => {
  const one = order('1', 'preparing', '2099-12-31');
  const { screen } = await open({}, [one], { setItems: () => Promise.reject(new OrderRejectedError('price_changed', '1')) });
  const calls: string[] = [];
  Object.assign(screen, { itemsSheet: () => ({ dismiss: () => calls.push('cierra'), pricesChanged: () => calls.push('precios') }) });
  await screen.saveItems(screen.views()[0], { lines: [], fried: false, total: 1 });
  assert.deepEqual([calls, screen.toast()], [['precios'], null]);
});
