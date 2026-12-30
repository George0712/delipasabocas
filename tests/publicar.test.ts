// Publicar y volver atrás desde GitHub: qué se cuenta antes de aprobar y a qué versión se vuelve.
import assert from 'node:assert/strict';
import { test } from 'node:test';

// @ts-expect-error: script de Node sin tipos.
import { avisos, elegirAnterior, listaDeCambios, portada, versionEn } from '../scripts/publicar.mjs';

const A = 'a'.repeat(40), B = 'b'.repeat(40), C = 'c'.repeat(40), D = 'd'.repeat(40);
const deploy = (id: string, day: number, extra = {}) => ({
  id, context: 'production', state: 'ready', title: '', created_at: `2027-01-0${day}T10:00:00Z`, deploy_ssl_url: `https://${id}`, ...extra,
});
/** Versiones que responde cada publicación guardada. */
const versions = (map: Record<string, string>) => (url: string) => Promise.resolve(map[url.slice(8)] ? { commit: map[url.slice(8)] } : null);

test('los cambios se cuentan por PR y su texto no mete enlaces', () => {
  const log = 'Merge pull request #32 from x/y\x1fPanel: copia de seguridad\x1e\nArreglo [pulsa](http://malo) <b>\x1f\x1e';
  assert.deepEqual(listaDeCambios(log), [
    '- Panel: copia de seguridad ([PR 32](https://github.com/George0712/delipasabocas/pull/32))',
    '- Arreglo \\[pulsa\\](http://malo) \\<b\\>',
  ]);
});

test('avisa del SQL que hay que correr antes', () => {
  const [sql, push] = avisos(['src/a.ts', 'supabase/migrations/20270106_x.sql', 'supabase/tests/20270106_x.test.sql', 'netlify/functions/push.mts']);
  assert.match(sql, /corre en Supabase:\*\* `20270106_x\.sql`\./);
  assert.match(push, /avisos de pedidos/);
  assert.deepEqual(avisos(['src/a.ts', '']), []);
});

test('vuelve a la versión que estaba antes, no a la última que falló', async () => {
  // Se publicó A, B y C; se volvió a B y encima se publicó D: lo anterior a D es B, no C.
  const deploys = [deploy('d4', 4), deploy('d3', 3), deploy('d2', 2), deploy('d1', 1)];
  const seen = versions({ d1: A, d2: B, d3: C, d4: D });
  assert.equal((await elegirAnterior(deploys, 'd4', B, seen)).id, 'd2');
  await assert.rejects(elegirAnterior(deploys, 'd4', 'e'.repeat(40), seen), /ya no guarda la versión eeeeeee/);
  await assert.rejects(elegirAnterior(deploys, 'otra', B, seen), /No se cambió nada/);
});

test('si no se sabe cuál estaba antes, la publicación de justo antes', async () => {
  const deploys = [deploy('d1', 1), deploy('prueba', 2, { context: 'deploy-preview' }), deploy('mala', 2, { state: 'error' }), deploy('d3', 3)];
  assert.equal((await elegirAnterior(deploys, 'd3', null, versions({}))).id, 'd1');
  await assert.rejects(elegirAnterior(deploys, 'd1', null, versions({})), /No hay una versión anterior/);
  // Las publicadas desde el computador no dicen su commit, pero sí lo llevan en el nombre.
  assert.equal((await elegirAnterior([deploy('d1', 1, { title: 'aaaaaaa (PR 31)' }), deploy('d2', 2), deploy('d3', 3)], 'd3', A, versions({}))).id, 'd1');
});

test('una publicación de antes de version.json responde la portada: no se sabe su versión', async () => {
  const says = (body: string, status = 200) => () => Promise.resolve(new Response(body, { status }));
  assert.equal(await versionEn('https://x', says('<!doctype html><html>')), null);
  assert.equal(await versionEn('https://x', says('', 404)), null);
  assert.equal((await versionEn('https://x', says(JSON.stringify({ commit: A })))).commit, A);
  assert.equal(await versionEn('https://x', says(JSON.stringify({ commit: '$(echo)' }))), null);
  await assert.rejects(versionEn('https://x', says('', 503)), /respondió 503/);
});

test('la portada es la misma aunque Netlify le agregue sus comentarios', () => {
  assert.equal(portada('<html>\n<!-- a\nb --><body></html>'), portada('<html> <body></html>'));
  assert.notEqual(portada('<html><body>'), portada('<html><body class="x">'));
});
