import { computed, Injectable, signal } from '@angular/core';

import {
  Order,
  OrderItem,
  PaymentMethod,
} from '../models/order.model';

/** Calle o lugar elegido de las sugerencias (para cotizar el domicilio exacto). */
export interface DeliveryPlace {
  title: string;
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
  /** Se guardó en un envío anterior con otro total que el que se veía al reenviar. */
  totalDiffers?: boolean;
}

/** ¿El cliente pide lo mismo? Compara solo lo que él elige. */
function isSameRequest(a: Order, b: Order): boolean {
  const chosen = (o: Order) =>
    JSON.stringify([
      o.customerName,
      o.customerPhone,
      o.address,
      o.notes ?? '',
      o.deliveryDate,
      o.deliveryTime,
      o.paymentMethod,
      o.items.map((item) => [item.productId, item.productName, item.quantity]),
    ]);
  return chosen(a) === chosen(b) && (!b.couponCode || b.couponCode === a.couponCode);
}

/**
 * Mantiene el estado del pedido en curso mientras el cliente avanza por
 * los pasos del flujo (catálogo → entrega → pago → confirmación).
 * Es estado de UI, no toca la base de datos.
 */
@Injectable({ providedIn: 'root' })
export class OrderStateService {
  private readonly _items = signal<OrderItem[]>([]);
  private readonly _delivery = signal<DeliveryInfo | null>(null);
  private readonly _paymentMethod = signal<PaymentMethod>('nequi');
  private readonly _shippingCost = signal<number>(0);
  private readonly _shippingLabel = signal<string>('Según dirección');
  /** No se pudo estimar el domicilio: el valor lo confirma el negocio. */
  private readonly _shippingUnknown = signal(false);
  private readonly _shippingPoint = signal<{ lat: number; lng: number } | null>(null);
  private readonly _confirmedOrder = signal<ConfirmedOrder | null>(null);
  private readonly _coupon = signal<AppliedCoupon | null>(null);
  /** Pedido enviado del que todavía no se sabe si quedó guardado. */
  private attempt: { id: string; order: Order } | null = null;

  /** Selección del catálogo (productId → cantidad); sobrevive al volver atrás. */
  private readonly _cart = signal<Record<string, number>>({});
  /** El cliente quiere sus pasabocas de fiesta fritos. */
  private readonly _fried = signal(false);

  readonly items = this._items.asReadonly();
  readonly delivery = this._delivery.asReadonly();
  readonly paymentMethod = this._paymentMethod.asReadonly();
  readonly shippingCost = this._shippingCost.asReadonly();
  readonly shippingLabel = this._shippingLabel.asReadonly();
  readonly shippingUnknown = this._shippingUnknown.asReadonly();
  readonly shippingPoint = this._shippingPoint.asReadonly();
  readonly confirmedOrder = this._confirmedOrder.asReadonly();
  readonly coupon = this._coupon.asReadonly();
  readonly cart = this._cart.asReadonly();
  readonly fried = this._fried.asReadonly();

  readonly subtotal = computed(() =>
    this._items().reduce((acc, item) => acc + item.subtotal, 0),
  );

  /** Domicilio que regala el cupón (todo el domicilio estimado). */
  readonly shippingDiscount = computed(() => (this._coupon() ? this._shippingCost() : 0));

  /** Domicilio a pagar después del cupón. */
  readonly shippingToPay = computed(() => this._shippingCost() - this.shippingDiscount());

  readonly total = computed(() => this.subtotal() + this.shippingToPay());

  readonly hasItems = computed(() => this._items().length > 0);

  quantityOf(productId: string): number {
    return this._cart()[productId] ?? 0;
  }

  setQuantity(productId: string, quantity: number): void {
    this._cart.update((cart) => {
      const next = { ...cart };
      if (quantity > 0) {
        next[productId] = quantity;
      } else {
        delete next[productId];
      }
      return next;
    });
  }

  /** Vacía la selección del catálogo sin tocar datos de entrega. */
  clearSelection(): void {
    this._cart.set({});
    this._fried.set(false);
  }

  setFried(fried: boolean): void {
    this._fried.set(fried);
  }

  setItems(items: OrderItem[]): void {
    this._items.set(items.filter((item) => item.quantity > 0));
  }

  setShipping(cost: number, label: string, point: { lat: number; lng: number } | null = null): void {
    this._shippingUnknown.set(false);
    this._shippingCost.set(Math.max(0, cost));
    this._shippingLabel.set(label);
    this._shippingPoint.set(point);
  }

  /** No se pudo estimar: se cobra en 0 y el negocio lo confirma por WhatsApp. */
  setShippingUnknown(): void {
    this.setShipping(0, 'No se pudo estimar el domicilio');
    this._shippingUnknown.set(true);
  }

  /** El servidor recalculó el domicilio: se muestra su valor con la misma zona. */
  setShippingCost(cost: number): void {
    this._shippingUnknown.set(false);
    this._shippingCost.set(Math.max(0, cost));
  }

  setCoupon(coupon: AppliedCoupon | null): void {
    this._coupon.set(coupon);
  }

  setDelivery(info: DeliveryInfo): void {
    this._delivery.set(info);
  }

  setPaymentMethod(method: PaymentMethod): void {
    this._paymentMethod.set(method);
  }

  /**
   * Prepara el envío. Si el cliente no cambió nada desde un envío sin
   * respuesta, repite aquel tal cual (mismo identificador): el servidor
   * devuelve el que ya guardó. Lo que recalcula la tienda (domicilio, precios,
   * cupón que ahora sale usado) no cuenta como cambio.
   */
  startAttempt(order: Order): { id: string; order: Order; retry: boolean } {
    const last = this.attempt;
    if (last && isSameRequest(last.order, order)) {
      return { ...last, retry: true };
    }
    this.attempt = { id: crypto.randomUUID(), order };
    return { ...this.attempt, retry: false };
  }

  /** Hay un envío del que no se sabe si quedó guardado. */
  hasOpenAttempt(): boolean {
    return this.attempt !== null;
  }

  /** El servidor respondió (lo guardó o lo rechazó): el siguiente envío es nuevo. */
  endAttempt(): void {
    this.attempt = null;
  }

  setConfirmedOrder(order: ConfirmedOrder): void {
    this._confirmedOrder.set(order);
  }

  /**
   * Limpia el pedido en curso (selección, entrega y método de pago) tras
   * crear el pedido, pero conserva `confirmedOrder` para la pantalla de
   * confirmación.
   */
  clearCart(): void {
    this._items.set([]);
    this._cart.set({});
    this._fried.set(false);
    this._delivery.set(null);
    this._paymentMethod.set('nequi');
    this._shippingCost.set(0);
    this._shippingUnknown.set(false);
    this._shippingLabel.set('Según dirección');
    this._coupon.set(null);
    this.attempt = null;
  }

  reset(): void {
    this.clearCart();
    this._confirmedOrder.set(null);
  }
}
