import { computed, Injectable, signal } from '@angular/core';

import {
  Order,
  OrderItem,
  PaymentMethod,
} from '../models/order.model';
import { ShippingQuote } from '../models/shipping.model';
import {
  anonymousOrder,
  CART_KEY,
  forgetOpenOrder,
  forgetOrderDraft,
  OrderDraft,
  readOpenOrder,
  readOrderDraft,
  readSavedCart,
  writeOpenOrder,
  writeOrderDraft,
  writeSavedCart,
} from '../../shared/utils/order-draft';

/** Calle o lugar elegido de las sugerencias (para cotizar el domicilio exacto). */
export interface DeliveryPlace {
  title: string;
  /** Barrio y municipio. Falta en lo guardado por una versión anterior. */
  area?: string;
  city: string;
  lat: number;
  lng: number;
}

export interface DeliveryInfo {
  customerName: string;
  customerPhone: string;
  address: string;
  notes: string;
  deliveryDate: string;
  deliveryTime: string;
  place?: DeliveryPlace | null;
}

/** Cupón de domicilio gratis ya validado con el servidor. */
export interface AppliedCoupon {
  code: string;
}

export interface ConfirmedOrder {
  orderNumber: string;
  total: number;
  deliveryDate: string;
  deliveryTime: string;
  paymentMethod: PaymentMethod;
  /** Para saludar por el nombre en la confirmación. */
  customerName?: string;
  /** Recién pedido, para que revise qué pidió y a dónde. Solo en memoria: no queda en el celular. */
  address?: string;
  items?: OrderItem[];
  /** Se guardó en un envío anterior con otro total que el que se veía al reenviar. */
  totalDiffers?: boolean;
  /** Ya estaba guardado de un envío anterior a los últimos cambios del cliente. */
  keptPrevious?: boolean;
  /** Viene de un envío anterior sin respuesta: el negocio pudo atenderlo mientras tanto. */
  recovered?: boolean;
  /** No se supo la zona: el negocio confirma el valor del domicilio. */
  shippingToConfirm?: boolean;
}

/** ¿El cliente pide lo mismo? Compara solo lo que él elige. */
export function isSameRequest(a: Order, b: Order): boolean {
  const chosen = (o: Order) =>
    JSON.stringify([
      o.customerName.trim(),
      o.customerPhone,
      o.address.trim(),
      (o.notes ?? '').trim(),
      o.deliveryDate,
      o.deliveryTime,
      o.paymentMethod,
      o.items.map((item) => [item.productId, item.productName, item.quantity]),
    ]);
  return chosen(a) === chosen(b) && (!b.couponCode || b.couponCode === a.couponCode);
}

/** Lo que queda del carrito al quitar lo que ya se pidió. */
function withoutOrdered(cart: Record<string, number>, ordered: Record<string, number>): Record<string, number> {
  return Object.fromEntries(
    Object.entries(cart)
      .map(([id, quantity]) => [id, quantity - (ordered[id] ?? 0)] as const)
      .filter(([, quantity]) => quantity > 0),
  );
}

/** ¿Se cobra lo mismo y por los mismos conceptos? */
function chargesTheSame(a: Order, b: Order): boolean {
  return a.subtotal === b.subtotal && a.shippingCost === b.shippingCost && a.total === b.total && a.couponCode === b.couponCode;
}

/**
 * Mantiene el estado del pedido en curso mientras el cliente avanza por
 * los pasos del flujo (catálogo → entrega y pago → confirmación).
 * Es estado de UI, no toca la base de datos. Cada cambio se guarda en la
 * pestaña: si el celular recarga la página, el pedido sigue ahí. Lo elegido
 * del menú, además, sobrevive a cerrarla (ver `SavedCart`).
 */
@Injectable({ providedIn: 'root' })
export class OrderStateService {
  private readonly _items = signal<OrderItem[]>([]);
  private readonly _delivery = signal<DeliveryInfo | null>(null);
  private readonly _deliveryDraft = signal<DeliveryInfo | null>(null);
  private readonly _paymentMethod = signal<PaymentMethod>('nequi');
  private readonly _shippingCost = signal<number>(0);
  private readonly _shippingLabel = signal<string>('Según dirección');
  /** No se supo la zona o el domicilio: el valor lo confirma el negocio. */
  private readonly _shippingUnknown = signal(false);
  private readonly _shippingPoint = signal<{ lat: number; lng: number } | null>(null);
  private readonly _shippingTown = signal('');
  private readonly _shippingAddress = signal<string | null>(null);
  private readonly _confirmedOrder = signal<ConfirmedOrder | null>(null);
  private readonly _coupon = signal<AppliedCoupon | null>(null);
  /** Pedido enviado del que todavía no se sabe si quedó guardado. */
  private attempt: { id: string; order: Order } | null = null;

  /** Selección del catálogo (productId → cantidad); sobrevive al volver atrás. */
  private readonly _cart = signal<Record<string, number>>({});
  /** El cliente quiere sus pasabocas de fiesta fritos. */
  private readonly _fried = signal(false);
  /** Nombre de lo elegido: cuando deja de venderse, el menú ya no lo trae. */
  private names: Record<string, string> = {};
  private readonly _removed = signal<string[]>([]);
  /** Máximo por producto al que se ajustó lo elegido, para avisarlo. */
  private readonly _limitedTo = signal<number | null>(null);

  readonly items = this._items.asReadonly();
  readonly delivery = this._delivery.asReadonly();
  /** Lo último escrito en «Entrega», aunque haya vuelto atrás sin continuar. */
  readonly deliveryDraft = this._deliveryDraft.asReadonly();
  readonly paymentMethod = this._paymentMethod.asReadonly();
  readonly shippingCost = this._shippingCost.asReadonly();
  readonly shippingLabel = this._shippingLabel.asReadonly();
  readonly shippingUnknown = this._shippingUnknown.asReadonly();
  readonly shippingPoint = this._shippingPoint.asReadonly();
  readonly shippingTown = this._shippingTown.asReadonly();
  /** Dirección con la que se calculó el domicilio; `null` mientras se calcula. */
  readonly shippingAddress = this._shippingAddress.asReadonly();
  readonly confirmedOrder = this._confirmedOrder.asReadonly();
  readonly coupon = this._coupon.asReadonly();
  readonly cart = this._cart.asReadonly();
  readonly fried = this._fried.asReadonly();
  /** Productos que se quitaron porque ya no se venden; hay que decírselo al cliente. */
  readonly removed = this._removed.asReadonly();
  readonly limitedTo = this._limitedTo.asReadonly();

  readonly subtotal = computed(() =>
    this._items().reduce((acc, item) => acc + item.subtotal, 0),
  );

  /** Domicilio que regala el cupón (todo el domicilio estimado). */
  readonly shippingDiscount = computed(() => (this._coupon() ? this._shippingCost() : 0));

  /** Domicilio a pagar después del cupón. */
  readonly shippingToPay = computed(() => this._shippingCost() - this.shippingDiscount());

  readonly total = computed(() => this.subtotal() + this.shippingToPay());

  readonly hasItems = computed(() => this._items().length > 0);

  constructor() {
    const saved = readOrderDraft();
    if (saved) {
      this.restore(saved);
    }
    this.followSavedCart(saved?.savedAt ?? 0);
    // Otra pestaña cambió el carrito o ya hizo el pedido.
    globalThis.window?.addEventListener('storage', (event) => {
      if (event.key === CART_KEY) {
        this.followSavedCart(0);
      }
    });
  }

  /**
   * Toma el carrito guardado si es más nuevo que el de esta pestaña. Con la
   * entrega ya empezada no: cambiaría lo que el cliente está confirmando.
   */
  private followSavedCart(since: number): void {
    if (this._items().length > 0 || this.attempt || this.sending) {
      return;
    }
    const latest = readSavedCart();
    if (latest && latest.savedAt > since) {
      this._cart.set(latest.cart);
      this.names = { ...this.names, ...latest.names };
      if (Object.keys(latest.cart).length === 0) {
        this._fried.set(false);
      }
    }
  }

  private restore(saved: OrderDraft): void {
    this._cart.set(saved.cart);
    this._fried.set(saved.fried);
    this._items.set(saved.items);
    this._delivery.set(saved.delivery);
    this._deliveryDraft.set(saved.deliveryDraft);
    this._paymentMethod.set(saved.paymentMethod);
    this._shippingCost.set(saved.shipping.cost);
    this._shippingLabel.set(saved.shipping.label);
    this._shippingUnknown.set(saved.shipping.unknown);
    this._shippingPoint.set(saved.shipping.point);
    this._shippingTown.set(saved.shipping.town);
    this._shippingAddress.set(saved.shipping.address ?? null);
    this._coupon.set(saved.coupon);
    this.attempt = saved.attempt;
    this.names = saved.names ?? {};
    this._removed.set(saved.removed ?? []);
  }

  private save(): void {
    writeOrderDraft({
      cart: this._cart(),
      fried: this._fried(),
      items: this._items(),
      delivery: this._delivery(),
      deliveryDraft: this._deliveryDraft(),
      paymentMethod: this._paymentMethod(),
      shipping: {
        cost: this._shippingCost(),
        label: this._shippingLabel(),
        unknown: this._shippingUnknown(),
        point: this._shippingPoint(),
        town: this._shippingTown(),
        address: this._shippingAddress(),
      },
      coupon: this._coupon(),
      attempt: this.attempt,
      names: this.names,
      removed: this._removed(),
    });
  }

  quantityOf(productId: string): number {
    return this._cart()[productId] ?? 0;
  }

  setQuantity(productId: string, quantity: number, name?: string): void {
    if (name) {
      this.names = { ...this.names, [productId]: name };
    }
    this._cart.update((cart) => {
      const next = { ...cart };
      if (quantity > 0) {
        next[productId] = quantity;
      } else {
        delete next[productId];
      }
      return next;
    });
    this.saveCart();
  }

  /** Cambió lo elegido: queda guardado también para cuando vuelva. */
  private saveCart(): void {
    const cart = this._cart();
    writeSavedCart(cart, Object.fromEntries(Object.entries(this.names).filter(([id]) => cart[id])));
    this.save();
  }

  /** Dejaron de venderse: salen del carrito y queda anotado para avisar. */
  removeUnavailable(productIds: string[]): void {
    const cart = { ...this._cart() };
    for (const id of productIds) {
      delete cart[id];
    }
    this._cart.set(cart);
    this._removed.update((names) => [...names, ...productIds.map((id) => this.names[id] ?? '')]);
    this.saveCart();
  }

  /** Baja a `max` lo que lo pase y queda anotado para avisar. */
  limitQuantities(max: number): void {
    this._cart.update((cart) => Object.fromEntries(Object.entries(cart).map(([id, quantity]) => [id, Math.min(quantity, max)])));
    this._limitedTo.set(max);
    this.saveCart();
  }

  dismissRemoved(): void {
    this._removed.set([]);
    this._limitedTo.set(null);
    this.save();
  }

  /** Para saber si la selección del menú cambió. */
  selectionKey(): string {
    return JSON.stringify([Object.entries(this._cart()).sort(([a], [b]) => a.localeCompare(b)), this._fried()]);
  }

  /** Vacía la selección del catálogo sin tocar datos de entrega. */
  clearSelection(): void {
    this._cart.set({});
    this._fried.set(false);
    this.saveCart();
  }

  setFried(fried: boolean): void {
    this._fried.set(fried);
    this.save();
  }

  setItems(items: OrderItem[]): void {
    this._items.set(items.filter((item) => item.quantity > 0));
    this.save();
  }

  /** Empieza a calcularse: el valor que había ya no sirve para confirmar. */
  startShippingQuote(): void {
    this._shippingAddress.set(null);
    this.save();
  }

  /** `address`: la que se cotizó. Sin ella, es la misma de antes con otra tarifa. */
  setShipping(quote: Pick<ShippingQuote, 'cost' | 'label'> & Partial<ShippingQuote>, address?: string): void {
    this._shippingUnknown.set(quote.zone === 'unknown');
    this._shippingCost.set(Math.max(0, quote.cost));
    this._shippingLabel.set(quote.label);
    this._shippingPoint.set(quote.point ?? null);
    this._shippingTown.set(quote.town ?? '');
    if (address !== undefined) {
      this._shippingAddress.set(address);
    }
    this.save();
  }

  /** No se pudo estimar: se cobra en 0 y el negocio lo confirma por WhatsApp. */
  setShippingUnknown(address?: string): void {
    this.setShipping({ cost: 0, label: 'No se pudo estimar el domicilio', zone: 'unknown' }, address);
  }

  setCoupon(coupon: AppliedCoupon | null): void {
    this._coupon.set(coupon);
    this.save();
  }

  setDelivery(info: DeliveryInfo): void {
    this._delivery.set(info);
    this.save();
  }

  setDeliveryDraft(info: DeliveryInfo): void {
    this._deliveryDraft.set(info);
    this.save();
  }

  setPaymentMethod(method: PaymentMethod): void {
    this._paymentMethod.set(method);
    this.save();
  }

  /**
   * Envío en curso, aunque el cliente haya salido de «Entrega»:
   * nunca hay dos a la vez. Termina con el mensaje de error, si lo hubo.
   */
  sending: Promise<string | null> | null = null;

  /**
   * Prepara el envío. Si el cliente no cambió nada desde un envío sin
   * respuesta, repite aquel tal cual (mismo identificador): el servidor
   * devuelve el que ya guardó.
   *
   * Si cambió algo, `previous` es el envío anterior: antes de mandar este hay
   * que saber si aquel quedó guardado. Lleva el mismo identificador, por si
   * aquel todavía viene en camino. `changed` dice si lo cambió el cliente; si
   * no, solo lo recalculó la tienda (domicilio, precios o cupón) y nunca se
   * manda un total distinto al que está viendo.
   *
   * `remembered`: el anterior salió de otra pestaña. Solo sirve para preguntar
   * por él: con su identificador, dos pedidos distintos se confundirían.
   */
  startAttempt(order: Order): {
    id: string;
    order: Order;
    retry: boolean;
    previous: Order | null;
    changed: boolean;
    remembered?: boolean;
  } {
    const last = this.attempt;
    if (!last) {
      // Cerró la pestaña (o tiene otra) sin saber si aquel envío quedó guardado.
      const open = readOpenOrder();
      if (open) {
        const changed = !isSameRequest(open.order, anonymousOrder(order));
        return { id: open.id, order, retry: false, previous: open.order, changed, remembered: true };
      }
      return { id: crypto.randomUUID(), order, retry: false, previous: null, changed: false };
    }
    const changed = !isSameRequest(last.order, order);
    if (!changed && chargesTheSame(last.order, order)) {
      return { ...last, retry: true, previous: null, changed };
    }
    return { id: last.id, order, retry: false, previous: last.order, changed };
  }

  /** El pedido sale hacia el servidor: desde aquí pudo quedar guardado. */
  markSent(id: string, order: Order): void {
    this.attempt = { id, order };
    writeOpenOrder(id, order);
    this.save();
  }

  /** Hay un envío del que no se sabe si quedó guardado. */
  hasOpenAttempt(): boolean {
    return this.attempt !== null;
  }

  /** El servidor respondió (lo guardó o lo rechazó): el siguiente envío es nuevo. */
  endAttempt(id = this.attempt?.id): void {
    if (id) {
      forgetOpenOrder(id);
    }
    this.attempt = null;
    this.save();
  }

  setConfirmedOrder(order: ConfirmedOrder): void {
    this._confirmedOrder.set(order);
  }

  /**
   * Limpia el pedido en curso (selección, entrega y método de pago) tras
   * crear el pedido, pero conserva `confirmedOrder` para la pantalla de
   * confirmación.
   */
  clearCart(id = this.attempt?.id, ordered = this._cart()): void {
    if (id) {
      forgetOpenOrder(id);
    }
    // Lo que otra pestaña agregó después no era de este pedido: es del siguiente.
    const saved = readSavedCart();
    const rest = withoutOrdered(saved?.cart ?? {}, ordered);
    const names = Object.fromEntries(Object.entries(saved?.names ?? {}).filter(([name]) => rest[name]));
    writeSavedCart(rest, names);
    this._items.set([]);
    this._removed.set([]);
    this._limitedTo.set(null);
    this._cart.set(rest);
    this.names = names;
    this._fried.set(false);
    this._delivery.set(null);
    this._deliveryDraft.set(null);
    this._paymentMethod.set('nequi');
    this._shippingCost.set(0);
    this._shippingUnknown.set(false);
    this._shippingLabel.set('Según dirección');
    this._shippingPoint.set(null);
    this._shippingTown.set('');
    this._shippingAddress.set(null);
    this._coupon.set(null);
    this.attempt = null;
    forgetOrderDraft();
  }

  /** Deja atrás el pedido confirmado. El carrito ya se vació al crearlo: lo que haya es del siguiente. */
  reset(): void {
    this._confirmedOrder.set(null);
  }
}
