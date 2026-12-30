import { computed, inject, Injectable, signal } from '@angular/core';

import { Order, OrderStatus } from '../models/order.model';
import { AdminOrderNotifyService } from './admin-order-notify.service';
import { AuthService } from './auth.service';
import { DeliveryChange, ItemsChange, NotAdminError, OrderChangedError, OrderService, OrderStage, PanelOrder } from './order.service';

/** Al volver al panel tras este tiempo se recarga (el tiempo real se corta en segundo plano). */
const STALE_AFTER_MS = 30_000;
/** Pedidos del historial que se traen por vez (los activos se traen todos). */
const HISTORY_BATCH = 100;
/** Al cambiar varios a la vez, cuánto se espera por cada uno antes de darlo por fallido. */
const BATCH_TIMEOUT_MS = 15_000;

/** Qué pasó con cada pedido al cambiar varios a la vez. */
export interface BatchResult {
  order: Order;
  /** `changed`: otra persona lo movió antes. `failed`: no hubo respuesta. */
  outcome: 'done' | 'changed' | 'failed';
  /** Cómo está ahora, si se pudo consultar. */
  now?: OrderStage;
}

/**
 * Pedidos del panel en un solo lugar: Inicio, Pedidos y el contador del
 * menú leen la misma lista, que se actualiza sola cuando entra o cambia un
 * pedido (tiempo real). Así navegar entre pantallas es inmediato.
 */
@Injectable({ providedIn: 'root' })
export class AdminOrdersStore {
  private readonly orderService = inject(OrderService);
  private readonly notify = inject(AdminOrderNotifyService);
  private readonly auth = inject(AuthService);

  readonly orders = signal<Order[]>([]);
  readonly loaded = signal(false);
  readonly loading = signal(false);
  readonly failed = signal(false);
  /** La última actualización falló: lo que se ve puede estar viejo. */
  readonly stale = signal(false);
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
  /** El tiempo real estuvo caído: los pedidos nuevos de la próxima carga no han sonado. */
  private announceNew = false;
  private lastLoad = 0;
  /** Hace cuánto se cambió el estado de un pedido (o 0); ver isBusy. */
  private lastWriteAt = 0;
  private writes = 0;
  /** Sube al cerrar sesión: las cargas de antes ya no escriben en la lista. */
  private generation = 0;
  private readonly onVisible = (): void => {
    if (document.visibilityState !== 'visible') {
      return;
    }
    // También si la primera carga falló (se abrió la app sin señal).
    if (this.failed() && !this.loaded()) {
      void this.load();
    } else if (this.loaded() && (this.stale() || Date.now() - this.lastLoad > STALE_AFTER_MS)) {
      void this.load(true);
    }
  };
  private readonly onOnline = (): void => {
    if (this.failed() || this.stale()) {
      void this.load(this.loaded());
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
      const stopChanges = this.notify.onChange((change) => {
        this.announceNew ||= change.eventType === 'RESYNC';
        void this.load(true);
      });
      document.addEventListener('visibilitychange', this.onVisible);
      window.addEventListener('online', this.onOnline);
      this.stopLive = () => {
        stopChanges();
        document.removeEventListener('visibilitychange', this.onVisible);
        window.removeEventListener('online', this.onOnline);
      };
    }
    if (!this.loaded()) {
      void this.load();
    }
  }

  stop(): void {
    this.stopLive?.();
    this.stopLive = null;
    this.generation += 1;
    this.inFlight = null;
    this.reloadQueued = false;
    this.announceNew = false;
    this.lastLoad = 0;
    this.orders.set([]);
    this.loaded.set(false);
    this.loading.set(false);
    this.failed.set(false);
    this.stale.set(false);
    this.historyCounts.set({ delivered: 0, cancelled: 0 });
    this.historyLoaded.set(0);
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
    const generation = this.generation;
    const request = this.orderService
      .listForAdmin(this.historyLimit)
      .then((page) => {
        if (generation !== this.generation) {
          return;
        }
        const ids = new Set(page.orders.map((o) => o.id));
        this.extras = this.extras.filter((o) => !ids.has(o.id));
        this.announceMissed(page.orders);
        this.orders.set([...page.orders, ...this.extras]);
        this.historyCounts.set(page.historyCounts);
        this.historyLoaded.set(page.historyLoaded);
        this.loaded.set(true);
        this.failed.set(false);
        this.stale.set(false);
      })
      .catch(async (err) => {
        console.error('No se pudieron cargar los pedidos', err);
        if (generation !== this.generation) {
          return;
        }
        this.failed.set(!this.loaded());
        this.stale.set(this.loaded());
        if (err instanceof NotAdminError) {
          // Si la sesión terminó, AdminLayout lleva al ingreso.
          await this.auth.confirmSessionLost().catch(() => false);
        }
      })
      .finally(() => {
        if (generation !== this.generation) {
          return;
        }
        this.loading.set(false);
        this.inFlight = null;
        if (this.reloadQueued) {
          this.reloadQueued = false;
          void this.load(true);
        }
      });
    this.inFlight = request;
    return request;
  }

  /** Avisa (sonido y aviso en pantalla) de los pedidos que el tiempo real no trajo. */
  private announceMissed(fresh: Order[]): void {
    if (!this.announceNew) {
      return;
    }
    this.announceNew = false;
    if (!this.loaded()) {
      return;
    }
    const known = new Set(this.orders().map((o) => o.id));
    for (const order of fresh) {
      if (order.id && order.status === 'pending_payment' && !order.fromPanel && !known.has(order.id)) {
        this.notify.showFromPush({
          id: order.id,
          orderNumber: order.orderNumber ?? '',
          customerName: order.customerName,
          total: order.total,
        });
      }
    }
  }

  /** Trae otra tanda del historial. */
  loadMoreHistory(): Promise<void> {
    this.historyLimit += HISTORY_BATCH;
    return this.load(true);
  }

  /**
   * Asegura que un pedido esté en la lista aunque sea viejo (enlace de una
   * notificación o de la agenda). Devuelve false si no existe y null si no
   * se pudo consultar (sin señal): no es lo mismo que "no existe".
   */
  async ensureOrder(number: string): Promise<boolean | null> {
    const wanted = number.replace(/^#/, '').trim().toLowerCase();
    const matches = (o: Order) => {
      const n = (o.orderNumber ?? '').toLowerCase();
      return n === wanted || n === `dpb-${wanted}`;
    };
    if (this.orders().some(matches)) {
      return true;
    }
    let order: Order | null;
    try {
      order = await this.orderService.getByNumber(number);
    } catch (err) {
      console.error('No se pudo buscar el pedido', err);
      return null;
    }
    if (!order) {
      return false;
    }
    if (!this.orders().some((o) => o.id === order.id)) {
      this.extras = [...this.extras.filter((o) => o.id !== order.id), order];
      this.orders.update((list) => [...list, order]);
    }
    return true;
  }

  /**
   * Hay un cambio de estado en curso o reciente (con su aviso de WhatsApp en
   * pantalla): la actualización automática de la app no debe recargar ahora.
   */
  isBusy(graceMs = 20_000): boolean {
    return this.writes > 0 || Date.now() - this.lastWriteAt < graceMs;
  }

  async setStatus(order: Order, status: OrderStatus): Promise<void> {
    if (!order.id) {
      return;
    }
    const id = order.id;
    await this.write(() => this.orderService.updateStatus(id, status, order.status));
    this.showStatus(id, status, order.paymentValidated || status === 'payment_validated');
    // Los totales del historial vienen del servidor: se actualizan al terminar un pedido.
    if (status === 'delivered' || status === 'cancelled') {
      void this.load(true);
    }
  }

  /** Deshace un cambio de estado: el pedido vuelve a como estaba en `before`. */
  async undoStatus(before: Order, applied: OrderStatus): Promise<void> {
    if (!before.id) {
      return;
    }
    await this.write(() => this.orderService.undoStatus(before, applied));
    this.showStatus(before.id, before.status, before.status !== 'pending_payment' && before.paymentValidated);
    if (applied === 'delivered') {
      void this.load(true);
    }
  }

  /**
   * Pasa a cocina varios pedidos ya pagados, cada uno por su cuenta: si uno falla
   * los demás siguen. No toca el que otra persona movió o cambió de día mientras
   * tanto.
   */
  async startPreparing(orders: Order[]): Promise<BatchResult[]> {
    const paid = orders.filter((o) => o.status === 'payment_validated');
    let before: Map<string, OrderStage>;
    try {
      before = await this.orderService.readStages(paid.map((o) => o.id ?? ''));
    } catch (err) {
      console.error('No se pudo consultar cómo están los pedidos', err);
      return paid.map((order) => ({ order, outcome: 'failed' }));
    }
    return this.batch(paid, 'preparing', async (order) => {
      const now = before.get(order.id ?? '');
      if (now && (now.status !== order.status || now.deliveryDate !== order.deliveryDate)) {
        throw new OrderChangedError();
      }
      await this.setStatus(order, 'preparing');
    });
  }

  /**
   * Confirma un pago. Si se pierde la respuesta mira cómo quedó; `unknown` es que
   * tampoco se pudo mirar. Antes de enviarlo comprueba que siga pendiente: así no
   * da por suyo, con su «Deshacer», el que ya confirmó otro teléfono.
   */
  async confirmPayment(order: Order): Promise<BatchResult['outcome'] | 'unknown'> {
    const id = order.id ?? '';
    let before: OrderStage | undefined;
    try {
      before = (await this.orderService.readStages([id])).get(id);
    } catch (err) {
      // No se envió nada: seguro que no se confirmó desde aquí.
      console.error('No se pudo consultar cómo está el pedido', err);
      return 'failed';
    }
    if (before?.status !== order.status) {
      void this.load(true);
      return 'changed';
    }
    const [{ outcome, now }] = await this.batch([order], 'payment_validated', () => this.setStatus(order, 'payment_validated'));
    if (outcome !== 'failed') {
      return outcome;
    }
    if (now) {
      return now.status === order.status ? 'failed' : 'changed';
    }
    // La lista pudo recargar mientras tanto. Si aún sale pendiente puede ser de antes de enviarlo: no dice nada.
    const listed = this.orders().find((o) => o.id === id)?.status;
    return !listed || listed === order.status ? 'unknown' : listed === 'payment_validated' ? 'done' : 'changed';
  }

  /** Los devuelve de cocina, salvo el que ya haya seguido su camino. */
  undoPreparing(orders: Order[]): Promise<BatchResult[]> {
    return this.batch(orders, 'payment_validated', (order) => this.undoStatus(order, 'preparing'));
  }

  private async batch(orders: Order[], goal: OrderStatus, change: (order: Order) => Promise<void>): Promise<BatchResult[]> {
    const results = await Promise.all(
      orders.map(async (order): Promise<BatchResult> => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const late = new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('Sin respuesta a tiempo')), BATCH_TIMEOUT_MS);
        });
        try {
          await Promise.race([change(order), late]);
          return { order, outcome: 'done' };
        } catch (err) {
          console.error(`No se pudo cambiar el pedido ${order.orderNumber}`, err);
          return { order, outcome: err instanceof OrderChangedError ? 'changed' : 'failed' };
        } finally {
          clearTimeout(timer);
        }
      }),
    );
    const missing = results.filter((r) => r.outcome !== 'done');
    if (missing.length === 0) {
      return results;
    }
    void this.load(true);
    // Sin respuesta no se sabe si quedó guardado: se mira cómo están, para decirlo bien.
    const now = await this.orderService.readStages(missing.map((r) => r.order.id ?? '')).catch(() => null);
    return results.map((result) => {
      const stage = now?.get(result.order.id ?? '');
      if (result.outcome === 'done' || !stage) {
        return result;
      }
      if (result.outcome === 'failed' && stage.status === goal) {
        this.showStatus(result.order.id ?? '', goal, true);
        return { ...result, now: stage, outcome: 'done' };
      }
      return { ...result, now: stage };
    });
  }

  private showStatus(id: string, status: OrderStatus, paymentValidated: boolean | undefined): void {
    this.orders.update((list) => list.map((o) => (o.id === id ? { ...o, status, paymentValidated } : o)));
    // Una carga que leyó antes de este cambio pisaría el estado nuevo al terminar.
    if (this.inFlight) {
      this.reloadQueued = true;
    }
  }

  /** Cambia fecha, dirección o domicilio; espera la lista con los valores del servidor. */
  async setDelivery(order: Order, change: DeliveryChange): Promise<void> {
    await this.write(() => this.orderService.updateDelivery(order, change));
    await this.reload(order);
  }

  /** Crea un pedido desde el panel y lo deja en la lista. Repetirlo con el mismo identificador no lo duplica. */
  async createOrder(draft: PanelOrder, requestId: string): Promise<string> {
    let number = '';
    await this.write(async () => {
      number = await this.orderService.createFromPanel(draft, requestId);
    });
    await this.ensureOrder(number);
    return number;
  }

  /** Cambia los productos; espera la lista con los valores del servidor. */
  async setItems(order: Order, change: ItemsChange): Promise<void> {
    await this.write(() => this.orderService.updateItems(order, change));
    await this.reload(order);
  }

  /** El saldo pendiente ya se cobró (o se devolvió). */
  async settleBalance(order: Order): Promise<void> {
    await this.write(() => this.orderService.settleBalance(order));
    await this.reload(order);
  }

  /** Trae el pedido recién cambiado (la lista puede no incluirlo si es viejo). */
  private async reload(order: Order): Promise<void> {
    if (this.inFlight) {
      this.reloadQueued = true;
    }
    try {
      const fresh = await this.orderService.getByNumber(order.orderNumber ?? '');
      if (fresh) {
        this.extras = this.extras.map((o) => (o.id === fresh.id ? fresh : o));
        this.orders.update((list) => list.map((o) => (o.id === fresh.id ? fresh : o)));
      }
    } catch {
      // Ya quedó guardado: el tiempo real o la próxima carga lo muestran.
      void this.load(true);
    }
  }

  /** Marca el panel como ocupado mientras guarda y recarga si algo falló. */
  private async write(action: () => Promise<void>): Promise<void> {
    this.writes += 1;
    this.lastWriteAt = Date.now();
    try {
      await action();
    } catch (err) {
      // El pedido había cambiado, o sin señal pudo guardarse sin que llegara la
      // respuesta: se trae el estado real.
      void this.load(true);
      throw err;
    } finally {
      this.writes -= 1;
      this.lastWriteAt = Date.now();
    }
  }
}
