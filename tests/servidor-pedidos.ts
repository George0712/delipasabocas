// Pedidos guardados en un servidor de mentira, con mala señal y otros teléfonos de por medio.
import { Provider } from '@angular/core';

import { Order, OrderStatus } from '../src/app/core/models/order.model';
import { AdminOrderNotifyService } from '../src/app/core/services/admin-order-notify.service';
import { AdminOrdersStore } from '../src/app/core/services/admin-orders.store';
import { AuthService } from '../src/app/core/services/auth.service';
import { OrderChangedError, OrderService } from '../src/app/core/services/order.service';

/** Lo guardado en el servidor, que cambia un estado solo si sigue como se veía. */
export class OrdersServer {
  readonly rows: Map<string, Order>;
  /** Pedidos a los que se intentó cambiar el estado. */
  readonly tried: string[] = [];
  /** Qué le pasa al próximo cambio de ese pedido: no llega, se pierde la respuesta, u otro teléfono se adelanta. */
  readonly next = new Map<string, 'lost' | 'lost-answer' | (() => void)>();
  offline = false;
  /** Con la próxima respuesta que se pierda se va también la señal. */
  thenOffline = false;

  constructor(orders: Order[]) {
    this.rows = new Map(orders.map((o) => [o.id!, { ...o }]));
  }

  private change(id: string, from: OrderStatus, to: OrderStatus): Promise<void> {
    this.tried.push(id);
    const what = this.next.get(id);
    this.next.delete(id);
    if (typeof what === 'function') {
      what();
    }
    if (what === 'lost' || this.offline) {
      return Promise.reject(new Error('Failed to fetch'));
    }
    const row = this.rows.get(id)!;
    if (row.status !== from) {
      return Promise.reject(new OrderChangedError());
    }
    row.status = to;
    this.offline ||= this.thenOffline;
    return what === 'lost-answer' ? Promise.reject(new Error('Failed to fetch')) : Promise.resolve();
  }

  readonly service = {
    listForAdmin: () => {
      const orders = [...this.rows.values()].map((o) => ({ ...o }));
      return this.offline ? Promise.reject(new Error('Failed to fetch')) : Promise.resolve({ orders, historyCounts: { delivered: 0, cancelled: 0 }, historyLoaded: 0 });
    },
    readStages: (ids: string[]) =>
      this.offline
        ? Promise.reject(new Error('Failed to fetch'))
        : Promise.resolve(new Map(ids.map((id) => [id, { status: this.rows.get(id)!.status, deliveryDate: this.rows.get(id)!.deliveryDate }]))),
    updateStatus: (id: string, to: OrderStatus, from: OrderStatus) => this.change(id, from, to),
    undoStatus: (before: Order, applied: OrderStatus) => this.change(before.id!, applied, before.status),
  };

  /** La lista de pedidos de verdad, sobre este servidor. */
  readonly providers: Provider[] = [
    { provide: OrderService, useValue: this.service },
    { provide: AdminOrderNotifyService, useValue: { onChange: () => () => undefined } },
    { provide: AuthService, useValue: { confirmSessionLost: () => Promise.resolve(false) } },
    { provide: AdminOrdersStore, useFactory: () => (this.store = new AdminOrdersStore()) },
  ];
  store!: AdminOrdersStore;

  statuses(): string {
    return [...this.rows.values()].map((o) => `${o.id} ${o.status}`).join(', ');
  }
}
