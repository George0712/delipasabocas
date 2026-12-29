import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

/** Corre el script de index.html como el navegador, antes de que cargue la app. */
function open(pathname: string, stored: string | null, systemDark: boolean, blocked = false) {
  const script = /<script>([\s\S]*?)<\/script>/.exec(readFileSync('src/index.html', 'utf8'))?.[1] ?? '';
  const classes: string[] = [];
  const meta = { content: '#f6f0e7' };
  runInNewContext(script, {
    location: { pathname },
    localStorage: {
      getItem: (key: string) => {
        if (blocked) {
          throw new Error('sin permiso');
        }
        return key === 'dp-admin-theme' ? stored : null;
      },
    },
    matchMedia: () => ({ matches: systemDark }),
    document: {
      documentElement: { classList: { add: (name: string) => classes.push(name) } },
      querySelector: () => meta,
    },
  });
  return [classes.join(' '), meta.content];
}

test('el panel abre con el fondo de su tema y la tienda con el suyo', () => {
  const dark = ['adm-boot-dark', '#000000'];
  const light = ['adm-boot', '#f2f2f7'];
  assert.deepEqual(open('/admin/dashboard', null, true), dark);
  assert.deepEqual(open('/admin', 'dark', false), dark);
  assert.deepEqual(open('/admin/login', 'light', true), light);
  assert.deepEqual(open('/admin/pedidos', 'auto', false), light);
  assert.deepEqual(open('/admin/pedidos', 'dark', true, true), dark);
  for (const path of ['/', '/entrega', '/administrar', '/seguimiento/DPB-100001']) {
    assert.deepEqual(open(path, 'dark', true), ['', '#f6f0e7'], path);
  }
});
