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
import { OrderLiveService } from '../../core/services/order-live.service';
import { OrderService } from '../../core/services/order.service';
import { CampaignGarland } from '../../shared/components/campaign-art/campaign-garland';
import { CopPipe } from '../../shared/pipes/cop.pipe';
import { WhatsappButton } from '../../shared/components/whatsapp-button/whatsapp-button';
import { formatFriendlyDate, formatStampCo, formatTime12 } from '../../shared/utils/format';
import { readRecentOrders, rememberOrder } from '../../shared/utils/recent-orders';
import { whatsappTrackingMessage } from '../../shared/utils/whatsapp-messages';

/** Textos del seguimiento pensados para el cliente (el admin usa sus propias etiquetas). */
const STATUS_COPY: Record<OrderStatus, { step: string; title: string; lead: string }> = {
  pending_payment: {
    step: 'Pedido recibido',
    title: 'Recibimos tu pedido',
    lead: 'Estamos verificando tu pago. Te avisamos por WhatsApp apenas quede confirmado.',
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
  imports: [CampaignGarland, CopPipe, RouterLink, WhatsappButton],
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
              @if (isLive()) {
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
                <span class="app-status-eta-label">{{ t.status === 'delivered' ? 'Entregado' : 'Llega' }}</span>
                <span class="app-status-eta-value">{{ deliveryDay() }} · {{ deliveryHour() }}</span>
              </div>
            }
          </section>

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

          <!-- Entrega -->
          <h2 class="app-form-title">Entrega</h2>
          <div class="app-fieldset">
            <div class="app-field app-field-static">
              <span class="app-field-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" class="h-[18px] w-[18px]" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="3.6" /><path d="M5 20c.9-3.6 3.6-5.6 7-5.6s6.1 2 7 5.6" /></svg>
              </span>
              <span class="app-field-main">
                <span class="app-field-label">Recibe</span>
                <span class="app-field-value">{{ t.customerName }}</span>
              </span>
            </div>
            <div class="app-field app-field-static app-field-top">
              <span class="app-field-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" class="h-[18px] w-[18px]" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-6.5-5.8-6.5-11a6.5 6.5 0 0 1 13 0c0 5.2-6.5 11-6.5 11Z" /><circle cx="12" cy="10" r="2.3" /></svg>
              </span>
              <span class="app-field-main">
                <span class="app-field-label">Dirección</span>
                <span class="app-field-text">{{ t.address }}</span>
              </span>
            </div>
            <div class="app-field app-field-static">
              <span class="app-field-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" class="h-[18px] w-[18px]" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="5" width="17" height="15.5" rx="3" /><path d="M3.5 10h17M8 3v4M16 3v4" /></svg>
              </span>
              <span class="app-field-main">
                <span class="app-field-label">Fecha y hora</span>
                <span class="app-field-value">{{ deliveryDay() }} · {{ deliveryHour() }}</span>
              </span>
            </div>
          </div>

          <!-- Detalle -->
          @if (t.items.length > 0) {
            <h2 class="app-form-title">Tu pedido</h2>
            <div class="app-fieldset">
              <ul class="app-receipt">
                @for (item of t.items; track $index) {
                  <li>
                    <span class="app-receipt-qty">{{ item.quantity }}</span>
                    <span class="app-receipt-name">{{ item.productName }}</span>
                    <span class="app-receipt-amount">{{ item.subtotal | cop }}</span>
                  </li>
                }
              </ul>
              <dl class="app-receipt-totals">
                <div><dt>Subtotal</dt><dd>{{ t.subtotal | cop }}</dd></div>
                <div><dt>Domicilio</dt><dd>{{ t.shippingCost > 0 ? (t.shippingCost | cop) : 'Gratis' }}</dd></div>
                <div class="app-receipt-grand"><dt>Total</dt><dd>{{ t.total | cop }}</dd></div>
              </dl>
            </div>
          }

          <!-- Ayuda -->
          <div class="app-track-help">
            <app-whatsapp-button variant="soft" [fullWidth]="true" label="Escribirnos sobre este pedido" [message]="whatsappMessage()" />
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
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  private readonly numberInput = viewChild<ElementRef<HTMLInputElement>>('numberInput');
  private stopPolling: (() => void) | null = null;

  /** Bind al parámetro de ruta :orderNumber (withComponentInputBinding). */
  readonly orderNumber = input<string | undefined>('');
  /** Sin parámetro en la ruta, Angular enlaza undefined: se normaliza aquí. */
  private readonly routeNumber = computed(() => (this.orderNumber() ?? '').trim().toUpperCase());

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
    return t ? STATUS_COPY[t.status] : null;
  });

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

    this.destroyRef.onDestroy(() => this.stopPolling?.());
  }

  onInput(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value.toUpperCase());
    this.notFound.set(false);
    this.loadError.set(false);
  }

  search(): void {
    const number = this.query().trim().toUpperCase();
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
    } finally {
      this.loading.set(false);
    }
  }

  private stampFor(t: OrderTracking, status: OrderStatus): string {
    const entry = t.history.find((h) => h.status === status);
    const iso = entry?.created_at ?? (status === 'pending_payment' ? t.createdAt : null);
    return formatStampCo(iso);
  }
}
