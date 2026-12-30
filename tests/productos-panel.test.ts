// La hoja de un producto: dos personas a la vez, precios y mala señal.
import { answerWith, asked, Base, openScreen, Row, settle } from './panel-falso';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { addDaysIso, todayIso } from '../src/app/core/models/campaign.model';
import { CampaignsAdmin } from '../src/app/features/admin/campaigns/campaigns-admin';
import { CouponsAdmin } from '../src/app/features/admin/campaigns/coupons-admin';
import { ProductImageService } from '../src/app/core/services/product-image.service';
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

test('un precio que cambia de más de la mitad se confirma antes de publicarlo', async () => {
  const { base, saved, a } = await twoPhones();
  a.openEdit(a.products()[0]);
  a.form.patchValue({ price: 2500 });
  answerWith('Cancelar');
  await a.save();
  assert.deepEqual([asked[0].title, base.writes.length], ['¿Vender en $\u00a02.500?', 0]);
  answerWith('Sí, guardar');
  await a.save();
  assert.equal(saved['price'], 2500);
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

test('el aviso de un fallo anterior no reaparece al cerrar otra hoja; el de uno nuevo sí', async () => {
  const { base, a } = await twoPhones();
  const fail = async () => {
    base.network = ['lost'];
    await a.toggleAvailability(a.products()[0]);
    assert.match(a.notice() ?? '', /^No se pudo cambiar "Bandeja 25"/);
  };
  for (const open of [() => a.openEdit(a.products()[0]), () => a.openCreate()]) {
    await fail();
    open();
    assert.equal(a.notice(), null);
    a.closeForm();
  }
  a.openEdit(a.products()[0]);
  await fail();
  a.closeForm();
  assert.ok(a.notice());
  const others = new Base({ products: [], coupons: [], campaigns: [] });
  for (const screen of [await openScreen(others, CouponsAdmin), await openScreen(others, CampaignsAdmin)]) {
    screen.notice.set('Un fallo anterior');
    screen.openCreate();
    assert.equal(screen.notice(), null);
  }
});

test('un fallo que llega mientras la hoja se va sale en la lista, con el nombre que se ve en ella', async () => {
  const { base, a } = await twoPhones();
  Object.defineProperty(a, 'sheet', { value: () => ({ closing: true }) });
  a.openEdit(a.products()[0]);
  a.form.patchValue({ name: 'Otro nombre' });
  base.network = ['lost'];
  await a.save();
  assert.equal(a.error(), null);
  assert.equal(a.notice(), 'No pudimos confirmar si se guardó el cambio de «Bandeja 25». Revisa si quedó.');
});

test('si se cierra la hoja mientras guarda y se abre otra, el resultado no cae en la otra', async () => {
  const base = new Base({ products: [], coupons: [], campaigns: [] });
  const screens = [
    { s: await openScreen(base, ProductsAdmin), first: { name: 'Uno', price: 25000 }, second: { name: 'Dos' }, called: 'Uno' },
    { s: await openScreen(base, CouponsAdmin), first: { code: 'DOMI-PRIMERO' }, second: { code: 'DOMI-SEGUNDO' }, called: 'DOMI-PRIMERO' },
    { s: await openScreen(base, CampaignsAdmin), first: { name: 'Primera', headline: 'Hola' }, second: { name: 'Segunda' }, called: 'Primera' },
  ];
  for (const { s, first, second, called } of screens) {
    for (const network of ['lost', 'ok'] as const) {
      s.openCreate();
      s.form.patchValue(first as never);
      base.network = [network];
      const saving = s.save();
      s.closeForm();
      s.openCreate();
      s.form.patchValue(second as never);
      await saving;
      assert.equal(s.showForm(), true, `${called} ${network}: se cerró la otra hoja`);
      assert.equal(s.error(), null, `${called} ${network}: error en la otra hoja`);
      assert.equal(s.notice()?.includes(called) ?? false, network === 'lost', `${called} ${network}: ${s.notice()}`);
      s.closeForm();
      s.notice.set(null);
    }
  }
  assert.deepEqual(Object.values(base.tables).map((rows) => rows.length), [1, 1, 1]);
});

/** Un producto, un cupón y una campaña que ya existen, con su pantalla. */
async function threeScreens() {
  const base = new Base({ products: [tray()], coupons: [], campaigns: [] });
  const products = await openScreen(base, ProductsAdmin);
  const coupons = await openScreen(base, CouponsAdmin);
  const campaigns = await openScreen(base, CampaignsAdmin);
  coupons.openCreate();
  coupons.form.patchValue({ code: 'DOMI-VIEJO' });
  await coupons.save();
  campaigns.openCreate();
  campaigns.form.patchValue({ name: 'Vieja', headline: 'Hola', active: false });
  await campaigns.save();
  return {
    base,
    screens: [
      { s: products, fresh: { name: 'Uno', price: 25000 }, change: { description: 'Otra' }, names: () => products.products().map((p) => p.name), edit: () => products.openEdit(products.products()[0]), fresher: 'Uno', old: 'Bandeja 25' },
      { s: coupons, fresh: { code: 'DOMI-NUEVO' }, change: { description: 'Otra' }, names: () => coupons.coupons().map((c) => c.code), edit: () => coupons.openEdit(coupons.coupons()[0]), fresher: 'DOMI-NUEVO', old: 'DOMI-VIEJO' },
      { s: campaigns, fresh: { name: 'Nueva', headline: 'Hola', active: false }, change: { message: 'Otra' }, names: () => campaigns.campaigns().map((c) => c.name), edit: () => campaigns.openEdit(campaigns.campaigns()[0]), fresher: 'Nueva', old: 'Vieja' },
    ],
  };
}

test('si se pierde la respuesta con la hoja ya cerrada, no dice que falló sin saberlo', async () => {
  const { base, screens } = await threeScreens();
  for (const { s, fresh, change, names, edit, fresher, old } of screens) {
    // Una nueva que sí quedó: sale en la lista y no hay nada que avisar.
    s.openCreate();
    s.form.patchValue(fresh as never);
    base.network = ['lost-answer'];
    let saving = s.save();
    s.closeForm();
    await saving;
    assert.equal(s.notice(), null, fresher);
    assert.ok(names().includes(fresher), `${fresher} no sale en la lista`);
    // Un cambio: puede haber quedado, y lo dice así.
    edit();
    s.form.patchValue(change as never);
    base.network = ['lost-answer'];
    saving = s.save();
    s.closeForm();
    await saving;
    assert.match(s.notice() ?? '', /^No pudimos confirmar si se guardó el cambio de «.+»\. Revisa si quedó\.$/, old);
    // Sin señal ni para mirar la lista: tampoco afirma nada.
    s.openCreate();
    s.form.patchValue(fresh as never);
    base.network = ['lost'];
    base.offline = true;
    saving = s.save();
    s.closeForm();
    await settle();
    // Los reintentos de la lectura tardan: mientras tanto ya se dice qué pasó.
    assert.equal(s.notice(), `Algo falló al guardar «${fresher}». Estamos mirando si quedó…`);
    await saving;
    base.offline = false;
    assert.equal(s.notice(), `No sabemos si se guardó «${fresher}». Actualiza la lista antes de intentarlo otra vez.`);
  }
});

test('al cerrar la hoja después de un fallo, la lista enseña lo que sí se guardó', async () => {
  const { base, screens } = await threeScreens();
  for (const { s, fresh, names, fresher } of screens) {
    s.openCreate();
    s.form.patchValue(fresh as never);
    base.network = ['lost-answer'];
    await s.save();
    assert.match(s.error() ?? '', /Revisa la conexión/);
    s.closeForm();
    await settle();
    assert.ok(names().includes(fresher), `${fresher} no sale en la lista`);
    assert.equal(s.notice(), null);
  }
});

test('si no llegó a mandarse nada, dice que no se guardó sin volver a mirar', async () => {
  const { base, saved, a } = await twoPhones();
  a.openEdit(a.products()[0]);
  a.form.patchValue({ description: 'Otra' });
  base.offline = true;
  const saving = a.save();
  a.closeForm();
  await saving;
  assert.match(a.notice() ?? '', /^No se guardaron los cambios de "Bandeja 25":/);
  assert.equal(saved['description'], 'Empanadas de pollo');
});

test('si un intento anterior pudo guardarse, el reintento sin señal no dice que no se guardó', async () => {
  const { base, saved, a } = await twoPhones();
  a.openEdit(a.products()[0]);
  a.form.patchValue({ description: 'Otra' });
  base.network = ['lost-answer'];
  await a.save();
  assert.equal(saved['description'], 'Otra');
  base.offline = true;
  const saving = a.save();
  a.closeForm();
  await saving;
  assert.equal(a.notice(), 'No sabemos si se guardó «Bandeja 25». Actualiza la lista antes de intentarlo otra vez.');
});

test('reintentar algo nuevo con un cambio no se calla que el cambio pudo no quedar', async () => {
  const { base, screens } = await threeScreens();
  for (const { s, fresh, change, fresher } of screens) {
    s.openCreate();
    s.form.patchValue(fresh as never);
    base.network = ['lost-answer', 'lost'];
    await s.save();
    s.form.patchValue(change as never);
    const saving = s.save();
    s.closeForm();
    await saving;
    assert.equal(s.notice(), `No pudimos confirmar si se guardó el cambio de «${fresher}». Revisa si quedó.`);
  }
});

test('si falla la foto en el reintento de un guardado dudoso, no dice que no se guardó', async () => {
  const base = new Base({ products: [tray()], campaigns: [] });
  const images = { upload: async () => Promise.reject(new Error('sin señal')), remove: async () => undefined };
  const a = await openScreen(base, ProductsAdmin, [{ provide: ProductImageService, useValue: images }]);
  const photo = (screen: ProductsAdmin) => (screen as unknown as { photoFile: { set(file: File): void } }).photoFile.set(new File(['x'], 'foto.png', { type: 'image/png' }));
  // Primer intento: solo la foto falla, y eso sí se sabe.
  a.openEdit(a.products()[0]);
  photo(a);
  let saving = a.save();
  a.closeForm();
  await saving;
  assert.equal(a.notice(), 'No se guardaron los cambios de "Bandeja 25": No se pudo subir la foto.');
  // Después de uno que pudo quedar.
  a.openEdit(a.products()[0]);
  a.form.patchValue({ description: 'Otra' });
  base.network = ['lost-answer'];
  await a.save();
  assert.equal(base.tables['products'][0]['description'], 'Otra');
  photo(a);
  saving = a.save();
  a.closeForm();
  await saving;
  assert.equal(a.notice(), 'No pudimos confirmar si se guardó el cambio de «Bandeja 25». Revisa si quedó.');
});

test('la relectura al cerrar no borra lo que se acaba de avisar', async () => {
  const { base, screens } = await threeScreens();
  for (const { s, edit, old } of screens) {
    for (const offline of [false, true]) {
      edit();
      base.network = ['lost'];
      await s.save();
      s.notice.set(`No se pudo eliminar ${old}`);
      base.offline = offline;
      s.closeForm();
      await settle();
      base.offline = false;
      assert.equal(s.notice(), `No se pudo eliminar ${old}`);
    }
  }
});

test('reintentar cuando se perdió la respuesta no crea otro producto, cupón ni campaña', async () => {
  const base = new Base({ products: [tray()], coupons: [], campaigns: [] });
  const products = await openScreen(base, ProductsAdmin);
  products.openCreate();
  products.form.patchValue({ name: 'Combo 50', price: 58000 });
  base.network = ['lost-answer'];
  await products.save();
  assert.ok(products.error());
  products.form.patchValue({ price: 60000 });
  await products.save();
  assert.deepEqual(base.tables['products'].map((p) => [p['name'], p['price']]), [['Bandeja 25', 25000], ['Combo 50', 60000]]);
  assert.equal(products.products().length, 2);
  // El siguiente sí es otro.
  products.openCreate();
  products.form.patchValue({ name: 'Combo 50', price: 60000 });
  await products.save();
  assert.equal(base.tables['products'].length, 3);

  const coupons = await openScreen(base, CouponsAdmin);
  coupons.openCreate();
  coupons.form.patchValue({ code: 'DOMI-PRUEBA' });
  base.network = ['lost-answer'];
  await coupons.save();
  await coupons.save();
  assert.equal(base.tables['coupons'].length, 1);
  assert.equal(coupons.error(), null);

  const campaigns = await openScreen(base, CampaignsAdmin);
  campaigns.openCreate();
  campaigns.form.patchValue({ name: 'Prueba', headline: 'Prueba', active: false });
  base.network = ['lost-answer'];
  await campaigns.save();
  await campaigns.save();
  assert.equal(base.tables['campaigns'].length, 1);
});

test('la pregunta de eliminar dice qué producto es, aunque otro se llame igual', async () => {
  const rows = ['Empanadas de pollo', 'Deditos de queso'].map((description, i) => ({ ...tray(), id: `p${i}`, description }));
  const a = await openScreen(new Base({ products: rows, campaigns: [] }), ProductsAdmin);
  a.openEdit(a.products()[1]);
  answerWith('Cancelar');
  await a.removeEditing();
  assert.match(asked[0].text, /^Deditos de queso · 25 unidades · \$ 25\.000\./);
  assert.equal(a.fullName(a.products()[0]), 'Bandeja 25, Empanadas de pollo');
});

test('con más de 12 productos se buscan por nombre o descripción, sin importar tildes ni mayúsculas', async () => {
  const names = ['Empanadas de pollo', 'Deditos de queso', 'Jamón y queso'];
  const rows = Array.from({ length: 13 }, (_, i) => ({ ...tray(), id: `p${i}`, description: names[i] ?? `Mixta ${i}` }));
  const a = await openScreen(new Base({ products: rows, campaigns: [] }), ProductsAdmin);
  assert.equal(a.canSearch(), true);
  a.query.set(' JAMON ');
  assert.deepEqual(a.filtered().map((p) => p.id), ['p2']);
  a.query.set('bandeja queso');
  assert.deepEqual(a.filtered().map((p) => p.id), ['p1', 'p2']);
  const few = await openScreen(new Base({ products: rows.slice(1), campaigns: [] }), ProductsAdmin);
  assert.equal(few.canSearch(), false);
});

test('«Guardar» dice qué falta, y cerrar con cambios pregunta antes', async () => {
  const base = new Base({ products: [tray()], coupons: [], campaigns: [] });
  const a = await openScreen(base, ProductsAdmin);
  a.openCreate();
  assert.equal(a.problem(), null);
  assert.equal(a.canClose(), true);
  await a.save();
  assert.equal(a.problem(), 'Completa el nombre y el precio.');
  a.form.patchValue({ name: 'Bandeja 100' });
  assert.equal(a.problem(), 'Completa el precio.');
  assert.equal(a.isMissing('price'), true);
  answerWith('Cancelar');
  assert.equal(await a.canClose(), false);
  assert.equal(asked[0].title, '¿Descartar los cambios?');
  assert.deepEqual(base.writes, []);
  // Un combo que pasa a bandeja no se queda trabado por un campo que ya no se ve.
  a.form.patchValue({ kind: 'combo', trayCount: 0, price: 90000 });
  assert.equal(a.problem(), 'Completa las bandejas que incluye.');
  a.form.patchValue({ kind: 'tray' });
  await a.save();
  assert.equal(base.tables['products'].length, 2);

  const coupons = await openScreen(base, CouponsAdmin);
  coupons.openCreate();
  await coupons.save();
  assert.match(coupons.error() ?? '', /^Escribe el código/);
  coupons.form.patchValue({ code: 'ANA' });
  await coupons.save();
  assert.deepEqual([coupons.wrong(), coupons.error()], ['code', 'El código lleva de 6 a 30 letras, números o guiones.']);
  answerWith('Descartar');
  assert.equal(await coupons.canClose(), true);
  assert.equal(base.tables['coupons'].length, 0);
});

test('un producto no se guarda con el nombre en blanco', async () => {
  const { base, a } = await twoPhones();
  a.openCreate();
  a.form.patchValue({ name: '   ', price: 20000 });
  await a.save();
  assert.deepEqual(base.writes, []);
});

test('un combo de una campaña terminada dice que no se vende', async () => {
  const campaign = (id: string, days: number, active = true) => ({
    id, name: id, headline: '', message: null, emoji: '🎄', theme: 'navidad', starts_on: '2020-01-01', ends_on: addDaysIso(todayIso(), days), active, teaser_days: 0,
  });
  const base = new Base({ products: [tray()], campaigns: [campaign('ayer', -1), campaign('pausada', -1, false), campaign('hoy', 0)] });
  const a = await openScreen(base, ProductsAdmin);
  assert.deepEqual(a.campaignOptions().map((o) => o.label), ['Sin campaña', '🎄 ayer (terminada)', '🎄 pausada (terminada)', '🎄 hoy']);
  assert.deepEqual(['ayer', 'pausada', 'hoy', null].map((id) => a.campaignEnded(id)), [true, true, false, false]);
});
