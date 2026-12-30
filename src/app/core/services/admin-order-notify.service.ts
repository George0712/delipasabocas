import { inject, Injectable, signal } from '@angular/core';

import { AdminOrderChange } from '../models/admin-order-change.model';
import { OrderLiveService } from './order-live.service';

export interface NewOrderAlert {
  id: string;
  orderNumber: string;
  customerName: string;
  total: number;
}

/** Pedido que trae un aviso push del service worker. */
export interface PushOrder {
  id: string;
  orderNumber: string;
  customerName?: string | null;
  total?: number | string | null;
}

type ChangeListener = (change: AdminOrderChange) => void;

/** Pedidos ya avisados (tiempo real o push): cada uno suena una sola vez. */
const SEEN_LIMIT = 200;

/**
 * Alertas de nuevos pedidos en el panel admin: sonido + toast.
 * Mantiene una sola suscripción Realtime compartida por todo el admin.
 */
@Injectable({ providedIn: 'root' })
export class AdminOrderNotifyService {
  private readonly orderLive = inject(OrderLiveService);

  readonly alerts = signal<NewOrderAlert[]>([]);

  private readonly listeners = new Set<ChangeListener>();
  private stopListen: (() => void) | null = null;
  private audioCtx: AudioContext | null = null;
  private audioReady = false;
  private readonly seen = new Set<string>();

  ensureListening(): void {
    if (this.stopListen) {
      return;
    }

    this.prepareAudioUnlock();
    this.stopListen = this.orderLive.watchAdminOrders((change) => {
      for (const listener of this.listeners) {
        listener(change);
      }
      // El que se crea en el panel ya lo conoce quien lo atiende.
      if (change.eventType === 'INSERT' && !change.record.from_panel) {
        this.notifyNewOrder(change);
      }
    });
  }

  stopListening(): void {
    this.stopListen?.();
    this.stopListen = null;
  }

  onChange(listener: ChangeListener): () => void {
    this.ensureListening();
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  dismiss(alertId: string): void {
    this.alerts.update((list) => list.filter((alert) => alert.id !== alertId));
  }

  /** Aviso que llegó por push con el panel abierto (el tiempo real pudo no llegar). */
  showFromPush(order: PushOrder): void {
    this.showAlert({
      id: order.id,
      orderNumber: order.orderNumber,
      customerName: order.customerName,
      total: order.total,
    });
  }

  private notifyNewOrder(change: AdminOrderChange): void {
    this.showAlert({
      id: change.record.id,
      orderNumber: change.record.order_number,
      customerName: change.record.customer_name,
      total: change.record.total,
    });
  }

  private showAlert(raw: {
    id?: string;
    orderNumber?: string;
    customerName?: string | null;
    total?: number | string | null;
  }): void {
    const orderNumber = raw.orderNumber?.trim();
    if (!orderNumber) {
      return;
    }
    const key = raw.id || orderNumber;
    if (this.seen.has(key)) {
      return;
    }
    this.seen.add(key);
    if (this.seen.size > SEEN_LIMIT) {
      this.seen.delete(this.seen.values().next().value as string);
    }

    const alert: NewOrderAlert = {
      id: key,
      orderNumber,
      customerName: raw.customerName?.trim() || 'Cliente',
      total: Number(raw.total ?? 0),
    };
    if (raw.id) {
      closeSystemNotification(raw.id);
    }

    this.alerts.update((list) => [...list, alert].slice(-4));
    this.playNewOrderSound();

    if ('vibrate' in navigator) {
      navigator.vibrate([120, 60, 120]);
    }

    setTimeout(() => this.dismiss(alert.id), 12_000);
  }

  private prepareAudioUnlock(): void {
    if (this.audioReady) {
      return;
    }

    // iOS suspende el audio cada vez que la app pasa a segundo plano y solo
    // deja reanudarlo con un toque: por eso se escucha siempre (es barato) y
    // no solo el primer toque, o los pedidos dejarían de sonar.
    const unlock = (): void => {
      try {
        this.audioCtx ??= new AudioContext();
        if (this.audioCtx.state !== 'running') {
          void this.audioCtx.resume();
        }
      } catch {
        /* El navegador puede bloquear audio hasta la primera interacción. */
      }
    };
    this.audioReady = true;

    document.addEventListener('pointerdown', unlock, { passive: true });
    document.addEventListener('keydown', unlock);
  }

  private playNewOrderSound(): void {
    try {
      const ctx = this.audioCtx ?? new AudioContext();
      this.audioCtx = ctx;
      void ctx.resume();

      const now = ctx.currentTime;
      const notes = [
        { freq: 659.25, start: 0, duration: 0.14 },
        { freq: 880, start: 0.16, duration: 0.22 },
      ];

      for (const note of notes) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(note.freq, now + note.start);
        gain.gain.setValueAtTime(0.0001, now + note.start);
        gain.gain.exponentialRampToValueAtTime(0.22, now + note.start + 0.02);
        gain.gain.exponentialRampToValueAtTime(
          0.0001,
          now + note.start + note.duration,
        );
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + note.start);
        osc.stop(now + note.start + note.duration + 0.05);
      }
    } catch {
      /* Sin sonido si el navegador bloquea el contexto de audio. */
    }
  }
}

/**
 * Con el panel a la vista, el aviso del panel basta: se quita la notificación
 * del sistema de ese pedido si llegó (Safari siempre la muestra).
 */
function closeSystemNotification(orderId: string): void {
  // Visible pero sin foco (otra app al frente en el computador): se deja la
  // notificación del sistema, igual que hace el service worker.
  const watching = (): boolean => document.visibilityState === 'visible' && document.hasFocus();
  if (!('serviceWorker' in navigator) || !watching()) {
    return;
  }
  const close = async (): Promise<void> => {
    const registration = await navigator.serviceWorker.getRegistration();
    const list = await registration?.getNotifications({ tag: `pedido-${orderId}` });
    list?.forEach((notification) => notification.close());
  };
  void close().catch(() => undefined);
  // El push puede llegar unos segundos después del tiempo real.
  setTimeout(() => {
    if (watching()) {
      void close().catch(() => undefined);
    }
  }, 6000);
}

