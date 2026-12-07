import {
  ChangeDetectionStrategy,
  Component,
  inject,
  OnInit,
  signal,
} from '@angular/core';
import { Router } from '@angular/router';

import { environment } from '../../../environments/environment';
import { BusinessSettings } from '../../core/models/business-settings.model';
import { Order, PaymentMethod } from '../../core/models/order.model';
import { BusinessSettingsService } from '../../core/services/business-settings.service';
import { CouponProblem } from '../../core/models/coupon.model';
import { CartService } from '../../core/services/cart.service';
import { CatalogService } from '../../core/services/catalog.service';
import { CouponService, couponProblemMessage } from '../../core/services/coupon.service';
import { OrderRejectedError, OrderService, ServerPrices } from '../../core/services/order.service';
import { OrderStateService } from '../../core/services/order-state.service';
import { CopPipe } from '../../shared/pipes/cop.pipe';
import { FlowHeader } from '../../shared/components/flow-header/flow-header';
import { QrImage } from '../../shared/components/qr-image/qr-image';
import { WhatsappButton } from '../../shared/components/whatsapp-button/whatsapp-button';
import { isDeliveryDateAllowed } from '../../shared/utils/delivery-dates';
import { isFryServiceItem } from '../../shared/utils/format';
import {
  whatsappPaymentReceiptMessage,
  whatsappPaymentSupportMessage,
} from '../../shared/utils/whatsapp-messages';

@Component({
  selector: 'app-payment',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CopPipe, FlowHeader, QrImage, WhatsappButton],
  template: `
    <div class="app-shell app-page">
    <app-flow-header title="Pago" [step]="3" />

    <main class="app-container px-4 pb-48 pt-4">
      <h2 class="app-heading mb-1 text-lg">Realiza tu pago</h2>
      <p class="app-subheading mb-3">Realiza el pago por Nequi o Transferencia Bancolombia</p>

      <div class="grid grid-cols-2 gap-3">
        @for (method of methods; track method.id) {
          <button type="button" (click)="selectMethod(method.id)" class="app-chip" [class.app-chip-active]="selected() === method.id">
            {{ method.label }}
          </button>
        }
      </div>

      <div class="app-card mt-5 p-4">
        @if (selected() === 'nequi') {
          <p class="app-text text-sm font-semibold">Nequi</p>
          <app-qr-image class="my-4 block" [src]="nequiQrImage" alt="Código QR de Nequi para pagar" />
          <p class="app-text-secondary text-center text-sm">
            o al número <span class="app-text font-semibold">{{ business().nequi }}</span>
          </p>
        } @else {
          <p class="app-text text-sm font-semibold">Bancolombia</p>
          <p class="app-text-secondary mt-3 text-sm">Ahorros</p>
          <p class="app-text text-lg font-bold">{{ business().bancolombiaAccount }}</p>
          <p class="app-text-secondary mt-1 text-sm">Titular: {{ business().bancolombiaHolder }}</p>
        }
      </div>

      <div class="app-alert-success mt-6">
        <p class="app-text text-sm font-medium">¿Ya pagaste?</p>
        <p class="app-text-muted mb-3 mt-0.5 text-xs">
          Envíanos el comprobante por WhatsApp para verificar tu pago más rápido.
          También podrás hacerlo al confirmar el pedido.
        </p>
        <app-whatsapp-button label="Enviar comprobante por WhatsApp" variant="soft" [fullWidth]="true" [message]="receiptMessage()" />
      </div>
    </main>

    <footer class="app-footer-bar">
      <div class="app-container relative flex flex-col gap-3">
      <app-whatsapp-button class="absolute bottom-full right-0 mb-7" variant="icon" [message]="supportMessage()" />
      @if (orderState.coupon(); as coupon) {
        @if (orderState.shippingDiscount() > 0) {
          <div class="flex justify-between text-sm" style="color: #166534">
            <span>Domicilio gratis · {{ coupon.code }}</span>
            <span class="tabular-nums">−{{ orderState.shippingDiscount() | cop }}</span>
          </div>
        }
      }
      <div class="app-text flex justify-between text-base font-bold">
        <span>Total</span>
        <span>{{ orderState.total() | cop }}</span>
      </div>
      <button type="button" [disabled]="submitting()" (click)="placeOrder()" class="app-btn-primary w-full">
        {{ submitting() ? 'Enviando...' : 'Realizar pedido' }}
      </button>
      @if (error()) {
        <p class="text-center text-xs text-red-600">{{ error() }}</p>
      }
      </div>
    </footer>
    </div>
  `,})
export class Payment implements OnInit {
  private readonly orderService = inject(OrderService);
  private readonly settingsService = inject(BusinessSettingsService);
  private readonly coupons = inject(CouponService);
  private readonly catalog = inject(CatalogService);
  private readonly cart = inject(CartService);
  private readonly router = inject(Router);
  protected readonly orderState = inject(OrderStateService);

  readonly nequiQrImage = environment.business.nequiQrImage;
  readonly business = signal<BusinessSettings>({
    nequi: environment.business.nequi,
    bancolombiaAccount: environment.business.bancolombiaAccount,
    bancolombiaHolder: environment.business.bancolombiaHolder,
    whatsappNumber: environment.whatsappNumber,
    shipping: environment.business.shipping,
    frying: environment.business.frying,
  });
  readonly methods: { id: PaymentMethod; label: string }[] = [
    { id: 'nequi', label: 'Nequi' },
    { id: 'bancolombia', label: 'Bancolombia' },
  ];

  readonly selected = signal<PaymentMethod>('nequi');
  readonly submitting = signal(false);
  readonly error = signal<string | null>(null);

  ngOnInit(): void {
    if (!this.orderState.hasItems() || !this.orderState.delivery()) {
      this.router.navigate(['/']);
      return;
    }

    void this.settingsService.get().then((settings) => this.business.set(settings));
  }

  selectMethod(method: PaymentMethod): void {
    this.selected.set(method);
    this.orderState.setPaymentMethod(method);
  }

  receiptMessage(): string {
    const delivery = this.orderState.delivery();
    const name = delivery?.customerName ?? '';
    return whatsappPaymentReceiptMessage(name, this.orderState.total());
  }

  supportMessage(): string {
    const delivery = this.orderState.delivery();
    return whatsappPaymentSupportMessage(
      delivery?.customerName,
      this.orderState.total(),
    );
  }

  async placeOrder(): Promise<void> {
    const delivery = this.orderState.delivery();
    if (!delivery) {
      this.router.navigate(['/']);
      return;
    }
    if (!isDeliveryDateAllowed(delivery.deliveryDate)) {
      // Se quedó en esta pantalla hasta después de medianoche: que elija otro día.
      this.router.navigate(['/entrega']);
      return;
    }

    this.submitting.set(true);
    this.error.set(null);

    // El cupón se confirma con el celular justo antes de pedir: así el
    // servidor sabe que este número puede usarlo.
    const coupon = this.orderState.shippingDiscount() > 0 ? this.orderState.coupon() : null;
    if (coupon) {
      try {
        const check = await this.coupons.check(coupon.code, this.orderState.subtotal(), delivery.customerPhone);
        if (!check.valid) {
          this.orderState.setCoupon(null);
          this.error.set(
            `${couponProblemMessage(check.reason, check.minSubtotal)} Quitamos el cupón: revisa el total y vuelve a intentarlo.`,
          );
          this.submitting.set(false);
          return;
        }
      } catch (err) {
        // Sin conexión: el pedido de abajo fallará con su propio mensaje.
        console.warn('No se pudo confirmar el cupón', err);
      }
    }

    const order: Order = {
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

    try {
      // El servidor crea el pedido de forma atómica y devuelve el número
      // real (el mismo que queda guardado). No se generan números locales.
      const orderNumber = await this.orderService.createOrder(order);
      this.orderState.setConfirmedOrder({
        orderNumber,
        total: order.total,
        deliveryDate: order.deliveryDate,
        deliveryTime: order.deliveryTime,
      });
      // Limpiar el pedido en curso para que el siguiente empiece en blanco.
      this.orderState.clearCart();
      this.router.navigate(['/confirmacion']);
    } catch (err) {
      console.error('No se pudo registrar el pedido:', err);
      if (err instanceof OrderRejectedError && err.reason === 'delivery_date_too_soon') {
        this.router.navigate(['/entrega']);
      } else if (err instanceof OrderRejectedError && err.reason === 'coupon_invalid') {
        // El cupón dejó de servir (se agotó o venció): se quita y el total se actualiza.
        this.orderState.setCoupon(null);
        this.error.set(
          `${couponProblemMessage(err.detail as CouponProblem, null)} Quitamos el cupón: revisa el total y vuelve a intentarlo.`,
        );
      } else if (err instanceof OrderRejectedError && err.reason === 'price_changed') {
        await this.applyServerPrices(err.serverPrices());
      } else if (err instanceof OrderRejectedError && err.reason === 'product_unavailable') {
        await this.refreshCart();
        if (!this.orderState.hasItems()) {
          this.router.navigate(['/']);
          return;
        }
        this.error.set(
          `“${err.detail ?? 'Un producto'}” ya no está disponible y lo quitamos de tu pedido. Revisa el total y confírmalo de nuevo.`,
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
          'No pudimos registrar tu pedido. Verifica tu conexión e inténtalo de nuevo.',
        );
      }
    } finally {
      this.submitting.set(false);
    }
  }

  /** Vuelve a armar el pedido con los precios y ajustes actuales del negocio. */
  private async refreshCart(): Promise<void> {
    await Promise.all([this.catalog.reload(), this.settingsService.refresh().catch(() => undefined)]);
    this.cart.commit();
  }

  /**
   * El servidor cobra con sus precios: se muestran los mismos antes de que
   * el cliente confirme otra vez (nunca se cobra algo distinto a lo que vio).
   */
  private async applyServerPrices(prices: ServerPrices | null): Promise<void> {
    await this.refreshCart();
    if (prices && Number.isFinite(prices.shipping)) {
      this.orderState.setShippingCost(prices.shipping);
    }
    const stillDiffers = !!prices && prices.subtotal !== this.orderState.subtotal();
    this.error.set(
      stillDiffers
        ? 'Los precios cambiaron y no pudimos actualizarlos aquí. Escríbenos por WhatsApp para confirmar tu pedido.'
        : 'Actualizamos el valor de tu pedido. Revisa el total y confírmalo de nuevo.',
    );
  }
}
