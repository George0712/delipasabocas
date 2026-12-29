import {
  ChangeDetectionStrategy,
  Component,
  inject,
  OnDestroy,
  OnInit,
  signal,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';

import { Order, PaymentMethod } from '../../core/models/order.model';
import { BusinessSettingsService } from '../../core/services/business-settings.service';
import { CouponProblem } from '../../core/models/coupon.model';
import { isShippingToConfirm } from '../../core/models/shipping.model';
import { CartService } from '../../core/services/cart.service';
import { CatalogService } from '../../core/services/catalog.service';
import { CouponService, couponProblemMessage } from '../../core/services/coupon.service';
import { OrderRejectedError, OrderService, OrderUnconfirmedError, ServerPrices } from '../../core/services/order.service';
import { ConfirmedOrder, DeliveryInfo, isSameRequest, OrderStateService } from '../../core/services/order-state.service';
import { ShippingService } from '../../core/services/shipping.service';
import { CopPipe } from '../../shared/pipes/cop.pipe';
import { CartNotice } from '../../shared/components/cart-notice/cart-notice';
import { FlowHeader } from '../../shared/components/flow-header/flow-header';
import { WhatsappButton } from '../../shared/components/whatsapp-button/whatsapp-button';
import { isDeliveryDateAllowed } from '../../shared/utils/delivery-dates';
import { isFryServiceItem } from '../../shared/utils/format';
import { savePendingPayment } from '../../shared/utils/pending-payments';
import { colombianMobile } from '../../shared/utils/phone';
import { whatsappPaymentSupportMessage } from '../../shared/utils/whatsapp-messages';

const UNCONFIRMED_MESSAGE =
  'No pudimos confirmar si tu pedido quedó guardado. Revisa tu conexión y toca de nuevo: no se duplica.';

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

@Component({
  selector: 'app-payment',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CartNotice, CopPipe, FlowHeader, RouterLink, WhatsappButton],
  template: `
    <div class="app-shell app-page">
    <app-flow-header title="Pago" [step]="3" />

    <main class="app-container px-4 pb-56 pt-4">
      <app-cart-notice class="block" />
      <h2 class="app-heading mb-1 text-lg">¿Cómo vas a pagar?</h2>
      <p class="app-subheading mb-3">Confirma tu pedido y enseguida te damos los datos para pagar.</p>

      <div class="grid grid-cols-2 gap-3" role="group" aria-label="Medio de pago">
        @for (method of methods; track method.id) {
          <button type="button" [disabled]="submitting()" (click)="selectMethod(method.id)" class="app-chip" [class.app-chip-active]="selected() === method.id" [attr.aria-pressed]="selected() === method.id">
            {{ method.label }}
          </button>
        }
      </div>

      <ol class="app-pay-steps mt-6">
        <li><span>Toca <b class="app-text">Confirmar pedido</b> y queda guardado con su número.</span></li>
        <li><span>Paga <b class="app-text">{{ orderState.total() | cop }}</b> por {{ selected() === 'nequi' ? 'Nequi' : 'Bancolombia' }} con los datos que te mostramos.</span></li>
        <li><span>Envíanos el comprobante por WhatsApp y empezamos a prepararlo.</span></li>
      </ol>
    </main>

    <footer class="app-footer-bar">
      <div class="app-container flex flex-col gap-2">
      <dl class="app-pay-breakdown app-text-muted">
        <div><dt>Tu pedido</dt><dd>{{ orderState.subtotal() | cop }}</dd></div>
        <div>
          <dt>Domicilio</dt>
          <dd>
            @if (orderState.shippingUnknown()) {
              {{ orderState.shippingCost() > 0 ? (orderState.shippingCost() | cop) + ' · por confirmar' : 'Por confirmar' }}
            } @else {
              {{ orderState.shippingCost() > 0 ? (orderState.shippingCost() | cop) : 'Gratis' }}
            }
          </dd>
        </div>
        @if (orderState.coupon(); as coupon) {
          @if (orderState.shippingDiscount() > 0) {
            <div style="color: #166534">
              <dt>Domicilio gratis · {{ coupon.code }}</dt>
              <dd>−{{ orderState.shippingDiscount() | cop }}</dd>
            </div>
          }
        }
      </dl>
      <div class="app-text flex justify-between text-base font-bold">
        <span>Total</span>
        <span class="tabular-nums">{{ orderState.total() | cop }}</span>
      </div>
      @if (orderState.hasItems()) {
        <button type="button" [disabled]="submitting()" (click)="placeOrder()" class="app-btn-primary w-full">
          {{ submitting() ? 'Enviando...' : 'Confirmar pedido' }}
        </button>
      } @else {
        <a routerLink="/" class="app-btn-primary w-full">Volver al menú</a>
      }
      @if (error()) {
        <p class="text-center text-xs text-red-600" role="alert">{{ error() }}</p>
      }
      <app-whatsapp-button class="-mb-2 self-center" variant="link" label="¿Dudas? Escríbenos" [message]="supportMessage()" />
      </div>
    </footer>
    </div>
  `,
  styles: `
    .app-pay-steps {
      display: grid;
      gap: 0.6rem;
      counter-reset: paso;
      font-size: 0.85rem;
    }
    .app-pay-steps li {
      display: flex;
      align-items: baseline;
      gap: 0.6rem;
      counter-increment: paso;
    }
    .app-pay-steps li::before {
      content: counter(paso);
      display: inline-grid;
      flex-shrink: 0;
      place-items: center;
      height: 1.35rem;
      width: 1.35rem;
      border-radius: 9999px;
      background: color-mix(in srgb, var(--app-primary) 12%, transparent);
      font-size: 0.72rem;
      font-weight: 700;
      color: var(--app-primary);
    }
    .app-pay-breakdown {
      display: grid;
      gap: 0.2rem;
      font-size: 0.8rem;
    }
    .app-pay-breakdown div {
      display: flex;
      justify-content: space-between;
    }
    .app-pay-breakdown dd {
      font-variant-numeric: tabular-nums;
    }
  `,
})

export class Payment implements OnInit, OnDestroy {
  private readonly orderService = inject(OrderService);
  private readonly settingsService = inject(BusinessSettingsService);
  private readonly coupons = inject(CouponService);
  private readonly catalog = inject(CatalogService);
  private readonly cart = inject(CartService);
  private readonly shipping = inject(ShippingService);
  private readonly router = inject(Router);
  protected readonly orderState = inject(OrderStateService);

  readonly methods: { id: PaymentMethod; label: string }[] = [
    { id: 'nequi', label: 'Nequi' },
    { id: 'bancolombia', label: 'Bancolombia' },
  ];

  readonly selected = this.orderState.paymentMethod;
  readonly submitting = signal(false);
  readonly error = signal<string | null>(null);
  /** El cliente salió de esta pantalla con el envío en curso. */
  private left = false;

  ngOnInit(): void {
    if (!this.orderState.hasItems() || !this.orderState.delivery()) {
      this.router.navigate(['/']);
      return;
    }
    if (!this.orderState.sending && this.deliveryChanged()) {
      // Cambió la entrega y llegó aquí con «Adelante», sin continuar: el
      // domicilio ya es de la dirección nueva y el pedido saldría con la vieja.
      this.goToDelivery();
      return;
    }
    if (this.orderState.sending) {
      // Volvió atrás y entró otra vez con el envío en curso: se espera su respuesta.
      void this.waitFor(this.orderState.sending);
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
    this.error.set(await sending);
    this.submitting.set(false);
  }

  selectMethod(method: PaymentMethod): void {
    this.orderState.setPaymentMethod(method);
  }

  supportMessage(): string {
    const delivery = this.orderState.delivery();
    return whatsappPaymentSupportMessage(
      delivery?.customerName,
      this.orderState.total(),
    );
  }

  async placeOrder(): Promise<void> {
    if (this.submitting()) {
      return;
    }
    if (this.deliveryChanged()) {
      // Entró aquí con un envío en curso y la entrega a medio cambiar.
      this.goToDelivery();
      return;
    }
    this.submitting.set(true);
    this.error.set(null);
    const sending = this.send().then(() => this.error());
    this.orderState.sending = sending;
    try {
      await sending;
    } finally {
      this.orderState.sending = null;
      this.submitting.set(false);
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
      paymentMethod: this.selected(),
      shippingLabel: this.orderState.shippingLabel(),
      fried: this.orderState.items().some((item) => isFryServiceItem(item)),
      // Sin domicilio que regalar el cupón no se envía (no gasta un uso).
      couponCode: this.orderState.shippingDiscount() > 0 ? (this.orderState.coupon()?.code ?? null) : null,
      deliveryPoint: this.orderState.shippingPoint(),
    };
  }

  /** Ocupa el lugar de esta pantalla: si no, la flecha de «Entrega» volvería aquí sin fin. */
  private goToDelivery(): void {
    void this.router.navigate(['/entrega'], { replaceUrl: true });
  }

  /** Lo escrito en «Entrega», haya continuado o no. */
  private writtenDelivery(): DeliveryInfo | null {
    const now = this.orderState.deliveryDraft();
    return now && normalized(now);
  }

  private deliveryChanged(): boolean {
    const written = this.writtenDelivery();
    const current = this.orderState.delivery();
    return (
      !!written && !!current && !isSameRequest(this.currentOrder(written), this.currentOrder(normalized(current)))
    );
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
        this.error.set(UNCONFIRMED_MESSAGE);
        return;
      }
    }

    const closed = this.settingsService.closedDates().includes(order.deliveryDate);
    if (!attempt.retry && (closed || !isDeliveryDateAllowed(order.deliveryDate))) {
      // Se quedó en esta pantalla hasta después de medianoche, o ese día está
      // cerrado: que elija otro. Al reenviar no: el pedido pudo quedar guardado antes.
      this.goToDelivery();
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
        this.error.set(UNCONFIRMED_MESSAGE);
        return;
      }
      this.orderState.endAttempt();
      if (err instanceof OrderRejectedError && err.reason === 'delivery_date_too_soon') {
        if (this.left) {
          this.error.set('No alcanzamos a preparar tu pedido para ese día. Elige otra fecha de entrega.');
        } else {
          this.goToDelivery();
        }
      } else if (err instanceof OrderRejectedError && err.reason === 'delivery_date_closed') {
        // Cerraron el día mientras compraba: «Entrega» lo muestra cerrado aunque
        // no se puedan volver a leer los ajustes, y conserva lo demás.
        this.settingsService.closedDates.update((days) => [...days, order.deliveryDate]);
        void this.settingsService.refresh().catch(() => undefined);
        if (this.left) {
          this.error.set('Ese día no hacemos entregas. Elige otra fecha de entrega.');
        } else {
          this.goToDelivery();
        }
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
        this.error.set('Recibimos varios pedidos seguidos desde tu conexión. Espera un rato o escríbenos por WhatsApp.');
      } else if (err instanceof OrderRejectedError && err.reason === 'invalid_order') {
        this.error.set('Revisa los datos de tu pedido e inténtalo de nuevo.');
      } else {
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
      paymentMethod: order.paymentMethod ?? this.selected(),
      shippingToConfirm: isShippingToConfirm(order.shippingLabel),
      keptPrevious: extra.keptPrevious,
    };
    savePendingPayment(confirmed);
    this.orderState.setConfirmedOrder({ ...confirmed, customerName: order.customerName, ...extra });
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
    const quote = this.shipping.requote(this.orderState.shippingPoint(), this.orderState.shippingTown());
    this.orderState.setShipping(quote);
    const stillDiffers = !!prices && prices.subtotal !== this.orderState.subtotal();
    this.error.set(
      stillDiffers
        ? 'Los precios cambiaron y no pudimos actualizarlos aquí. Escríbenos por WhatsApp para confirmar tu pedido.'
        : 'Actualizamos el valor de tu pedido. Revisa el total y confírmalo de nuevo.',
    );
  }
}
