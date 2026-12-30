// El orden de los productos: quien administra lo decide y la tienda lo respeta.
import { answerWith, asked, Base, openScreen, Row } from './panel-falso';
import { signal } from '@angular/core';
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

import { addDaysIso, todayIso } from '../src/app/core/models/campaign.model';
import { Product } from '../src/app/core/models/product.model';
import { ProductService } from '../src/app/core/services/product.service';
import { ProductOrderSheet } from '../src/app/features/admin/products/product-order-sheet';
import { ProductsAdmin } from '../src/app/features/admin/products/products-admin';
import { storeGroups } from '../src/app/features/admin/products/store-groups';

mock.method(console, 'error', () => undefined);

const product = (id: string, change: Row = {}): Row => ({
  id, name: id, description: null, price: 25000, stock: null, image_url: null, available: true, deleted: false,
  kind: 'tray', category: 'party', units: 25, reference_price: null, tray_count: 1, campaign_id: null, ...change,
});
const campaign = (id: string, from: number, to: number, active = true): Row => ({
  id, name: id, headline: '', message: null, emoji: '', theme: 'navidad', active, teaser_days: 7,
  starts_on: addDaysIso(todayIso(), from), ends_on: addDaysIso(todayIso(), to),
});

/** Tres bandejas y dos desayunos, con la función de la migración 20270104. */
function shop(): Base {
  const base = new Base({
    campaigns: [],
    products: [
      product('b1', { sort_order: 1 }), product('d1', { sort_order: 2, category: 'breakfast' }), product('b2', { sort_order: 3 }),
      product('d2', { sort_order: 4, category: 'breakfast' }), product('b3', { sort_order: 5 }),
    ],
  });
  base.functions['admin_order_products'] = ({ p_ids }: { p_ids: string[] }) => {
    const rows = p_ids.map((id) => base.tables['products'].find((p) => p['id'] === id)!);
    const places = rows.map((p) => Number(p['sort_order'])).sort((a, b) => a - b);
    rows.forEach((row, i) => (row['sort_order'] = places[i]));
    calls.push(p_ids.join());
  };
  const calls: string[] = [];
  return Object.assign(base, { calls });
}
const callsOf = (base: Base) => (base as Base & { calls: string[] }).calls;

/** Abre «Ordenar» en un celular, con lo que se ve en ese momento. */
async function openOrder(base: Base) {
  const products = await inStore(base);
  const events: string[] = [];
  class Sheet extends ProductOrderSheet {
    override readonly products = signal(products) as never;
    override readonly campaigns = signal([]) as never;
  }
  const sheet = await openScreen(base, Sheet);
  sheet.saved.subscribe(() => events.push('guardado'));
  return { sheet, events };
}
const inStore = async (base: Base) => (await openScreen(base, ProductService)).getAvailable();
const ids = (products: Product[]) => products.map((p) => p.id).join();
const trays = async (base: Base) => ids((await inStore(base)).filter((p) => p.category === 'party'));

test('la tienda sale en el orden elegido, lo que no tiene lugar al final por fecha, y sin la migración como siempre', async () => {
  const rows = [product('a'), product('b', { sort_order: 2 }), product('c', { sort_order: null }), product('d', { sort_order: 1 })];
  assert.equal(ids(await inStore(new Base({ products: rows }))), 'd,b,a,c');
  assert.equal(ids(await inStore(new Base({ products: ['a', 'b', 'c'].map((id) => product(id)) }))), 'a,b,c');
});

test('se ordena por los grupos de la tienda; una campaña terminada no aparece', async () => {
  const base = new Base({
    campaigns: [campaign('viene', 3, 9), campaign('hoy', -1, 1), campaign('ayer', -9, -1)],
    products: [
      product('b1'), product('c1', { kind: 'combo' }), product('d1', { category: 'breakfast' }), product('d2', { category: 'breakfast', kind: 'combo' }),
      product('n1', { campaign_id: 'ayer' }), product('v1', { campaign_id: 'viene' }), product('h1', { campaign_id: 'hoy', category: 'breakfast' }),
    ],
  });
  const panel = await openScreen(base, ProductsAdmin);
  assert.deepEqual(storeGroups(panel.products(), panel.campaigns()).map((g) => `${g.label}: ${ids(g.products)}`), [
    'hoy: h1', 'Combos de fiesta: c1', 'Bandejas de fiesta: b1', 'Desayunos: d1,d2', 'viene: v1',
  ]);
  // Sin la migración no se ofrece, y con ella sí.
  assert.equal(panel.canOrder(), false);
  const ready = await openScreen(shop(), ProductsAdmin);
  assert.equal(ready.canOrder(), true);
  // Un aviso anterior no reaparece al cerrar «Ordenar».
  ready.notice.set('Un fallo anterior');
  ready.openOrder();
  assert.deepEqual([ready.ordering(), ready.notice()], [true, null]);
});

test('se guarda solo el grupo que se movió; sin cambios no se escribe', async () => {
  const base = shop();
  const { sheet, events } = await openOrder(base);
  await sheet.save();
  assert.deepEqual([callsOf(base), events, sheet.canClose()], [[], [], true]);
  sheet.move('trays', 2, 0);
  assert.equal(sheet.moved(), 'b3: 1 de 3');
  answerWith('Cancelar');
  assert.equal(await sheet.canClose(), false);
  await sheet.save();
  assert.deepEqual([callsOf(base), events, await trays(base)], [['b3,b1,b2'], ['guardado'], 'b3,b1,b2']);
});

test('dos personas que ordenan grupos distintos no se pisan, ni lo que otra creó o borró', async () => {
  const base = shop();
  const a = await openOrder(base);
  const b = await openOrder(base);
  a.sheet.move('breakfast', 1, 0);
  b.sheet.move('trays', 0, 2);
  await a.sheet.save();
  base.tables['products'].push(product('nuevo', { sort_order: null }));
  base.tables['products'].find((p) => p['id'] === 'b2')!['deleted'] = true;
  answerWith();
  await b.sheet.save();
  assert.deepEqual([asked, b.sheet.error()], [[], null]);
  assert.deepEqual(callsOf(base), ['d2,d1', 'b3,b1']);
  assert.equal(await trays(base), 'b3,b1,nuevo');
});

test('si las dos ordenaron lo mismo, se elige cuál queda', async () => {
  const base = shop();
  const [a, b, c] = [await openOrder(base), await openOrder(base), await openOrder(base)];
  a.sheet.move('trays', 2, 0);
  await a.sheet.save();
  b.sheet.move('trays', 1, 0);
  answerWith('El suyo');
  await b.sheet.save();
  assert.deepEqual([asked[0].title, asked[0].text], ['Otra persona cambió el orden de «Bandejas de fiesta»', '¿Cuál dejamos?']);
  assert.deepEqual([await trays(base), b.events], ['b3,b1,b2', ['guardado']]);
  c.sheet.move('trays', 1, 0);
  answerWith('El mío');
  await c.sheet.save();
  assert.equal(await trays(base), 'b2,b1,b3');
});

test('si no se pudo guardar lo dice y el orden sigue en la hoja para reintentar', async () => {
  const base = shop();
  const { sheet, events } = await openOrder(base);
  sheet.move('trays', 2, 0);
  base.network = ['lost'];
  await sheet.save();
  assert.equal(sheet.error(), 'No se pudo guardar el orden. Revisa la conexión e inténtalo de nuevo.');
  assert.deepEqual([events, ids(sheet.groups()[0].products), await trays(base)], [[], 'b3,b1,b2', 'b1,b2,b3']);
  await sheet.save();
  assert.deepEqual([events, sheet.error(), await trays(base)], [['guardado'], null, 'b3,b1,b2']);
});
