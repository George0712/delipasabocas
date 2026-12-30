export type OrderStatus =
  | 'pending_payment'
  | 'payment_validated'
  | 'preparing'
  | 'on_the_way'
  | 'delivered'
  | 'cancelled';

export type PaymentMethod = 'nequi' | 'bancolombia';

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  pending_payment: 'Pendiente pago',
  payment_validated: 'Pago validado',
  preparing: 'En preparación',
  on_the_way: 'En camino',
  delivered: 'Entregado',
  cancelled: 'Cancelado',
};

/** Secuencia de avance del pedido (cancelado queda fuera del flujo). */
export const ORDER_STATUS_FLOW: OrderStatus[] = [
  'pending_payment',
  'payment_validated',
  'preparing',
  'on_the_way',
  'delivered',
];

export interface DashboardSalesPoint {
  day: string;
  total: number;
  count: number;
}

export interface DashboardTopProduct {
  name: string;
  qty: number;
}

export interface DashboardMetrics {
  orders_total: number;
  pending: number;
  validated: number;
  preparing: number;
  on_the_way: number;
  delivered: number;
  cancelled: number;
  active: number;
  revenue: number;
  revenue_month: number;
  /** Ventas del mes pasado (migración 20270103; ausente antes). */
  revenue_prev_month?: number;
  avg_ticket: number;
  customers: number;
  /** Pedidos sin pago confirmado (migración 20261216; ausente antes). */
  pending_revenue?: number;
  pending_orders?: number;
  /** Parte de las ventas que es domicilio (migración 20261216). */
  shipping_month?: number;
  shipping_total?: number;
  sales_7d: DashboardSalesPoint[];
  top_products: DashboardTopProduct[];
}

export interface OrderStatusHistoryEntry {
  status: OrderStatus;
  created_at: string;
}

/** Lo que cualquiera puede ver con el número: nada del cliente ni de lo que pidió. */
export interface OrderTracking {
  orderNumber: string;
  status: OrderStatus;
  deliveryDate: string;
  deliveryTime: string;
  createdAt: string;
  history: OrderStatusHistoryEntry[];
}

export type OrderItemCategory = 'breakfast' | 'party';

export interface OrderItem {
  id?: string;
  orderId?: string;
  productId: string | null;
  productName: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
  /** Piezas por cada unidad pedida (una "Bandeja 50" trae 50). */
  units?: number | null;
  /** Línea del producto: desayunos (siempre congelados) o fiestas. */
  category?: OrderItemCategory | null;
}

export interface Order {
  id?: string;
  orderNumber?: string;
  customerName: string;
  customerPhone: string;
  address: string;
  notes?: string | null;
  deliveryDate: string;
  deliveryTime: string;
  subtotal: number;
  shippingCost: number;
  total: number;
  status: OrderStatus;
  items: OrderItem[];
  paymentMethod?: PaymentMethod;
  /** El admin ya verificó el pago. */
  paymentValidated?: boolean;
  receiptUrl?: string | null;
  /** Zona del domicilio calculada al pedir ("Barranquilla · 28 km", "Zona por confirmar"). */
  shippingLabel?: string | null;
  /** Los pasabocas de fiesta se entregan fritos, listos para servir. */
  fried?: boolean;
  /** Cupón de domicilio gratis usado en el pedido. */
  couponCode?: string | null;
  /** Domicilio que se regaló con el cupón (shippingCost ya queda en 0). */
  shippingDiscount?: number;
  /** Saldo tras cambiar el domicilio o los productos de un pedido ya pagado: > 0 falta cobrar, < 0 por devolver. */
  balanceDue?: number;
  /** Parte de ese saldo que es de productos (migración 20270108; ausente antes). */
  balanceProducts?: number;
  /** Lo creó alguien del negocio en el panel. */
  fromPanel?: boolean;
  /** El domicilio cobrado no cuadra con la dirección escrita (lo marca la base al pedir). */
  shippingReview?: boolean;
  /** Punto con el que se cotizó el domicilio (el servidor lo recalcula). */
  deliveryPoint?: { lat: number; lng: number } | null;
  createdAt?: string;
  updatedAt?: string;
}
