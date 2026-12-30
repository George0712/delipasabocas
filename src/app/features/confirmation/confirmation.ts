import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  input,
  OnInit,
  signal,
} from '@angular/core';
import { Router } from '@angular/router';

import { BusinessSettings } from '../../core/models/business-settings.model';
import { nequiQrMatches, paymentAccount } from '../../core/models/payment-account.model';
import { BusinessSettingsService } from '../../core/services/business-settings.service';
import { ConfirmedOrder, OrderStateService } from '../../core/services/order-state.service';
import { OrderService } from '../../core/services/order.service';
import { CampaignSkinService } from '../../core/services/campaign-skin.service';
import { CampaignGarland } from '../../shared/components/campaign-art/campaign-garland';
import { CampaignParticles } from '../../shared/components/campaign-art/campaign-art';
import { CopyField } from '../../shared/components/copy-field/copy-field';
import { QrImage } from '../../shared/components/qr-image/qr-image';
import { CopPipe } from '../../shared/pipes/cop.pipe';
import { WhatsappButton } from '../../shared/components/whatsapp-button/whatsapp-button';
import { isDeliveryDatePast } from '../../shared/utils/delivery-dates';
import { reportError } from '../../shared/utils/error-report';
import { formatFriendlyDate, formatOrderItemName, formatTime12, isFryServiceItem } from '../../shared/utils/format';
import { whatsappConfirmationReceiptMessage } from '../../shared/utils/whatsapp-messages';
import { launchConfetti } from '../../shared/utils/confetti';
import {
  findPendingPayment,
  forgetPendingPayment,
  readPendingPayments,
  savePendingPayment,
} from '../../shared/utils/pending-payments';
import { rememberOrder } from '../../shared/utils/recent-orders';
import { environment } from '../../../environments/environment';

@Component({
  selector: 'app-confirmation',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CampaignGarland, CampaignParticles, CopPipe, CopyField, QrImage, WhatsappButton],
  styleUrl: './confirmation.css',
  template: `
    <main class="app-shell app-page app-done">
      <!-- Cabecera de celebración, con los colores de la tienda -->
      <header class="app-done-hero app-grain">
        <!-- En temporada: guirnalda y nieve, corazones o chispas de la ocasión -->
        <app-campaign-garland tone="dark" class="app-done-garland" />
        <app-campaign-particles [kind]="skin.theme()?.particles ?? null" [count]="14" />
        <div class="app-done-mark animate-success-pop" aria-hidden="true">
          <svg viewBox="0 0 52 52"><circle cx="26" cy="26" r="24" /><path d="m15 27 7 7 15-16" /></svg>
        </div>
        <p class="app-done-eyebrow animate-fade-up">Pedido recibido</p>
        <h1 class="app-done-title animate-fade-up">
          @if (firstName(); as name) {
            ¡Gracias, <em>{{ name }}</em>!
          } @else {
            ¡Gracias por tu <em>pedido</em>!
          }
        </h1>
        <p class="app-done-lead animate-fade-up">{{
          sent()
            ? 'Ya quedó guardado. Apenas revisemos tu comprobante te avisamos por WhatsApp.'
            : 'Ya quedó guardado. Ahora paga y envíanos el comprobante para empezar a prepararlo.'
        }}</p>
      </header>

      <div class="app-container px-4 pb-12">
        <!-- Tiquete del pedido -->
        <section class="app-done-ticket animate-fade-up" aria-label="Resumen del pedido">
          <div class="app-done-stub">
            <app-copy-field label="Número de pedido" [value]="order()?.orderNumber ?? ''" [display]="'#' + (order()?.orderNumber ?? '')" />
          </div>
          <dl class="app-done-facts">
            <div>
              <dt>Entrega</dt>
              <dd>{{ when() }}</dd>
              <dd class="app-done-sub">Hacia {{ at() }}</dd>
            </div>
            <div>
              <dt>Total</dt>
              <dd>{{ order()?.total | cop }}</dd>
              <dd class="app-done-sub"><span class="app-done-chip">Pendiente de pago</span></dd>
            </div>
            @if (order()?.address; as address) {
              <div class="col-span-2 min-w-0 break-words">
                <dt>Dirección</dt>
                <dd class="app-done-sub">{{ address }}</dd>
              </div>
            }
            @if (lines().length > 0) {
              <div class="col-span-2 min-w-0 break-words">
                <dt>Tu pedido</dt>
                @for (line of lines(); track $index) {
                  <dd class="app-done-sub">{{ line }}</dd>
                }
              </div>
            }
          </dl>
        </section>

        @if (order()?.keptPrevious) {
          <p class="mt-4 rounded-2xl bg-[color-mix(in_srgb,var(--app-primary)_8%,transparent)] px-4 py-3 text-sm" role="status">
            Tu pedido ya había quedado guardado en el primer envío, antes de tus últimos cambios. Si quieres cambiar algo, escríbenos por WhatsApp.
          </p>
        }

        <!-- Lo que sigue -->
        <h2 class="app-done-h2">Lo que sigue</h2>
        <ol class="app-done-steps">
          <li>
            <p class="app-done-step">Paga {{ order()?.total | cop }} por {{ method() }}</p>
            <p class="app-done-note">Si ya pagaste, sigue al paso 2.@if (order()?.shippingToConfirm) { El domicilio está por confirmar: si te damos otro valor por WhatsApp, paga ese.} @else if (returning()) { Si te confirmamos otro valor por WhatsApp, paga ese.}@if (order()?.totalDiffers) { Este es el total con el que quedó guardado tu pedido.}</p>
            @if (business()) {
              <div class="app-done-pay">
                @if (chosenAccount(); as chosen) {
                  <app-copy-field [label]="chosen.label" [value]="digits(chosen.number)" [display]="chosen.number" />
                  @if (chosen.holder) {
                    <p class="app-text-muted -mt-1 pb-2 text-xs">Titular: {{ chosen.holder }}</p>
                  }
                } @else {
                  <p class="app-text py-3 text-sm">Escríbenos por WhatsApp y te damos el número de {{ method() }}.</p>
                }
                <app-copy-field label="Valor a pagar" [value]="'' + (order()?.total ?? 0)" [display]="(order()?.total | cop) ?? ''" />
              </div>
              @if (order()?.paymentMethod === 'nequi' && qrMatches()) {
                <details class="app-done-qr open:pb-3.5">
                  <summary class="cursor-pointer font-semibold">¿Pagas desde otro celular? Ver código QR</summary>
                  <app-qr-image class="mt-3 block" [src]="nequiQrImage" alt="Código QR de Nequi para pagar" />
                </details>
              }
              @if (otherAccount(); as other) {
                <details class="app-done-qr open:pb-3.5">
                  <summary class="cursor-pointer font-semibold">¿Prefieres pagar por {{ other.name }}?</summary>
                  <app-copy-field class="mt-1 block" [label]="other.label" [value]="digits(other.number)" [display]="other.number" />
                  @if (other.holder) {
                    <p class="app-text-muted -mt-1 pb-2 text-xs">Titular: {{ other.holder }}</p>
                  }
                  <p class="app-done-note">Paga el mismo valor y envíanos el comprobante igual.</p>
                </details>
              }
            } @else if (businessFailed()) {
              <div class="app-done-pay !p-4 text-center" role="alert">
                <p class="app-text text-sm font-semibold">No pudimos cargar los datos de pago</p>
                <p class="app-text-muted mt-1 text-xs">Tu pedido está guardado. Revisa tu conexión y vuelve a intentarlo.</p>
                <button type="button" (click)="loadBusiness()" class="app-btn-soft mt-3 w-full">Reintentar</button>
              </div>
            } @else {
              <div class="app-done-pay !py-8 text-center" role="status">
                <p class="app-text-muted text-sm">Cargando los datos de pago…</p>
              </div>
            }
          </li>
          <li>
            <p class="app-done-step">Envíanos el comprobante</p>
            <p class="app-done-note">Así verificamos tu pago más rápido.</p>
            <app-whatsapp-button class="mt-3 block" label="Enviar comprobante por WhatsApp" [fullWidth]="true" [message]="receiptMessage()" (click)="receiptSent()" />
          </li>
          <li>
            <p class="app-done-step">Lo preparamos y te lo llevamos</p>
            <!-- La hora ya termina en «p. m.»: el seguimiento va aparte para no doblar el punto -->
            <p class="app-done-note">{{ when() }}, hacia {{ at() }}</p>
            <p class="app-done-note">Puedes seguirlo en tiempo real.</p>
          </li>
        </ol>

        <div class="mt-8 space-y-3">
          <button type="button" (click)="track()" class="app-btn-primary w-full">Rastrear mi pedido</button>
          <button type="button" (click)="newOrder()" class="app-btn-ghost w-full">Hacer otro pedido</button>
        </div>

        <a [href]="instagramUrl" target="_blank" rel="noopener" class="app-done-follow">
          <svg viewBox="0 0 24 24" class="h-[18px] w-[18px]" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="5" /><circle cx="12" cy="12" r="4" /><circle cx="17.3" cy="6.7" r="0.9" fill="currentColor" stroke="none" /></svg>
          <span>Síguenos en Instagram para ver combos y novedades</span>
        </a>
      </div>
    </main>
  `,
})
export class Confirmation implements OnInit {
  protected readonly instagramUrl = environment.instagramUrl;
  protected readonly skin = inject(CampaignSkinService);
  private readonly router = inject(Router);
  private readonly orderState = inject(OrderStateService);

  private readonly orderService = inject(OrderService);
  private readonly settingsService = inject(BusinessSettingsService);

  /** `?pedido=DPB-123456`: volver a los datos de pago de un pedido de este celular. */
  readonly pedido = input<string>();

  /** Recién confirmado o, si el celular cerró la tienda, el que quedó por pagar. */
  readonly order = computed<ConfirmedOrder | null>(() => {
    const number = this.pedido();
    const fresh = this.orderState.confirmedOrder();
    if (fresh && (!number || fresh.orderNumber === number)) {
      return fresh;
    }
    return number ? findPendingPayment(number) : (readPendingPayments()[0] ?? null);
  });

  /** Volvió después (también desde la app del banco): el negocio pudo corregir el valor. */
  readonly returning = computed(
    () => this.cameBack() || !!this.pedido() || this.order() !== this.orderState.confirmedOrder(),
  );
  private readonly cameBack = signal(false);
  /** Ya abrió WhatsApp para enviar el comprobante. */
  readonly sent = signal(false);
  private left = false;

  protected readonly nequiQrImage = environment.business.nequiQrImage;
  /** Datos de pago del negocio. Sin ellos no se muestra ninguna cuenta. */
  readonly business = signal<BusinessSettings | null>(null);
  readonly businessFailed = signal(false);
  readonly qrMatches = computed(() => nequiQrMatches(this.business()?.nequi ?? ''));
  /** La cuenta del medio elegido; sin configurar no se muestra ningún número. */
  readonly chosenAccount = computed(() => paymentAccount(this.business(), this.order()?.paymentMethod ?? 'nequi'));
  /** El otro medio de pago, por si cambia de idea después de confirmar. */
  readonly otherAccount = computed(() =>
    paymentAccount(this.business(), this.order()?.paymentMethod === 'bancolombia' ? 'nequi' : 'bancolombia'),
  );

  readonly firstName = computed(() => this.order()?.customerName?.trim().split(/\s+/)[0] ?? '');
  readonly method = computed(() => (this.order()?.paymentMethod === 'bancolombia' ? 'Bancolombia' : 'Nequi'));
  /** «Mañana, viernes 11 dic» sin dejar «dic» sola en otra línea. */
  readonly when = computed(() => {
    const text = formatFriendlyDate(this.order()?.deliveryDate);
    const cut = text.indexOf(', ');
    const glue = (s: string) => s.replaceAll(' ', '\u00a0');
    return cut < 0 ? text.replace(/\d.*$/, glue) : text.slice(0, cut + 2) + glue(text.slice(cut + 2));
  });
  readonly time = computed(() => formatTime12(this.order()?.deliveryTime ?? ''));
  /** «las 10:00 a. m.», pero «la 1:00 p. m.». */
  readonly at = computed(() => (this.time().startsWith('1:') ? 'la ' : 'las ') + this.time());

  /** «2 × Combo 50 · 25 empanadas…»; freírlos va sin cantidad. */
  readonly lines = computed(() =>
    (this.order()?.items ?? []).map((item) => {
      const name = formatOrderItemName(item);
      return isFryServiceItem(item) ? name : `${item.quantity} × ${name}`;
    }),
  );

  readonly receiptMessage = computed(() => {
    const o = this.order();
    if (!o?.orderNumber) {
      return '';
    }
    return whatsappConfirmationReceiptMessage(o.orderNumber);
  });

  constructor() {
    afterNextRender(() => {
      if (this.orderState.confirmedOrder() && !this.pedido()) {
        launchConfetti();
      }
    });

    const onVisible = () => {
      const number = this.order()?.orderNumber;
      if (document.visibilityState === 'visible' && number) {
        this.cameBack.set(true);
        void this.checkStillUnpaid(number);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    inject(DestroyRef).onDestroy(() => {
      this.left = true;
      document.removeEventListener('visibilitychange', onVisible);
    });
  }

  ngOnInit(): void {
    const number = this.order()?.orderNumber;
    if (!number) {
      this.router.navigate(['/']);
      return;
    }
    rememberOrder(number);
    this.sent.set(findPendingPayment(number)?.receiptSent === true);
    void this.loadBusiness();
    if (this.returning() || this.order()?.recovered) {
      void this.checkStillUnpaid(number);
    }
  }

  async loadBusiness(): Promise<void> {
    this.businessFailed.set(false);
    try {
      this.business.set(await this.settingsService.refresh());
    } catch (err) {
      console.error('No se pudieron cargar los datos de pago', err);
      reportError('payment', err);
      this.businessFailed.set(true);
    }
  }

  /** Volvió después: si ya se pagó, se canceló o pasó su fecha, no se le pide pagar. */
  private async checkStillUnpaid(number: string): Promise<void> {
    try {
      const order = await this.orderService.getStatusByNumber(number);
      const unpaid = order?.status === 'pending_payment';
      // Pudo ir a otra pantalla mientras se consultaba.
      if (!this.left && (!unpaid || isDeliveryDatePast(order.deliveryDate))) {
        if (!unpaid) {
          forgetPendingPayment(number);
        }
        this.router.navigate(['/seguimiento', number], { replaceUrl: true });
      }
    } catch {
      /* Sin conexión: se queda con lo que guardó el celular. */
    }
  }

  receiptSent(): void {
    this.sent.set(true);
    const pending = findPendingPayment(this.order()?.orderNumber ?? '');
    if (pending) {
      savePendingPayment({ ...pending, receiptSent: true });
    }
  }

  digits(value: string): string {
    return value.replace(/\D/g, '');
  }

  track(): void {
    const number = this.order()?.orderNumber;
    if (number) {
      this.router.navigate(['/seguimiento', number]);
    }
  }

  newOrder(): void {
    this.orderState.reset();
    this.router.navigate(['/']);
  }
}
