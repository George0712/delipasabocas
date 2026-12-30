// Lo que usa .github/workflows/publicar.yml para publicar la tienda y volver atrás.
//   node scripts/publicar.mjs cambios      qué se va a publicar, antes de aprobarlo
//   node scripts/publicar.mjs comprobar    lo publicado es lo compilado, y funciona
//   node scripts/publicar.mjs volver       deja publicada la versión anterior
// Sin librerías: «volver» lleva el token de Netlify y no debe correr código ajeno.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';

const TIENDA = 'https://delisana.netlify.app';
const REPO = 'https://github.com/George0712/delipasabocas';
const DIST = 'dist/delipasabocas/browser';
const NETLIFY = 'https://api.netlify.com/api/v1';
const COMMIT = /^[0-9a-f]{40}$/;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const get = (url, options = {}) => fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(20_000), ...options });
const corto = (commit) => (commit ? commit.slice(0, 7) : 'desconocida');

/** version.json de una publicación, o `null` si es de antes de que existiera (responde la portada). */
export async function versionEn(url, pide = get) {
  const res = await pide(`${url}/version.json?t=${Date.now()}`);
  if (!res.ok) {
    if (res.status === 404) {
      return null;
    }
    throw new Error(`${url} respondió ${res.status}`);
  }
  const text = await res.text();
  if (text.trimStart().startsWith('<')) {
    return null;
  }
  const version = JSON.parse(text);
  return COMMIT.test(version.commit ?? '') ? version : null;
}

/** Un renglón por PR (`asunto␟cuerpo␞`), o el asunto si se subió sin PR. */
export function listaDeCambios(log) {
  return log.split('\x1e').map((x) => x.trim()).filter(Boolean).map((entry) => {
    const [subject, body = ''] = entry.split('\x1f');
    const pr = /^Merge pull request #(\d+)/.exec(subject)?.[1];
    const title = (pr && body.trim().split('\n')[0]) || subject;
    // El título es texto de otros: que no meta enlaces ni imágenes en el resumen.
    const safe = title.replace(/[\\`*_[\]<>!|#@]/g, '\\$&');
    return pr ? `- ${safe} ([PR ${pr}](${REPO}/pull/${pr}))` : `- ${safe}`;
  });
}

/** Lo que hay que saber antes de aprobar, además de los cambios. */
export function avisos(files) {
  const sql = files.filter((f) => /^supabase\/migrations\/.+\.sql$/.test(f)).map((f) => f.split('/').pop());
  return [
    ...(sql.length ? [`⚠️ **Antes de aprobar, corre en Supabase:** ${sql.map((f) => `\`${f}\``).join(', ')}. Si ya lo hiciste, sigue.`] : []),
    ...(files.some((f) => f.startsWith('netlify/functions/')) ? ['Cambian los avisos de pedidos nuevos: al terminar, prueba uno desde Ajustes.'] : []),
  ];
}

/** Qué publicación dejar: la que tiene la versión anterior; si no se sabe cuál es, la de justo antes. */
export async function elegirAnterior(deploys, publicada, anterior, version) {
  const ready = deploys
    .filter((d) => d.context === 'production' && d.state === 'ready')
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  const now = ready.findIndex((d) => d.id === publicada);
  if (now === -1) {
    throw new Error('No encuentro en Netlify la versión publicada. No se cambió nada.');
  }
  if (!anterior) {
    if (!ready[now + 1]) {
      throw new Error('No hay una versión anterior a la que volver. No se cambió nada.');
    }
    return ready[now + 1];
  }
  for (const deploy of ready.filter((d) => d.id !== publicada)) {
    if ((await version(deploy.deploy_ssl_url))?.commit === anterior || deploy.title?.startsWith(anterior.slice(0, 7))) {
      return deploy;
    }
  }
  throw new Error(`Netlify ya no guarda la versión ${corto(anterior)}. No se cambió nada.`);
}

/** Netlify agrega comentarios suyos a la portada: el resto debe ser igual. */
export const portada = (html) => html.replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ').trim();

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const out = (name, value) => process.env.GITHUB_OUTPUT && appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
function resumen(text) {
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  }
}

async function cambios() {
  const live = await versionEn(TIENDA);
  const head = git('rev-parse', 'HEAD');
  const volver = process.env.ACCION === 'volver';
  out('publicada', live?.commit ?? '');
  if (volver) {
    out('seguir', 'si');
    resumen(`# Volver a la versión anterior\n\nPublicada ahora: \`${corto(live?.commit)}\`. ` +
      (live?.anterior ? `Quedará la que estaba antes: \`${corto(live.anterior)}\`.` : 'Quedará la publicación justo anterior.') +
      '\n\nNo compila nada ni gasta créditos. La base de datos no cambia.');
    return;
  }
  // Al repetir una ejecución vieja, GitHub trae el código de aquel día: publicaría una tienda atrasada.
  if (git('rev-parse', 'origin/main') !== head) {
    throw new Error(`\`main\` ya no está en ${corto(head)}. No se publicó nada: empieza de nuevo con «Run workflow».`);
  }
  out('seguir', live?.commit === head && !live.conCambios ? 'no' : 'si');
  if (live?.commit === head && !live.conCambios) {
    resumen('# Nada por publicar\n\nLa tienda ya tiene lo último. No se gastaron créditos.');
    return;
  }
  resumen('# Publicar la tienda\n');
  let known = false;
  if (live) {
    try {
      git('merge-base', '--is-ancestor', live.commit, head);
      known = true;
    } catch {
      // Otra rama, o un commit que ya no está.
    }
  }
  if (!known) {
    resumen(`No se puede comparar con lo publicado (\`${corto(live?.commit)}\`): se publica \`${corto(head)}\`, lo último de \`main\`.\n` +
      '\n⚠️ Revisa que en Supabase estén corridos todos los SQL de `supabase/migrations`.');
  } else {
    const range = `${live.commit}..${head}`;
    resumen(listaDeCambios(git('log', '--first-parent', '--format=%s%x1f%b%x1e', range)).join('\n'));
    for (const aviso of avisos(git('diff', '--name-only', range).split('\n'))) {
      resumen(`\n${aviso}`);
    }
  }
  resumen('\nGasta 15 créditos de los 300 que Netlify da al mes.');
}

async function catalogo() {
  const env = readFileSync('src/environments/environment.ts', 'utf8');
  const [url, key] = ['supabaseUrl', 'supabaseAnonKey'].map((name) => new RegExp(`${name}: '([^']+)'`).exec(env)?.[1]);
  const res = await get(`${url}/rest/v1/products?select=id&available=eq.true&limit=1`, { headers: { apikey: key } });
  return res.ok && (await res.json()).length > 0;
}

async function diferencias() {
  const files = readdirSync(DIST, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => relative(DIST, join(f.parentPath, f.name)).replaceAll('\\', '/'))
    // Netlify las lee al publicar, no las sirve.
    .filter((f) => !['_headers', '_redirects'].includes(f));
  const wrong = [];
  const hash = (data) => createHash('sha256').update(data).digest('hex');
  const queue = [...files];
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let file = queue.shift(); file; file = queue.shift()) {
      const mine = readFileSync(join(DIST, file));
      const res = await get(`${TIENDA}/${file.split('/').map(encodeURIComponent).join('/')}`).catch(() => null);
      const theirs = res?.ok ? Buffer.from(await res.arrayBuffer()) : Buffer.alloc(0);
      const same = file.endsWith('.html') ? portada(String(mine)) === portada(String(theirs)) : hash(mine) === hash(theirs);
      if (!same) {
        wrong.push(file);
      }
    }
  }));
  return { total: files.length, wrong };
}

async function comprobar() {
  let last;
  // La red de Netlify puede tardar unos segundos en servir lo nuevo en todas partes.
  for (let turn = 0; turn < 5; turn++) {
    if (turn) {
      await wait(8000);
    }
    last = await diferencias();
    if (last.wrong.length === 0) {
      break;
    }
  }
  const panel = await get(`${TIENDA}/admin`);
  const push = await get(`${TIENDA}/.netlify/functions/push`);
  const checks = [
    [`Los ${last.total} archivos publicados son los compilados`, last.wrong.length === 0, last.wrong.slice(0, 5).join(', ')],
    ['El panel abre', panel.ok && (await panel.text()).includes('<app-root')],
    ['Los avisos de pedidos responden', push.ok && !!(await push.json()).publicKey],
    ['La tienda lee los productos', await catalogo().catch(() => false)],
  ];
  resumen(`# Comprobación en vivo\n\n${checks.map(([text, ok, detail]) => `- ${ok ? '✅' : '❌'} ${text}${ok || !detail ? '' : `: ${detail}`}`).join('\n')}`);
  if (checks.some(([, ok]) => !ok)) {
    resumen('\nAlgo no está bien. Para dejarla como estaba: **Actions → Publicar la tienda → Volver a la versión anterior**.');
    process.exitCode = 1;
  }
}

async function netlify(path, options = {}) {
  const res = await get(`${NETLIFY}${path}`, { ...options, headers: { authorization: `Bearer ${process.env.NETLIFY_AUTH_TOKEN}` } });
  if (!res.ok) {
    throw new Error(`Netlify respondió ${res.status} (${options.method ?? 'GET'} ${path.replace(/^\/sites\/[^/]+/, '')}).${res.status === 401 ? ' El token venció o no es válido.' : ''}`);
  }
  return res.json();
}

async function volver() {
  const { siteId } = JSON.parse(readFileSync('.netlify/state.json', 'utf8'));
  const site = await netlify(`/sites/${siteId}`);
  const live = await versionEn(TIENDA);
  const deploys = await netlify(`/sites/${siteId}/deploys?production=true&state=ready&per_page=30`);
  const target = await elegirAnterior(deploys, site.published_deploy?.id, live?.anterior ?? null, versionEn);
  await netlify(`/sites/${siteId}/deploys/${target.id}/restore`, { method: 'POST' });
  for (let turn = 0; turn < 6; turn++) {
    const now = await netlify(`/sites/${siteId}`);
    if (now.published_deploy?.id === target.id) {
      const page = await get(TIENDA);
      const works = page.ok && (await catalogo().catch(() => false));
      const day = new Date(target.created_at).toLocaleString('es-CO', { timeZone: 'America/Bogota', dateStyle: 'long', timeStyle: 'short' });
      resumen(`# ${works ? '✅ La tienda volvió' : '❌ Volvió, pero no responde bien'}\n\nQuedó la versión publicada el ${day}: ${(target.title ?? 'sin nombre').replace(/[\\`*_[\]<>!|#@]/g, '\\$&')}.`);
      process.exitCode = works ? 0 : 1;
      return;
    }
    await wait(5000);
  }
  throw new Error('Netlify aceptó volver, pero todavía sirve la otra versión. Míralo en app.netlify.com.');
}

/** Lo aprobado se decidió viendo una versión: si mientras tanto se publicó otra, no vale. */
async function sigue() {
  const live = await versionEn(TIENDA);
  if ((live?.commit ?? '') !== (process.env.PUBLICADA ?? '')) {
    throw new Error(`Desde que se preparó esto se publicó otra versión (${corto(live?.commit)}). No se cambió nada: vuelve a empezar.`);
  }
}

if (basename(process.argv[1] ?? '') === 'publicar.mjs') {
  const run = { cambios, sigue, comprobar, volver }[process.argv[2]];
  if (!run) {
    console.error('Uso: node scripts/publicar.mjs cambios | sigue | comprobar | volver');
    process.exit(1);
  }
  run().catch((err) => {
    resumen(`❌ ${err.message}`);
    process.exit(1);
  });
}
