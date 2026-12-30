/** Lo que ve el cliente de un pedido sin pagar: el inicio, la confirmación y el seguimiento de verdad. */
import '@angular/compiler';
import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';

import { createEnvironmentInjector, EnvironmentInjector, Injector, provideZonelessChangeDetection, runInInjectionContext, signal, Type, ɵINJECTOR_SCOPE as SCOPE } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';

import { DEFAULT_RULES } from '../src/app/shared/utils/delivery-slots';
import { BusinessSettingsService } from '../src/app/core/services/business-settings.service';
import { CampaignSkinService } from '../src/app/core/services/campaign-skin.service';
import { CartService } from '../src/app/core/services/cart.service';
import { CatalogService } from '../src/app/core/services/catalog.service';
import { OrderLiveService } from '../src/app/core/services/order-live.service';
import { OrderStateService } from '../src/app/core/services/order-state.service';
import { OrderService } from '../src/app/core/services/order.service';
import { Confirmation } from '../src/app/features/confirmation/confirmation';
import { Home } from '../src/app/features/home/home';
import { Tracking } from '../src/app/features/tracking/tracking';
import { addDaysIso, businessTodayIso } from '../src/app/shared/utils/delivery-dates';
import { PendingPayment, readPendingPayments, savePendingPayment } from '../src/app/shared/utils/pending-payments';

const world = globalThis as unknown as Record<string, unknown>;
world['window'] = world;
world['document'] = { visibilityState: 'visible', addEventListener: () => undefined, removeEventListener: () => undefined };
beforeEach(() => {
  const map = new Map<string, string>();
  world['localStorage'] = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) };
});

const ayer = addDaysIso(businessTodayIso(), -1);
const manana = addDaysIso(businessTodayIso(), 1);
const pending = (orderNumber: string, more: Partial<PendingPayment> = {}): PendingPayment => ({ orderNumber, total: 62000, deliveryDate: manana, deliveryTime: '10:00', paymentMethod: 'nequi', ...more });
const settle = () => new Promise((done) => setImmediate(done));

/** Una pantalla con el pedido como lo tiene el negocio, y a dónde lleva. */
function open<T>(screen: Type<T>, orderNumber: string, deliveryDate: string, status = 'pending_payment') {
  const order = { orderNumber, status, deliveryDate, deliveryTime: '10:00:00', createdAt: null, history: [] };
  const routes: unknown[] = [];
  const injector = createEnvironmentInjector(
    [
      { provide: SCOPE, useValue: 'root' },
      provideZonelessChangeDetection(),
      { provide: Router, useValue: { url: '/', navigate: (to: unknown[]) => void routes.push(to.join('/')) } },
      { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: new Map([['pedido', orderNumber]]) } } },
      { provide: OrderService, useValue: { getStatusByNumber: async () => order } },
      { provide: OrderLiveService, useValue: { watchOrderTracking: () => () => undefined } },
      { provide: OrderStateService, useValue: { confirmedOrder: signal(null) } },
      { provide: CampaignSkinService, useValue: {} },
      { provide: CatalogService, useValue: { load: async () => undefined, products: signal([]), campaignSections: signal([]), upcoming: signal(null), ofCategory: () => [] } },
      { provide: CartService, useValue: { itemCount: signal(0), total: signal(0), dropUnavailable: () => undefined, trimToMax: () => undefined, maxPerProduct: signal(30) } },
      { provide: BusinessSettingsService, useValue: { refresh: async () => ({}), shippingConfig: signal({ localCost: 0 }), closedDates: signal([]), rules: signal(DEFAULT_RULES) } },
    ],
    Injector.NULL as EnvironmentInjector,
  );
  return { screen: runInInjectionContext(injector, () => new screen()), order, routes };
}

test('un pedido vencido no pide pagar en el seguimiento', () => {
  const see = (date: string) => {
    const { screen, order } = open(Tracking, 'DPB-1', date);
    screen.tracking.set(order as never);
    return [screen.needsAccounts(), screen.copy()?.title];
  };
  assert.deepEqual(see(manana), [true, 'Recibimos tu pedido']);
  assert.deepEqual(see(businessTodayIso()), [true, 'Recibimos tu pedido']);
  assert.deepEqual(see(ayer), [false, 'La fecha de entrega ya pasó']);
});

test('un pedido vencido no pide pagar desde el inicio ni en la confirmación, aunque el celular tenga otra fecha', async () => {
  savePendingPayment(pending('DPB-1'));
  const home = async (date: string) => {
    const { screen } = open(Home, 'DPB-1', date);
    screen.ngOnInit();
    await settle();
    return screen.unpaid()?.orderNumber;
  };
  assert.equal(await home(manana), 'DPB-1');
  assert.equal(await home(ayer), undefined);

  const confirmation = async (date: string) => {
    const { screen, routes } = open(Confirmation, 'DPB-1', date);
    screen.ngOnInit();
    await settle();
    return routes;
  };
  assert.deepEqual(await confirmation(manana), []);
  assert.deepEqual(await confirmation(ayer), ['/seguimiento/DPB-1']);
});

test('abrir WhatsApp para el comprobante no borra el recordatorio del inicio', async () => {
  const reminded = async () => {
    const { screen } = open(Home, 'DPB-1', manana);
    screen.ngOnInit();
    await settle();
    return screen.unpaid()?.orderNumber;
  };
  savePendingPayment(pending('DPB-1'));
  open(Confirmation, 'DPB-1', manana).screen.receiptSent();
  assert.equal(readPendingPayments()[0].receiptSent, true);
  assert.equal(await reminded(), 'DPB-1');
  // Primero el que falta por pagar.
  savePendingPayment(pending('DPB-2'));
  savePendingPayment(pending('DPB-3', { receiptSent: true }));
  assert.equal(await reminded(), 'DPB-2');
});

test('el pedido por pagar se olvida al terminar el día en Colombia, no en la zona del celular', (t) => {
  const zone = process.env['TZ'];
  process.env['TZ'] = 'Europe/Madrid';
  // 11 p. m. del 31 en Colombia; en el celular ya es 1 de enero.
  mock.timers.enable({ apis: ['Date'], now: new Date('2027-01-01T04:00:00Z') });
  t.after(() => {
    mock.timers.reset();
    if (zone) process.env['TZ'] = zone;
    else delete process.env['TZ'];
  });
  savePendingPayment(pending('DPB-1', { deliveryDate: '2026-12-31' }));
  assert.equal(readPendingPayments().length, 1);
});
