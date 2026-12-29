import '@angular/compiler';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { Order, OrderItem } from '../src/app/core/models/order.model';
import { isShippingToConfirm } from '../src/app/core/models/shipping.model';
import { OrderStateService } from '../src/app/core/services/order-state.service';
import { normalizeOrderNumber } from '../src/app/shared/utils/format';
import { isMissingScreen } from '../src/app/shared/utils/missing-screen';
import { CART_KEY, readLastOrder, readOrderDraft, readSavedCart, writeLastOrder } from '../src/app/shared/utils/order-draft';
import { colombianMobile } from '../src/app/shared/utils/phone';

const store = new Map<string, string>();
const storage = (map: Map<string, string>) =>
  ({
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  }) as Storage;
globalThis.sessionStorage = storage(store);
/** Lo que queda en el celular al cerrar la pestaña. */
const phone = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { value: storage(phone), configurable: true });
/** Las pestañas abiertas se enteran de lo que cambia otra. */
let tabs: ((event: { key: string }) => void)[] = [];
globalThis.window = { addEventListener: (_: string, fn: (typeof tabs)[number]) => void tabs.push(fn) } as never;

const item = { productId: 'p1', productName: 'Combo 50', quantity: 2, unitPrice: 50000, subtotal: 100000 } as OrderItem;
const order = {
  customerName: 'Ana Prueba',
  customerPhone: '3001112222',
  address: 'Calle 1 # 2-3',
  deliveryDate: '2027-01-10',
  deliveryTime: '15:00',
  paymentMethod: 'nequi',
  items: [item],
  total: 104000,
} as Order;
const delivery = { ...order, notes: '', place: null };

beforeEach(() => {
  store.clear();
  phone.clear();
  tabs = [];
});

test('si el celular recarga la página, el pedido y el envío abierto siguen ahí', () => {
  const before = new OrderStateService();
  before.setQuantity('p1', 2);
  before.setItems([item]);
  before.setDeliveryDraft({ ...delivery, address: 'Calle 1' });
  before.setDelivery(delivery);
  before.setPaymentMethod('bancolombia');
  before.setShipping({ cost: 4000, label: 'Domicilio en Malambo', town: 'Malambo', point: { lat: 1, lng: 2 }, zone: 'malambo' });
  before.setCoupon({ code: 'HOLA' });
  const sent = before.startAttempt(order);
  // Preparar no es enviar: si recarga antes, no hay nada por confirmar.
  assert.equal(new OrderStateService().hasOpenAttempt(), false);
  before.markSent(sent.id, order);

  const after = new OrderStateService();
  assert.deepEqual(after.cart(), { p1: 2 });
  assert.equal(after.subtotal(), 100000);
  assert.equal(after.delivery()?.address, 'Calle 1 # 2-3');
  assert.equal(after.deliveryDraft()?.address, 'Calle 1');
  assert.equal(after.paymentMethod(), 'bancolombia');
  assert.deepEqual([after.shippingCost(), after.shippingTown(), after.shippingUnknown()], [4000, 'Malambo', false]);
  assert.equal(after.coupon()?.code, 'HOLA');
  // Volver a tocar «Confirmar» repite el mismo envío.
  assert.deepEqual(after.startAttempt(order), { id: sent.id, order, retry: true, previous: null, changed: false });

  after.clearCart();
  assert.equal(new OrderStateService().hasItems(), false);
  assert.equal(readOrderDraft(), null);
});

test('un pedido a medias de ayer o ilegible no se retoma', () => {
  new OrderStateService().setItems([item]);
  assert.ok(readOrderDraft());
  assert.equal(readOrderDraft(Date.now() + 25 * 60 * 60 * 1000), null);
  // Trae nombre, celular y dirección: tampoco se queda guardado.
  assert.equal(store.size, 0);
  new OrderStateService().setItems([item]);
  store.forEach((_, key) => store.set(key, '{"version":1'));
  assert.equal(new OrderStateService().hasItems(), false);
});

test('al cerrar la pestaña quedan los productos y cantidades, y nada del cliente', () => {
  const state = new OrderStateService();
  state.setQuantity('p1', 2);
  state.setItems([item]);
  state.setDeliveryDraft(delivery);
  state.setDelivery(delivery);
  const { cart, savedAt } = JSON.parse(phone.get(CART_KEY) ?? '') as { cart: unknown; savedAt: number };
  assert.deepEqual(cart, { p1: 2 });
  assert.doesNotMatch([...phone.values()].join(), /Ana|300111|Calle/);

  store.clear();
  const back = new OrderStateService();
  assert.deepEqual([back.cart(), back.hasItems(), back.delivery(), back.deliveryDraft()], [{ p1: 2 }, false, null, null]);

  const days = (n: number) => savedAt + n * 24 * 60 * 60 * 1000;
  assert.ok(readSavedCart(days(2)));
  assert.equal(readSavedCart(days(3)), null);

  // Al crear el pedido se vacía, también para la próxima visita.
  back.clearCart();
  assert.deepEqual(new OrderStateService().cart(), {});
});

test('si cierra la pestaña sin saber si el pedido quedó guardado, no crea otro', () => {
  const state = new OrderStateService();
  state.setQuantity('p1', 2);
  const sent = state.startAttempt(order);
  state.markSent(sent.id, order);
  // Se recuerda el envío, no quién lo hizo.
  assert.doesNotMatch([...phone.values()].join(), /Ana|300111|Calle/);

  store.clear();
  const back = new OrderStateService();
  const again = back.startAttempt(order);
  // Mismo identificador, y antes de mandarlo se pregunta por el anterior.
  assert.deepEqual([again.id, again.retry, again.changed, again.previous?.total], [sent.id, false, false, 104000]);
  assert.equal(again.remembered, true);
  assert.equal(back.startAttempt({ ...order, items: [{ ...item, quantity: 5 }] }).changed, true);

  // Ya se supo: lo que no iba en él sigue en el carrito y el siguiente es otro pedido.
  back.setQuantity('p2', 3);
  back.clearCart(again.id, { p1: 2 });
  assert.deepEqual(back.cart(), { p2: 3 });
  assert.notEqual(back.startAttempt(order).id, sent.id);
  // Lo mismo si el servidor lo rechazó.
  back.markSent('otro', order);
  back.endAttempt();
  store.clear();
  assert.notEqual(new OrderStateService().startAttempt(order).id, 'otro');
});

test('el último pedido se recuerda para repetirlo: productos, cantidades y nada del cliente', () => {
  assert.equal(readLastOrder(), null);
  const line = (productId: string | null, productName: string, quantity: number) => ({ ...item, productId, productName, quantity });
  writeLastOrder([
    line('p1', 'Combo 50 · 25 empanadas + 25 deditos', 2),
    line('p2', 'Desayuno · Mixta · 12 und', 1),
    line(null, 'Picadas fritas (100 und)', 1),
  ]);
  const last = readLastOrder();
  assert.deepEqual(last, { cart: { p1: 2, p2: 1 }, names: { p1: 'Combo 50', p2: 'Mixta' }, fried: true });
  assert.doesNotMatch([...phone.values()].join(), /Ana|300111|Calle|50000/);

  // Cambia lo que había, y el aviso de lo retirado empieza de cero.
  const state = new OrderStateService();
  state.setQuantity('p3', 4, 'Bandeja');
  state.removeUnavailable(['p3']);
  state.setQuantity('p4', 1);
  state.replaceSelection(last!);
  assert.deepEqual([state.cart(), state.fried(), state.removed()], [{ p1: 2, p2: 1 }, true, []]);
  assert.equal(state.selectionKey(), state.selectionKey({ p2: 1, p1: 2 }, true));
  // También al cerrar la pestaña.
  store.clear();
  assert.deepEqual(new OrderStateService().cart(), { p1: 2, p2: 1 });

  phone.forEach((_, key) => phone.set(key, '{"version":1,"cart":{"a":-1,"b":"x"}}'));
  assert.equal(readLastOrder(), null);
});

test('un carrito guardado dañado no rompe la tienda ni pide cantidades imposibles', () => {
  const savedAt = Date.now();
  for (const bad of ['{"version":1', 'null', '[]', '7', '{"version":1,"cart":{"p1":2}}', `{"version":1,"savedAt":${savedAt},"cart":"x"}`]) {
    phone.set(CART_KEY, bad);
    assert.deepEqual(new OrderStateService().cart(), {}, bad);
  }
  phone.set(CART_KEY, JSON.stringify({ version: 1, savedAt, cart: { a: 2, b: -1, c: 'x', d: 1.5, e: 9999, f: null } }));
  assert.deepEqual(new OrderStateService().cart(), { a: 2, e: 30 });
});

test('varias pestañas: comparten el carrito, sin tocar un pedido que ya se está confirmando', () => {
  const openTab = () => {
    store.clear();
    const state = new OrderStateService();
    const follow = tabs.at(-1);
    return { state, notify: () => follow?.({ key: CART_KEY }) };
  };
  const a = openTab();
  a.state.setQuantity('p1', 1);
  const b = openTab();
  assert.deepEqual(b.state.cart(), { p1: 1 });

  // «b» va a la entrega; «a» sigue agregando: el pedido de «b» no cambia.
  b.state.setItems([item]);
  a.state.setQuantity('p2', 3);
  b.notify();
  assert.deepEqual(b.state.cart(), { p1: 1 });

  // «b» lo confirma: queda lo que «a» agregó después, sin repetir lo ya pedido.
  b.state.clearCart();
  assert.deepEqual([readSavedCart()?.cart, b.state.cart()], [{ p2: 3 }, { p2: 3 }]);
  a.notify();
  assert.deepEqual(a.state.cart(), { p2: 3 });

  // «a» pide el resto: «b», que no tiene nada en curso, queda vacía.
  a.state.clearCart();
  b.notify();
  assert.deepEqual(b.state.cart(), {});
});

test('una pestaña que el celular recarga no revive un carrito ya pedido en otra', () => {
  const clock = Date.now();
  const old = { cart: { p1: 1 }, fried: false, items: [], shipping: {}, version: 1, savedAt: clock - 1000 };
  store.set('delisana.order-draft', JSON.stringify(old));
  phone.set(CART_KEY, JSON.stringify({ version: 1, savedAt: clock, cart: {} }));
  assert.deepEqual(new OrderStateService().cart(), {});
  // Con la entrega empezada manda lo de esta pestaña.
  store.set('delisana.order-draft', JSON.stringify({ ...old, items: [item] }));
  assert.deepEqual(new OrderStateService().cart(), { p1: 1 });
});

test('«Hacer otro pedido» no borra lo que ya se eligió para el siguiente', () => {
  const state = new OrderStateService();
  state.setConfirmedOrder({ orderNumber: 'DPB-1', total: 1, deliveryDate: '', deliveryTime: '', paymentMethod: 'nequi' });
  state.setQuantity('p1', 2);
  state.reset();
  assert.deepEqual([state.cart(), state.confirmedOrder()], [{ p1: 2 }, null]);
});

test('cambiar algo tras un envío sin respuesta no crea otro identificador', () => {
  const state = new OrderStateService();
  const first = state.startAttempt(order);
  state.markSent(first.id, order);
  const changed = { ...order, paymentMethod: 'bancolombia' } as Order;

  const second = state.startAttempt(changed);
  assert.deepEqual([second.id, second.retry, second.previous], [first.id, false, order]);
  // Mientras no se sepa del primero, sigue siendo el anterior.
  assert.equal(state.startAttempt(changed).previous, order);

  state.markSent(second.id, changed);
  assert.deepEqual(state.startAttempt(changed), { id: first.id, order: changed, retry: true, previous: null, changed: false });

  state.endAttempt();
  assert.notEqual(state.startAttempt(order).id, first.id);
});

test('domicilio de una zona sin ubicar: se muestra el valor, por confirmar', () => {
  const state = new OrderStateService();
  state.setShipping({ cost: 4000, label: 'Zona por confirmar', zone: 'unknown' });
  assert.deepEqual([state.shippingUnknown(), state.shippingCost()], [true, 4000]);
  assert.equal(isShippingToConfirm(state.shippingLabel()), true);
  state.setShippingUnknown();
  assert.deepEqual([state.shippingUnknown(), state.shippingCost()], [true, 0]);
  assert.equal(isShippingToConfirm(state.shippingLabel()), true);
  assert.equal(isShippingToConfirm('Domicilio en Malambo'), false);
});

test('número de pedido como lo escriba el cliente', () => {
  for (const raw of ['DPB-123456', '#DPB-123456', ' dpb 123456 ', 'DPB123456', '123456', '# 123456']) {
    assert.equal(normalizeOrderNumber(raw), 'DPB-123456', raw);
  }
  assert.equal(normalizeOrderNumber(''), '');
  assert.equal(normalizeOrderNumber('hola'), 'HOLA');
});

test('celular: 10 números que empiezan por 3, con o sin +57', () => {
  for (const raw of ['300 123 4567', '+57 300 123 4567', '573001234567', '0057 3001234567', '(300) 123-4567']) {
    assert.equal(colombianMobile(raw), '3001234567', raw);
  }
  for (const raw of ['', '3001234', '30012345678', '6053001234', '57300123456']) {
    assert.equal(colombianMobile(raw), null, raw);
  }
});

test('pantalla que no se descargó, como lo dice cada navegador', () => {
  for (const message of [
    'Failed to fetch dynamically imported module: https://x/chunk-A.js',
    'error loading dynamically imported module: https://x/chunk-A.js',
    'Importing a module script failed.',
    "'text/html' is not a valid JavaScript MIME type.",
  ]) {
    assert.equal(isMissingScreen(new TypeError(message)), true, message);
  }
  assert.equal(isMissingScreen(new Error('Cannot read properties of undefined')), false);
});
