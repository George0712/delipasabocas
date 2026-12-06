import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  OnInit,
  signal,
} from '@angular/core';

import {
  Order,
  OrderItem,
  OrderStatus,
  ORDER_STATUS_LABELS,
  PaymentMethod,
} from '../../../core/models/order.model';
import { AdminOrderNotifyService } from '../../../core/services/admin-order-notify.service';
import { OrderService } from '../../../core/services/order.service';
import { StatusSlider } from '../../../shared/components/status-slider/status-slider';
import { CopPipe } from '../../../shared/pipes/cop.pipe';
import {
  formatFriendlyDate,
  formatStampCo,
  formatTime12,
  isFryServiceItem,
} from '../../../shared/utils/format';

type Filter = OrderStatus | 'all';

interface OrderLine {
  item: OrderItem;
  /** Piezas totales de la línea (cantidad × unidades del producto). */
  totalUnits: number | null;
}

/** Todo lo que hace falta para atender un pedido, ya calculado. */
interface OrderCard {
  order: Order;
  lines: OrderLine[];
  fryLine: OrderItem | null;
  fried: boolean;
  productsSubtotal: number;
  partyUnits: number;
  breakfastUnits: number;
  hasParty: boolean;
  hasBreakfast: boolean;
  received: string;
  delivery: string;
  urgency: 'today' | 'late' | null;
  phoneDisplay: string;
  telHref: string;
  whatsappHref: string;
  mapHref: string;
  shippingToConfirm: boolean;
  paymentLabel: string;
  /** Pago verificado (o el pedido ya avanzó más allá de "Pendiente pago"). */
  paid: boolean;
}

const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  nequi: 'Nequi',
  bancolombia: 'Bancolombia',
};

@Component({
  selector: 'app-orders',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CopPipe, StatusSlider],
  template: `
    <div class="mb-6 flex items-center justify-between">
      <div>
        <h1 class="adm-heading">Pedidos</h1>
        <p class="adm-subheading">Desliza para avanzar cada pedido al siguiente estado.</p>
      </div>
      <button type="button" (click)="load()" class="adm-btn-ghost">Actualizar</button>
    </div>

    <div class="mb-5 flex flex-wrap gap-2">
      <button
        type="button"
        (click)="filter.set('all')"
        class="adm-chip"
        [class.adm-chip-active]="filter() === 'all'"
      >
        Todos ({{ orders().length }})
      </button>
      @for (status of statusOptions; track status) {
        <button
          type="button"
          (click)="filter.set(status)"
          class="adm-chip"
          [class.adm-chip-active]="filter() === status"
        >
          {{ statusLabels[status] }} ({{ countByStatus()[status] }})
        </button>
      }
    </div>

    @if (loading()) {
      <p class="text-sm" [style.color]="'var(--adm-text-muted)'">Cargando...</p>
    } @else if (cards().length === 0) {
      <div class="adm-card p-8 text-center">
        <p class="text-sm" [style.color]="'var(--adm-text-muted)'">No hay pedidos en este filtro.</p>
      </div>
    } @else {
      <div class="adm-stagger grid grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-3">
        @for (card of cards(); track card.order.id) {
          <article class="adm-card adm-order" [class.adm-order-late]="card.urgency === 'late'">
            <!-- Cabecera -->
            <header class="adm-order-head">
              <div class="min-w-0">
                <p class="adm-order-number">#{{ card.order.orderNumber }}</p>
                <p class="adm-order-received">Recibido {{ card.received }}</p>
              </div>
              <span [class]="badgeClass(card.order.status)">{{ statusLabels[card.order.status] }}</span>
            </header>

            <!-- Cuándo entregar -->
            <div
              class="adm-order-when"
              [class.adm-order-when-today]="card.urgency === 'today'"
              [class.adm-order-when-late]="card.urgency === 'late'"
            >
              <svg viewBox="0 0 24 24" class="h-4 w-4 shrink-0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></svg>
              <span class="min-w-0 flex-1"><span class="adm-order-when-label">Entregar</span> {{ card.delivery }}</span>
              @if (card.urgency === 'late') {
                <strong>Atrasado</strong>
              } @else if (card.urgency === 'today') {
                <strong>Hoy</strong>
              }
            </div>

            <!-- Cliente y dirección -->
            <section class="adm-order-section">
              <p class="adm-order-customer">{{ card.order.customerName }}</p>
              <div class="adm-order-contact">
                <span class="adm-order-phone">{{ card.phoneDisplay }}</span>
                <span class="flex gap-1.5">
                  <a class="adm-order-action" [href]="card.telHref" aria-label="Llamar al cliente">
                    <svg viewBox="0 0 24 24" class="h-3.5 w-3.5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 4h3.5l1.7 4.3-2.2 1.4a11 11 0 0 0 6.3 6.3l1.4-2.2L20 15.5V19a1.5 1.5 0 0 1-1.6 1.5A16.5 16.5 0 0 1 3.5 5.6 1.5 1.5 0 0 1 5 4Z" /></svg>
                    Llamar
                  </a>
                  <a class="adm-order-action adm-order-action-wa" [href]="card.whatsappHref" target="_blank" rel="noopener" aria-label="Escribir al cliente por WhatsApp">
                    <svg viewBox="0 0 32 32" class="h-3.5 w-3.5" fill="currentColor" aria-hidden="true"><path d="M16.04 3C9.4 3 4 8.4 4 15.04c0 2.12.56 4.18 1.62 6L4 29l8.16-1.58a12 12 0 0 0 3.88.66h.01C22.7 28.08 28.1 22.68 28.1 16.04 28.1 8.4 22.7 3 16.04 3Zm7.05 17.2c-.3.84-1.74 1.6-2.38 1.66-.6.06-1.38.08-2.22-.14-.51-.16-1.17-.38-2.02-.74-3.56-1.54-5.88-5.12-6.06-5.36-.18-.24-1.45-1.93-1.45-3.68 0-1.74.92-2.6 1.24-2.96.33-.35.71-.44.95-.44.24 0 .47.01.68.01.22.01.51-.08.8.61.3.71 1 2.45 1.08 2.63.09.18.15.39.03.62-.11.24-.17.39-.34.6-.17.21-.36.46-.51.62-.17.18-.35.37-.15.72.2.35.86 1.42 1.86 2.3 1.28 1.14 2.36 1.5 2.7 1.67.33.18.53.15.72-.09.2-.24.83-.96 1.05-1.29.22-.33.44-.27.74-.16.3.11 1.93.91 2.26 1.07.33.16.55.24.63.38.08.14.08.8-.22 1.64Z" /></svg>
                    WhatsApp
                  </a>
                </span>
              </div>
              <p class="adm-order-address">{{ card.order.address }}</p>
              <p class="adm-order-meta">
                <a class="adm-order-link" [href]="card.mapHref" target="_blank" rel="noopener">Ver en el mapa</a>
                @if (card.order.shippingLabel) {
                  <span aria-hidden="true">·</span>
                  <span [class.adm-order-warn]="card.shippingToConfirm">{{ card.order.shippingLabel }}</span>
                }
              </p>
            </section>

            <!-- Preparación -->
            <section class="adm-order-section">
              <p class="adm-order-section-title">Preparación</p>
              @if (card.hasParty) {
                <p class="adm-order-prep" [class.adm-order-prep-fried]="card.fried">
                  <span class="adm-order-prep-dot" aria-hidden="true"></span>
                  <span>
                    <strong>Fiestas{{ card.partyUnits > 0 ? ' · ' + card.partyUnits + ' und' : '' }}:</strong>
                    {{ card.fried ? 'fritos, listos para servir' : 'congelados' }}
                  </span>
                </p>
              }
              @if (card.hasBreakfast) {
                <p class="adm-order-prep">
                  <span class="adm-order-prep-dot" aria-hidden="true"></span>
                  <span>
                    <strong>Desayunos{{ card.breakfastUnits > 0 ? ' · ' + card.breakfastUnits + ' und' : '' }}:</strong>
                    congelados, tamaño grande
                  </span>
                </p>
              }

              @if (card.lines.length > 0) {
                <ul class="adm-order-items">
                  @for (line of card.lines; track $index) {
                    <li>
                      <span class="adm-order-qty">{{ line.item.quantity }}×</span>
                      <span class="min-w-0 flex-1">
                        {{ line.item.productName }}
                        @if (line.totalUnits) {
                          <span class="adm-order-units">{{ line.totalUnits }} und</span>
                        }
                      </span>
                      <span class="adm-order-amount">{{ line.item.subtotal | cop }}</span>
                    </li>
                  }
                </ul>
              } @else {
                <p class="adm-order-empty">Sin detalle de productos.</p>
              }
            </section>

            @if (card.order.notes) {
              <div class="adm-order-note">
                <p class="adm-order-note-label">Nota del cliente</p>
                <p>{{ card.order.notes }}</p>
              </div>
            }

            <!-- Pago y totales -->
            <section class="adm-order-section">
              <dl class="adm-order-totals">
                <div><dt>Productos</dt><dd>{{ card.productsSubtotal | cop }}</dd></div>
                @if (card.fryLine) {
                  <div><dt>Picadas fritas</dt><dd>{{ card.fryLine.subtotal | cop }}</dd></div>
                }
                <div>
                  <dt>Domicilio</dt>
                  <dd>{{ card.order.shippingCost > 0 ? (card.order.shippingCost | cop) : 'Gratis' }}</dd>
                </div>
                <div class="adm-order-grand"><dt>Total</dt><dd>{{ card.order.total | cop }}</dd></div>
              </dl>
              <p class="adm-order-payment">
                <span>Pago por <strong>{{ card.paymentLabel }}</strong></span>
                @if (card.order.status !== 'cancelled') {
                  <span [class.adm-order-paid]="card.paid" [class.adm-order-warn]="!card.paid">
                    {{ card.paid ? 'Verificado' : 'Por verificar' }}
                  </span>
                }
              </p>
            </section>

            <div class="adm-order-footer">
              <app-status-slider [status]="card.order.status" (advance)="advanceStatus(card.order, $event)" />
              @if (card.order.status !== 'delivered' && card.order.status !== 'cancelled') {
                <button
                  type="button"
                  (click)="cancelOrder(card.order)"
                  class="mt-2 w-full text-center text-[11px] font-medium transition hover:text-red-500"
                  [style.color]="'var(--adm-text-muted)'"
                >
                  Cancelar pedido
                </button>
              }
            </div>
          </article>
        }
      </div>
    }
  `,
})
export class Orders implements OnInit {
  private readonly orderService = inject(OrderService);
  private readonly orderNotify = inject(AdminOrderNotifyService);
  private readonly destroyRef = inject(DestroyRef);

  readonly statusLabels = ORDER_STATUS_LABELS;
  readonly statusOptions = Object.keys(ORDER_STATUS_LABELS) as OrderStatus[];
  readonly orders = signal<Order[]>([]);
  readonly loading = signal(true);
  readonly filter = signal<Filter>('all');

  private readonly badgeClasses: Record<OrderStatus, string> = {
    pending_payment: 'adm-badge-warning',
    payment_validated: 'adm-badge-info',
    preparing: 'adm-badge-violet',
    on_the_way: 'adm-badge-blue',
    delivered: 'adm-badge-success',
    cancelled: 'adm-badge-muted',
  };

  readonly filtered = computed(() => {
    const f = this.filter();
    const all = this.orders();
    return f === 'all' ? all : all.filter((o) => o.status === f);
  });

  readonly cards = computed<OrderCard[]>(() => {
    const today = this.todayIso();
    return this.filtered().map((order) => this.toCard(order, today));
  });

  readonly countByStatus = computed(() => {
    const counts = {} as Record<OrderStatus, number>;
    for (const status of this.statusOptions) {
      counts[status] = 0;
    }
    for (const order of this.orders()) {
      counts[order.status] = (counts[order.status] ?? 0) + 1;
    }
    return counts;
  });

  badgeClass(status: OrderStatus): string {
    return 'adm-badge ' + this.badgeClasses[status];
  }

  async ngOnInit(): Promise<void> {
    await this.load();

    const stopLive = this.orderNotify.onChange(() => {
      void this.refreshSilently();
    });
    this.destroyRef.onDestroy(stopLive);
  }

  async refreshSilently(): Promise<void> {
    try {
      this.orders.set(await this.orderService.list());
    } catch {
      /* Mantiene la lista actual si falla la actualización en segundo plano. */
    }
  }

  async load(): Promise<void> {
    this.loading.set(true);
    try {
      this.orders.set(await this.orderService.list());
    } catch (err) {
      console.error('No se pudieron cargar los pedidos', err);
      this.orders.set([]);
    } finally {
      this.loading.set(false);
    }
  }

  async advanceStatus(order: Order, next: OrderStatus): Promise<void> {
    await this.setStatus(order, next);
  }

  async cancelOrder(order: Order): Promise<void> {
    const ok = confirm(`¿Cancelar el pedido #${order.orderNumber}? Esta acción no se puede revertir.`);
    if (!ok) {
      return;
    }
    await this.setStatus(order, 'cancelled');
  }

  private toCard(order: Order, today: string): OrderCard {
    const fryLine = order.items.find((item) => isFryServiceItem(item)) ?? null;
    const lines: OrderLine[] = order.items
      .filter((item) => item !== fryLine)
      .map((item) => ({
        item,
        totalUnits: item.units ? item.units * item.quantity : null,
      }));

    const party = lines.filter((line) => line.item.category !== 'breakfast');
    const breakfast = lines.filter((line) => line.item.category === 'breakfast');
    const sumUnits = (list: OrderLine[]) =>
      list.reduce((acc, line) => acc + (line.totalUnits ?? 0), 0);

    const active = order.status !== 'delivered' && order.status !== 'cancelled';
    const date = order.deliveryDate?.split('T')[0] ?? '';
    let urgency: OrderCard['urgency'] = null;
    if (active && date) {
      urgency = date < today ? 'late' : date === today ? 'today' : null;
    }

    const time = order.deliveryTime ? formatTime12(order.deliveryTime.slice(0, 5)) : '';
    const phone = this.nationalPhone(order.customerPhone);
    const firstName = order.customerName.trim().split(/\s+/)[0] ?? '';
    const greeting = `¡Hola ${firstName}! Te escribimos de DelisAna por tu pedido #${order.orderNumber}.`;
    const place = `${order.address}, Atlántico, Colombia`;

    return {
      order,
      lines,
      fryLine,
      fried: order.fried ?? fryLine !== null,
      productsSubtotal: lines.reduce((acc, line) => acc + line.item.subtotal, 0),
      partyUnits: sumUnits(party),
      breakfastUnits: sumUnits(breakfast),
      hasParty: party.length > 0,
      hasBreakfast: breakfast.length > 0,
      received: this.lowerFirst(formatStampCo(order.createdAt)),
      delivery: [formatFriendlyDate(date), time].filter(Boolean).join(' · '),
      urgency,
      phoneDisplay: this.displayPhone(phone),
      telHref: `tel:+57${phone}`,
      whatsappHref: `https://wa.me/57${phone}?text=${encodeURIComponent(greeting)}`,
      mapHref: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`,
      shippingToConfirm: (order.shippingLabel ?? '').toLowerCase().includes('confirmar'),
      paymentLabel: order.paymentMethod ? PAYMENT_LABELS[order.paymentMethod] : 'método no registrado',
      paid: !!order.paymentValidated || (order.status !== 'pending_payment' && order.status !== 'cancelled'),
    };
  }

  /** Solo dígitos y sin el indicativo 57 (los clientes lo escriben de varias formas). */
  private nationalPhone(raw: string): string {
    const digits = (raw ?? '').replace(/[^0-9]/g, '');
    return digits.length === 12 && digits.startsWith('57') ? digits.slice(2) : digits;
  }

  private displayPhone(digits: string): string {
    return digits.length === 10
      ? `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}`
      : digits;
  }

  /** "Hoy, 2:15 p. m." → "hoy, 2:15 p. m." para leerse tras "Recibido". */
  private lowerFirst(text: string): string {
    return /^(Hoy|Ayer)/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text;
  }

  private todayIso(): string {
    const now = new Date();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${now.getFullYear()}-${m}-${d}`;
  }

  private async setStatus(order: Order, status: OrderStatus): Promise<void> {
    if (!order.id) {
      return;
    }
    try {
      await this.orderService.updateStatus(order.id, status);
      this.orders.update((list) =>
        list.map((o) =>
          o.id === order.id
            ? {
                ...o,
                status,
                paymentValidated: o.paymentValidated || status === 'payment_validated',
              }
            : o,
        ),
      );
    } catch (err) {
      console.error('No se pudo actualizar el estado', err);
    }
  }
}
