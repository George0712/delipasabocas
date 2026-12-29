/* eslint-disable no-restricted-globals */
/**
 * Service worker del panel: el de Angular (caché y actualizaciones) más los
 * avisos push de pedidos nuevos.
 *
 * - Llega un pedido con el panel cerrado o en segundo plano → notificación
 *   del sistema, una sola por pedido (tag), con sonido y vibración.
 * - Llega con el panel abierto y a la vista → el panel muestra su propio
 *   aviso; no se duplica con una notificación del sistema.
 * - Tocar la notificación abre el panel en la tarjeta de ese pedido.
 */

/**
 * Netlify añade un comentario suyo a index.html. Angular compara la huella del archivo con la del
 * compilado y, si no coincide, deja de usar su caché: el panel instalado ya no abre sin conexión y
 * descarga todo cada vez. Se quita antes de que lo vea; va antes de importScripts porque Angular
 * usa `self.fetch`.
 */
const NETLIFY_COMMENT = /\n?<!--(?:(?!-->)[\s\S])*hosted on Netlify[\s\S]*?-->/;
const siteFetch = self.fetch.bind(self);
self.fetch = async (input, init) => {
  const response = await siteFetch(input, init);
  const url = new URL(typeof input === 'string' ? input : input.url, self.location.href);
  if (!response.ok || url.origin !== self.location.origin || url.pathname !== '/index.html') {
    return response;
  }
  // Las demás cabeceras (entre ellas, las de seguridad) siguen; estas describían el cuerpo original.
  const headers = new Headers(response.headers);
  ['content-length', 'content-encoding', 'etag'].forEach((name) => headers.delete(name));
  return new Response((await response.text()).replace(NETLIFY_COMMENT, ''), { headers });
};

importScripts('./ngsw-worker.js');

const PUSH_TYPE = 'delisana-push';
const ICON = '/icons/icon-192x192.png';
const BADGE = '/icons/badge-96x96.png';
const DEFAULT_PATH = '/admin/pedidos';

/**
 * Safari/WebKit (Mac y todo iPhone/iPad) exige mostrar una notificación por
 * cada push; si no, revoca el permiso. La app instalada en el iPhone no dice
 * "Safari" en su user agent, por eso se detecta WebKit y no "Safari".
 */
const UA = self.navigator.userAgent;
const MUST_SHOW = /AppleWebKit/.test(UA) && !/Chrome\/|Chromium|Edg\/|Android/.test(UA);

self.addEventListener('push', (event) => {
  let data = null;
  try {
    data = event.data ? event.data.json() : null;
  } catch {
    data = null;
  }
  if (!data || data.type !== PUSH_TYPE) {
    // En WebKit todo push debe mostrar algo, aunque no se entienda.
    if (MUST_SHOW) {
      event.waitUntil(
        self.registration.showNotification('DelisAna', { body: 'Abre el panel para ver las novedades.', tag: 'delisana', icon: ICON, badge: BADGE }),
      );
    }
    return;
  }
  event.waitUntil(onOrderPush(data));
});

async function onOrderPush(data) {
  const tag = data.tag || 'delisana';
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const admins = windows.filter((c) => isAdminUrl(c.url));

  // El panel abierto muestra el aviso (sin repetir si ya lo trajo el tiempo real).
  if (data.order) {
    for (const client of admins) {
      client.postMessage({ type: 'delisana-order', order: data.order });
    }
  }

  const watching = admins.some((c) => c.visibilityState === 'visible' && c.focused);
  if (watching && !MUST_SHOW && data.kind !== 'test') {
    return;
  }

  // Ya hay una notificación de este pedido: no se repite. En WebKit sí se
  // muestra (la reemplaza en silencio, mismo tag): un push sin notificación
  // le hace revocar el permiso tras unos cuantos.
  const existing = await self.registration.getNotifications({ tag });
  if (existing.length > 0 && data.kind !== 'test' && !MUST_SHOW) {
    return;
  }

  await self.registration.showNotification(data.title || 'Nuevo pedido', {
    body: data.body || '',
    tag,
    renotify: false,
    icon: ICON,
    badge: BADGE,
    lang: 'es-CO',
    timestamp: Date.now(),
    vibrate: [120, 60, 120, 60, 220],
    requireInteraction: data.kind !== 'test',
    data: { delisana: true, path: safePath(data.path) },
  });
}

self.addEventListener('notificationclick', (event) => {
  const data = event.notification.data || {};
  if (!data.delisana) {
    return;
  }
  event.notification.close();
  event.waitUntil(openPath(safePath(data.path)));
});

/**
 * Lleva al panel a la ruta: si ya está abierto se enfoca y navega sin
 * recargar; si no responde a tiempo, se recarga en esa ruta; si no hay
 * ventana, se abre una.
 */
async function openPath(path) {
  const url = new URL(path, self.location.origin).href;
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  // Solo se reutiliza una ventana del panel: navegar una de la tienda que
  // este service worker no controla falla y ya no se podría abrir otra.
  const target = windows.find((c) => isAdminUrl(c.url));

  if (!target) {
    await self.clients.openWindow(url);
    return;
  }

  let client = target;
  try {
    client = (await target.focus()) || target;
  } catch {
    /* algunos navegadores no permiten enfocar: se sigue igual */
  }

  if (isAdminUrl(client.url) && (await askClientToOpen(client, path))) {
    return;
  }
  try {
    await client.navigate(url);
  } catch {
    await self.clients.openWindow(url);
  }
}

const pendingOpens = new Map();
let openSeq = 0;

function askClientToOpen(client, path) {
  const id = ++openSeq;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingOpens.delete(id);
      resolve(false);
    }, 1500);
    pendingOpens.set(id, () => {
      clearTimeout(timer);
      pendingOpens.delete(id);
      resolve(true);
    });
    client.postMessage({ type: 'delisana-open', id, path });
  });
}

self.addEventListener('message', (event) => {
  const msg = event.data;
  if (msg && msg.type === 'delisana-open-ack') {
    pendingOpens.get(msg.id)?.();
  }
});

// El navegador renovó la suscripción: se reemplaza en la base de datos.
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      const old = event.oldSubscription;
      let fresh = event.newSubscription;
      if (!fresh && old && old.options && old.options.applicationServerKey) {
        fresh = await self.registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: old.options.applicationServerKey,
        });
      }
      if (!old || !fresh) {
        return;
      }
      await saveRotation({ action: 'rotate', oldEndpoint: old.endpoint, oldAuth: old.toJSON().keys?.auth, subscription: fresh.toJSON() });
    })(),
  );
});

/** Guarda la suscripción nueva; con mala señal lo intenta varias veces. Si no, se corrige al abrir el panel. */
async function saveRotation(body) {
  for (const wait of [0, 2000, 8000, 20000]) {
    if (wait) {
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
    try {
      const res = await fetch('/.netlify/functions/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      // Un 4xx no cambia repitiéndolo.
      if (res.ok || (res.status >= 400 && res.status < 500 && res.status !== 429)) {
        return;
      }
    } catch {
      /* sin conexión: se intenta de nuevo */
    }
  }
}

function isAdminUrl(url) {
  try {
    return new URL(url).pathname.startsWith('/admin');
  } catch {
    return false;
  }
}

/** Solo rutas internas del panel. */
function safePath(path) {
  return typeof path === 'string' && path.startsWith('/admin') ? path : DEFAULT_PATH;
}
