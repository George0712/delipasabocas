// La hoja de un producto: dos personas a la vez, precios y mala señal.
import { answerWith, asked, Base, openScreen, Row } from './panel-falso';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ProductsAdmin } from '../src/app/features/admin/products/products-admin';

const tray = (): Row => ({
  id: 'p1', name: 'Bandeja 25', description: 'Empanadas de pollo', price: 25000, stock: 7, image_url: null, available: true,
  deleted: false, kind: 'tray', category: 'party', units: 25, reference_price: null, tray_count: 1, campaign_id: null,
});

async function twoPhones() {
  const base = new Base({ products: [tray()], campaigns: [] });
  return { base, saved: base.tables['products'][0], a: await openScreen(base, ProductsAdmin), b: await openScreen(base, ProductsAdmin) };
}

test('corregir la descripción no devuelve el precio ni vuelve a mostrar un producto oculto', async () => {
  const { base, saved, a, b } = await twoPhones();
  b.openEdit(b.products()[0]);
  a.openEdit(a.products()[0]);
  a.form.patchValue({ price: 27000, available: false });
  await a.save();
  b.form.patchValue({ description: 'Empanadas de carne' });
  await b.save();
  assert.deepEqual([saved['price'], saved['available'], saved['description']], [27000, false, 'Empanadas de carne']);
  assert.deepEqual(base.writes, [['available', 'price'], ['description']]);
  assert.equal(b.products()[0].price, 27000);
  assert.equal(saved['stock'], 7);
});

test('si las dos cambian el precio, se elige cuál queda; guardar sin cambios no escribe', async () => {
  const { base, saved, a, b } = await twoPhones();
  b.openEdit(b.products()[0]);
  a.openEdit(a.products()[0]);
  await a.save();
  assert.deepEqual(base.writes, []);
  a.openEdit(a.products()[0]);
  a.form.patchValue({ price: 27000 });
  await a.save();
  b.form.patchValue({ price: 28000 });
  answerWith('El suyo');
  await b.save();
  assert.equal(asked[0].title, 'Otra persona cambió el precio');
  assert.equal(asked[0].text, 'Ahora: $ 27.000. Tú pusiste: $ 28.000. ¿Cuál dejamos?');
  assert.equal(saved['price'], 27000);
});

test('los avisos de fallo se entienden sin saber de la base de datos', async () => {
  const { base, a } = await twoPhones();
  a.openEdit(a.products()[0]);
  a.form.patchValue({ price: 27000 });
  base.network = ['lost', { error: "Could not find the 'units' column of 'products' in the schema cache" }];
  for (const expected of ['No se pudo guardar. Revisa la conexión e inténtalo de nuevo.', 'A la página le falta una actualización. Pídesela a quien te ayuda con ella.']) {
    await a.save();
    assert.equal(a.error(), expected);
  }
});
