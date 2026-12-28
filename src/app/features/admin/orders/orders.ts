import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';

import { Order, OrderStatus, ORDER_STATUS_LABELS } from '../../../core/models/order.model';
import { AdminOrdersStore } from '../../../core/services/admin-orders.store';
import { DeliveryChange, MissingMigrationError, OrderChangedError } from '../../../core/services/order.service';
import { StatusSlider } from '../../../shared/components/status-slider/status-slider';
import { CopPipe } from '../../../shared/pipes/cop.pipe';
import { formatCop } from '../../../shared/utils/format';
import { AdmIcon } from '../shared/adm-icon';
import { AdmSheet } from '../shared/adm-sheet';
import {
  customerMessage,
  dayGroupLabel,
  deliveryChangeMessage,
  nationalPhone,
  OrderView,
  STATUS_TONES,
  todayIso,
  toOrderView,
  whatsappLink,
} from '../shared/order-view';
import { OrderDeliverySheet } from './order-delivery-sheet';

type TabKey = 'activos' | 'verificar' | 'preparar' | 'cocina' | 'camino' | 'historial';

interface TabDef {
  key: TabKey;
  label: string;
  statuses: OrderStatus[];
  /** Resalta el contador: hay algo que hacer en esta etapa. */
  alert?: boolean;
}

const TABS: TabDef[] = [
  { key: 'activos', label: 'Por atender', statuses: ['pending_payment', 'payment_validated', 'preparing', 'on_the_way'] },
  { key: 'verificar', label: 'Verificar pago', statuses: ['pending_payment'], alert: true },
  { key: 'preparar', label: 'Por preparar', statuses: ['payment_validated'] },
  { key: 'cocina', label: 'En cocina', statuses: ['preparing'] },
  { key: 'camino', label: 'En camino', statuses: ['on_the_way'] },
  { key: 'historial', label: 'Historial', statuses: ['delivered', 'cancelled'] },
];

const HISTORY_PAGE = 24;

interface DayGroup {
  key: string;
  label: string;
  late: boolean;
  views: OrderView[];
}

interface Toast {
  id: number;
  title: string;
  text: string;
  whatsappHref: string | null;
  error?: boolean;
}

/**
 * Pedidos por etapa del flujo: verificar pago → preparar → cocina →
 * en camino → entregado. Cada tarjeta trae todo para atenderlo y el
 * siguiente paso se confirma deslizando; luego se puede avisar al cliente.
 */
@Component({
  selector: 'app-orders',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CopPipe, StatusSlider, AdmIcon, AdmSheet, OrderDeliverySheet],
  template: `
    <header class="adm-pagehead">
      <div>
        <h1 class="adm-heading">Pedidos</h1>
        <p class="adm-subheading">Desliza cada pedido a su siguiente paso y avísale al cliente.</p>
      </div>
      <button
        type="button"
        class="adm-icon-btn shrink-0"
        (click)="refresh()"
        [disabled]="store.loading()"
        aria-label="Actualizar pedidos"
        title="Actualizar"
      >
        <adm-icon name="refresh" [class.animate-spin]="store.loading()" />
      </button>
    </header>

    <label class="adm-search mb-3 block">
      <adm-icon name="search" />
      <input
        type="search"
        class="adm-input"
        placeholder="Buscar por número, cliente o celular"
        [value]="query()"
        (input)="setQuery($any($event.target).value)"
        aria-label="Buscar pedidos"
      />
    </label>

    <div class="adm-scroller mb-1" role="tablist" aria-label="Etapas del pedido">
      @for (tab of tabs; track tab.key) {
        <button
          type="button"
          role="tab"
          class="adm-chip"
          [class.adm-chip-active]="activeTab() === tab.key"
          [attr.aria-selected]="activeTab() === tab.key"
          (click)="setTab(tab.key)"
        >
          {{ tab.label }}
          @if (tab.key !== 'historial') {
            <span class="adm-chip-count" [class.adm-chip-count-alert]="tab.alert && tabCount(tab) > 0 && activeTab() !== tab.key">
              {{ tabCount(tab) }}
            </span>
          }
        </button>
      }
    </div>

    @if (!store.loaded() && store.loading()) {
      <div class="adm-orders-grid mt-4">
        @for (i of [1, 2]; track i) {
          <div class="adm-card space-y-3 p-4">
            <div class="adm-skeleton h-3 w-24"></div>
            <div class="adm-skeleton h-6 w-40"></div>
            <div class="adm-skeleton h-20"></div>
            <div class="adm-skeleton h-12"></div>
          </div>
        }
      </div>
    } @else if (store.failed() && !store.loaded()) {
      <div class="adm-card adm-empty mt-4">
        <span class="adm-empty-icon"><adm-icon name="alert" /></span>
        <p class="adm-empty-title">No se pudieron cargar los pedidos</p>
        <p class="adm-empty-text">Revisa la conexión a internet e inténtalo de nuevo.</p>
        <button type="button" class="adm-btn-primary mt-4" (click)="refresh()">Reintentar</button>
      </div>
    } @else if (groups().length === 0) {
      <div class="adm-card adm-empty mt-4">
        <span class="adm-empty-icon"><adm-icon [name]="query() ? 'search' : 'check'" /></span>
        <p class="adm-empty-title">{{ emptyTitle() }}</p>
        <p class="adm-empty-text">{{ emptyText() }}</p>
        @if (query()) {
          <button type="button" class="adm-btn-ghost mt-4" (click)="setQuery('')">Limpiar búsqueda</button>
        }
      </div>
    } @else {
      @for (group of groups(); track group.key) {
        @if (group.label) {
          <div class="adm-day-head" [class.adm-day-head-late]="group.late">
            <h2>{{ group.label }}</h2>
            <span>{{ group.views.length }}</span>
          </div>
        }
        <div class="adm-orders-grid" [class.mt-4]="!group.label">
          @for (view of group.views; track view.order.id) {
            <article
              class="adm-card adm-oc"
              [attr.id]="'pedido-' + view.number"
              [class.adm-oc-focus]="focusId() === view.order.id"
              [class.adm-oc-late]="view.urgency === 'late'"
              [class.adm-oc-done]="!view.active"
            >
              <header class="adm-oc-top">
                <div class="min-w-0">
                  <p class="adm-oc-number">#{{ view.number }}</p>
                  <p class="adm-oc-name">{{ view.order.customerName }}</p>
                </div>
                <span class="adm-badge adm-badge-dot" [class]="'adm-tone-' + tones[view.order.status]">
                  {{ statusLabels[view.order.status] }}
                </span>
              </header>

              <div class="adm-oc-pills">
                <span
                  class="adm-pill"
                  [class.adm-tone-warning]="view.urgency === 'today'"
                  [class.adm-tone-danger]="view.urgency === 'late'"
                >
                  <adm-icon name="clock" />
                  {{ view.urgency === 'late' ? 'Atrasado · ' : '' }}{{ view.delivery || 'Sin fecha de entrega' }}
                </span>
                @if (view.hasParty) {
                  <span class="adm-pill" [class.adm-tone-accent]="view.fried">
                    <adm-icon [name]="view.fried ? 'flame' : 'products'" />
                    {{ view.fried ? 'Fritos' : 'Congelados' }}
                  </span>
                }
              </div>

              <section class="adm-oc-prep" aria-label="Preparación">
                <p class="adm-oc-prep-title">
                  <adm-icon name="pot" />
                  {{ view.prepSummary || 'Preparación' }}
                </p>
                @if (view.lines.length > 0) {
                  <ul class="adm-oc-items">
                    @for (line of view.lines; track $index) {
                      <li>
                        <span class="adm-oc-qty">{{ line.item.quantity }}×</span>
                        <span class="min-w-0 flex-1">
                          {{ line.item.productName }}
                          @if (line.totalUnits) {
                            <span class="adm-oc-units">{{ line.totalUnits }} und</span>
                          }
                        </span>
                        <span class="adm-oc-amount">{{ line.item.subtotal | cop }}</span>
                      </li>
                    }
                  </ul>
                } @else {
                  <p class="adm-text-muted mt-1 text-xs">Sin detalle de productos.</p>
                }
                @if (view.hasBreakfast) {
                  <p class="adm-text-muted mt-2 text-xs">Desayunos: congelados, tamaño grande.</p>
                }
              </section>

              @if (view.order.notes) {
                <div class="adm-oc-note">
                  <adm-icon name="note" />
                  <p class="min-w-0 flex-1">{{ view.order.notes }}</p>
                </div>
              }

              <section class="adm-oc-place" aria-label="Entrega">
                <p class="adm-oc-address">{{ view.order.address }}</p>
                <p class="adm-oc-zone">
                  {{ view.phoneDisplay }}
                  @if (view.order.shippingLabel) {
                    · <span [class.adm-oc-warn]="view.shippingToConfirm">{{ view.order.shippingLabel }}</span>
                  }
                </p>
                @if (view.active && view.order.shippingReview) {
                  <p class="adm-oc-zone adm-oc-warn">Lo que se cobró de domicilio no cuadra con la dirección.</p>
                }
                <div class="adm-oc-actions">
                  <a class="adm-oc-act" [href]="view.telHref" aria-label="Llamar al cliente">
                    <adm-icon name="phone" /> Llamar
                  </a>
                  <a class="adm-oc-act adm-oc-act-wa" [href]="view.whatsappHref" target="_blank" rel="noopener" aria-label="Escribir al cliente por WhatsApp">
                    <adm-icon name="whatsapp" /> WhatsApp
                  </a>
                  <a class="adm-oc-act" [href]="view.mapHref" target="_blank" rel="noopener" aria-label="Ver la dirección en el mapa">
                    <adm-icon name="map" /> Mapa
                  </a>
                </div>
                @if (view.active) {
                  <button type="button" class="adm-oc-edit" [class.adm-oc-edit-warn]="view.shippingToConfirm" (click)="editing.set(view)">
                    <adm-icon [name]="view.shippingToConfirm ? 'alert' : 'edit'" />
                    {{ view.shippingToConfirm ? 'Verificar dirección y domicilio' : 'Corregir dirección o domicilio' }}
                  </button>
                }
              </section>

              <section class="adm-oc-money" aria-label="Pago">
                <div class="adm-oc-total">
                  <div>
                    <p class="adm-text-muted text-xs font-semibold">Total</p>
                    <p class="adm-oc-total-value">{{ view.order.total | cop }}</p>
                  </div>
                  @if (view.order.status !== 'cancelled') {
                    <span class="adm-badge" [class]="view.paid ? 'adm-tone-success' : 'adm-tone-warning'">
                      <adm-icon [name]="view.paid ? 'check' : 'wallet'" class="!h-3.5 !w-3.5" />
                      {{ view.paymentLabel }} · {{ view.paid ? 'verificado' : 'por verificar' }}
                    </span>
                  } @else if (view.paid) {
                    <!-- Se canceló después de confirmar el pago: hay que devolver el dinero. -->
                    <span class="adm-badge adm-tone-danger">
                      <adm-icon name="wallet" class="!h-3.5 !w-3.5" />
                      {{ view.paymentLabel }} · pago por devolver
                    </span>
                  }
                </div>
                <p class="adm-oc-breakdown">
                  Productos {{ view.productsSubtotal | cop }}
                  @if (view.fryLine) {
                    · Fritas {{ view.fryLine.subtotal | cop }}
                  }
                  · Domicilio {{ view.order.shippingCost > 0 ? (view.order.shippingCost | cop) : view.shippingToConfirm ? 'por confirmar' : 'gratis' }}
                </p>
                @if (view.balance !== 0) {
                  <div class="adm-oc-balance" [class.adm-oc-balance-refund]="view.balance < 0">
                    <p>
                      {{ view.balance > 0 ? 'Falta cobrar' : 'Por devolver' }}
                      <strong>{{ (view.balance > 0 ? view.balance : -view.balance) | cop }}</strong>
                    </p>
                    <button type="button" class="adm-oc-act" (click)="settling.set(view)">
                      <adm-icon name="check" /> {{ view.balance > 0 ? 'Ya lo recibí' : 'Ya lo devolví' }}
                    </button>
                  </div>
                }
                @if (view.order.couponCode) {
                  <p class="adm-oc-coupon">
                    <adm-icon name="ticket" />
                    Cupón {{ view.order.couponCode }}
                    @if (view.order.shippingDiscount) {
                      · domicilio gratis ({{ view.order.shippingDiscount | cop }})
                    }
                  </p>
                }
                @if (view.order.receiptUrl) {
                  <a class="adm-oc-receipt" [href]="view.order.receiptUrl" target="_blank" rel="noopener">
                    <adm-icon name="receipt" /> Ver comprobante
                  </a>
                }
              </section>

              <footer class="adm-oc-foot">
                <app-status-slider [status]="view.order.status" [disabled]="busyId() === view.order.id" (advance)="advance(view, $event)" />
                <div class="adm-oc-foot-meta">
                  <span>Recibido {{ view.received }}</span>
                  @if (view.active) {
                    <button type="button" class="adm-oc-cancel" (click)="askCancel(view)">Cancelar pedido</button>
                  }
                </div>
              </footer>
            </article>
          }
        </div>
      }

      @if (hiddenHistory() > 0) {
        <div class="mt-5 flex justify-center">
          <button type="button" class="adm-btn-ghost" (click)="historyLimit.set(historyLimit() + historyPage)">
            Ver {{ hiddenHistory() > historyPage ? historyPage : hiddenHistory() }} más
          </button>
        </div>
      } @else if (activeTab() === 'historial' && store.hasMoreHistory()) {
        <div class="mt-5 flex justify-center">
          <button type="button" class="adm-btn-ghost" [disabled]="loadingMore()" (click)="loadMoreHistory()">
            {{ loadingMore() ? 'Cargando…' : 'Ver pedidos anteriores' }}
          </button>
        </div>
      }
    }

    @if (cancelling(); as view) {
      <adm-sheet #sheet labelledBy="cancel-title" (closed)="cancelling.set(null)">
          <div class="p-6 pt-2 sm:pt-7">
            <h2 id="cancel-title" class="adm-sheet-title">¿Cancelar el pedido #{{ view.number }}?</h2>
            <p class="adm-text-secondary mt-2 text-sm leading-relaxed">
              {{ view.order.customerName }} · {{ view.order.total | cop }}. El pedido sale de la lista y no se puede reactivar.
              Después podrás avisarle al cliente por WhatsApp.
            </p>
            @if (view.paid) {
              <p class="adm-alert adm-alert-warning mt-3 text-sm">
                Este pedido ya tiene el pago confirmado: recuerda devolverle {{ view.amountPaid | cop }} al cliente.
              </p>
            }
            <div class="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" class="adm-btn-ghost" (click)="sheet.dismiss()">Volver</button>
              <button
                type="button"
                class="adm-btn-danger-solid"
                [disabled]="busyId() === view.order.id"
                (click)="confirmCancel(view); sheet.dismiss()"
              >
                Sí, cancelar pedido
              </button>
            </div>
          </div>
      </adm-sheet>
    }

    @if (editing(); as view) {
      <app-order-delivery-sheet
        [view]="view"
        [saving]="busyId() === view.order.id"
        (save)="saveDelivery(view, $event)"
        (closed)="editing.set(null)"
      />
    }

    @if (settling(); as view) {
      <adm-sheet #settleSheet labelledBy="settle-title" (closed)="settling.set(null)">
        <div class="p-6 pt-2 sm:pt-7">
          <h2 id="settle-title" class="adm-sheet-title">
            ¿{{ view.balance > 0 ? 'Recibiste' : 'Devolviste' }} {{ (view.balance > 0 ? view.balance : -view.balance) | cop }}?
          </h2>
          <p class="adm-text-secondary mt-2 text-sm leading-relaxed">
            Domicilio del pedido #{{ view.number }} de {{ view.order.customerName }}.
            El pedido quedará sin saldo pendiente.
          </p>
          <div class="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button type="button" class="adm-btn-ghost" (click)="settleSheet.dismiss()">Volver</button>
            <button
              type="button"
              class="adm-btn-primary"
              [disabled]="busyId() === view.order.id"
              (click)="settle(view); settleSheet.dismiss()"
            >
              {{ view.balance > 0 ? 'Sí, ya lo recibí' : 'Sí, ya lo devolví' }}
            </button>
          </div>
        </div>
      </adm-sheet>
    }

    @if (toast(); as t) {
      <div class="adm-toast adm-float-bottom" role="status" aria-live="polite">
        <p class="adm-toast-text">
          <strong>{{ t.title }}</strong>
          {{ t.text }}
        </p>
        @if (t.whatsappHref) {
          <a class="adm-toast-action" [href]="t.whatsappHref" target="_blank" rel="noopener" (click)="dismissToast()">
            <adm-icon name="whatsapp" /> Avisar
          </a>
        }
        <button type="button" class="adm-toast-close" (click)="dismissToast()" aria-label="Cerrar aviso">
          <adm-icon name="close" />
        </button>
      </div>
    }
  `,
})
export class Orders {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  readonly store = inject(AdminOrdersStore);

  readonly tabs = TABS;
  readonly statusLabels = ORDER_STATUS_LABELS;
  readonly tones = STATUS_TONES;
  readonly historyPage = HISTORY_PAGE;

  private readonly params = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });

  readonly activeTab = computed<TabKey>(() => {
    const key = this.params().get('ver') as TabKey | null;
    return TABS.some((t) => t.key === key) ? (key as TabKey) : 'activos';
  });

  /** Búsqueda local (inmediata); la URL se actualiza para poder compartirla. */
  private lastUrlQuery = this.route.snapshot.queryParamMap.get('q') ?? '';
  readonly query = signal(this.lastUrlQuery);

  readonly historyLimit = signal(HISTORY_PAGE);
  readonly busyId = signal<string | null>(null);
  readonly cancelling = signal<OrderView | null>(null);
  /** Pedido al que se le corrige la dirección o el domicilio. */
  readonly editing = signal<OrderView | null>(null);
  /** Pedido cuyo saldo se va a marcar como cobrado o devuelto. */
  readonly settling = signal<OrderView | null>(null);
  private readonly deliverySheet = viewChild(OrderDeliverySheet);
  readonly toast = signal<Toast | null>(null);
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private toastSeq = 0;
  /** Pedido abierto desde una notificación: se resalta unos segundos. */
  readonly focusId = signal<string | null>(null);
  private focusTimer: ReturnType<typeof setTimeout> | null = null;
  private focusRetried = false;
  private focusSearching = false;
  readonly loadingMore = signal(false);

  private readonly views = computed(() => {
    const today = todayIso();
    return this.store.orders().map((order) => toOrderView(order, today));
  });

  private readonly searched = computed(() => {
    const q = this.query().trim().toLowerCase().replace(/^#/, '');
    if (!q) {
      return this.views();
    }
    const digits = q.replace(/[^0-9]/g, '');
    return this.views().filter(
      (v) =>
        v.number.toLowerCase().includes(q) ||
        v.order.customerName.toLowerCase().includes(q) ||
        (digits.length >= 4 && nationalPhone(v.order.customerPhone).includes(digits)),
    );
  });

  private readonly inTab = computed(() => {
    const tab = TABS.find((t) => t.key === this.activeTab()) ?? TABS[0];
    return this.searched().filter((v) => tab.statuses.includes(v.order.status));
  });

  readonly hiddenHistory = computed(() =>
    this.activeTab() === 'historial' ? Math.max(0, this.inTab().length - this.historyLimit()) : 0,
  );

  readonly groups = computed<DayGroup[]>(() => {
    const list = this.inTab();
    if (this.activeTab() === 'historial') {
      const recent = [...list]
        .sort((a, b) => (b.order.updatedAt ?? b.order.createdAt ?? '').localeCompare(a.order.updatedAt ?? a.order.createdAt ?? ''))
        .slice(0, this.historyLimit());
      return recent.length ? [{ key: 'historial', label: '', late: false, views: recent }] : [];
    }

    const today = todayIso();
    const sorted = [...list].sort((a, b) => a.sortKey.localeCompare(b.sortKey));
    const groups: DayGroup[] = [];
    for (const view of sorted) {
      const label = dayGroupLabel(view.dateIso, today);
      const last = groups[groups.length - 1];
      if (last && last.label === label) {
        last.views.push(view);
      } else {
        groups.push({ key: label, label, late: label === 'Atrasados', views: [view] });
      }
    }
    return groups;
  });

  readonly emptyTitle = computed(() => {
    if (this.query()) {
      return 'Sin resultados';
    }
    switch (this.activeTab()) {
      case 'verificar':
        return 'No hay pagos por verificar';
      case 'preparar':
        return 'Nada por preparar';
      case 'cocina':
        return 'Nada en cocina';
      case 'camino':
        return 'Nada en camino';
      case 'historial':
        return 'Aún no hay historial';
      default:
        return 'Todo al día';
    }
  });

  readonly emptyText = computed(() =>
    this.query()
      ? `Ningún pedido coincide con “${this.query()}” en esta pestaña.`
      : this.activeTab() === 'historial'
        ? 'Aquí quedan los pedidos entregados y cancelados.'
        : 'Cuando llegue un pedido sonará una alerta y aparecerá aquí.',
  );

  constructor() {
    this.store.start();
    // Si llega una búsqueda por enlace (por ejemplo, desde Inicio), se aplica.
    effect(() => {
      const fromUrl = this.params().get('q') ?? '';
      if (fromUrl !== this.lastUrlQuery) {
        this.lastUrlQuery = fromUrl;
        this.query.set(fromUrl);
      }
    });
    // ?pedido=1234 (notificación o aviso): abre la pestaña del pedido y lo muestra.
    effect(() => {
      const wanted = this.params().get('pedido');
      const loaded = this.store.loaded();
      this.store.orders();
      if (wanted && loaded) {
        untracked(() => this.focusOrder(wanted));
      }
    });
    inject(DestroyRef).onDestroy(() => {
      this.clearToastTimer();
      if (this.focusTimer) {
        clearTimeout(this.focusTimer);
      }
    });
  }

  tabCount(tab: TabDef): number {
    const counts = this.store.counts();
    return tab.statuses.reduce((acc, status) => acc + counts[status], 0);
  }

  setTab(key: TabKey): void {
    this.historyLimit.set(HISTORY_PAGE);
    this.updateParams({ ver: key === 'activos' ? null : key });
  }

  setQuery(value: string): void {
    this.query.set(value);
    this.lastUrlQuery = value.trim() ? value : '';
    this.updateParams({ q: value.trim() ? value : null });
  }

  refresh(): void {
    void this.store.load();
  }

  async loadMoreHistory(): Promise<void> {
    if (this.loadingMore()) {
      return;
    }
    this.loadingMore.set(true);
    // Muestra una página más desde lo que ya se veía (el límite local puede
    // ir por delante de lo cargado).
    const shown = Math.min(this.historyLimit(), this.inTab().length);
    try {
      await this.store.loadMoreHistory();
      this.historyLimit.set(shown + this.historyPage);
    } finally {
      this.loadingMore.set(false);
    }
  }

  async advance(view: OrderView, next: OrderStatus): Promise<void> {
    await this.changeStatus(view, next);
  }

  askCancel(view: OrderView): void {
    this.cancelling.set(view);
  }

  async confirmCancel(view: OrderView): Promise<void> {
    await this.changeStatus(view, 'cancelled');
  }

  async saveDelivery(view: OrderView, change: DeliveryChange): Promise<void> {
    await this.write(view, () => this.store.setDelivery(view.order, change), () => {
      this.deliverySheet()?.dismiss();
      const order = this.store.orders().find((o) => o.id === view.order.id);
      if (!order) {
        return;
      }
      const fresh = toOrderView(order);
      const paidMore = fresh.balance > 0 ? ' Queda pendiente en la tarjeta.' : '';
      this.showToast({
        title: `#${view.number} · Entrega actualizada`,
        text: `Total ${formatCop(order.total)}.${paidMore} ¿Le avisas a ${view.firstName || 'el cliente'}?`,
        whatsappHref: whatsappLink(
          nationalPhone(order.customerPhone),
          deliveryChangeMessage(fresh, view.order.total),
        ),
      });
    });
  }

  async settle(view: OrderView): Promise<void> {
    await this.write(view, () => this.store.settleBalance(view.order), () =>
      this.showToast({
        title: `#${view.number} · Sin saldo pendiente`,
        text: view.balance > 0 ? 'El domicilio ya cuenta en las ventas.' : 'Quedó registrada la devolución.',
        whatsappHref: null,
      }),
    );
  }

  /** Guarda un cambio del pedido bloqueando la tarjeta y explica el error si falla. */
  private async write(view: OrderView, action: () => Promise<void>, done: () => void): Promise<void> {
    if (!view.order.id || this.busyId()) {
      return;
    }
    this.busyId.set(view.order.id);
    try {
      await action();
      done();
    } catch (err) {
      console.error('No se pudo guardar el cambio del pedido', err);
      const changed = err instanceof OrderChangedError;
      if (changed) {
        // La hoja muestra datos viejos: se cierra para volver a abrirla con los actuales.
        this.deliverySheet()?.dismiss();
      }
      this.showToast({
        title: changed ? `El pedido #${view.number} ya había cambiado` : 'No se pudo guardar el cambio',
        text: changed
          ? 'Se actualizó desde otro dispositivo. Revísalo e inténtalo de nuevo.'
          : err instanceof MissingMigrationError
            ? 'Falta correr la migración 20261223 en Supabase.'
            : 'Revisa la conexión e inténtalo de nuevo.',
        whatsappHref: null,
        error: true,
      });
    } finally {
      this.busyId.set(null);
    }
  }

  dismissToast(): void {
    this.clearToastTimer();
    this.toast.set(null);
  }

  private async changeStatus(view: OrderView, status: OrderStatus): Promise<void> {
    // Un segundo toque mientras se guarda no repite el cambio.
    if (!view.order.id || this.busyId() === view.order.id) {
      return;
    }
    this.busyId.set(view.order.id);
    try {
      await this.store.setStatus(view.order, status);
      const updated: Order = { ...view.order, status };
      const fresh = toOrderView(updated);
      const message = customerMessage(fresh, status, updated.total);
      this.showToast({
        title: `#${view.number} · ${ORDER_STATUS_LABELS[status]}`,
        text: `¿Le avisas a ${view.firstName || 'el cliente'}?`,
        whatsappHref: whatsappLink(nationalPhone(updated.customerPhone), message),
      });
      if ('vibrate' in navigator) {
        navigator.vibrate(30);
      }
    } catch (err) {
      console.error('No se pudo actualizar el estado', err);
      const changed = err instanceof OrderChangedError;
      this.showToast({
        title: changed ? `El pedido #${view.number} ya había cambiado` : 'No se pudo actualizar el pedido',
        text: changed
          ? 'Se actualizó desde otro dispositivo. Ya cargamos su estado actual.'
          : 'Revisa la conexión e inténtalo de nuevo.',
        whatsappHref: null,
        error: true,
      });
    } finally {
      this.busyId.set(null);
    }
  }

  private showToast(toast: Omit<Toast, 'id'>): void {
    this.clearToastTimer();
    this.toast.set({ ...toast, id: ++this.toastSeq });
    this.toastTimer = setTimeout(() => this.toast.set(null), 9000);
  }

  private clearToastTimer(): void {
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
  }

  private focusOrder(wanted: string): void {
    const number = wanted.replace(/^#/, '').trim().toLowerCase();
    const view = this.views().find((v) => v.number.toLowerCase() === number);

    if (!view) {
      // Ya se está buscando en el servidor: un cambio en vivo de la lista no
      // debe concluir antes de tiempo que el pedido no existe.
      if (this.focusSearching) {
        return;
      }
      // Puede que el pedido acabe de entrar o sea viejo (fuera del historial
      // cargado): se busca en el servidor una vez.
      if (!this.focusRetried) {
        this.focusRetried = true;
        this.focusSearching = true;
        void this.store.ensureOrder(wanted).then((found) => {
          this.focusSearching = false;
          if (found) {
            return;
          }
          this.focusRetried = false;
          this.updateParams({ pedido: null });
          this.showToast(
            found === null
              ? {
                  title: `No pudimos abrir el pedido #${wanted}`,
                  text: 'Revisa la conexión e inténtalo de nuevo.',
                  whatsappHref: null,
                  error: true,
                }
              : {
                  title: `No encontramos el pedido #${wanted}`,
                  text: 'Puede que lo hayan eliminado.',
                  whatsappHref: null,
                  error: true,
                },
          );
        });
        return;
      }
      this.focusRetried = false;
      this.updateParams({ pedido: null });
      this.showToast({
        title: `No encontramos el pedido #${wanted}`,
        text: 'Puede que lo hayan eliminado.',
        whatsappHref: null,
        error: true,
      });
      return;
    }
    this.focusRetried = false;

    const current = TABS.find((t) => t.key === this.activeTab()) ?? TABS[0];
    const tab: TabKey = current.statuses.includes(view.order.status)
      ? current.key
      : view.active
        ? 'activos'
        : 'historial';
    if (tab === 'historial') {
      const position = [...this.views()]
        .filter((v) => !v.active)
        .sort((a, b) => (b.order.updatedAt ?? b.order.createdAt ?? '').localeCompare(a.order.updatedAt ?? a.order.createdAt ?? ''))
        .findIndex((v) => v.order.id === view.order.id);
      this.historyLimit.set(Math.max(HISTORY_PAGE, position + 1));
    }

    this.query.set('');
    this.lastUrlQuery = '';
    this.updateParams({ pedido: null, q: null, ver: tab === 'activos' ? null : tab });

    this.focusId.set(view.order.id ?? null);
    if (this.focusTimer) {
      clearTimeout(this.focusTimer);
    }
    // Espera a que la pestaña pinte la tarjeta y la centra en pantalla.
    setTimeout(() => {
      document.getElementById(`pedido-${view.number}`)?.scrollIntoView({
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
        block: 'center',
      });
    }, 120);
    this.focusTimer = setTimeout(() => this.focusId.set(null), 4000);
  }

  private updateParams(params: Record<string, string | null>): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: params,
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }
}
