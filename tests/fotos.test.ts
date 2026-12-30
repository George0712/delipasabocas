// Las fotos subidas desde el panel tienen una versión pequeña para las tarjetas.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Product } from '../src/app/core/models/product.model';
import { productPhotoUrl, smallPhotoUrl } from '../src/app/shared/data/stock-photos';

const base = 'https://x.supabase.co/storage/v1/object/public/product-images/';
const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
const photo = (imageUrl: string, width: number) => productPhotoUrl({ id: '1', imageUrl } as Product, width);

test('las tarjetas y miniaturas usan la pequeña; la destacada, la grande', () => {
  assert.equal(photo(`${base}${id}-g.webp`, 96), `${base}${id}-p.webp`);
  assert.equal(photo(`${base}${id}-g.jpg`, 280), `${base}${id}-p.jpg`);
  assert.equal(photo(`${base}${id}-g.webp`, 640), `${base}${id}-g.webp`);
});

test('las fotos de antes y las de otro sitio quedan como están', () => {
  for (const url of [`${base}${id}.webp`, 'https://otro.test/caja-g.jpg']) {
    assert.equal(smallPhotoUrl(url), url);
    assert.equal(photo(url, 96), url);
  }
});
