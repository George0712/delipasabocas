import { computed, inject, Injectable, OnDestroy, signal } from '@angular/core';
import { Router } from '@angular/router';

import { Order } from '../../core/models/order.model';
import { BusinessSettingsService } from '../../core/services/business-settings.service';
import { CouponProblem } from '../../core/models/coupon.model';
import { isShippingToConfirm } from '../../core/models/shipping.model';
import { CartService } from '../../core/services/cart.service';
import { CatalogService } from '../../core/services/catalog.service';
import { CouponService, couponProblemMessage } from '../../core/services/coupon.service';
import { OrderRejectedError, OrderService, OrderUnconfirmedError, ServerPrices } from '../../core/services/order.service';
import { ConfirmedOrder, DeliveryInfo, isSameRequest, OrderStateService } from '../../core/services/order-state.service';
import { ShippingService } from '../../core/services/shipping.service';
import { isDeliveryDateAllowed } from '../../shared/utils/delivery-dates';
import { isDeliveryTimeAllowed } from '../../shared/utils/delivery-slots';
import { reportError } from '../../shared/utils/error-report';
import { isFryServiceItem } from '../../shared/utils/format';
import { savePendingPayment } from '../../shared/utils/pending-payments';
import { colombianMobile } from '../../shared/utils/phone';

const UNCONFIRMED_MESSAGE =
  'No pudimos confirmar si tu pedido quedó guardado. Revisa tu conexión y toca de nuevo: no se duplica.';
const TOO_SOON_MESSAGE = 'No alcanzamos a preparar tu pedido para ese día. Elige otra fecha de entrega.';
const CLOSED_MESSAGE = 'Ese día no hacemos entregas. Elige otra fecha de entrega.';
const TIME_MESSAGE = 'A esa hora no hacemos entregas. Elige otra hora de entrega.';

/** Si el pedido no salió por el día o la hora, y no por otra causa que el cliente también tiene que leer. */
export function isDateProblem(message: string | null): boolean {
  return message === TOO_SOON_MESSAGE || message === CLOSED_MESSAGE || message === TIME_MESSAGE;
}

/** Los datos de entrega como se envían. */
function normalized(info: DeliveryInfo): DeliveryInfo {
  return {
    ...info,
    customerName: info.customerName.trim(),
    customerPhone: colombianMobile(info.customerPhone) ?? info.customerPhone.trim(),
    address: info.address.trim(),
    notes: info.notes.trim(),
  };
}

/**
 * El envío del pedido desde «Entrega»: uno a la vez, sin duplicarlo si se
 * pierde la respuesta y sin cobrar algo distinto a lo que se vio. Va con la
 * pantalla (no es de toda la app): así se sabe si el cliente salió de ella con
 * el envío en curso.
 */
@Injectable()
export class OrderSubmission implements OnDestroy {
  private readonly orderService = inject(OrderService);
  private readonly settingsService = inject(BusinessSettingsService);
  private readonly coupons = inject(CouponService);
  private readonly catalog = inject(CatalogService);
  private readonly cart = inject(CartService);
  private readonly shipping = inject(ShippingService);
  private readonly router = inject(Router);
  private readonly orderState = inject(OrderStateService);

  /** Enviando; si salió bien, así se queda mientras abre la confirmación. */
  readonly submitting = signal(false);
  readonly error = signal<string | null>(null);
  /** Falta el domicilio de la dirección escrita: el total que se ve no es el que se cobraría. */
  readonly shippingPending = computed(() => {
    const address = this.orderState.deliveryDraft()?.address.trim() ?? '';
    return address.length >= 5 && this.orderState.shippingAddress() !== address;
  });
  /** El cliente salió de esta pantalla con el envío en curso. */
  private left = false;

  /** Al entrar en la pantalla, con el pedido y lo escrito ya puestos. */
  async resume(): Promise<void> {
    if (this.orderState.sending) {
      // Volvió atrás y entró otra vez con el envío en curso: se espera su respuesta.
      await this.waitFor(this.orderState.sending);
    } else if (this.orderState.hasOpenAttempt()) {
      // El celular recargó la página en pleno envío, o volvió después de un fallo.
      this.error.set(UNCONFIRMED_MESSAGE);
    }
  }

  ngOnDestroy(): void {
    this.left = true;
  }

  private async waitFor(sending: Promise<string | null>): Promise<void> {
    this.submitting.set(true);
    const error = await sending;
    this.error.set(error);
    this.submitting.set(error === null);
  }

  /** Tocar «Confirmar» repetiría tal cual un envío sin respuesta: vale aunque ese día ya no se pueda elegir. */
  isResend(): boolean {
    const written = this.writtenDelivery();
    return this.orderState.hasOpenAttempt() && !!written && this.orderState.startAttempt(this.currentOrder(written)).retry;
  }

  async placeOrder(): Promise<void> {
    if (this.submitting() || this.shippingPending()) {
      return;
    }
    const written = this.writtenDelivery();
    if (written) {
      this.orderState.setDelivery(written);
    }
    this.submitting.set(true);
    this.error.set(null);
    const sending = this.send().then(() => this.error());
    this.orderState.sending = sending;
    let saved = false;
    try {
      saved = (await sending) === null;
    } finally {
      this.orderState.sending = null;
      this.submitting.set(saved);
    }
  }

  /** El pedido como está ahora en pantalla. */
  private currentOrder(delivery: DeliveryInfo): Order {
    return {
      customerName: delivery.customerName,
      customerPhone: delivery.customerPhone,
      address: delivery.address,
      notes: delivery.notes,
      deliveryDate: delivery.deliveryDate,
      deliveryTime: delivery.deliveryTime,
      subtotal: this.orderState.subtotal(),
      shippingCost: this.orderState.shippingCost(),
      total: this.orderState.total(),
      status: 'pending_payment',
      items: this.orderState.items(),
      paymentMethod: this.orderState.paymentMethod(),
      shippingLabel: this.orderState.shippingLabel(),
      fried: this.orderState.items().some((item) => isFryServiceItem(item)),
      // Sin domicilio que regalar el cupón no se envía (no gasta un uso).
      couponCode: this.orderState.shippingDiscount() > 0 ? (this.orderState.coupon()?.code ?? null) : null,
      deliveryPoint: this.orderState.shippingPoint(),
    };
  }

  /** Lo escrito en «Entrega», haya continuado o no. */
  private writtenDelivery(): DeliveryInfo | null {
    const now = this.orderState.deliveryDraft();
    return now && normalized(now);
  }

  /** Mientras se enviaba, ¿salió de aquí y cambió algo? */
  private changedSince(sent: Order, selection: string): boolean {
    const now = this.writtenDelivery();
    if (!this.left || !now) {
      return false;
    }
    return selection !== this.orderState.selectionKey() || !isSameRequest(sent, this.currentOrder(now));
  }

  private async send(): Promise<void> {
    const delivery = this.orderState.delivery();
    if (!delivery) {
      this.router.navigate(['/']);
      return;
    }
    let attempt = this.orderState.startAttempt(this.currentOrder(delivery));
    const order = attempt.order;
    // Antes de cualquier espera: desde aquí, lo que toque en el menú es un cambio.
    const selection = this.orderState.selectionKey();

    // Cambió algo desde un envío sin respuesta: primero se pregunta si aquel
    // quedó guardado. Si sí, ese es su pedido; mandar otro lo duplicaría.
    if (attempt.previous) {
      try {
        const saved = await this.orderService.findByRequest(attempt.id);
        const elsewhere = attempt.remembered === true;
        if (saved && !((attempt.changed || elsewhere) && (await this.alreadyHandled(saved)))) {
          const extra = {
            keptPrevious: attempt.changed,
            totalDiffers: !attempt.changed && attempt.previous.total !== order.total,
            recovered: true,
          };
          this.confirm(attempt.id, saved, attempt.previous, extra, elsewhere);
          return;
        }
        if (saved || elsewhere) {
          // Aquel ya se pagó o se canceló, o era de otra pestaña y no se guardó: este es otro pedido.
          this.orderState.endAttempt(attempt.id);
          attempt = this.orderState.startAttempt(order);
        }
      } catch (err) {
        console.error('No se pudo saber si el envío anterior quedó guardado:', err);
        reportError('order', err);
        this.error.set(UNCONFIRMED_MESSAGE);
        return;
      }
    }

    const closed = this.settingsService.closedDates().includes(order.deliveryDate);
    const rules = this.settingsService.rules();
    const tooSoon = !isDeliveryDateAllowed(order.deliveryDate, new Date(), rules.leadDays);
    if (!attempt.retry && (closed || tooSoon || !isDeliveryTimeAllowed(order.deliveryTime, rules))) {
      // Se quedó en esta pantalla hasta después de medianoche, o ese día o esa hora
      // están cerrados: que elija otros. Al reenviar no: el pedido pudo quedar guardado antes.
      this.error.set(closed ? CLOSED_MESSAGE : tooSoon ? TOO_SOON_MESSAGE : TIME_MESSAGE);
      return;
    }

    // El cupón se confirma con el celular justo antes de pedir: así el
    // servidor sabe que este número puede usarlo. Al reenviar no: si el pedido
    // quedó guardado, el cupón ya sale como usado.
    const coupon = this.orderState.shippingDiscount() > 0 ? this.orderState.coupon() : null;
    if (coupon && !attempt.retry) {
      try {
        const check = await this.coupons.check(coupon.code, this.orderState.subtotal(), delivery.customerPhone);
        if (!check.valid) {
          this.orderState.setCoupon(null);
          this.error.set(
            `${couponProblemMessage(check.reason, check.minSubtotal)} Quitamos el cupón: revisa el total y vuelve a intentarlo.`,
          );
          return;
        }
      } catch (err) {
        console.warn('No se pudo confirmar el cupón', err);
        reportError('coupon', err);
        this.error.set('No pudimos confirmar tu cupón y no se registró nada. Revisa tu conexión e inténtalo de nuevo.');
        return;
      }
    }

    try {
      // El servidor crea el pedido de forma atómica y devuelve el número
      // real (el mismo que queda guardado). No se generan números locales.
      this.orderState.markSent(attempt.id, order);
      const orderNumber = await this.orderService.createOrder(order, attempt.id);
      const keptPrevious = this.changedSince(order, selection);
      this.confirm(attempt.id, orderNumber, order, {
        keptPrevious,
        totalDiffers: !keptPrevious && order.total !== this.orderState.total(),
        recovered: attempt.retry,
      });
    } catch (err) {
      console.error('No se pudo registrar el pedido:', err);
      if (err instanceof OrderUnconfirmedError) {
        reportError('order', err);
        this.error.set(UNCONFIRMED_MESSAGE);
        return;
      }
      this.orderState.endAttempt();
      if (err instanceof OrderRejectedError && err.reason === 'delivery_date_too_soon') {
        // Pudo cambiar la anticipación mientras compraba: el calendario ya muestra la nueva.
        await this.settingsService.refresh().catch(() => undefined);
        this.error.set(TOO_SOON_MESSAGE);
      } else if (err instanceof OrderRejectedError && err.reason === 'delivery_time_closed') {
        await this.settingsService.refresh().catch(() => undefined);
        this.error.set(TIME_MESSAGE);
      } else if (err instanceof OrderRejectedError && err.reason === 'quantity_over_max') {
        // Qué se ajustó lo dice el aviso de arriba.
        this.error.set(
          (await this.refreshCart())
            ? 'Tu pedido cambió. Revisa el total y confírmalo de nuevo.'
            : `Se pueden pedir hasta ${err.detail} de cada producto. Revisa tu conexión y toca de nuevo para ajustar tu pedido.`,
        );
      } else if (err instanceof OrderRejectedError && err.reason === 'delivery_date_closed') {
        // Cerraron el día mientras compraba: el calendario lo muestra cerrado aunque
        // no se puedan volver a leer los ajustes, y conserva lo demás.
        this.settingsService.closedDates.update((days) => [...days, order.deliveryDate]);
        void this.settingsService.refresh().catch(() => undefined);
        this.error.set(CLOSED_MESSAGE);
      } else if (err instanceof OrderRejectedError && err.reason === 'coupon_invalid') {
        // El cupón dejó de servir (se agotó o venció): se quita y el total se actualiza.
        this.orderState.setCoupon(null);
        this.error.set(
          `${couponProblemMessage(err.detail as CouponProblem, null)} Quitamos el cupón: revisa el total y vuelve a intentarlo.`,
        );
      } else if (err instanceof OrderRejectedError && err.reason === 'price_changed') {
        await this.applyServerPrices(err.serverPrices());
      } else if (err instanceof OrderRejectedError && err.reason === 'product_unavailable') {
        const updated = await this.refreshCart();
        // Cuál se quitó lo dice el aviso de arriba.
        this.error.set(
          !updated
            ? `“${err.detail ?? 'Un producto'}” ya no está disponible. Revisa tu conexión y toca de nuevo para quitarlo de tu pedido.`
            : this.orderState.hasItems()
              ? 'Tu pedido cambió. Revisa el total y confírmalo de nuevo.'
              : 'Era lo único de tu pedido y no se registró nada: elige otro del menú.',
        );
      } else if (err instanceof OrderRejectedError && err.reason === 'too_many_pending') {
        this.error.set(
          'Ya tienes pedidos pendientes de pago con este celular. Envía el comprobante de esos o escríbenos por WhatsApp.',
        );
      } else if (err instanceof OrderRejectedError && err.reason === 'rate_limited') {
        reportError('order', err);
        this.error.set('Recibimos varios pedidos seguidos desde tu conexión. Espera un rato o escríbenos por WhatsApp.');
      } else if (err instanceof OrderRejectedError && err.reason === 'invalid_order') {
        reportError('order', err);
        this.error.set('Revisa los datos de tu pedido e inténtalo de nuevo.');
      } else {
        reportError('order', err);
        this.error.set(
          'No pudimos registrar tu pedido. Inténtalo de nuevo o escríbenos por WhatsApp.',
        );
      }
    }
  }

  /** ¿El negocio ya lo atendió o lo canceló? Si no se sabe, no: mandar otro lo duplicaría. */
  private async alreadyHandled(orderNumber: string): Promise<boolean> {
    try {
      const status = (await this.orderService.getStatusByNumber(orderNumber))?.status;
      return !!status && status !== 'pending_payment';
    } catch {
      return false;
    }
  }

  /** El pedido quedó guardado: se muestra y el siguiente empieza en blanco. */
  private confirm(
    attemptId: string,
    orderNumber: string,
    order: Order,
    extra: Pick<ConfirmedOrder, 'totalDiffers' | 'keptPrevious' | 'recovered'>,
    elsewhere = false,
  ): void {
    const confirmed = {
      orderNumber,
      total: order.total,
      deliveryDate: order.deliveryDate,
      deliveryTime: order.deliveryTime,
      paymentMethod: order.paymentMethod ?? this.orderState.paymentMethod(),
      shippingToConfirm: isShippingToConfirm(order.shippingLabel),
      keptPrevious: extra.keptPrevious,
    };
    savePendingPayment(confirmed);
    this.orderState.setConfirmedOrder({
      ...confirmed,
      customerName: order.customerName,
      address: order.address,
      items: order.items,
      ...extra,
    });
    // Si se envió desde otra pestaña, lo de esta que no iba en él sigue en el carrito.
    const ordered = Object.fromEntries(order.items.map((item) => [item.productId ?? '', item.quantity]));
    this.orderState.clearCart(attemptId, elsewhere ? ordered : undefined);
    this.router.navigate(['/confirmacion']);
  }

  /** Vuelve a armar el pedido con los precios y ajustes actuales del negocio. */
  private async refreshCart(): Promise<boolean> {
    const [, settings] = await Promise.all([
      this.catalog.reload(),
      this.settingsService.refresh().catch(() => null),
    ]);
    // Sin señal el catálogo llega vacío: no se borra el pedido por eso.
    if (this.catalog.isIncomplete() || this.catalog.products().length === 0 || !settings) {
      return false;
    }
    this.cart.commit();
    return true;
  }

  /**
   * El servidor cobra con sus precios: se muestran los mismos antes de que
   * el cliente confirme otra vez (nunca se cobra algo distinto a lo que vio).
   * El domicilio se vuelve a cotizar aquí con las tarifas nuevas: el servidor
   * no sabe el municipio y su respuesta es siempre la tarifa de Malambo.
   */
  private async applyServerPrices(prices: ServerPrices | null): Promise<void> {
    if (!(await this.refreshCart())) {
      this.error.set('Los precios cambiaron y no pudimos cargar los nuevos. Revisa tu conexión y toca de nuevo.');
      return;
    }
    const quote = this.shipping.requote(
      this.orderState.shippingPoint(),
      this.orderState.shippingTown(),
      this.orderState.shippingAddress() ?? '',
    );
    this.orderState.setShipping(quote);
    const stillDiffers = !!prices && prices.subtotal !== this.orderState.subtotal();
    this.error.set(
      stillDiffers
        ? 'Los precios cambiaron y no pudimos actualizarlos aquí. Escríbenos por WhatsApp para confirmar tu pedido.'
        : 'Actualizamos el valor de tu pedido. Revisa el total y confírmalo de nuevo.',
    );
  }
}
