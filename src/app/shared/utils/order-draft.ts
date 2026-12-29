import type { AppliedCoupon, DeliveryInfo } from '../../core/services/order-state.service';
import type { Order, OrderItem, PaymentMethod } from '../../core/models/order.model';

/**
 * El pedido que se está armando, guardado mientras la pestaña siga abierta.
 * El celular puede cerrar la página en segundo plano (al buscar una dirección
 * en el mapa o abrir WhatsApp): al volver, el cliente sigue donde iba. Va en
 * sessionStorage porque trae sus datos: se borra al cerrar la pestaña.
 */
export interface OrderDraft {
  cart: Record<string, number>;
  fried: boolean;
  items: OrderItem[];
  delivery: DeliveryInfo | null;
  /** Lo escrito en «Entrega» aunque no haya continuado. */
  deliveryDraft: DeliveryInfo | null;
  paymentMethod: PaymentMethod;
  shipping: {
    cost: number;
    label: string;
    unknown: boolean;
    point: { lat: number; lng: number } | null;
    town: string;
  };
  coupon: AppliedCoupon | null;
  /** Envío del que no se sabe si quedó guardado: sin él se podría duplicar. */
  attempt: { id: string; order: Order } | null;
}

const KEY = 'delisana.order-draft';
const VERSION = 1;
/** Un pedido a medias de ayer ya no se retoma: precios y fechas cambiaron. */
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

export function readOrderDraft(now = Date.now()): OrderDraft | null {
  try {
    const raw = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as
      | (Partial<OrderDraft> & { version?: number; savedAt?: number })
      | null;
    if (
      raw?.version !== VERSION ||
      !(now - (raw.savedAt ?? 0) < MAX_AGE_MS) ||
      !Array.isArray(raw.items) ||
      !raw.cart ||
      !raw.shipping
    ) {
      // Trae datos personales: lo que ya no sirve no se deja en la pestaña.
      forgetOrderDraft();
      return null;
    }
    return raw as OrderDraft;
  } catch {
    return null;
  }
}

export function writeOrderDraft(draft: OrderDraft, now = Date.now()): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ ...draft, version: VERSION, savedAt: now }));
  } catch {
    /* Almacenamiento no disponible (modo privado): se omite. */
  }
}

export function forgetOrderDraft(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* Almacenamiento no disponible (modo privado): se omite. */
  }
}
