import '@angular/compiler';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isLocalUrl, isReadOnlyRequest } from '../src/app/core/services/dev-read-only';
import { missingHouseNumber } from '../src/app/shared/utils/address-index';
import { parseStreetCrossing } from '../src/app/core/services/shipping.service';
import { Order } from '../src/app/core/models/order.model';
import { nationalPhone, nextStatusOf, toOrderView } from '../src/app/features/admin/shared/order-view';

const order = {
  orderNumber: 'DPB-100001',
  customerName: 'Ana Prueba',
  customerPhone: '+57 300 111 2222',
  address: 'Calle 1 # 2-3',
  deliveryDate: '2027-01-10',
  deliveryTime: '15:00',
  items: [{ productName: 'Combo 50', quantity: 2, units: 50, unitPrice: 58000, subtotal: 116000, category: 'party' }],
  subtotal: 116000,
  shippingCost: 4000,
  total: 120000,
  status: 'preparing',
  paymentMethod: 'nequi',
  paymentValidated: true,
  createdAt: '2027-01-08T15:00:00Z',
} as unknown as Order;

test('tarjeta del pedido: unidades, urgencia y saldo', () => {
  const view = toOrderView(order, '2027-01-10');
  assert.equal(view.prepSummary, '100 und de fiesta, congelados');
  assert.equal(view.urgency, 'today');
  assert.equal(toOrderView(order, '2027-01-11').urgency, 'late');
  assert.equal(toOrderView({ ...order, status: 'delivered' }, '2027-01-11').urgency, null);
  const owed = toOrderView({ ...order, balanceDue: 5000 }, '2027-01-10');
  assert.deepEqual([owed.balance, owed.amountPaid], [5000, 115000]);
  // Cancelado tras bajarle el domicilio: se devuelve el pago entero, y el saldo del domicilio va aparte.
  const cancelled = { ...order, status: 'cancelled' as const, paymentValidated: true };
  const refund = (balanceDue: number) => {
    const v = toOrderView({ ...cancelled, balanceDue }, '2027-01-10');
    return [v.refund, v.balance, v.amountPaid];
  };
  assert.deepEqual(refund(-4000), [120000, -4000, 124000]);
  assert.deepEqual(refund(0), [120000, 0, 120000]);
  assert.deepEqual(refund(5000), [115000, 0, 115000]);
  assert.equal(toOrderView({ ...cancelled, paymentValidated: false }, '2027-01-10').refund, 0);
});

test('cobro por WhatsApp: valor, a dónde pagar, titular y enlace', () => {
  const payments = { nequi: '300 111 2222', bancolombiaAccount: '111 222 33344', bancolombiaHolder: 'Titular Prueba' };
  const text = (extra: Partial<Order>, settings: typeof payments | null = payments) => {
    const view = toOrderView({ ...order, status: 'pending_payment', paymentValidated: false, ...extra }, '2027-01-08', settings);
    return decodeURIComponent(view.whatsappHref.split('?text=')[1]).replaceAll('\u00a0', ' ');
  };
  assert.match(text({}), /transfiere \$ 120\.000 por Nequi al número 300 111 2222 y envíanos el comprobante.*\/seguimiento\/DPB-100001$/);
  assert.match(text({ paymentMethod: 'bancolombia' }), /a la cuenta de ahorros Bancolombia 111 222 33344, a nombre de Titular Prueba y envíanos/);
  // Sin los Ajustes, o sin medio elegido, no se inventa una cuenta: queda el enlace.
  assert.match(text({}, null), /transfiere \$ 120\.000 por Nequi y envíanos.*\/seguimiento\/DPB-100001$/);
  assert.match(text({ paymentMethod: undefined }), /transfiere \$ 120\.000 y envíanos/);
  // Ya pagado, no se le vuelve a pasar la cuenta.
  assert.doesNotMatch(text({ status: 'preparing', paymentValidated: true }), /300 111 2222/);
});

test('domicilio por revisar según la etiqueta', () => {
  assert.equal(toOrderView(order).shippingToConfirm, false);
  assert.equal(toOrderView({ ...order, shippingLabel: 'Domicilio por confirmar' }).shippingToConfirm, true);
});

test('estados y celular', () => {
  assert.equal(nextStatusOf('pending_payment'), 'payment_validated');
  assert.equal(nextStatusOf('delivered'), null);
  assert.equal(nextStatusOf('cancelled'), null);
  assert.equal(nationalPhone('+57 300-111 2222'), '3001112222');
});

test('direcciones: cruce y número de la casa', () => {
  assert.ok(parseStreetCrossing('Calle 10 #9-39, Centro'));
  assert.ok(parseStreetCrossing('Cra 9 No. 10A-15'));
  assert.equal(parseStreetCrossing('Caracolí, frente al parque'), null);
  assert.equal(missingHouseNumber('Calle 10 # , Malambo'), true);
  assert.equal(missingHouseNumber('Calle 10 # 9-39, Malambo'), false);
});

test('en desarrollo la base real no se puede escribir', () => {
  const url = (path: string) => `https://proyecto.supabase.co${path}`;
  assert.equal(isReadOnlyRequest(url('/rest/v1/products?select=*'), 'GET'), true);
  assert.equal(isReadOnlyRequest(url('/rest/v1/rpc/get_order_status'), 'POST'), true);
  assert.equal(isReadOnlyRequest(url('/auth/v1/token?grant_type=password'), 'POST'), true);
  for (const path of ['/rest/v1/rpc/create_order', '/rest/v1/rpc/admin_set_order_status', '/storage/v1/object/product-images/x']) {
    assert.equal(isReadOnlyRequest(url(path), 'POST'), false, path);
  }
  assert.equal(isReadOnlyRequest(url('/rest/v1/orders?id=eq.1'), 'PATCH'), false);
  assert.equal(isReadOnlyRequest(url('/rest/v1/coupons?id=eq.1'), 'DELETE'), false);
  assert.equal(isLocalUrl('http://127.0.0.1:54321'), true);
  assert.equal(isLocalUrl(url('/')), false);
});
