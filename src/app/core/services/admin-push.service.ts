import { computed, inject, Injectable, isDevMode, signal } from '@angular/core';
import { Router } from '@angular/router';

import { AdminOrderNotifyService, PushOrder } from './admin-order-notify.service';
import { SupabaseService } from './supabase.service';

export const ADMIN_SW_URL = '/admin-sw.js';
const PUSH_FUNCTION = '/.netlify/functions/push';
const DISMISS_KEY = 'delisana-push-prompt-dismissed';
/** El admin las apagó a propósito en este dispositivo: no reactivar solas. */
const OFF_KEY = 'delisana-push-off';

export type PushState =
  /** El navegador no soporta push (o es modo desarrollo). */
  | 'unsupported'
  /** iPhone/iPad en Safari: solo funciona con el panel instalado en inicio. */
  | 'needs-install'
  /** Aún no se ha pedido permiso. */
  | 'prompt'
  /** El usuario bloqueó las notificaciones en el navegador. */
  | 'denied'
  /** Permiso concedido y este dispositivo recibe avisos. */
  | 'enabled'
  /** Permiso concedido pero sin suscripción (se puede reactivar). */
  | 'off';

/**
 * Notificaciones push de pedidos nuevos en este dispositivo: suscribe el
 * navegador, guarda la suscripción en Supabase y atiende los mensajes del
 * service worker (abrir un pedido, aviso con el panel abierto).
 */
@Injectable({ providedIn: 'root' })
export class AdminPushService {
  private readonly supabase = inject(SupabaseService);
  private readonly router = inject(Router);
  private readonly notify = inject(AdminOrderNotifyService);

  readonly state = signal<PushState>('unsupported');
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly promptDismissed = signal(readFlag(DISMISS_KEY));
  /** Mostrar la invitación a activar (inicio del panel). */
  readonly shouldPrompt = computed(
    () => !this.promptDismissed() && ['prompt', 'off', 'needs-install'].includes(this.state()),
  );

  private started = false;

  /** Se llama al abrir el panel: escucha al service worker y revisa la suscripción. */
  start(): void {
    if (this.started) {
      return;
    }
    this.started = true;

    if (!pushSupported()) {
      this.state.set(isIosBrowser() ? 'needs-install' : 'unsupported');
      return;
    }

    navigator.serviceWorker.addEventListener('message', (event) => this.onWorkerMessage(event));
    void this.refresh(true);
  }

  /** Pide permiso (debe venir de un toque del usuario) y suscribe el dispositivo. */
  async enable(): Promise<void> {
    if (!pushSupported()) {
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        this.state.set(permission === 'denied' ? 'denied' : 'prompt');
        return;
      }
      await this.subscribe();
      storage(OFF_KEY, null);
      this.state.set('enabled');
    } catch (err) {
      console.error('No se pudieron activar las notificaciones', err);
      this.error.set(describeError(err));
      await this.refresh(false);
    } finally {
      this.busy.set(false);
    }
  }

  async disable(): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.forgetDevice();
      storage(OFF_KEY, '1');
      this.state.set(Notification.permission === 'granted' ? 'off' : 'prompt');
    } finally {
      this.busy.set(false);
    }
  }

  /** Envía una notificación real por el servidor a los dispositivos de este admin. */
  async sendTest(): Promise<number> {
    this.busy.set(true);
    this.error.set(null);
    try {
      const { data, error } = await this.supabase.client.rpc('admin_test_push');
      if (error) {
        throw error;
      }
      return Number(data ?? 0);
    } catch (err) {
      console.error('No se pudo enviar la prueba', err);
      this.error.set(describeError(err));
      return 0;
    } finally {
      this.busy.set(false);
    }
  }

  /** Vuelve a leer el permiso (por ejemplo, después de habilitarlo en el navegador). */
  async recheck(): Promise<void> {
    if (pushSupported()) {
      await this.refresh(Notification.permission === 'granted');
    }
  }

  /** Al cerrar sesión: este dispositivo deja de recibir avisos. */
  async forgetDevice(): Promise<void> {
    if (!pushSupported()) {
      return;
    }
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      const subscription = await registration?.pushManager.getSubscription();
      if (!subscription) {
        return;
      }
      await this.supabase.client.rpc('admin_delete_push_subscription', {
        p_endpoint: subscription.endpoint,
      });
      await subscription.unsubscribe();
    } catch (err) {
      console.warn('No se pudo desactivar el aviso en este dispositivo', err);
    }
  }

  dismissPrompt(): void {
    this.promptDismissed.set(true);
    storage(DISMISS_KEY, '1');
  }

  /**
   * Revisa el estado real. Con permiso ya concedido, renueva la suscripción
   * en silencio (por si el navegador la cambió o venció) y la vuelve a guardar.
   */
  private async refresh(resync: boolean): Promise<void> {
    const permission = Notification.permission;
    if (permission === 'denied') {
      this.state.set('denied');
      return;
    }
    if (permission !== 'granted') {
      this.state.set('prompt');
      return;
    }
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      const current = await registration?.pushManager.getSubscription();
      if (current && resync && (await usesOldKey(current))) {
        // Se regeneraron las llaves del servidor: con la suscripción vieja diría
        // «activos» sin que llegue nada.
        await this.subscribe();
        this.state.set('enabled');
      } else if (current) {
        this.state.set('enabled');
        if (resync) {
          await this.save(current).catch((err) => console.warn('No se pudo actualizar la suscripción push', err));
        }
      } else if (resync && !readFlag(OFF_KEY)) {
        await this.subscribe();
        this.state.set('enabled');
      } else {
        this.state.set('off');
      }
    } catch (err) {
      console.warn('No se pudo revisar la suscripción push', err);
      this.state.set('off');
    }
  }

  private async subscribe(): Promise<void> {
    const registration = await this.registration();
    const publicKey = await fetchPublicKey();
    const key = urlBase64ToUint8Array(publicKey);

    let subscription = await registration.pushManager.getSubscription();
    if (subscription && !sameKey(subscription, key)) {
      // Cambiaron las llaves del servidor: la suscripción vieja ya no sirve.
      await subscription.unsubscribe();
      subscription = null;
    }
    subscription ??= await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: key,
    });
    await this.save(subscription);
  }

  private async save(subscription: PushSubscription): Promise<void> {
    const json = subscription.toJSON();
    const { error } = await this.supabase.client.rpc('admin_save_push_subscription', {
      p_endpoint: subscription.endpoint,
      p_p256dh: json.keys?.['p256dh'] ?? '',
      p_auth: json.keys?.['auth'] ?? '',
      p_user_agent: navigator.userAgent,
    });
    if (error) {
      throw error;
    }
  }

  private async registration(): Promise<ServiceWorkerRegistration> {
    const existing = await navigator.serviceWorker.getRegistration();
    if (!existing || !existing.active?.scriptURL.endsWith(ADMIN_SW_URL)) {
      await navigator.serviceWorker.register(ADMIN_SW_URL);
    }
    return navigator.serviceWorker.ready;
  }

  private onWorkerMessage(event: MessageEvent): void {
    const msg = event.data as
      | { type: 'delisana-open'; id: number; path: string }
      | { type: 'delisana-order'; order: PushOrder }
      | null;
    if (!msg) {
      return;
    }
    if (msg.type === 'delisana-open') {
      (event.source as ServiceWorker | null)?.postMessage({ type: 'delisana-open-ack', id: msg.id });
      if (msg.path?.startsWith('/admin')) {
        void this.router.navigateByUrl(msg.path);
      }
    } else if (msg.type === 'delisana-order' && msg.order) {
      this.notify.showFromPush(msg.order);
    }
  }
}

function pushSupported(): boolean {
  return (
    !isDevMode() &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

/** iPhone/iPad fuera de la app instalada (en Safari no hay push). */
function isIosBrowser(): boolean {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1);
  const standalone = matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return ios && !standalone;
}

async function fetchPublicKey(): Promise<string> {
  const res = await fetch(PUSH_FUNCTION, { headers: { Accept: 'application/json' } });
  const body = (await res.json().catch(() => ({}))) as { publicKey?: string };
  if (!res.ok || !body.publicKey) {
    throw new PushSetupError('Los avisos todavía no están listos. Pídele a quien te ayuda con la página que los active.');
  }
  return body.publicKey;
}

/** ¿Se creó con otras llaves? Sin poder consultarlas se deja como está. */
async function usesOldKey(subscription: PushSubscription): Promise<boolean> {
  try {
    return !sameKey(subscription, urlBase64ToUint8Array(await fetchPublicKey()));
  } catch {
    return false;
  }
}

class PushSetupError extends Error {}

function describeError(err: unknown): string {
  if (err instanceof PushSetupError) {
    return err.message;
  }
  const message = err instanceof Error ? err.message : String((err as { message?: string })?.message ?? '');
  if (/function .*does not exist|admin_(save|test)_push|schema cache/i.test(message)) {
    return 'A la página le falta una actualización. Pídesela a quien te ayuda con ella.';
  }
  return 'No se pudo completar. Revisa la conexión e inténtalo de nuevo.';
}

function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function storage(key: string, value: string | null): void {
  try {
    if (value === null) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, value);
    }
  } catch {
    /* almacenamiento bloqueado: solo por esta sesión */
  }
}

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padded = (base64 + '='.repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) {
    bytes[i] = raw.charCodeAt(i);
  }
  return bytes;
}

function sameKey(subscription: PushSubscription, key: Uint8Array): boolean {
  const current = subscription.options.applicationServerKey;
  if (!current) {
    return true;
  }
  const a = new Uint8Array(current);
  return a.length === key.length && a.every((byte, i) => byte === key[i]);
}
