/** Envío del pedido con mala señal: el envío de «Entrega» y los servicios reales contra un servidor en memoria. */
import '@angular/compiler';
import { Injector, runInInjectionContext, signal, Type } from '@angular/core';
import { NavigationEnd, NavigationStart, Router } from '@angular/router';
import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';
import { Subject } from 'rxjs';

import { OrderItem } from '../src/app/core/models/order.model';
import { AddressSearchService } from '../src/app/core/services/address-search.service';
import { DEFAULT_RULES } from '../src/app/shared/utils/delivery-slots';
import { BusinessSettingsService } from '../src/app/core/services/business-settings.service';
import { CampaignService } from '../src/app/core/services/campaign.service';
import { CampaignSkinService } from '../src/app/core/services/campaign-skin.service';
import { CartService } from '../src/app/core/services/cart.service';
import { CatalogService } from '../src/app/core/services/catalog.service';
import { CouponService } from '../src/app/core/services/coupon.service';
import { OrderService } from '../src/app/core/services/order.service';
import { OrderStateService } from '../src/app/core/services/order-state.service';
import { ProductService } from '../src/app/core/services/product.service';
import { ScreenRecoveryService } from '../src/app/core/services/screen-recovery.service';
import { ShippingService } from '../src/app/core/services/shipping.service';
import { SupabaseService } from '../src/app/core/services/supabase.service';
import { OrderSubmission } from '../src/app/features/checkout/order-submission';
import { readPendingPayments } from '../src/app/shared/utils/pending-payments';
import { limitNotice, removedNotice } from '../src/app/shared/utils/removed-notice';

const memory = (): Storage => {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  } as Storage;
};
const listeners = new Map<string, () => void>();
const world = globalThis as unknown as Record<string, unknown>;
world['window'] = { addEventListener: (name: string, fn: () => void) => void listeners.set(name, fn) };
world['document'] = { visibilityState: 'visible', addEventListener: () => undefined };
mock.method(console, 'error', () => undefined);
mock.method(console, 'warn', () => undefined);

beforeEach(() => {
  world['sessionStorage'] = memory();
  world['localStorage'] = memory();
  world['fetch'] = () => Promise.reject(new Error('sin red en las pruebas'));
});

interface Answer {
  data: unknown;
  error: { message: string; details?: string | null } | null;
  status: number;
}
const LOST: Answer = { data: null, error: { message: 'Failed to fetch' }, status: 0 };
type Sent = Record<string, unknown>;

/** Lo que importa aquí de `create_order`: primero mira el identificador, luego los datos. */
class Server {
  readonly saved: (Sent & { number: string })[] = [];
  /** Peticiones de `create_order`, en orden. */
  readonly calls: string[] = [];
  /** Qué le pasa a cada petición: llega y se pierde la respuesta, o no llega. */
  network: ('ok' | 'lost-answer' | 'lost' | Promise<unknown>)[] = [];
  rejection: string | null = null;
  coupon: 'ok' | 'lost' | 'hangs' | Promise<unknown> = 'ok';
  /** Estado que el negocio le puso a los pedidos; `null` si no se puede consultar. */
  status: string | null = 'pending_payment';
  /** Consultas que no se quedan esperando para siempre. */
  readonly limited: string[] = [];
  private readonly couponPhones = new Set<string>();

  readonly client = {
    rpc: (name: string, args: Sent) => {
      const answer =
        name === 'check_coupon'
          ? this.checkCoupon(args)
          : name === 'get_order_status'
            ? this.orderStatus(String(args['p_order_number']))
            : this.createOrder(args);
      const run = answer as Promise<Answer> & { abortSignal?: (signal: AbortSignal) => Promise<Answer> };
      run.abortSignal = (signal) => (this.limited.push(name), assert.ok(signal), run);
      return run;
    },
  };

  private async orderStatus(number: string): Promise<Answer> {
    return this.status && this.saved.some((o) => o.number === number)
      ? { data: { order_number: number, status: this.status }, error: null, status: 200 }
      : LOST;
  }

  private async checkCoupon(args: Sent): Promise<Answer> {
    if (typeof this.coupon !== 'string') {
      await this.coupon;
    }
    if (this.coupon === 'hangs') {
      return new Promise(() => undefined);
    }
    if (this.coupon === 'lost') {
      return LOST;
    }
    this.couponPhones.add(String(args['p_phone']));
    return { data: { valid: true, code: args['p_code'] }, error: null, status: 200 };
  }

  private async createOrder(args: Sent): Promise<Answer> {
    const order = args['p_order'] as Sent;
    this.calls.push(order['customer_phone'] ? `envío ${String(order['delivery_time'])}` : 'consulta');
    const network = this.network.shift() ?? 'ok';
    if (network === 'lost') {
      return LOST;
    }
    if (typeof network !== 'string') {
      await network;
    }
    const answer = this.answer(order);
    return network === 'lost-answer' ? LOST : answer;
  }

  private answer(order: Sent): Answer {
    const found = this.saved.find((o) => o['request_id'] === order['request_id']);
    if (found) {
      return { data: found.number, error: null, status: 200 };
    }
    const reject = (message: string, details: string | null = null): Answer => ({
      data: null,
      error: { message, details },
      status: 400,
    });
    if (!order['customer_phone']) {
      return reject('invalid_order');
    }
    if (this.rejection) {
      return reject(this.rejection);
    }
    if (order['coupon_code'] && !this.couponPhones.has(String(order['customer_phone']))) {
      return reject('coupon_invalid', 'not_found');
    }
    const number = `DPB-${100001 + this.saved.length}`;
    this.saved.push({ ...order, number });
    return { data: number, error: null, status: 200 };
  }
}

/** Una carga de la página: al recargar se crea otra con el mismo almacenamiento. */
function open(server: Server, extra: { provide: unknown; useValue?: unknown; useClass?: unknown; deps?: [] }[] = []) {
  const visited: string[] = [];
  const real = <T>(type: Type<T>) => ({ provide: type, useClass: type, deps: [] });
  const injector = Injector.create({
    providers: [
      { provide: SupabaseService, useValue: server },
      { provide: Router, useValue: {
          navigate: (to: string[]) => {
            visited.push(to[0]);
            return Promise.resolve(true);
          },
        } },
      real(OrderService),
      real(CouponService),
      real(OrderStateService),
      real(ShippingService),
      { provide: AddressSearchService, useValue: { point: () => Promise.resolve(null) } },
      {
        provide: BusinessSettingsService,
        useValue: {
          ready: Promise.resolve(),
          refresh: () => Promise.resolve({}),
          shippingConfig: signal({ origin: { lat: 0, lng: 0 }, freeRadiusKm: 1, localCost: 0, malamboCost: 4000 }),
          fryingConfig: signal({ pricePer100: 1000 }),
          closedDates: signal<string[]>([]),
          rules: signal(DEFAULT_RULES),
          rulesKnown: signal(true),
        },
      },
      { provide: CatalogService, useValue: { reload: () => Promise.resolve(), products: () => [], isIncomplete: () => true } },
      { provide: CartService, useValue: { commit: () => true } },
      ...(extra as []),
    ],
  });
  return {
    state: injector.get(OrderStateService),
    visited,
    injector,
    payment: () => {
      const screen = runInInjectionContext(injector, () => new OrderSubmission());
      void screen.resume();
      return screen;
    },
  };
}

const item = { productId: 'p1', productName: 'Combo 50', quantity: 1, unitPrice: 50000, subtotal: 50000 } as OrderItem;
const delivery = {
  customerName: 'Ana Prueba',
  customerPhone: '3001112222',
  address: 'Calle 1 # 2-3',
  notes: '',
  deliveryDate: '2099-01-10',
  deliveryTime: '15:00',
  place: null,
};

function fill(state: OrderStateService): void {
  state.setQuantity('p1', 1);
  state.setItems([item]);
  state.setShipping({ cost: 4000, label: 'Domicilio en Malambo', zone: 'malambo' }, delivery.address);
  state.setDeliveryDraft(delivery);
  state.setDelivery(delivery);
}

/** Vuelve a «Entrega» y cambia la hora y la dirección. */
function change(state: OrderStateService): void {
  const changed = { ...delivery, address: 'Calle 9 # 8-7', deliveryTime: '18:00' };
  state.setDeliveryDraft(changed);
  state.setShipping({ cost: 8000, label: 'Domicilio a Soledad', zone: 'soledad' }, changed.address);
  state.setDelivery(changed);
}

test('se pierde la respuesta y el celular recarga: un solo pedido', async () => {
  const server = new Server();
  server.network = ['lost-answer', 'lost'];
  const first = open(server);
  fill(first.state);
  const screen = first.payment();
  await screen.placeOrder();
  assert.match(screen.error() ?? '', /No pudimos confirmar/);

  const again = open(server);
  const reloaded = again.payment();
  assert.match(reloaded.error() ?? '', /No pudimos confirmar/);
  await reloaded.placeOrder();
  assert.equal(server.saved.length, 1);
  assert.deepEqual(again.visited, ['/confirmacion']);
  assert.equal(again.state.confirmedOrder()?.keptPrevious, false);
});

test('si cambió algo tras perderse la respuesta, se muestra el pedido que quedó guardado', async () => {
  const server = new Server();
  server.network = ['lost-answer', 'lost'];
  const { state, payment } = open(server);
  fill(state);
  await payment().placeOrder();
  change(state);

  // Mientras no se pueda preguntar por el primero, no se manda otro.
  server.network = ['lost'];
  const screen = payment();
  await screen.placeOrder();
  assert.match(screen.error() ?? '', /No pudimos confirmar/);
  assert.equal(server.calls.at(-1), 'consulta');

  await screen.placeOrder();
  assert.equal(server.saved.length, 1);
  const shown = state.confirmedOrder();
  assert.deepEqual([shown?.deliveryTime, shown?.total, shown?.keptPrevious], ['15:00', 54000, true]);
  // También al recargar la confirmación.
  assert.equal(readPendingPayments()[0].keptPrevious, true);
});

test('si el primer envío no llegó, se guarda el pedido con los cambios', async () => {
  const server = new Server();
  server.network = ['lost', 'lost'];
  const { state, payment } = open(server);
  fill(state);
  await payment().placeOrder();
  change(state);
  await payment().placeOrder();
  assert.deepEqual(server.saved.map((o) => o['delivery_time']), ['18:00']);
  const shown = state.confirmedOrder();
  assert.deepEqual([shown?.deliveryTime, shown?.total, shown?.keptPrevious], ['18:00', 58000, false]);
});

test('vuelve atrás con el envío en curso: no salen dos a la vez y se muestra lo guardado', async () => {
  const server = new Server();
  let arrive!: () => void;
  server.network = [new Promise<void>((resolve) => (arrive = resolve))];
  const { state, payment, visited } = open(server);
  fill(state);
  const first = payment();
  const sending = first.placeOrder();
  first.ngOnDestroy();
  change(state);

  const second = payment();
  assert.equal(second.submitting(), true);
  await second.placeOrder();
  assert.deepEqual(server.calls, ['envío 15:00']);

  arrive();
  await sending;
  assert.deepEqual(server.saved.map((o) => o['delivery_time']), ['15:00']);
  const shown = state.confirmedOrder();
  assert.deepEqual([shown?.deliveryTime, shown?.total, shown?.keptPrevious], ['15:00', 54000, true]);
  assert.deepEqual(visited, ['/confirmacion']);
});

test('vuelve atrás con el envío en curso y no llega: la pantalla nueva lo dice y manda los cambios', async () => {
  const server = new Server();
  server.network = ['lost', 'lost'];
  const { state, payment } = open(server);
  fill(state);
  const first = payment();
  const sending = first.placeOrder();
  first.ngOnDestroy();
  change(state);
  const second = payment();
  await sending;
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([second.submitting(), /No pudimos confirmar/.test(second.error() ?? '')], [false, true]);

  await second.placeOrder();
  assert.deepEqual(server.calls, ['envío 15:00', 'envío 15:00', 'consulta', 'envío 18:00']);
  assert.deepEqual(server.saved.map((o) => [o['delivery_time'], o['total']]), [['18:00', 58000]]);
  assert.equal(state.confirmedOrder()?.total, 58000);
});

test('sale durante el envío: solo cambiar el menú o los datos cuenta como cambio', async () => {
  const leaving = async (then: (state: OrderStateService) => void) => {
    const server = new Server();
    let arrive!: () => void;
    server.network = [new Promise<void>((resolve) => (arrive = resolve))];
    const { state, payment } = open(server);
    fill(state);
    // El teclado del celular deja un espacio al final del nombre.
    state.setDeliveryDraft({ ...delivery, customerName: 'Ana Prueba ' });
    state.setDelivery({ ...delivery, customerName: 'Ana Prueba ' });
    const screen = payment();
    const sending = screen.placeOrder();
    screen.ngOnDestroy();
    then(state);
    arrive();
    await sending;
    return state.confirmedOrder()?.keptPrevious;
  };
  assert.equal(await leaving(() => undefined), false);
  assert.equal(await leaving((state) => state.setQuantity('p1', 3)), true);
  assert.equal(await leaving((state) => (state.setQuantity('p1', 3), state.setQuantity('p1', 1))), false);
});

test('recargar mientras se valida el cupón no lo quita ni dice que hubo un envío', async () => {
  const server = new Server();
  server.coupon = 'hangs';
  const first = open(server);
  fill(first.state);
  first.state.setCoupon({ code: 'HOLA22' });
  void first.payment().placeOrder();
  await new Promise((resolve) => setImmediate(resolve));

  server.coupon = 'ok';
  const again = open(server);
  const screen = again.payment();
  assert.equal(screen.error(), null);
  await screen.placeOrder();
  assert.deepEqual(server.saved.map((o) => o['coupon_code']), ['HOLA22']);
  assert.equal(again.state.confirmedOrder()?.total, 50000);
});

test('un fallo del cupón no suelta el envío anterior: si llega tarde, no se duplica', async () => {
  const server = new Server();
  server.network = ['lost', 'lost'];
  const { state, payment } = open(server);
  fill(state);
  state.setCoupon({ code: 'HOLA22' });
  await payment().placeOrder();
  change(state);
  server.coupon = 'lost';
  const screen = payment();
  await screen.placeOrder();
  assert.match(screen.error() ?? '', /cupón/);
  assert.equal(state.hasOpenAttempt(), true);
});

test('nunca se guarda un total distinto al que se ve: cambió el domicilio sin tocar nada', async () => {
  for (const arrived of [false, true]) {
    const server = new Server();
    server.network = arrived ? ['lost-answer', 'lost'] : ['lost', 'lost'];
    const { state, payment } = open(server);
    fill(state);
    await payment().placeOrder();
    // Volvió la señal y ahora sí se ubicó la dirección.
    state.setShipping({ cost: 0, label: 'Domicilio gratis', zone: 'free' });
    assert.equal(state.total(), 50000);
    await payment().placeOrder();

    // Si no había llegado, vale lo que ve; si ya estaba guardado, se le dice con qué total quedó.
    const shown = state.confirmedOrder();
    const total = arrived ? 54000 : 50000;
    assert.deepEqual(server.saved.map((o) => o['total']), [total]);
    assert.deepEqual([shown?.total, shown?.totalDiffers, shown?.keptPrevious], [total, arrived, false]);
  }
});

test('quitar el cupón tras un envío que no llegó: no se gasta y se cobra el domicilio', async () => {
  const server = new Server();
  server.network = ['lost', 'lost'];
  const { state, payment } = open(server);
  fill(state);
  state.setCoupon({ code: 'HOLA22' });
  await payment().placeOrder();
  state.setCoupon(null);
  await payment().placeOrder();
  assert.deepEqual(server.saved.map((o) => [o['coupon_code'], o['total']]), [[null, 54000]]);
  assert.equal(state.confirmedOrder()?.total, 54000);
});

test('el envío anterior ya se pagó o se canceló: lo nuevo es otro pedido', async () => {
  const again = async (status: string | null, touch: (state: OrderStateService) => void) => {
    const server = new Server();
    server.network = ['lost-answer', 'lost'];
    const { state, payment } = open(server);
    fill(state);
    await payment().placeOrder();
    server.status = status;
    touch(state);
    await payment().placeOrder();
    assert.equal(server.limited.includes('get_order_status'), touch === change);
    const ids = new Set(server.saved.map((o) => o['request_id']));
    assert.equal(ids.size, server.saved.length);
    return [server.saved.map((o) => o['delivery_time']), state.confirmedOrder()?.deliveryTime, state.confirmedOrder()?.recovered];
  };
  assert.deepEqual(await again('confirmed', change), [['15:00', '18:00'], '18:00', false]);
  assert.deepEqual(await again('cancelled', change), [['15:00', '18:00'], '18:00', false]);
  // Sin pagar, o sin poder saberlo, mandar otro lo duplicaría.
  assert.deepEqual(await again('pending_payment', change), [['15:00'], '15:00', true]);
  assert.deepEqual(await again(null, change), [['15:00'], '15:00', true]);
  // El mismo pedido no se repite aunque ya esté pagado: la confirmación consulta su estado.
  assert.deepEqual(await again('confirmed', () => undefined), [['15:00'], '15:00', true]);
});

test('lo que agregue mientras se valida el cupón cuenta como cambio', async () => {
  const server = new Server();
  let arrive!: () => void;
  server.coupon = new Promise<void>((resolve) => (arrive = resolve));
  const { state, payment } = open(server);
  fill(state);
  state.setCoupon({ code: 'HOLA22' });
  const screen = payment();
  const sending = screen.placeOrder();
  screen.ngOnDestroy();
  state.setQuantity('p1', 3);
  arrive();
  await sending;
  assert.equal(state.confirmedOrder()?.keptPrevious, true);
  // Y si el cupón no responde, se deja de esperar.
  assert.ok(server.limited.includes('check_coupon'));
});

test('se envía lo que está escrito en «Entrega», no lo del intento anterior', async () => {
  const server = new Server();
  const { state, payment } = open(server);
  fill(state);
  state.setDeliveryDraft({ ...delivery, customerName: 'Ana Prueba ', customerPhone: '+57 300 111 2222', address: 'Calle 9 # 8-7 ' });
  state.setShipping({ cost: 8000, label: 'Domicilio a Soledad', zone: 'soledad' }, 'Calle 9 # 8-7');
  await payment().placeOrder();
  assert.deepEqual(
    server.saved.map((o) => [o['customer_name'], o['customer_phone'], o['address'], o['total']]),
    [['Ana Prueba', '3001112222', 'Calle 9 # 8-7', 58000]],
  );
});

test('lo mismo si volvió con el envío anterior todavía en curso', async () => {
  const server = new Server();
  server.network = ['lost', 'lost'];
  const { state, payment, visited } = open(server);
  fill(state);
  const first = payment();
  const sending = first.placeOrder();
  first.ngOnDestroy();
  state.setDeliveryDraft({ ...delivery, address: 'Calle 9 # 8-7' });
  state.setShipping({ cost: 8000, label: 'Domicilio a Soledad', zone: 'soledad' }, 'Calle 9 # 8-7');
  const second = payment();
  await sending;
  await new Promise((resolve) => setImmediate(resolve));
  await second.placeOrder();
  assert.deepEqual(server.calls, ['envío 15:00', 'envío 15:00', 'consulta', 'envío 15:00']);
  assert.deepEqual(server.saved.map((o) => [o['address'], o['total']]), [['Calle 9 # 8-7', 58000]]);
  assert.deepEqual(visited, ['/confirmacion']);
});

test('recién pedido se ve qué pidió y a dónde, y eso no queda guardado en el celular', async () => {
  const server = new Server();
  const { state, payment } = open(server);
  fill(state);
  await payment().placeOrder();
  const { address, items } = state.confirmedOrder() ?? {};
  assert.deepEqual([address, items], [delivery.address, [item]]);
  const stored = ['delisana.pending-payments', 'delisana.order-draft', 'delisana.cart', 'delisana.open-order']
    .map((key) => `${sessionStorage.getItem(key)} ${localStorage.getItem(key)}`).join();
  assert.match(stored, /DPB-100001/);
  assert.doesNotMatch(stored, /Calle 1|Ana|300111/);
  // Al volver otro día está el pago, sin la dirección ni los productos.
  const later = open(server).state;
  assert.equal(later.confirmedOrder(), null);
  const [pending] = readPendingPayments();
  assert.deepEqual([pending.orderNumber, 'address' in pending, 'items' in pending], ['DPB-100001', false, false]);
});

test('no se confirma con el domicilio todavía calculándose, ni con el de otra dirección', async () => {
  const server = new Server();
  const { state, payment } = open(server);
  fill(state);
  const screen = payment();
  // Está escribiendo otra dirección y el total sigue con el domicilio de la anterior.
  state.setDeliveryDraft({ ...delivery, address: 'Calle 9 # 8-7' });
  assert.equal(screen.shippingPending(), true);
  await screen.placeOrder();
  state.startShippingQuote();
  await screen.placeOrder();
  assert.deepEqual([server.calls, screen.submitting()], [[], false]);

  state.setShipping({ cost: 8000, label: 'Domicilio a Soledad', zone: 'soledad' }, 'Calle 9 # 8-7');
  await screen.placeOrder();
  assert.deepEqual(server.saved.map((o) => o['total']), [58000]);

  // Si el celular recarga a medio calcular, se calcula otra vez; ya calculado, no hace falta.
  const again = open(new Server());
  fill(again.state);
  assert.equal(open(new Server()).payment().shippingPending(), false);
  again.state.startShippingQuote();
  assert.equal(open(new Server()).payment().shippingPending(), true);
});

test('cerraron el día mientras compraba: pide otra fecha sin perder lo escrito', async () => {
  const server = new Server();
  server.rejection = 'delivery_date_closed';
  const { state, payment, visited, injector } = open(server);
  fill(state);
  const screen = payment();
  await screen.placeOrder();
  assert.match(screen.error() ?? '', /Ese día no hacemos entregas/);
  assert.deepEqual([visited, screen.submitting()], [[], false]);
  assert.deepEqual(injector.get(BusinessSettingsService).closedDates(), [delivery.deliveryDate]);
  assert.deepEqual([state.deliveryDraft(), state.items(), state.hasOpenAttempt()], [delivery, [item], false]);
  // Ya se sabe cerrado: no se vuelve a enviar ese día.
  await screen.placeOrder();
  assert.equal(server.calls.length, 1);
  assert.match(screen.error() ?? '', /Ese día no hacemos entregas/);
  // Con otra fecha, el pedido sale.
  server.rejection = null;
  state.setDeliveryDraft({ ...delivery, deliveryDate: '2099-01-11' });
  await screen.placeOrder();
  assert.deepEqual(server.saved.map((o) => o['delivery_date']), ['2099-01-11']);
});

test('pasó la medianoche con la pantalla abierta: no se envía y pide otra fecha', async () => {
  const server = new Server();
  const { state, payment } = open(server);
  fill(state);
  state.setDeliveryDraft({ ...delivery, deliveryDate: '2020-01-10' });
  const screen = payment();
  await screen.placeOrder();
  assert.deepEqual([server.calls, screen.submitting()], [[], false]);
  assert.match(screen.error() ?? '', /Elige otra fecha/);
});

test('cambiaron el horario o la anticipación mientras compraba: dice qué elegir y no pierde lo escrito', async () => {
  for (const [rejection, message] of [
    ['delivery_time_closed', /A esa hora no hacemos entregas/],
    ['delivery_date_too_soon', /No alcanzamos a preparar/],
  ] as const) {
    const server = new Server();
    server.rejection = rejection;
    const { state, payment, injector } = open(server);
    const settings = injector.get(BusinessSettingsService);
    let read = 0;
    settings.refresh = async () => (read++, {}) as never;
    fill(state);
    const screen = payment();
    await screen.placeOrder();
    assert.match(screen.error() ?? '', message);
    assert.deepEqual([read, state.deliveryDraft(), state.hasOpenAttempt()], [1, delivery, false]);
  }
});

test('una hora fuera del horario que ya se conoce no se envía', async () => {
  const server = new Server();
  const { state, payment, injector } = open(server);
  injector.get(BusinessSettingsService).rules.set({ ...DEFAULT_RULES, firstTime: '19:00', lastTime: '19:30' });
  fill(state);
  const screen = payment();
  await screen.placeOrder();
  assert.deepEqual([server.calls, screen.submitting()], [[], false]);
  assert.match(screen.error() ?? '', /A esa hora/);
});

test('un reenvío no se frena porque cerraran el día: el pedido pudo quedar guardado', async () => {
  const server = new Server();
  server.network = ['lost-answer', 'lost-answer'];
  const { state, payment, visited, injector } = open(server);
  fill(state);
  const screen = payment();
  assert.equal(screen.isResend(), false);
  await screen.placeOrder();
  injector.get(BusinessSettingsService).closedDates.set([delivery.deliveryDate]);
  // El formulario ya no acepta ese día, pero repetir el envío sí se puede; con cambios, no.
  assert.equal(screen.isResend(), true);
  state.setDeliveryDraft({ ...delivery, notes: 'Casa azul' });
  assert.equal(screen.isResend(), false);
  state.setDeliveryDraft(delivery);
  await screen.placeOrder();
  assert.deepEqual([server.saved.length, visited], [1, ['/confirmacion']]);
});

test('sin las campañas no se quitan sus combos del pedido', async () => {
  const day = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  const product = (id: string, campaignId: string | null) => ({
    id, name: id, price: 50000, category: 'party', units: 50, campaignId, available: true, description: '',
  });
  let campaigns = () => Promise.resolve([{ id: 'c1', active: true, startsOn: day(-3), endsOn: day(3), name: 'Navidad' }]);
  const catalog = [
    { provide: ProductService, useValue: { getAvailable: () => Promise.resolve([product('p1', null), product('nav', 'c1')]) } },
    { provide: CampaignService, useValue: { getForStorefront: () => campaigns() } },
    { provide: CampaignSkinService, useValue: { follow: () => undefined } },
    { provide: CatalogService, useClass: CatalogService, deps: [] as [] },
    { provide: CartService, useClass: CartService, deps: [] as [] },
  ];
  const server = new Server();
  const first = open(server, catalog);
  await first.injector.get(CatalogService).load();
  fill(first.state);
  first.state.setQuantity('nav', 2);
  first.injector.get(CartService).commit();
  const before = first.state.items();
  assert.equal(before.length, 2);

  // Recarga en «Entrega», el precio cambió y las campañas no cargan.
  campaigns = () => Promise.reject(new Error('sin red'));
  server.rejection = 'price_changed';
  const again = open(server, catalog);
  const screen = again.payment();
  await screen.placeOrder();
  assert.deepEqual(again.state.items(), before);
  assert.match(screen.error() ?? '', /Revisa tu conexión/);
  assert.deepEqual(again.state.removed(), []);
});

test('un producto que dejó de venderse sale del pedido con aviso, también al volver otro día', async () => {
  const product = (id: string, name: string) => ({
    id, name, price: 50000, category: 'party', units: 50, campaignId: null, available: true, description: '',
  });
  let menu = [product('p1', 'Combo 50'), product('p2', 'Bandeja 25')];
  const catalog = [
    { provide: ProductService, useValue: { getAvailable: () => Promise.resolve(menu) } },
    { provide: CampaignService, useValue: { getForStorefront: () => Promise.resolve([]) } },
    { provide: CampaignSkinService, useValue: { follow: () => undefined } },
    { provide: CatalogService, useClass: CatalogService, deps: [] as [] },
    { provide: CartService, useClass: CartService, deps: [] as [] },
  ];
  const server = new Server();
  const first = open(server, catalog);
  await first.injector.get(CatalogService).load();
  const cart = first.injector.get(CartService);
  menu.forEach((p) => cart.increment(p as never));

  // Cerró la pestaña; cuando vuelve, el Combo 50 ya no está.
  world['sessionStorage'] = memory();
  menu = [menu[1]];
  const again = open(server, catalog);
  assert.deepEqual(again.state.cart(), { p1: 1, p2: 1 });
  await again.injector.get(CatalogService).load();
  assert.equal(again.injector.get(CartService).commit(), true);
  assert.deepEqual(again.state.items().map((i) => i.productId), ['p2']);
  assert.equal(removedNotice(again.state.removed()), 'Combo 50 ya no está disponible y lo quitamos.');

  // El aviso sigue tras recargar en «Entrega» y se va cuando el cliente lo cierra.
  const reloaded = open(server, catalog).state;
  assert.deepEqual(reloaded.removed(), ['Combo 50']);
  reloaded.dismissRemoved();
  assert.deepEqual(open(server, catalog).state.removed(), []);
});

test('el negocio bajó el máximo por producto: se ajusta el pedido y se avisa', async () => {
  const product = { id: 'p1', name: 'Combo 50', price: 1000, category: 'party', units: 50, campaignId: null, available: true, description: '' };
  const { state, injector } = open(new Server(), [
    { provide: CatalogService, useValue: { products: () => [product], isIncomplete: () => false } },
    { provide: CartService, useClass: CartService, deps: [] as [] },
  ]);
  const cart = injector.get(CartService);
  const settings = injector.get(BusinessSettingsService);
  settings.rules.set({ ...DEFAULT_RULES, maxPerProduct: 20 });
  state.setQuantity('p1', 25);
  // Sin los ajustes todavía no se sabe: no se toca.
  settings.rulesKnown.set(false);
  cart.trimToMax();
  assert.deepEqual([state.cart(), state.limitedTo()], [{ p1: 25 }, null]);
  settings.rulesKnown.set(true);
  assert.equal(cart.commit(), true);
  assert.deepEqual([state.items()[0].quantity, state.limitedTo(), cart.total()], [20, 20, 20000]);
  assert.equal(limitNotice(state.limitedTo()), 'Ahora se pueden pedir hasta 20 de cada producto: ajustamos tu pedido.');
  // Ya en el máximo, no pasa de ahí.
  cart.increment(product as never);
  assert.equal(state.quantityOf('p1'), 20);
  state.dismissRemoved();
  assert.equal(limitNotice(state.limitedTo()), '');
});

test('aviso de lo retirado: uno, varios o sin nombre', () => {
  assert.equal(removedNotice([]), '');
  assert.equal(removedNotice(['']), 'Un producto ya no está disponible y lo quitamos.');
  assert.equal(removedNotice(['Combo 50', 'Bandeja 25']), 'Combo 50 y Bandeja 25 ya no están disponibles y los quitamos.');
  assert.equal(removedNotice(['Combo 50', '', '']), 'Combo 50 y 2 productos ya no están disponibles y los quitamos.');
});

test('pantalla que no se descarga: recarga una vez, luego avisa, y no insiste', async () => {
  const opened: string[] = [];
  world['location'] = { assign: (url: string) => void opened.push(url) };
  const missing = new TypeError('Importing a module script failed.');
  const load = () => {
    const events = new Subject<unknown>();
    const injector = Injector.create({ providers: [{ provide: Router, useValue: { events } }] });
    return { events, recovery: runInInjectionContext(injector, () => new ScreenRecoveryService()) };
  };

  world['fetch'] = () => Promise.resolve({ ok: true });
  await load().recovery.handle(missing, '/pago');
  const second = load();
  await second.recovery.handle(missing, '/pago');
  assert.deepEqual(opened, ['/pago']);
  assert.equal(second.recovery.failedUrl(), '/pago');

  // «Reintentar» sin señal no lleva a la página de error del navegador.
  world['fetch'] = () => Promise.reject(new Error('sin red'));
  await second.recovery.retry('/pago');
  assert.deepEqual([opened.length, second.recovery.failedUrl()], [1, '/pago']);

  // Abrió otra pantalla: la cuenta empieza de cero y no se lo saca de ahí.
  second.events.next(new NavigationEnd(1, '/', '/'));
  let answer!: (r: unknown) => void;
  world['fetch'] = () => new Promise((resolve) => (answer = resolve));
  const pending = second.recovery.handle(missing, '/seguimiento');
  second.events.next(new NavigationStart(2, '/entrega'));
  answer({ ok: true });
  await pending;
  assert.equal(opened.length, 1);

  // En el panel, al volver la señal no se mueve solo; en la tienda sí.
  world['fetch'] = () => Promise.reject(new Error('sin red'));
  await second.recovery.handle(missing, '/admin/pedidos');
  world['fetch'] = () => Promise.resolve({ ok: true });
  listeners.get('online')!();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(opened.length, 1);
  second.events.next(new NavigationEnd(3, '/', '/'));
  world['fetch'] = () => Promise.reject(new Error('sin red'));
  await second.recovery.handle(missing, '/entrega');
  world['fetch'] = () => Promise.resolve({ ok: true });
  listeners.get('online')!();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(opened, ['/pago', '/entrega']);

  // Dos toques seguidos mientras se mira la conexión: vale el último.
  let slow!: (r: unknown) => void;
  world['fetch'] = () => new Promise((resolve) => (slow = resolve));
  const twice = load();
  world['sessionStorage'] = memory();
  const tap = twice.recovery.handle(missing, '/entrega');
  twice.events.next(new NavigationStart(5, '/pago'));
  await twice.recovery.handle(missing, '/pago');
  slow({ ok: true });
  await tap;
  assert.deepEqual(opened.splice(2), ['/pago']);
});
