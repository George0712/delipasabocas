// Configura las notificaciones push en Netlify: genera el par de llaves
// VAPID y las guarda como variables de entorno del sitio.
//   npm run push:setup            (solo si aún no existen)
//   npm run push:setup -- --force (regenera: los dispositivos se reactivan solos al abrir el panel)
// La llave privada nunca se imprime ni se guarda en el repositorio.
import { spawnSync } from 'node:child_process';
import { generateVAPIDKeys } from 'web-push';

const force = process.argv.includes('--force');
const SUBJECT = 'https://delisana.netlify.app';

function netlify(args, { capture = false } = {}) {
  const result = spawnSync('npx', ['--yes', 'netlify-cli', ...args], {
    shell: true,
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    encoding: 'utf8',
  });
  if (result.status !== 0 && !capture) {
    console.error(`\nFalló: netlify ${args[0]}. ¿Iniciaste sesión con "npx netlify-cli login"?`);
    process.exit(1);
  }
  return result;
}

const current = netlify(['env:get', 'VAPID_PUBLIC_KEY'], { capture: true });
const existing = (current.stdout || '').trim();
if (current.status === 0 && /^[A-Za-z0-9_-]{80,}$/.test(existing) && !force) {
  console.log('Las llaves VAPID ya están configuradas en Netlify. Nada que hacer.');
  console.log('Para regenerarlas: npm run push:setup -- --force');
  process.exit(0);
}

const { publicKey, privateKey } = generateVAPIDKeys();
console.log('Guardando las llaves en Netlify...');
netlify(['env:set', 'VAPID_PUBLIC_KEY', publicKey]);
netlify(['env:set', 'VAPID_PRIVATE_KEY', privateKey]);
netlify(['env:set', 'VAPID_SUBJECT', SUBJECT]);

console.log('\nListo. Ahora despliega para que la función las use: npm run deploy');
