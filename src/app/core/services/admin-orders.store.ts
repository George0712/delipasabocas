import { computed, inject, Injectable, signal } from '@angular/core';

import { Order, OrderStatus } from '../models/order.model';
import { AdminOrderNotifyService } from './admin-order-notify.service';
import { OrderChangedError, OrderService } from './order.service';

/** Al volver al panel tras este tiempo se recarga (el tiempo real se corta en segundo plano). */
const STALE_AFTER_MS = 30_000;
/** Pedidos del historial que se traen por vez (los activos se traen todos). */
const HISTORY_BATCH = 100;

/**
 * Pedidos del panel en un solo lugar: Inicio, Pedidos y el contador del
 * menú leen la misma lista, que se actualiza sola cuando entra o cambia un
 * pedido (tiempo real). Así navegar entre pantallas es inmediato.
 */
@Injectable({ providedIn: 'root' })
export class AdminOrdersStore {
  private readonly orderService = inject(OrderService);
  private readonly notify = inject(AdminOrderNotifyService);

  readonly orders = signal<Order[]>([]);
  readonly loaded = signal(false);
  readonly loading = signal(false);
  readonly failed = signal(false);
  /** Totales reales del historial en el servidor. */
  private readonly historyCounts = signal({ delivered: 0, cancelled: 0 });
  private readonly historyLoaded = signal(0);
  private historyLimit = HISTORY_BATCH;
  /** Pedidos viejos abiertos por número (fuera del historial cargado). */
  private extras: Order[] = [];

  private stopLive: (() => void) | null = null;
  private inFlight: Promise<void> | null = null;
  /** Llegó un cambio mientras se cargaba: hay que cargar otra vez al terminar. */
  private reloadQueued = false;
  private lastLoad = 0;
  private readonly onVisible = (): void => {
    if (document.visibilityState === 'visible' && this.loaded() && Date.now() - this.lastLoad > STALE_AFTER_MS) {
      void this.load(true);
    }
  };

  readonly counts = computed(() => {
    const counts: Record<OrderStatus, number> = {
      pending_payment: 0,
      payment_validated: 0,
      preparing: 0,
      on_the_way: 0,
      delivered: 0,
      cancelled: 0,
    };
    for (const order of this.orders()) {
      counts[order.status] += 1;
    }
    // El historial no se carga completo: sus totales vienen del servidor.
    const server = this.historyCounts();
    counts.delivered = Math.max(counts.delivered, server.delivered);
    counts.cancelled = Math.max(counts.cancelled, server.cancelled);
    return counts;
  });

  /** Quedan pedidos del historial sin traer del servidor. */
  readonly hasMoreHistory = computed(() => {
    const server = this.historyCounts();
    return this.historyLoaded() < server.delivered + server.cancelled;
  });

  /** Pedidos que todavía requieren algo (no entregados ni cancelados). */
  readonly activeCount = computed(() => {
    const c = this.counts();
    return c.pending_payment + c.payment_validated + c.preparing + c.on_the_way;
  });

  /** Empieza a escuchar cambios en vivo y carga la lista si hace falta. */
  start(): void {
    if (!this.stopLive) {
      const stopChanges = this.notify.onChange(() => void this.load(true));
      document.addEventListener('visibilitychange', this.onVisible);
      this.stopLive = () => {
        stopChanges();
        document.removeEventListener('visibilitychange', this.onVisible);
      };
    }
    if (!this.loaded()) {
      void this.load();
    }
  }

  stop(): void {
    this.stopLive?.();
    this.stopLive = null;
    this.orders.set([]);
    this.loaded.set(false);
    this.extras = [];
    this.historyLimit = HISTORY_BATCH;
  }

  /** Recarga la lista. En silencio mantiene la actual si algo falla. */
  load(silent = false): Promise<void> {
    if (this.inFlight) {
      // La carga en curso pudo leer los datos antes de este cambio.
      if (silent) {
        this.reloadQueued = true;
      }
      return this.inFlight;
    }
    this.lastLoad = Date.now();
    if (!silent) {
      this.loading.set(true);
    }
    this.inFlight = this.orderService
      .listForAdmin(this.historyLimit)
      .then((page) => {
        const ids = new Set(page.orders.map((o) => o.id));
        this.extras = this.extras.filter((o) => !ids.has(o.id));
        this.orders.set([...page.orders, ...this.extras]);
        this.historyCounts.set(page.historyCounts);
        this.historyLoaded.set(page.historyLoaded);
        this.loaded.set(true);
        this.failed.set(false);
      })
      .catch((err) => {
        console.error('No se pudieron cargar los pedidos', err);
        if (!silent) {
          this.failed.set(true);
        }
      })
      .finally(() => {
        this.loading.set(false);
        this.inFlight = null;
        if (this.reloadQueued) {
          this.reloadQueued = false;
          void this.load(true);
        }
      });
    return this.inFlight;
  }

  /** Trae otra tanda del historial. */
  loadMoreHistory(): Promise<void> {
    this.historyLimit += HISTORY_BATCH;
    return this.load(true);
  }

  /**
   * Asegura que un pedido esté en la lista aunque sea viejo (enlace de una
   * notificación o de la agenda). Devuelve false si no existe.
   */
  async ensureOrder(number: string): Promise<boolean> {
    const wanted = number.replace(/^#/, '').trim().toLowerCase();
    const matches = (o: Order) => {
      const n = (o.orderNumber ?? '').toLowerCase();
      return n === wanted || n === `dpb-${wanted}`;
    };
    if (this.orders().some(matches)) {
      return true;
    }
    const order = await this.orderService.getByNumber(number).catch(() => null);
    if (!order) {
      return false;
    }
    if (!this.orders().some((o) => o.id === order.id)) {
      this.extras = [...this.extras.filter((o) => o.id !== order.id), order];
      this.orders.update((list) => [...list, order]);
    }
    return true;
  }

  async setStatus(order: Order, status: OrderStatus): Promise<void> {
    if (!order.id) {
      return;
    }
    try {
      await this.orderService.updateStatus(order.id, status, order.status);
    } catch (err) {
      if (err instanceof OrderChangedError) {
        // Se trae el estado real para que la tarjeta deje de estar desactualizada.
        void this.load(true);
      }
      throw err;
    }
    this.orders.update((list) =>
      list.map((o) =>
        o.id === order.id
          ? { ...o, status, paymentValidated: o.paymentValidated || status === 'payment_validated' }
          : o,
      ),
    );
    // Los totales del historial vienen del servidor: se actualizan al terminar un pedido.
    if (status === 'delivered' || status === 'cancelled') {
      void this.load(true);
    }
  }
}
