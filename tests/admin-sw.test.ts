import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const compiled = '<!doctype html>\r\n<head>\r\n  <meta charset="utf-8">\r\n  <title>DelisAna</title><!-- propio -->\r\n</head>';
const comment = '\n<!-- This site is hosted on Netlify. Anyone can build and deploy a site\n     like this one for free: https://netlify.new/ -->';
const served = compiled.replace('utf-8">', `utf-8">${comment}`);

/** `fetch` tal como lo ve Angular: el que hay al importar su service worker. */
function angularFetch(status = 200): (url: string) => Promise<Response> {
  let seen: ((url: string) => Promise<Response>) | undefined;
  const self: Record<string, unknown> = {
    location: { href: 'https://tienda.test/admin-sw.js', origin: 'https://tienda.test' },
    navigator: { userAgent: '' },
    addEventListener: () => undefined,
    fetch: async () => new Response(served, { status, headers: { 'content-type': 'text/html', 'x-frame-options': 'DENY', etag: '"1"' } }),
  };
  const importScripts = () => (seen = self['fetch'] as typeof seen);
  vm.runInNewContext(readFileSync('public/admin-sw.js', 'utf8'), { self, importScripts, URL, Response, Headers });
  return seen!;
}

test('panel instalado: index.html llega como se compiló, sin el comentario de Netlify', async () => {
  const fetch = angularFetch();
  const response = await fetch('https://tienda.test/index.html?ngsw-cache-bust=0.1');
  assert.equal(await response.text(), compiled);
  assert.equal(response.headers.get('content-type'), 'text/html');
  assert.equal(response.headers.get('x-frame-options'), 'DENY');
  assert.equal(response.headers.get('etag'), null);
  assert.equal(await (await fetch('/index.html')).text(), compiled);
  // Lo demás pasa sin tocar: otros archivos, otros sitios y los errores.
  assert.equal(await (await fetch('/main.js')).text(), served);
  assert.equal(await (await fetch('https://otro.test/index.html')).text(), served);
  assert.equal((await angularFetch(503)('/index.html')).status, 503);
});
