// Después de "ng build": la hoja del panel (bundle "admin", inject: false)
// sale siempre como admin.css, sin hash. Safari en iPhone podía seguir
// usando una copia vieja con el JavaScript nuevo (pantallas sin estilos).
//
// Este paso crea admin.<hash>.css según su contenido, deja la ruta en la
// meta "admin-styles" de index.html (la lee admin-styles.guard.ts) y vuelve
// a generar ngsw.json para que el service worker conozca los archivos.
// admin.css se conserva para las pestañas abiertas con la versión anterior.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const DIST = 'dist/delipasabocas/browser';
const SOURCE = join(DIST, 'admin.css');
const META = /(<meta name="admin-styles" content=")[^"]*(")/;

if (!existsSync(SOURCE)) {
  console.error(`No existe ${SOURCE}. Corre primero "ng build".`);
  process.exit(1);
}

const hash = createHash('sha256').update(readFileSync(SOURCE)).digest('hex').slice(0, 12);
const fileName = `admin.${hash}.css`;

// Quita versiones con hash de builds anteriores en la misma carpeta.
for (const file of readdirSync(DIST)) {
  if (/^admin\.[0-9a-f]{12}\.css$/.test(file) && file !== fileName) {
    unlinkSync(join(DIST, file));
  }
}
copyFileSync(SOURCE, join(DIST, fileName));

const htmlFiles = readdirSync(DIST).filter((file) => file.endsWith('.html'));
let updated = 0;
for (const file of htmlFiles) {
  const path = join(DIST, file);
  const html = readFileSync(path, 'utf8');
  if (META.test(html)) {
    writeFileSync(path, html.replace(META, `$1/${fileName}$2`));
    updated++;
  }
}
if (updated === 0) {
  console.error('No se encontró <meta name="admin-styles"> en index.html.');
  process.exit(1);
}

// index.html cambió: el ngsw.json que generó Angular ya no coincide.
execFileSync(
  process.execPath,
  ['node_modules/@angular/service-worker/ngsw-config.js', DIST, 'ngsw-config.json', '/'],
  { stdio: 'inherit' },
);

console.log(`Hoja del panel: /${fileName}`);
