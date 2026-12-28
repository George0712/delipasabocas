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
import { CopyField } from '../../shared/components/copy-field/copy-field';
import { QrImage } from '../../shared/components/qr-image/qr-image';
import { WhatsappButton } from '../../shared/components/whatsapp-button/whatsapp-button';
import { isDeliveryDateAllowed } from '../../shared/utils/delivery-dates';
import { isFryServiceItem } from '../../shared/utils/format';
import { whatsappPaymentSupportMessage } from '../../shared/utils/whatsapp-messages';

@Component({
  selector: 'app-payment',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CopPipe, CopyField, FlowHeader, QrImage, WhatsappButton],
  template: `
    <div class="app-shell app-page">
    <app-flow-header title="Pago" [step]="3" />

    <main class="app-container px-4 pb-56 pt-4">
      <h2 class="app-heading mb-1 text-lg">Realiza tu pago</h2>
      <p class="app-subheading mb-3">Copia los datos, paga desde tu app y vuelve para confirmar el pedido.</p>

      <div class="grid grid-cols-2 gap-3" role="group" aria-label="Medio de pago">
        @for (method of methods; track method.id) {
          <button type="button" (click)="selectMethod(method.id)" class="app-chip" [class.app-chip-active]="selected() === method.id" [attr.aria-pressed]="selected() === method.id">
            {{ method.label }}
          </button>
        }
      </div>

      @if (business(); as account) {
        <div class="app-card mt-5 px-4 py-2">
          @if (selected() === 'nequi') {
            <app-copy-field label="Número Nequi" [value]="digits(account.nequi)" />
          } @else {
            <app-copy-field label="Cuenta de ahorros Bancolombia" [value]="digits(account.bancolombiaAccount)" [display]="account.bancolombiaAccount" />
            <p class="app-text-muted -mt-1 pb-2 text-xs">Titular: {{ account.bancolombiaHolder }}</p>
          }
          <app-copy-field label="Valor a pagar" [value]="'' + orderState.total()" [display]="(orderState.total() | cop) ?? ''" />
        </div>

        @if (selected() === 'nequi') {
          <details class="app-pay-qr mt-3">
            <summary>¿Pagas desde otro celular? Ver código QR</summary>
            <app-qr-image class="mt-3 block" [src]="nequiQrImage" alt="Código QR de Nequi para pagar" />
          </details>
        }
      } @else if (businessFailed()) {
        <div class="app-card mt-5 p-4 text-center" role="alert">
          <p class="app-text text-sm font-semibold">No pudimos cargar los datos de pago</p>
          <p class="app-text-muted mt-1 text-xs">Revisa tu conexión y vuelve a intentarlo.</p>
          <button type="button" (click)="loadBusiness()" class="app-btn-soft mt-3 w-full">Reintentar</button>
        </div>
      } @else {
        <div class="app-card mt-5 px-4 py-8 text-center" role="status">
          <p class="app-text-muted text-sm">Cargando los datos de pago…</p>
        </div>
      }

      <ol class="app-pay-steps mt-6">
        <li><span>Paga <b class="app-text">{{ orderState.total() | cop }}</b> desde tu app de {{ selected() === 'nequi' ? 'Nequi' : 'Bancolombia' }}.</span></li>
        <li><span>Vuelve y toca <b class="app-text">Realizar pedido</b>.</span></li>
        <li><span>Envíanos el comprobante por WhatsApp desde la confirmación.</span></li>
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
              Por confirmar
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
      <button type="button" [disabled]="submitting() || !business()" (click)="placeOrder()" class="app-btn-primary w-full">
        {{ submitting() ? 'Enviando...' : 'Realizar pedido' }}
      </button>
      @if (error()) {
        <p class="text-center text-xs text-red-600" role="alert">{{ error() }}</p>
      }
      <app-whatsapp-button class="-mb-2 self-center" variant="link" label="¿Dudas? Escríbenos" [message]="supportMessage()" />
      </div>
    </footer>
    </div>
  `,
  styles: `
    .app-pay-qr {
      border-radius: 1rem;
      border: 1px solid var(--app-border);
      padding: 0.85rem 1rem;
    }
    .app-pay-qr summary {
      cursor: pointer;
      font-size: 0.85rem;
      font-weight: 600;
      color: var(--app-primary);
    }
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

export class Payment implements OnInit {
  private readonly orderService = inject(OrderService);
  private readonly settingsService = inject(BusinessSettingsService);
  private readonly coupons = inject(CouponService);
  private readonly catalog = inject(CatalogService);
  private readonly cart = inject(CartService);
  private readonly router = inject(Router);
  protected readonly orderState = inject(OrderStateService);

  readonly nequiQrImage = environment.business.nequiQrImage;
  /** Datos de pago del negocio. Sin ellos no se muestra ninguna cuenta. */
  readonly business = signal<BusinessSettings | null>(null);
  readonly businessFailed = signal(false);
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

    void this.loadBusiness();
  }

  /** Siempre se leen al entrar: la cuenta pudo cambiar con la tienda abierta. */
  async loadBusiness(): Promise<void> {
    this.businessFailed.set(false);
    try {
      this.business.set(await this.settingsService.refresh());
    } catch (err) {
      console.error('No se pudieron cargar los datos de pago', err);
      this.businessFailed.set(true);
    }
  }

  selectMethod(method: PaymentMethod): void {
    this.selected.set(method);
    this.orderState.setPaymentMethod(method);
  }

  /** Solo los dígitos: así los piden Nequi y Bancolombia al pegar. */
  digits(value: string): string {
    return value.replace(/\D/g, '');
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
    const business = this.business();
    if (!delivery) {
      this.router.navigate(['/']);
      return;
    }
    if (!business) {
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
        paymentMethod: order.paymentMethod,
        customerName: order.customerName,
        paymentAccount:
          order.paymentMethod === 'bancolombia' ? business.bancolombiaAccount : business.nequi,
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
