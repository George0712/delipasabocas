import { inject, Injectable } from '@angular/core';

import {
  DashboardMetrics,
  Order,
  OrderItemCategory,
  OrderStatus,
  OrderTracking,
  ORDER_STATUS_LABELS,
  PaymentMethod,
} from '../models/order.model';
import { inferUnits } from '../models/product.model';
import { SupabaseService } from './supabase.service';
import { formatOrderItemName, normalizeOrderNumber } from '../../shared/utils/format';

interface OrderItemRow {
  id: string;
  product_id: string | null;
  product_name: string | null;
  quantity: number;
  unit_price: number;
  subtotal: number;
  /** Instantánea guardada al pedir (migración 20261206). */
  units?: number | null;
  category?: string | null;
  products: {
    name: string;
    description: string | null;
    units?: number | null;
    category?: string | null;
  } | null;
}

interface PaymentRow {
  method: PaymentMethod;
  validated: boolean | null;
  receipt_url: string | null;
  created_at: string;
}

interface OrderRow {
  id: string;
  order_number: string;
  customer_name: string;
  customer_phone: string;
  address: string;
  notes: string | null;
  delivery_date: string;
  delivery_time: string;
  subtotal: number;
  shipping_cost: number;
  total: number;
  status: OrderStatus;
  created_at: string;
  updated_at: string;
  shipping_label?: string | null;
  fried?: boolean | null;
  coupon_code?: string | null;
  shipping_discount?: number | string | null;
  /** Migración 20261223. */
  balance_due?: number | string | null;
  /** Migración 20261230. */
  shipping_review?: boolean | null;
  /** Migración 20270108. */
  balance_products?: number | string | null;
  from_panel?: boolean | null;
  order_items?: OrderItemRow[];
  payments?: PaymentRow[];
}

/**
 * El servidor rechazó el pedido. `reason` trae el código de la regla
 * (delivery_date_too_soon, coupon_invalid) y `detail` el motivo.
 */
/** El pedido ya no estaba en el estado que se veía (otro dispositivo lo cambió). */
export class OrderChangedError extends Error {
  constructor() {
    super('El pedido cambió de estado en otro dispositivo.');
  }
}

/** El servidor no reconoce la sesión: respondería listas vacías, no un error. */
export class NotAdminError extends Error {
  constructor() {
    super('La sesión del panel ya no es válida.');
  }
}

/** Falta correr en Supabase la migración que trae esta función. */
export class MissingMigrationError extends Error {
  constructor() {
    super('Falta actualizar la base de datos.');
  }
}

/** Columnas del pedido y su valor, como están en la base. */
type OrderColumns = Record<string, string | number | null>;

/** Solo las filas que tienen esos valores. */
function where<Q extends { filter(column: string, operator: string, value: unknown): unknown }>(
  query: Q,
  columns: OrderColumns,
): Q {
  return Object.entries(columns).reduce(
    (q, [column, value]) => q.filter(column, value === null ? 'is' : 'eq', value) as Q,
    query,
  );
}

/** Cambios en la entrega de un pedido; null en lo que se queda como estaba. */
export interface DeliveryChange {
  /** Día (YYYY-MM-DD) y hora (HH:mm). */
  when: { date: string; time: string } | null;
  /** `shipping` es el valor antes del cupón. */
  place: { address: string; shipping: number; label: string } | null;
}

/** Una línea tal como la decide el panel. Con `itemId` es una que ya tenía el pedido: conserva su precio. */
export interface PanelLine {
  itemId?: string;
  productId: string | null;
  quantity: number;
}

/** Los productos de un pedido y el total que se vio: si el servidor calcula otro, no guarda. */
export interface ItemsChange {
  lines: PanelLine[];
  fried: boolean;
  total: number;
}

/** Pedido que se crea en el panel (lo pidieron por WhatsApp, por ejemplo). */
export interface PanelOrder extends ItemsChange {
  name: string;
  phone: string;
  address: string;
  notes: string;
  date: string;
  time: string;
  shipping: number;
  label: string;
  method: PaymentMethod;
}

const panelItems = (lines: PanelLine[]) =>
  lines.map(({ itemId, productId, quantity }) => (itemId ? { item_id: itemId, quantity } : { product_id: productId, quantity }));

/** No hubo respuesta: el pedido pudo quedar guardado o no. Reenviarlo no lo duplica. */
export class OrderUnconfirmedError extends Error {
  constructor(status = 0) {
    super(`No se supo si el pedido quedó guardado (${status ? `respuesta ${status}` : 'sin respuesta'}).`);
  }
}

const CREATE_TIMEOUT_MS = 15000;
const STATUS_TIMEOUT_MS = 8000;
const CREATE_RETRY_MS = 1500;

const ORDER_REJECTIONS = [
  'delivery_date_too_soon',
  'delivery_date_closed',
  'delivery_time_closed',
  'quantity_over_max',
  'coupon_invalid',
  'price_changed',
  'product_unavailable',
  'rate_limited',
  'too_many_pending',
  'invalid_order',
] as const;

export type OrderRejection = (typeof ORDER_REJECTIONS)[number];

/** Valores que calculó el servidor cuando no coinciden con los de la app. */
export interface ServerPrices {
  subtotal: number;
  shipping: number;
  fry: number;
}

export class OrderRejectedError extends Error {
  readonly reason: OrderRejection | null;

  constructor(
    message: string,
    readonly detail: string | null,
  ) {
    super(message);
    this.reason = ORDER_REJECTIONS.find((reason) => message.includes(reason)) ?? null;
  }

  /** Con price_changed el detalle trae los valores correctos. */
  serverPrices(): ServerPrices | null {
    if (this.reason !== 'price_changed' || !this.detail) {
      return null;
    }
    try {
      const data = JSON.parse(this.detail) as Partial<Record<keyof ServerPrices, number | string>>;
      return { subtotal: Number(data.subtotal), shipping: Number(data.shipping), fry: Number(data.fry ?? 0) };
    } catch {
      return null;
    }
  }
}

const ORDER_SELECT = '*, order_items ( *, products ( * ) ), payments ( * )';
const ACTIVE_STATUSES: OrderStatus[] = ['pending_payment', 'payment_validated', 'preparing', 'on_the_way'];
const HISTORY_STATUSES: OrderStatus[] = ['delivered', 'cancelled'];

/** En qué etapa y para qué día está un pedido. */
export type OrderStage = Pick<Order, 'status' | 'deliveryDate'>;

/** Lo justo de un pedido para contar los que lleva esa persona. */
export interface CustomerOrder {
  id: string;
  orderNumber: string;
  status: OrderStatus;
  createdAt: string;
}

/** Pedidos del panel: todos los activos y los más recientes del historial. */
export interface AdminOrdersPage {
  orders: Order[];
  /** Totales reales del historial (aunque no se hayan cargado todos). */
  historyCounts: { delivered: number; cancelled: number };
  historyLoaded: number;
}

@Injectable({ providedIn: 'root' })
export class OrderService {
  private readonly supabase = inject(SupabaseService);

  readonly statusLabels = ORDER_STATUS_LABELS;

  /**
   * Crea el pedido junto con sus items y el registro de pago de forma
   * ATÓMICA mediante el RPC `create_order` (una sola transacción en el
   * servidor). El número de pedido lo genera el servidor y es el mismo que
   * queda guardado, evitando cualquier inconsistencia entre lo que ve el
   * cliente y lo almacenado.
   *
   * `requestId` identifica el intento: si se pierde la respuesta se reenvía
   * una vez, y el servidor devuelve el mismo pedido en lugar de crear otro.
   */
  async createOrder(order: Order, requestId: string): Promise<string> {
    let result = await this.sendOrder(order, requestId);
    if (this.isUnanswered(result.status)) {
      await new Promise((resolve) => setTimeout(resolve, CREATE_RETRY_MS));
      result = await this.sendOrder(order, requestId);
    }
    if (this.isUnanswered(result.status)) {
      throw new OrderUnconfirmedError(result.status);
    }
    if (result.error) {
      throw new OrderRejectedError(result.error.message, result.error.details ?? null);
    }
    if (!result.data) {
      throw new Error('No se recibió el número de pedido del servidor.');
    }
    return result.data as string;
  }

  /**
   * ¿Quedó guardado el envío con este identificador? Devuelve su número, o
   * `null` si no. El servidor mira el identificador antes que los datos: sin
   * ellos responde el pedido que ya tenga o rechaza este, sin crear nada.
   */
  async findByRequest(requestId: string): Promise<string | null> {
    const { data, error, status } = await this.supabase.client
      .rpc('create_order', { p_order: { request_id: requestId }, p_items: [], p_payment_method: null })
      .abortSignal(AbortSignal.timeout(CREATE_TIMEOUT_MS));
    if (error && !new OrderRejectedError(error.message, null).reason) {
      throw this.isUnanswered(status) ? new OrderUnconfirmedError(status) : new Error(error.message);
    }
    return (data as string | null) ?? null;
  }

  /** Sin conexión, sin respuesta a tiempo o con el servidor caído o saturado. */
  private isUnanswered(status: number): boolean {
    return status === 0 || status === 408 || status === 429 || status >= 500;
  }

  private async sendOrder(order: Order, requestId: string) {
    return this.supabase.client.rpc('create_order', {
      p_order: {
        request_id: requestId,
        customer_name: order.customerName,
        customer_phone: order.customerPhone,
        address: order.address,
        notes: order.notes ?? '',
        delivery_date: order.deliveryDate,
        delivery_time: order.deliveryTime,
        subtotal: order.subtotal,
        shipping_cost: order.shippingCost,
        total: order.total,
        shipping_label: order.shippingLabel ?? null,
        fried: order.fried ?? false,
        coupon_code: order.couponCode ?? null,
        delivery_lat: order.deliveryPoint?.lat ?? null,
        delivery_lng: order.deliveryPoint?.lng ?? null,
      },
      p_items: order.items.map((item) => ({
        product_id: item.productId,
        product_name: item.productName,
        quantity: item.quantity,
        unit_price: item.unitPrice,
        subtotal: item.subtotal,
        units: item.units ?? null,
        category: item.category ?? null,
      })),
      p_payment_method: order.paymentMethod ?? null,
    }).abortSignal(AbortSignal.timeout(CREATE_TIMEOUT_MS));
  }

  /**
   * Todos los pedidos activos y los `historyLimit` más recientes del
   * historial (entregados y cancelados). Antes se traían todos los pedidos
   * en cada cambio: con más de 1000 el servidor cortaba la lista.
   */
  async listForAdmin(historyLimit: number): Promise<AdminOrdersPage> {
    const client = this.supabase.client;
    // Comodines (*) para no romper si aún no se corrió la migración que
    // agrega columnas nuevas.
    const [admin, active, history, delivered, cancelled] = await Promise.all([
      client.rpc('is_admin'),
      client.from('orders').select(ORDER_SELECT).in('status', ACTIVE_STATUSES).order('created_at', { ascending: false }),
      client
        .from('orders')
        .select(ORDER_SELECT)
        .in('status', HISTORY_STATUSES)
        .order('updated_at', { ascending: false, nullsFirst: false })
        .order('created_at', { ascending: false })
        .limit(historyLimit),
      client.from('orders').select('id', { count: 'exact', head: true }).eq('status', 'delivered'),
      client.from('orders').select('id', { count: 'exact', head: true }).eq('status', 'cancelled'),
    ]);
    for (const result of [admin, active, history, delivered, cancelled]) {
      if (result.error) {
        throw new Error(result.error.message);
      }
    }
    // Sin sesión la base no falla: devuelve 0 pedidos.
    if (admin.data !== true) {
      throw new NotAdminError();
    }
    const historyRows = (history.data ?? []) as OrderRow[];
    return {
      orders: [...((active.data ?? []) as OrderRow[]), ...historyRows].map((row) => this.mapRow(row)),
      historyCounts: { delivered: delivered.count ?? 0, cancelled: cancelled.count ?? 0 },
      historyLoaded: historyRows.length,
    };
  }

  /** Un pedido por su número ("DPB-123456" o "123456"), aunque sea viejo. */
  async getByNumber(number: string): Promise<Order | null> {
    const clean = number.replace(/^#/, '').trim().toUpperCase();
    if (!clean) {
      return null;
    }
    const candidates = clean.startsWith('DPB-') ? [clean] : [clean, `DPB-${clean}`];
    const { data, error } = await this.supabase.client
      .from('orders')
      .select(ORDER_SELECT)
      .in('order_number', candidates)
      .limit(1);
    if (error) {
      throw new Error(error.message);
    }
    const row = (data as OrderRow[] | null)?.[0];
    return row ? this.mapRow(row) : null;
  }

  /**
   * Todos los pedidos hechos con ese celular. Se compara por sus últimas 10
   * cifras, como la base (phone_key): cada quien lo escribe a su manera.
   */
  async listByPhone(phone: string): Promise<CustomerOrder[]> {
    const digits = phone.replace(/\D/g, '').slice(-10);
    if (digits.length < 7) {
      return [];
    }
    const { data, error } = await this.supabase.client
      .from('orders')
      .select('id, order_number, status, created_at')
      .filter('customer_phone', 'match', `${[...digits].join('[^0-9]*')}[^0-9]*$`)
      .order('created_at', { ascending: false })
      .abortSignal(AbortSignal.timeout(STATUS_TIMEOUT_MS));
    if (error) {
      throw new Error(error.message);
    }
    return data.map((row) => ({ id: row.id, orderNumber: row.order_number, status: row.status, createdAt: row.created_at }));
  }

  /** Cómo están ahora esos pedidos en el servidor, por su id. */
  async readStages(ids: string[]): Promise<Map<string, OrderStage>> {
    const { data, error } = await this.supabase.client
      .from('orders')
      .select('id, status, delivery_date')
      .in('id', ids)
      .abortSignal(AbortSignal.timeout(STATUS_TIMEOUT_MS));
    if (error) {
      throw new Error(error.message);
    }
    return new Map(data.map((row) => [row.id, { status: row.status, deliveryDate: row.delivery_date }]));
  }

  /** Consulta pública del estado de un pedido por su número. */
  async getStatusByNumber(orderNumber: string): Promise<OrderTracking | null> {
    const { data, error } = await this.supabase.client
      .rpc('get_order_status', { p_order_number: normalizeOrderNumber(orderNumber) })
      .abortSignal(AbortSignal.timeout(STATUS_TIMEOUT_MS));

    if (error) {
      throw new Error(error.message);
    }
    if (!data) {
      return null;
    }

    const row = data as {
      order_number: string;
      status: OrderStatus;
      delivery_date: string;
      delivery_time: string;
      created_at: string;
      history: { status: OrderStatus; created_at: string }[];
    };

    return {
      orderNumber: row.order_number,
      status: row.status,
      deliveryDate: row.delivery_date,
      deliveryTime: row.delivery_time,
      createdAt: row.created_at,
      history: row.history ?? [],
    };
  }

  /** Métricas agregadas para el panel admin (RPC con guarda is_admin). */
  async getDashboardMetrics(): Promise<DashboardMetrics> {
    const { data, error } = await this.supabase.client.rpc('admin_dashboard_metrics');

    if (error) {
      throw new Error(error.message);
    }
    return data as DashboardMetrics;
  }

  /**
   * Cambia el estado solo si el pedido sigue en `from` (el que se veía en
   * pantalla): una tarjeta vieja no puede devolver un pedido entregado.
   */
  async updateStatus(orderId: string, status: OrderStatus, from?: OrderStatus): Promise<void> {
    // Estado, historial y pago en una sola transacción del servidor.
    const { data, error } = await this.supabase.client.rpc('admin_set_order_status', {
      p_order: orderId,
      p_status: status,
      p_from: from ?? null,
    });
    if (!error) {
      if (data !== true) {
        throw new OrderChangedError();
      }
      return;
    }
    throw new Error(error.message);
  }

  /**
   * Deshace un cambio de estado: el pedido vuelve a como estaba en `before`,
   * solo si nadie lo ha movido desde entonces.
   */
  async undoStatus(before: Order, applied: OrderStatus): Promise<void> {
    await this.patchOrder(before, { status: applied, total: before.total }, { status: before.status });
    // Aunque el pago ya figure confirmado: pudo quedar así de un «Deshacer» a medias.
    if (before.status === 'pending_payment') {
      const { error } = await this.supabase.client
        .from('payments')
        .update({ validated: false, validated_at: null })
        .eq('order_id', before.id);
      if (error) {
        throw new Error(error.message);
      }
    }
  }

  /**
   * Cambia columnas del pedido solo si sigue como se veía en pantalla (`seen`).
   * Si ya quedó así (se guardó, pero se perdió la respuesta), repetirlo no es un error.
   */
  private async patchOrder(order: Order, seen: OrderColumns, changes: OrderColumns): Promise<void> {
    const orders = () => this.supabase.client.from('orders');
    const saved = await where(orders().update(changes).eq('id', order.id), seen).select('id');
    if (saved.error) {
      throw new Error(saved.error.message);
    }
    if (saved.data.length > 0) {
      return;
    }
    const current = await where(orders().select('id').eq('id', order.id), { ...seen, ...changes });
    if (current.error) {
      throw new Error(current.error.message);
    }
    if (current.data.length === 0) {
      throw new OrderChangedError();
    }
  }

  /**
   * Cambia cuándo y a dónde se entrega. Solo si el pedido sigue con el
   * estado, el total y la fecha que se veían en pantalla.
   */
  async updateDelivery(order: Order, { when, place }: DeliveryChange): Promise<void> {
    if (when) {
      await this.patchOrder(
        order,
        {
          status: order.status,
          total: order.total,
          delivery_date: order.deliveryDate,
          delivery_time: order.deliveryTime,
        },
        { delivery_date: when.date, delivery_time: when.time },
      );
    }
    if (place) {
      await this.adminWrite('admin_set_order_delivery', {
        p_order: order.id,
        p_address: place.address,
        p_shipping: place.shipping,
        p_label: place.label,
        p_from: order.status,
        p_total: order.total,
      });
    }
  }

  /** Crea un pedido desde el panel y devuelve su número. Reintenta una vez, como la tienda. */
  async createFromPanel(draft: PanelOrder, requestId: string): Promise<string> {
    const send = () =>
      this.supabase.client
        .rpc('admin_create_order', {
          p_order: {
            request_id: requestId,
            customer_name: draft.name,
            customer_phone: draft.phone,
            address: draft.address,
            notes: draft.notes,
            delivery_date: draft.date,
            delivery_time: draft.time,
            shipping_cost: draft.shipping,
            shipping_label: draft.label,
            fried: draft.fried,
          },
          p_items: panelItems(draft.lines),
          p_payment_method: draft.method,
          p_total: draft.total,
        })
        .abortSignal(AbortSignal.timeout(CREATE_TIMEOUT_MS));
    let result = await send();
    if (this.isUnanswered(result.status)) {
      await new Promise((resolve) => setTimeout(resolve, CREATE_RETRY_MS));
      result = await send();
    }
    if (this.isUnanswered(result.status)) {
      throw new OrderUnconfirmedError(result.status);
    }
    if (result.error) {
      throw this.adminError(result.error);
    }
    return result.data as string;
  }

  /** Cambia los productos, solo si el pedido sigue como se veía en pantalla. */
  async updateItems(order: Order, change: ItemsChange): Promise<void> {
    await this.adminWrite('admin_set_order_items', {
      p_order: order.id,
      p_items: panelItems(change.lines),
      p_fried: change.fried,
      p_total: change.total,
      p_from: order.status,
      p_from_total: order.total,
      p_from_updated: order.updatedAt ?? null,
    });
  }

  /** El saldo del pedido ya se cobró (o se devolvió). */
  async settleBalance(order: Order): Promise<void> {
    await this.adminWrite('admin_settle_order_balance', { p_order: order.id, p_balance: order.balanceDue ?? 0 });
  }

  /** RPC del panel que responde false si el pedido cambió en otro dispositivo. */
  private async adminWrite(fn: string, params: Record<string, unknown>): Promise<void> {
    const { data, error } = await this.supabase.client.rpc(fn, params);
    if (error) {
      throw this.adminError(error);
    }
    if (data !== true) {
      throw new OrderChangedError();
    }
  }

  private adminError(error: { code: string; message: string; details: string | null }): Error {
    if (error.code === 'PGRST202') {
      return new MissingMigrationError();
    }
    return error.code === '22023' ? new OrderRejectedError(error.message, error.details) : new Error(error.message);
  }

  private mapRow(row: OrderRow): Order {
    const payment = [...(row.payments ?? [])].sort((a, b) =>
      b.created_at.localeCompare(a.created_at),
    )[0];
    return {
      id: row.id,
      orderNumber: row.order_number,
      customerName: row.customer_name,
      customerPhone: row.customer_phone,
      address: row.address,
      notes: row.notes,
      deliveryDate: row.delivery_date,
      deliveryTime: row.delivery_time,
      subtotal: Number(row.subtotal),
      shippingCost: Number(row.shipping_cost),
      total: Number(row.total),
      status: row.status,
      items: (row.order_items ?? []).map((item) => this.mapItemRow(item)),
      paymentMethod: payment?.method,
      paymentValidated: payment?.validated ?? false,
      receiptUrl: payment?.receipt_url ?? null,
      shippingLabel: row.shipping_label ?? null,
      fried: row.fried ?? undefined,
      couponCode: row.coupon_code ?? null,
      shippingDiscount: Number(row.shipping_discount ?? 0),
      balanceDue: Number(row.balance_due ?? 0),
      shippingReview: row.shipping_review ?? false,
      balanceProducts: row.balance_products == null ? undefined : Number(row.balance_products),
      fromPanel: row.from_panel ?? false,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private mapItemRow(item: OrderItemRow) {
    const storedName = item.product_name?.trim();
    const product = item.products;
    const rawName =
      storedName ||
      (product
        ? `${product.name}${product.description ? ` · ${product.description}` : ''}`
        : 'Ítem personalizado');

    const mapped = {
      id: item.id,
      productId: item.product_id,
      productName: rawName,
      quantity: item.quantity,
      unitPrice: Number(item.unit_price),
      subtotal: Number(item.subtotal),
    };

    const units =
      item.units ??
      product?.units ??
      (product ? inferUnits(product.name, product.description) : null);
    const category = this.toCategory(item.category ?? product?.category, rawName);

    return {
      ...mapped,
      productName: formatOrderItemName(mapped),
      units: units === null || units === undefined ? null : Number(units),
      category,
    };
  }

  /** Línea del ítem; los pedidos viejos se deducen del prefijo "Desayuno · ". */
  private toCategory(value: string | null | undefined, name: string): OrderItemCategory | null {
    if (value === 'breakfast' || value === 'party') {
      return value;
    }
    return name.trim().toLowerCase().startsWith('desayuno ·') ? 'breakfast' : null;
  }
}
