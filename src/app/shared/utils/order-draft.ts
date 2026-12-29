import type { AppliedCoupon, DeliveryInfo } from '../../core/services/order-state.service';
import type { Order, OrderItem, PaymentMethod } from '../../core/models/order.model';
import { environment } from '../../../environments/environment';
import { isFryServiceItem } from './format';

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
    /** Dirección con la que se calculó. */
    address?: string | null;
  };
  coupon: AppliedCoupon | null;
  /** Envío del que no se sabe si quedó guardado: sin él se podría duplicar. */
  attempt: { id: string; order: Order } | null;
  savedAt?: number;
  /** Nombre de lo elegido, para avisar si deja de venderse. */
  names?: Record<string, string>;
  /** Lo que se quitó por eso, hasta que el cliente cierre el aviso. */
  removed?: string[];
}

const KEY = 'delisana.order-draft';
const VERSION = 1;
/** Un pedido a medias de ayer ya no se retoma: precios y fechas cambiaron. */
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

export function readOrderDraft(now = Date.now()): OrderDraft | null {
  try {
    const raw = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as
      | (Partial<OrderDraft> & { version?: number })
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

/**
 * Solo productos y cantidades, para que el pedido siga ahí al cerrar la
 * pestaña (dentro de Instagram o WhatsApp se cierra a cada rato). Nada del
 * cliente: sus datos se quedan en la pestaña. Es uno para todas las pestañas;
 * vacío también se guarda, para que las demás sepan que ya se pidió.
 */
export interface SavedCart {
  cart: Record<string, number>;
  names: Record<string, string>;
  savedAt: number;
}

export const CART_KEY = 'delisana.cart';
const CART_MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;

export function readSavedCart(now = Date.now()): SavedCart | null {
  try {
    const raw = JSON.parse(localStorage.getItem(CART_KEY) ?? 'null') as
      | { version?: unknown; savedAt?: unknown; cart?: unknown; names?: unknown }
      | null;
    if (
      raw?.version !== VERSION ||
      typeof raw.savedAt !== 'number' ||
      !(Math.abs(now - raw.savedAt) < CART_MAX_AGE_MS) ||
      !raw.cart ||
      typeof raw.cart !== 'object'
    ) {
      return null;
    }
    return { ...validLines(raw.cart, raw.names), savedAt: raw.savedAt };
  } catch {
    return null;
  }
}

/** Solo cantidades posibles, por si lo guardado está dañado. */
function validLines(cart: object, names: unknown): Pick<SavedCart, 'cart' | 'names'> {
  const lines = Object.entries(cart)
    .filter(([, quantity]) => Number.isInteger(quantity) && quantity > 0)
    .map(([id, quantity]) => [id, Math.min(quantity, environment.business.maxPerProduct)]);
  const known = Object.entries(names ?? {}).filter(([, name]) => typeof name === 'string');
  return { cart: Object.fromEntries(lines), names: Object.fromEntries(known) };
}

/** El último pedido de este celular, para repetirlo: solo productos, cantidades y si iban fritos. */
export interface LastOrder {
  cart: Record<string, number>;
  names: Record<string, string>;
  fried: boolean;
}

const LAST_KEY = 'delisana.last-order';

export function readLastOrder(): LastOrder | null {
  try {
    const raw = JSON.parse(localStorage.getItem(LAST_KEY) ?? 'null') as
      | { version?: unknown; cart?: unknown; names?: unknown; fried?: unknown }
      | null;
    if (raw?.version !== VERSION || !raw.cart || typeof raw.cart !== 'object') {
      return null;
    }
    const lines = validLines(raw.cart, raw.names);
    return Object.keys(lines.cart).length > 0 ? { ...lines, fried: raw.fried === true } : null;
  } catch {
    return null;
  }
}

export function writeLastOrder(items: OrderItem[]): void {
  const products = items.filter((item) => item.productId);
  const last: LastOrder = {
    cart: Object.fromEntries(products.map((item) => [item.productId, item.quantity])),
    // El nombre del pedido trae la línea y la descripción: «Desayuno · Mixta · 12 empanadas».
    names: Object.fromEntries(
      products.map((item) => [item.productId, item.productName.replace(/^Desayuno · /, '').split(' · ')[0]]),
    ),
    fried: items.some((item) => isFryServiceItem(item)),
  };
  try {
    localStorage.setItem(LAST_KEY, JSON.stringify({ version: VERSION, ...last }));
  } catch {
    /* Almacenamiento no disponible (modo privado): se omite. */
  }
}

/**
 * Envío del que no se supo si quedó guardado, por si se cierra la pestaña: sin
 * él, pedir otra vez crearía un segundo pedido. Va sin los datos del cliente.
 */
const OPEN_KEY = 'delisana.open-order';

export function readOpenOrder(now = Date.now()): { id: string; order: Order } | null {
  try {
    const raw = JSON.parse(localStorage.getItem(OPEN_KEY) ?? 'null') as
      | { version?: unknown; savedAt?: unknown; id?: unknown; order?: Order }
      | null;
    if (
      raw?.version !== VERSION ||
      typeof raw.savedAt !== 'number' ||
      !(Math.abs(now - raw.savedAt) < MAX_AGE_MS) ||
      typeof raw.id !== 'string' ||
      !Array.isArray(raw.order?.items)
    ) {
      return null;
    }
    return { id: raw.id, order: raw.order };
  } catch {
    return null;
  }
}

export function anonymousOrder(order: Order): Order {
  return {
    ...order,
    customerName: '',
    customerPhone: '',
    address: '',
    notes: '',
    deliveryPoint: null,
    couponCode: null,
  };
}

export function writeOpenOrder(id: string, order: Order, now = Date.now()): void {
  try {
    localStorage.setItem(OPEN_KEY, JSON.stringify({ version: VERSION, savedAt: now, id, order: anonymousOrder(order) }));
  } catch {
    /* Almacenamiento no disponible (modo privado): se omite. */
  }
}

/** Ya se supo de ese envío. Si el guardado es de otra pestaña, se queda. */
export function forgetOpenOrder(id: string): void {
  try {
    if (readOpenOrder()?.id === id) {
      localStorage.removeItem(OPEN_KEY);
    }
  } catch {
    /* Almacenamiento no disponible (modo privado): se omite. */
  }
}

export function writeSavedCart(
  cart: Record<string, number>,
  names: Record<string, string> = {},
  now = Date.now(),
): void {
  try {
    localStorage.setItem(CART_KEY, JSON.stringify({ version: VERSION, savedAt: now, cart, names }));
  } catch {
    /* Almacenamiento no disponible (modo privado): se omite. */
  }
}
