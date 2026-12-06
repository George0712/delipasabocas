import { computed, inject, Injectable, signal } from '@angular/core';

import { Order, OrderStatus } from '../models/order.model';
import { AdminOrderNotifyService } from './admin-order-notify.service';
import { OrderService } from './order.service';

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

  private stopLive: (() => void) | null = null;
  private inFlight: Promise<void> | null = null;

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
    return counts;
  });

  /** Pedidos que todavía requieren algo (no entregados ni cancelados). */
  readonly activeCount = computed(() => {
    const c = this.counts();
    return c.pending_payment + c.payment_validated + c.preparing + c.on_the_way;
  });

  /** Empieza a escuchar cambios en vivo y carga la lista si hace falta. */
  start(): void {
    if (!this.stopLive) {
      this.stopLive = this.notify.onChange(() => void this.load(true));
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
  }

  /** Recarga la lista. En silencio mantiene la actual si algo falla. */
  load(silent = false): Promise<void> {
    if (this.inFlight) {
      return this.inFlight;
    }
    if (!silent) {
      this.loading.set(true);
    }
    this.inFlight = this.orderService
      .list()
      .then((list) => {
        this.orders.set(list);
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
      });
    return this.inFlight;
  }

  async setStatus(order: Order, status: OrderStatus): Promise<void> {
    if (!order.id) {
      return;
    }
    await this.orderService.updateStatus(order.id, status);
    this.orders.update((list) =>
      list.map((o) =>
        o.id === order.id
          ? { ...o, status, paymentValidated: o.paymentValidated || status === 'payment_validated' }
          : o,
      ),
    );
  }
}
