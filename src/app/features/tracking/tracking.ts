import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';

import { ORDER_STATUS_FLOW, OrderStatus, OrderTracking } from '../../core/models/order.model';
import { PaymentAccount, paymentAccount } from '../../core/models/payment-account.model';
import { BusinessSettingsService } from '../../core/services/business-settings.service';
import { OrderLiveService } from '../../core/services/order-live.service';
import { OrderService } from '../../core/services/order.service';
import { CampaignGarland } from '../../shared/components/campaign-art/campaign-garland';
import { CopyField } from '../../shared/components/copy-field/copy-field';
import { WhatsappButton } from '../../shared/components/whatsapp-button/whatsapp-button';
import { isDeliveryDatePast } from '../../shared/utils/delivery-dates';
import { reportError } from '../../shared/utils/error-report';
import { formatFriendlyDate, formatStampCo, formatTime12, normalizeOrderNumber } from '../../shared/utils/format';
import { findPendingPayment, forgetPendingPayment } from '../../shared/utils/pending-payments';
import { readRecentOrders, rememberOrder } from '../../shared/utils/recent-orders';
import { whatsappConfirmationReceiptMessage, whatsappTrackingMessage } from '../../shared/utils/whatsapp-messages';

/** Textos del seguimiento pensados para el cliente (el admin usa sus propias etiquetas). */
const STATUS_COPY: Record<OrderStatus, { step: string; title: string; lead: string }> = {
  pending_payment: {
    step: 'Pedido recibido',
    title: 'Recibimos tu pedido',
    lead: 'Falta confirmar tu pago. Si ya enviaste el comprobante, te avisamos por WhatsApp apenas lo revisemos.',
  },
  payment_validated: {
    step: 'Pago confirmado',
    title: 'Tu pago está confirmado',
    lead: 'Todo en orden. Muy pronto empezamos a preparar tus pasabocas.',
  },
  preparing: {
    step: 'En preparación',
    title: 'Estamos preparando tu pedido',
    lead: 'Tus pasabocas se están armando en nuestra cocina, con todo el cariño.',
  },
  on_the_way: {
    step: 'En camino',
    title: 'Tu pedido va en camino',
    lead: 'Ya salió hacia tu dirección. Ten el teléfono a la mano por si te llamamos.',
  },
  delivered: {
    step: 'Entregado',
    title: '¡Pedido entregado!',
    lead: 'Que lo disfruten. Gracias por elegir DelisAna para tu ocasión.',
  },
  cancelled: {
    step: 'Cancelado',
    title: 'Este pedido fue cancelado',
    lead: 'Si crees que es un error, escríbenos por WhatsApp y lo revisamos contigo.',
  },
};

/** Sin pago confirmado y con la fecha vencida: no se pide transferir por una entrega que ya no fue. */
const OVERDUE_COPY = {
  title: 'La fecha de entrega ya pasó',
  lead: 'No tenemos confirmado tu pago. Escríbenos por WhatsApp antes de transferir. Si ya pagaste, envíanos el comprobante.',
};

/** Trazos SVG (viewBox 24) por estado. */
const STATUS_ICONS: Record<OrderStatus, string> = {
  pending_payment: 'M6.5 3.5h11v17l-2.75-1.8L12 20.5l-2.75-1.8-2.75 1.8v-17ZM9.5 8.5h5M9.5 12h5',
  payment_validated: 'M12 3.2 19 6v5.4c0 4.3-2.9 7.7-7 9.4-4.1-1.7-7-5.1-7-9.4V6l7-2.8ZM8.8 12l2.2 2.2 4.3-4.5',
  preparing: 'M4 12.5h14v.8A5.2 5.2 0 0 1 12.8 18.5H9.2A5.2 5.2 0 0 1 4 13.3v-.8ZM18 13.5h2.5M8.5 4c0 1.4 1.3 1.6 1.3 3S8.5 8.6 8.5 9.8M13 4c0 1.4 1.3 1.6 1.3 3S13 8.6 13 9.8',
  on_the_way: 'M3 16.5V7.8A1.8 1.8 0 0 1 4.8 6h8.4A1.8 1.8 0 0 1 15 7.8v8.7M15 10h3.2l2.8 3.4v3.1h-6M9.4 17.5h5.7M5.6 17.5a1.9 1.9 0 1 0 3.8 0 1.9 1.9 0 1 0-3.8 0M15.6 17.5a1.9 1.9 0 1 0 3.8 0 1.9 1.9 0 1 0-3.8 0',
  delivered: 'M4 10.5 12 4l8 6.5V20H4v-9.5ZM9 14.2l2.1 2.1 4-4.3',
  cancelled: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17ZM9.2 9.2l5.6 5.6M14.8 9.2l-5.6 5.6',
};

interface Step {
  status: OrderStatus;
  label: string;
  icon: string;
  done: boolean;
  current: boolean;
  stamp: string;
}

@Component({
  selector: 'app-tracking',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CampaignGarland, CopyField, RouterLink, WhatsappButton],
  template: `
    <div class="app-shell app-page">
      <header class="app-flow-header">
        <div class="app-container flex h-14 items-center gap-3 px-4">
          <a routerLink="/" aria-label="Volver al menú" class="app-icon-btn !h-10 !w-10">
            <svg viewBox="0 0 24 24" class="h-[18px] w-[18px]" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7" /></svg>
          </a>
          <p class="app-flow-title min-w-0 flex-1 text-center">Rastrear pedido</p>
          <span class="w-10 shrink-0" aria-hidden="true"></span>
        </div>
        <app-campaign-garland class="app-flow-garland" />
      </header>

      <main class="app-container px-4 pb-16 pt-5">
        @if (loading() && !tracking()) {
          <div class="space-y-4" aria-busy="true" aria-label="Consultando el pedido">
            <div class="app-skeleton h-64 !rounded-[1.75rem]"></div>
            <div class="app-skeleton h-56"></div>
          </div>
        } @else if (tracking(); as t) {
          <!-- Estado actual -->
          <section class="app-status-card app-grain" [class.app-status-cancelled]="t.status === 'cancelled'" aria-live="polite">
            <div class="app-status-top">
              <span>Pedido <strong>#{{ t.orderNumber }}</strong></span>
              @if (isLive() && !overdue()) {
                <span class="app-live"><i aria-hidden="true"></i>En vivo</span>
              }
            </div>

            <span class="app-status-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path [attr.d]="icons[t.status]" /></svg>
            </span>
            <h1 class="app-status-title">{{ copy()!.title }}</h1>
            <p class="app-status-lead">{{ copy()!.lead }}</p>

            @if (t.status !== 'cancelled') {
              <div
                class="app-status-progress"
                role="progressbar"
                aria-label="Avance del pedido"
                [attr.aria-valuemin]="1"
                [attr.aria-valuemax]="steps().length"
                [attr.aria-valuenow]="currentIndex() + 1"
              >
                @for (step of steps(); track step.status) {
                  <i [class.app-seg-done]="step.done" [class.app-seg-current]="step.current"></i>
                }
              </div>

              <div class="app-status-eta">
                <span class="app-status-eta-label">{{ etaLabel() }}</span>
                <span class="app-status-eta-value">{{ deliveryDay() }} · {{ deliveryHour() }}</span>
              </div>
            }
          </section>

          @if (overdue()) {
            <app-whatsapp-button class="mt-4 block" [fullWidth]="true" label="Escribirnos por WhatsApp" [message]="whatsappMessage()" />
          } @else if (payable(); as pending) {
            <a
              routerLink="/confirmacion"
              [queryParams]="{ pedido: t.orderNumber }"
              class="mt-4 block w-full text-center"
              [class]="pending.receiptSent ? 'app-btn-ghost' : 'app-btn-primary'"
            >{{ pending.receiptSent ? 'Ver de nuevo los datos de pago' : 'Ver los datos para pagar' }}</a>
          } @else if (needsAccounts() && (accounts().length > 0 || accountsFailed())) {
            <h2 class="app-form-title">Cómo pagar</h2>
            @if (accounts().length > 0) {
              <div class="app-card px-4 py-1">
                @for (account of accounts(); track account.method) {
                  <app-copy-field [label]="account.label" [value]="account.number.replace(notDigits, '')" [display]="account.number" />
                  @if (account.holder) {
                    <p class="app-text-muted -mt-1 pb-2 text-xs">Titular: {{ account.holder }}</p>
                  }
                }
              </div>
              <p class="app-track-hint">Transfiere el total que te dimos al confirmar el pedido. Si no lo tienes a la mano, escríbenos.</p>
              <app-whatsapp-button class="mt-3 block" [fullWidth]="true" label="Enviar comprobante por WhatsApp" [message]="receiptMessage()" />
            } @else {
              <div class="app-card p-4 text-center" role="alert">
                <p class="app-text text-sm font-semibold">No pudimos cargar los datos de pago</p>
                <button type="button" (click)="loadAccounts()" class="app-btn-soft mt-3 w-full">Reintentar</button>
              </div>
            }
          }

          <!-- Recorrido -->
          @if (t.status !== 'cancelled') {
            <h2 class="app-form-title">Recorrido</h2>
            <ol class="app-timeline">
              @for (step of steps(); track step.status) {
                <li class="app-tl-step" [class.app-tl-done]="step.done" [class.app-tl-current]="step.current" [attr.aria-current]="step.current ? 'step' : null">
                  <span class="app-tl-dot" aria-hidden="true">
                    @if (step.done) {
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m6.5 12.5 3.6 3.5 7.4-8" /></svg>
                    } @else {
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path [attr.d]="step.icon" /></svg>
                    }
                  </span>
                  <div class="app-tl-text">
                    <p class="app-tl-label">{{ step.label }}</p>
                    @if (step.stamp) {
                      <p class="app-tl-time">{{ step.stamp }}</p>
                    } @else if (step.current) {
                      <p class="app-tl-time">Ahora</p>
                    }
                  </div>
                </li>
              }
            </ol>
          }

          <p class="app-track-hint">Por seguridad, aquí no mostramos la dirección ni los productos. Si necesitas revisarlos, escríbenos.</p>

          <!-- Ayuda -->
          <div class="app-track-help">
            @if (!overdue()) {
              <app-whatsapp-button variant="soft" [fullWidth]="true" label="Escribirnos sobre este pedido" [message]="whatsappMessage()" />
            }
            <a routerLink="/seguimiento" class="app-btn-ghost block w-full text-center" (click)="clear()">Rastrear otro pedido</a>
          </div>
        } @else {
          <!-- Búsqueda -->
          <section class="app-track-intro">
            <span class="app-track-emblem" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="18" r="2.2" /><path d="M8.2 18H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h4" stroke-dasharray="2.2 2.6" /><path d="M18 9.5s-3-2.7-3-5a3 3 0 0 1 6 0c0 2.3-3 5-3 5Z" /><circle cx="18" cy="4.6" r=".9" fill="currentColor" stroke="none" /></svg>
            </span>
            <h1 class="app-track-title">¿Dónde va tu <em>pedido</em>?</h1>
            <p class="app-track-lead">Escribe el número que te dimos al confirmar la compra y te mostramos cada paso en tiempo real.</p>
          </section>

          <form class="app-track-form" (submit)="$event.preventDefault(); search()" novalidate>
            <div class="app-fieldset">
              <label class="app-field" [class.app-field-invalid]="notFound()">
                <span class="app-field-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" class="h-[18px] w-[18px]" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M9.5 4 8 20M16 4l-1.5 16M4.5 9h16M3.5 15h16" /></svg>
                </span>
                <span class="app-field-main">
                  <span class="app-field-label">Número de pedido</span>
                  <input
                    #numberInput
                    class="app-field-input app-track-input"
                    [value]="query()"
                    (input)="onInput($event)"
                    placeholder="DPB-000123"
                    autocomplete="off"
                    autocapitalize="characters"
                    spellcheck="false"
                    enterkeyhint="search"
                    aria-describedby="track-hint"
                  />
                </span>
              </label>
            </div>
            <p id="track-hint" class="app-track-hint">Está en la pantalla de confirmación y en nuestro chat de WhatsApp.</p>
            <button type="submit" class="app-btn-primary mt-5 w-full" [disabled]="!query().trim()">
              Rastrear pedido
              <svg viewBox="0 0 24 24" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 12h12M13 7l5 5-5 5" /></svg>
            </button>
          </form>

          @if (notFound()) {
            <div class="app-track-message" role="alert">
              <p class="app-track-message-title">No encontramos ese pedido</p>
              <p>Revisa que el número <strong>#{{ lastSearched() }}</strong> esté completo, con letras y guion. Si sigue sin aparecer, escríbenos.</p>
              <app-whatsapp-button variant="soft" [fullWidth]="true" label="Preguntar por WhatsApp" [message]="whatsappMessage()" />
            </div>
          } @else if (loadError()) {
            <div class="app-track-message" role="alert">
              <p class="app-track-message-title">No pudimos consultar</p>
              <p>Parece un problema de conexión. Revisa tu internet e inténtalo de nuevo.</p>
              <button type="button" class="app-btn-ghost w-full" (click)="retry()">Reintentar</button>
            </div>
          }

          @if (recent().length > 0) {
            <h2 class="app-form-title">Tus pedidos recientes</h2>
            <div class="app-fieldset">
              @for (number of recent(); track number) {
                <a [routerLink]="['/seguimiento', number]" class="app-field app-field-button">
                  <span class="app-field-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" class="h-[18px] w-[18px]" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 3.5h11v17l-2.75-1.8L12 20.5l-2.75-1.8-2.75 1.8v-17ZM9.5 8.5h5M9.5 12h5" /></svg>
                  </span>
                  <span class="app-field-main">
                    <span class="app-field-value font-semibold">#{{ number }}</span>
                  </span>
                  <svg viewBox="0 0 24 24" class="app-text-muted h-4 w-4 shrink-0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 5 7 7-7 7" /></svg>
                </a>
              }
            </div>
          }
        }
      </main>
    </div>
  `,
})
export class Tracking {
  private readonly orderService = inject(OrderService);
  private readonly orderLive = inject(OrderLiveService);
  private readonly settings = inject(BusinessSettingsService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  private readonly numberInput = viewChild<ElementRef<HTMLInputElement>>('numberInput');
  private stopPolling: (() => void) | null = null;

  /** Bind al parámetro de ruta :orderNumber (withComponentInputBinding). */
  readonly orderNumber = input<string | undefined>('');
  /** Sin parámetro en la ruta, Angular enlaza undefined: se normaliza aquí. */
  private readonly routeNumber = computed(() => normalizeOrderNumber(this.orderNumber() ?? ''));

  readonly query = signal('');
  readonly lastSearched = signal('');
  readonly tracking = signal<OrderTracking | null>(null);
  readonly loading = signal(false);
  readonly notFound = signal(false);
  readonly loadError = signal(false);
  readonly recent = signal<string[]>(readRecentOrders());

  readonly icons = STATUS_ICONS;

  readonly copy = computed(() => {
    const t = this.tracking();
    return !t ? null : this.overdue() ? OVERDUE_COPY : STATUS_COPY[t.status];
  });

  /** El día de entrega ya pasó en Colombia. */
  private readonly datePassed = computed(() => isDeliveryDatePast(this.tracking()?.deliveryDate));
  /** Falta pagarlo y ya no se puede entregar en su fecha. */
  readonly overdue = computed(() => this.tracking()?.status === 'pending_payment' && this.datePassed());
  readonly etaLabel = computed(() => (this.tracking()?.status === 'delivered' ? 'Entregado' : this.overdue() ? 'Era para' : this.datePassed() ? 'Entrega' : 'Llega'));

  /** Falta pagarlo y este celular sabe cuánto y por dónde. */
  readonly payable = computed(() => {
    const t = this.tracking();
    return t?.status === 'pending_payment' ? findPendingPayment(t.orderNumber) : null;
  });

  /** Falta pagarlo y se abrió en otro celular, o desde el enlace de WhatsApp: se muestran las cuentas. */
  readonly needsAccounts = computed(() => this.tracking()?.status === 'pending_payment' && !this.overdue() && !this.payable());
  readonly accounts = signal<PaymentAccount[]>([]);
  readonly accountsFailed = signal(false);
  readonly notDigits = /\D/g;
  readonly receiptMessage = computed(() => whatsappConfirmationReceiptMessage(this.tracking()?.orderNumber ?? ''));

  readonly currentIndex = computed(() => {
    const t = this.tracking();
    return t ? ORDER_STATUS_FLOW.indexOf(t.status) : -1;
  });

  readonly steps = computed<Step[]>(() => {
    const t = this.tracking();
    if (!t) {
      return [];
    }
    const current = this.currentIndex();
    const finished = t.status === 'delivered';
    return ORDER_STATUS_FLOW.map((status, index) => ({
      status,
      label: STATUS_COPY[status].step,
      icon: STATUS_ICONS[status],
      done: index < current || (finished && index === current),
      current: index === current && !finished,
      stamp: index <= current ? this.stampFor(t, status) : '',
    }));
  });

  /** Se sigue consultando mientras el pedido no haya terminado. */
  readonly isLive = computed(() => {
    const status = this.tracking()?.status;
    return !!status && status !== 'delivered' && status !== 'cancelled';
  });

  /** Número a consultar en segundo plano; cambia solo al empezar o terminar. */
  private readonly liveNumber = computed(() => (this.isLive() ? this.tracking()!.orderNumber : null));

  readonly deliveryDay = computed(() => formatFriendlyDate(this.tracking()?.deliveryDate));
  readonly deliveryHour = computed(() => {
    const time = this.tracking()?.deliveryTime;
    return time ? formatTime12(time.slice(0, 5)) : '';
  });

  readonly whatsappMessage = computed(() =>
    whatsappTrackingMessage(
      this.tracking()?.orderNumber ?? (this.lastSearched() || this.query().trim()),
    ),
  );

  constructor() {
    effect(() => {
      const number = this.routeNumber();
      if (number) {
        this.query.set(number);
        void this.load(number);
      } else {
        this.clear();
      }
    });

    effect(() => {
      const number = this.liveNumber();

      this.stopPolling?.();
      this.stopPolling = null;

      if (number) {
        this.stopPolling = this.orderLive.watchOrderTracking(number, () => {
          void this.refresh(number);
        });
      }
    });

    effect(() => {
      if (this.needsAccounts()) {
        void this.loadAccounts();
      }
    });

    effect(() => {
      const t = this.tracking();
      if (t && t.status !== 'pending_payment') {
        forgetPendingPayment(t.orderNumber);
      }
    });

    this.destroyRef.onDestroy(() => this.stopPolling?.());
  }

  onInput(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value.toUpperCase());
    this.notFound.set(false);
    this.loadError.set(false);
  }

  search(): void {
    const number = normalizeOrderNumber(this.query());
    if (!number) {
      this.numberInput()?.nativeElement.focus();
      return;
    }
    if (number === this.routeNumber()) {
      void this.load(number);
      return;
    }
    this.router.navigate(['/seguimiento', number]);
  }

  retry(): void {
    const number = this.lastSearched();
    if (number) {
      void this.load(number);
    }
  }

  clear(): void {
    this.tracking.set(null);
    this.notFound.set(false);
    this.loadError.set(false);
    this.query.set('');
    this.recent.set(readRecentOrders());
  }

  async loadAccounts(): Promise<void> {
    this.accountsFailed.set(false);
    try {
      const settings = await this.settings.refresh();
      this.accounts.set(
        (['nequi', 'bancolombia'] as const).flatMap((method) => paymentAccount(settings, method) ?? []),
      );
    } catch (err) {
      console.error('No se pudieron cargar los datos de pago', err);
      reportError('payment', err);
      this.accountsFailed.set(true);
    }
  }

  private async refresh(orderNumber: string): Promise<void> {
    try {
      const result = await this.orderService.getStatusByNumber(orderNumber);
      if (result) {
        if (result.status !== this.tracking()?.status) {
          navigator.vibrate?.(12);
        }
        this.tracking.set(result);
      }
    } catch {
      /* Ignora fallos puntuales del polling en segundo plano. */
    }
  }

  private async load(orderNumber: string): Promise<void> {
    this.loading.set(true);
    this.notFound.set(false);
    this.loadError.set(false);
    this.lastSearched.set(orderNumber);
    try {
      const result = await this.orderService.getStatusByNumber(orderNumber);
      this.tracking.set(result);
      this.notFound.set(result === null);
      if (result) {
        this.recent.set(rememberOrder(result.orderNumber));
      }
    } catch (err) {
      this.tracking.set(null);
      this.loadError.set(true);
      console.error('Error consultando el pedido', err);
      reportError('tracking', err);
    } finally {
      this.loading.set(false);
    }
  }

  private stampFor(t: OrderTracking, status: OrderStatus): string {
    // La última: un paso marcado por error y deshecho también queda en el historial.
    const entry = t.history.filter((h) => h.status === status).at(-1);
    const iso = entry?.created_at ?? (status === 'pending_payment' ? t.createdAt : null);
    return formatStampCo(iso);
  }
}
