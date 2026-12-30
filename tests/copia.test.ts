// La copia del panel y la hoja de ventas.
import { answerWith, Base, openScreen, Row, settle } from './panel-falso';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { AdmBackup } from '../src/app/features/admin/shared/adm-backup';
import { Backup, dropOrphans, salesCsv, salesOf } from '../src/app/shared/utils/backup';

const order = (id: string, more: Row = {}): Row => ({
  id, order_number: `DPB-${id}`, customer_name: 'Ana', customer_phone: '3001112222', address: 'Calle 1', status: 'delivered',
  subtotal: 40000, shipping_cost: 4000, total: 44000, balance_due: 0, shipping_discount: 0,
  delivery_date: '2027-01-20', created_at: '2027-01-10T15:00:00Z', ...more,
});
const paid = (order_id: string, validated_at: string | null, method = 'nequi'): Row => ({ id: `p${order_id}`, order_id, method, validated: !!validated_at, validated_at });

function tables(more: Partial<Record<string, Row[]>> = {}): Backup['tables'] {
  return {
    orders: [], order_items: [], payments: [], status_history: [], products: [], campaigns: [], coupons: [],
    business_settings: [{ id: 1, nequi: '3001112222' }], ...more,
  } as Backup['tables'];
}
const backup = (more: Partial<Record<string, Row[]>>): Backup => ({ app: 'delipasabocas', version: 1, createdAt: '', tables: tables(more) });
const now = new Date('2027-01-15T12:00:00Z');

test('lee todas las filas aunque el servidor corte cada respuesta', async () => {
  const orders = Array.from({ length: 25 }, (_, i) => order(String(i).padStart(3, '0')));
  const base = new Base(tables({ orders }));
  base.maxRows = 10;
  base.functions['is_admin'] = true;
  const screen = await openScreen(base, AdmBackup);
  await screen.prepare();
  assert.equal(screen.backup()?.tables.orders.length, 25);
  assert.equal(new Set(screen.backup()?.tables.orders.map((o) => o['id'])).size, 25);
  assert.equal(screen.summary(), '25 pedidos y 0 productos');
});

test('sin sesión no hay copia vacía: lo dice', async () => {
  const base = new Base(tables());
  base.functions['is_admin'] = false;
  const screen = await openScreen(base, AdmBackup);
  await screen.prepare();
  assert.equal(screen.backup(), null);
  assert.match(screen.error(), /sesión se cerró/);
});

test('si la sesión se pierde a mitad, tampoco hay copia', async () => {
  const orders = Array.from({ length: 25 }, (_, i) => order(String(i).padStart(3, '0')));
  const base = new Base(tables({ orders }));
  base.maxRows = 10;
  let checks = 0;
  base.functions['is_admin'] = () => ++checks === 1;
  const screen = await openScreen(base, AdmBackup);
  const reading = screen.prepare();
  while (screen.rows() < 10) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  base.tables['orders'] = []; // sin sesión, la base responde vacío y sin error
  await reading;
  assert.equal(screen.backup(), null);
  assert.match(screen.error(), /sesión se cerró/);
});

test('si algo no se lee, no hay copia a medias', async () => {
  const base = new Base(tables({ orders: [order('1')] }));
  base.functions['is_admin'] = () => {
    base.offline = true; // la señal se va justo después de comprobar la sesión
    return true;
  };
  const screen = await openScreen(base, AdmBackup);
  const reading = screen.prepare();
  assert.equal(screen.reading(), true);
  await reading;
  await settle();
  assert.equal(screen.backup(), null);
  assert.equal(screen.reading(), false);
  assert.match(screen.error(), /no hay copia/);
});

test('el detalle de un pedido que entró a mitad de la lectura no queda suelto', () => {
  const clean = dropOrphans(tables({ orders: [order('1')], order_items: [{ order_id: '1' }, { order_id: '2' }], payments: [{ order_id: '2' }] }));
  assert.equal(clean.order_items.length, 1);
  assert.equal(clean.payments.length, 0);
});

test('cada venta va en el mes en que se confirmó el pago, con la hora de Colombia', () => {
  const data = backup({
    orders: [order('1'), order('2'), order('3'), order('4', { status: 'cancelled' }), order('5', { status: 'pending_payment' }), order('6')],
    payments: [
      paid('1', '2027-01-01T04:59:00Z'), // 31 de diciembre, 11:59 p. m.
      paid('2', '2027-01-01T05:00:00Z'), // 1 de enero
      paid('3', null),
      paid('4', '2027-01-12T15:00:00Z'),
      paid('5', null),
    ],
    status_history: [{ order_id: '3', status: 'payment_validated', created_at: '2026-12-20T15:00:00Z' }],
  });
  const ids = (period: 'month' | 'previous' | 'all') => salesOf(data, period, now).map((s) => s.order['id']);
  assert.deepEqual(ids('month'), ['2', '6']); // el 6 no tiene fecha de pago: vale el día del pedido
  assert.deepEqual(ids('previous'), ['3', '1']);
  assert.equal(ids('all').length, 4);
});

test('la hoja cuadra, separa con punto y coma y no deja fórmulas', () => {
  const csv = salesCsv(salesOf(backup({
    orders: [order('1', { customer_name: '=HYPERLINK("http://x")', address: 'Calle 1; casa "azul"\npiso 2', balance_due: 4000 })],
    order_items: [{ order_id: '1', product_name: 'Combo', quantity: 2 }, { order_id: '1', product_name: 'Picadas fritas (100 und)', quantity: 1 }],
    payments: [paid('1', '2027-01-12T15:00:00Z', 'bancolombia')],
  }), 'month', now));
  assert.ok(csv.startsWith('\uFEFFDía de pago;Pedido;Cliente;'));
  assert.equal(
    csv.slice(csv.indexOf('\r\n') + 2),
    '2027-01-12;DPB-1;"\'=HYPERLINK(""http://x"")";3001112222;"Calle 1; casa ""azul""\npiso 2";' +
      '2 × Combo, 1 × Picadas fritas (100 und);40000;4000;40000;4000;0;Bancolombia;2027-01-20;Entregado\r\n',
  );
});
answerWith();
