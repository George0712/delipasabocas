/**
 * Notificaciones push del panel (Web Push con llaves VAPID).
 *
 *   GET                         → { publicKey } para suscribir el navegador.
 *   POST { action: 'send' }     → lo llama Postgres (pg_net) cuando entra un
 *                                 pedido: reclama el trabajo con su token de un
 *                                 solo uso y envía el aviso a cada dispositivo.
 *   POST { action: 'rotate' }   → lo llama el service worker si el navegador
 *                                 renovó la suscripción por su cuenta.
 *
 * Variables de entorno en Netlify (ver scripts/setup-push.mjs):
 *   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT
 */
import { sendNotification, WebPushError } from 'web-push';

import { environment } from '../../src/environments/environment';

interface Subscription {
  endpoint: string;
  p256dh: string;
  auth: string;
}

interface ClaimedJob {
  kind: 'new_order' | 'test';
  payload: Record<string, unknown> & { tag?: string };
  subscriptions: Subscription[];
}

const SUPABASE_URL = process.env['SUPABASE_URL'] ?? environment.supabaseUrl;
const SUPABASE_KEY = process.env['SUPABASE_ANON_KEY'] ?? environment.supabaseAnonKey;
/** Un pedido viejo ya no sirve como aviso: el servicio lo descarta tras 12 h. */
const TTL_SECONDS = 12 * 60 * 60;

export default async (req: Request): Promise<Response> => {
  if (req.method === 'GET') {
    const publicKey = process.env['VAPID_PUBLIC_KEY'];
    return json(publicKey ? { publicKey } : { error: 'push-not-configured' }, publicKey ? 200 : 503, {
      'Cache-Control': 'public, max-age=300',
    });
  }
  if (req.method !== 'POST') {
    return json({ error: 'method-not-allowed' }, 405);
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return json({ error: 'bad-request' }, 400);
  }

  if (body['action'] === 'send') {
    return send(String(body['job'] ?? ''), String(body['token'] ?? ''));
  }
  if (body['action'] === 'rotate') {
    return rotate(body);
  }
  return json({ error: 'unknown-action' }, 400);
};

async function send(jobId: string, token: string): Promise<Response> {
  const vapid = vapidDetails();
  if (!vapid) {
    console.error('Faltan las llaves VAPID en las variables de entorno de Netlify.');
    return json({ error: 'push-not-configured' }, 503);
  }
  if (!jobId || !token) {
    return json({ error: 'bad-request' }, 400);
  }

  const job = (await rpc('claim_push_job', { p_job: jobId, p_token: token })) as ClaimedJob | null;
  if (!job) {
    // Ya enviado, vencido o token inválido: nunca se notifica dos veces.
    return json({ ok: true, skipped: true });
  }

  const message = JSON.stringify({ type: 'delisana-push', kind: job.kind, ...job.payload });
  const topic = topicFor(job.payload.tag);
  const dead: string[] = [];
  let sent = 0;
  let failed = 0;

  await Promise.all(
    job.subscriptions.map(async (sub) => {
      try {
        await sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          message,
          { vapidDetails: vapid, TTL: TTL_SECONDS, urgency: 'high', ...(topic ? { topic } : {}) },
        );
        sent++;
      } catch (err) {
        failed++;
        const status = err instanceof WebPushError ? err.statusCode : 0;
        if (status === 404 || status === 410) {
          dead.push(sub.endpoint);
        } else {
          console.warn('No se pudo enviar un push', status, err instanceof Error ? err.message : err);
        }
      }
    }),
  );

  await rpc('finish_push_job', {
    p_job: jobId,
    p_token: token,
    p_sent: sent,
    p_failed: failed,
    p_dead: dead,
  }).catch((err) => console.warn('No se pudo cerrar el trabajo de push', err));

  return json({ ok: true, sent, failed, removed: dead.length });
}

async function rotate(body: Record<string, unknown>): Promise<Response> {
  const oldEndpoint = String(body['oldEndpoint'] ?? '');
  const sub = body['subscription'] as { endpoint?: string; keys?: { p256dh?: string; auth?: string } } | undefined;
  if (!oldEndpoint || !sub?.endpoint || !sub.keys?.p256dh || !sub.keys.auth) {
    return json({ error: 'bad-request' }, 400);
  }
  await rpc('push_rotate_subscription', {
    p_old_endpoint: oldEndpoint,
    p_endpoint: sub.endpoint,
    p_p256dh: sub.keys.p256dh,
    p_auth: sub.keys.auth,
  });
  return json({ ok: true });
}

function vapidDetails(): { subject: string; publicKey: string; privateKey: string } | null {
  const publicKey = process.env['VAPID_PUBLIC_KEY'];
  const privateKey = process.env['VAPID_PRIVATE_KEY'];
  const subject = process.env['VAPID_SUBJECT'] || 'https://delisana.netlify.app';
  return publicKey && privateKey ? { subject, publicKey, privateKey } : null;
}

/**
 * El "topic" hace que el servicio de push reemplace un aviso pendiente del
 * mismo pedido en vez de entregar dos (máx. 32 caracteres base64url).
 */
function topicFor(tag: string | undefined): string | null {
  const clean = (tag ?? '').replace(/[^A-Za-z0-9_-]/g, '');
  return clean ? clean.slice(-32) : null;
}

async function rpc(fn: string, args: Record<string, unknown>): Promise<unknown> {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  if (!res.ok) {
    throw new Error(`${fn}: ${res.status} ${await res.text()}`);
  }
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
  });
}
