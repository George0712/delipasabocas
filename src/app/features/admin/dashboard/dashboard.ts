import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  OnInit,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';

import { DashboardMetrics, ORDER_STATUS_LABELS } from '../../../core/models/order.model';
import { AdminOrdersStore } from '../../../core/services/admin-orders.store';
import { OrderService } from '../../../core/services/order.service';
import { CopPipe } from '../../../shared/pipes/cop.pipe';
import { formatCop } from '../../../shared/utils/format';
import { AdmIcon, AdmIconName } from '../shared/adm-icon';
import { AdmPushCard } from '../shared/adm-push-card';
import { addDaysIso, OrderView, STATUS_TONES, todayIso, toOrderView } from '../shared/order-view';

interface TodoTile {
  key: string;
  label: string;
  hint: string;
  value: number;
  icon: AdmIconName;
  tone: string;
}

const WEEKDAYS_SHORT = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const MONTHS = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];
const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

/**
 * Últimas métricas vistas: al volver a Inicio se muestran de una vez y se
 * refrescan en silencio, en vez del esqueleto en cada visita.
 */
let lastMetrics: DashboardMetrics | null = null;

/**
 * Inicio del panel: qué hay que hacer ahora (pagos, cocina, envíos), la
 * agenda de entregas y cómo van las ventas.
 */
@Component({
  selector: 'app-dashboard',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CopPipe, RouterLink, AdmIcon, AdmPushCard],
  template: `
    <header class="mb-5">
      <p class="adm-eyebrow">{{ dateLabel() }}</p>
      <h1 class="adm-heading mt-1.5">{{ greeting() }}</h1>
      <p class="adm-subheading">{{ summary() }}</p>
    </header>

    <adm-push-card [compact]="true" />

    @if (lateCount() > 0) {
      <a routerLink="/admin/pedidos" [queryParams]="{ ver: 'activos' }" class="adm-alert adm-alert-error mb-4 flex items-center gap-3">
        <adm-icon name="alert" />
        <span class="min-w-0 flex-1">
          <strong>{{ lateCount() }} {{ lateCount() === 1 ? 'pedido atrasado' : 'pedidos atrasados' }}.</strong>
          Su fecha de entrega ya pasó y no se han entregado.
        </span>
        <adm-icon name="chevron" />
      </a>
    }

    <div class="adm-todo adm-stagger">
      @for (tile of tiles(); track tile.key) {
        <a
          routerLink="/admin/pedidos"
          [queryParams]="{ ver: tile.key }"
          class="adm-card adm-todo-item"
          [class.adm-todo-zero]="tile.value === 0"
        >
          <span class="adm-todo-icon" [class]="'adm-tone-' + tile.tone"><adm-icon [name]="tile.icon" /></span>
          <span class="adm-todo-value">{{ store.loaded() ? tile.value : '–' }}</span>
          <span class="adm-todo-label">{{ tile.label }}</span>
          <span class="adm-todo-hint">{{ tile.hint }}</span>
        </a>
      }
    </div>

    <div class="grid grid-cols-1 gap-x-5 lg:grid-cols-2">
      <section>
        <div class="adm-section-head">
          <h2 class="adm-section-title">Entregas de hoy</h2>
          <a routerLink="/admin/pedidos" [queryParams]="{ ver: 'activos' }" class="adm-link">
            Ver pedidos <adm-icon name="chevron" />
          </a>
        </div>
        @if (!store.loaded()) {
          <div class="adm-card space-y-3 p-4">
            <div class="adm-skeleton h-10"></div>
            <div class="adm-skeleton h-10"></div>
          </div>
        } @else if (today().length === 0) {
          <div class="adm-card adm-empty">
            <span class="adm-empty-icon"><adm-icon name="check" /></span>
            <p class="adm-empty-title">Nada para entregar hoy</p>
            <p class="adm-empty-text">Cuando haya pedidos para hoy, aparecen aquí en orden de hora.</p>
          </div>
        } @else {
          <div class="adm-card adm-agenda">
            @for (view of today(); track view.order.id) {
              <a
                routerLink="/admin/pedidos"
                [queryParams]="{ pedido: view.number }"
                class="adm-agenda-row"
                [class.adm-agenda-late]="view.urgency === 'late'"
              >
                <span class="adm-agenda-time">
                  {{ view.timeLabel || 'Sin hora' }}
                  @if (view.urgency === 'late') {
                    <small>{{ shortDay(view.dateIso) }}</small>
                  }
                </span>
                <span class="adm-agenda-body">
                  <span class="adm-agenda-name block">{{ view.order.customerName }}</span>
                  <span class="adm-agenda-meta block">
                    <span class="adm-agenda-status" [class]="'adm-ink-' + tones[view.order.status]">{{ statusLabels[view.order.status] }}</span>
                    · {{ view.prepSummary || ('#' + view.number) }}
                  </span>
                </span>
                <adm-icon name="chevron" />
              </a>
            }
          </div>
        }
      </section>

      <section>
        <div class="adm-section-head">
          <h2 class="adm-section-title">Próximos días</h2>
        </div>
        @if (!store.loaded()) {
          <div class="adm-card space-y-3 p-4">
            <div class="adm-skeleton h-10"></div>
            <div class="adm-skeleton h-10"></div>
          </div>
        } @else if (upcoming().length === 0) {
          <div class="adm-card adm-empty">
            <span class="adm-empty-icon"><adm-icon name="clock" /></span>
            <p class="adm-empty-title">Sin pedidos agendados</p>
            <p class="adm-empty-text">Los pedidos para los próximos 7 días aparecen aquí para planear la producción.</p>
          </div>
        } @else {
          <div class="adm-card adm-agenda">
            @for (view of upcoming(); track view.order.id) {
              <a routerLink="/admin/pedidos" [queryParams]="{ pedido: view.number }" class="adm-agenda-row">
                <span class="adm-agenda-time">
                  {{ shortDay(view.dateIso) }}
                  <small>{{ view.timeLabel || 'Sin hora' }}</small>
                </span>
                <span class="adm-agenda-body">
                  <span class="adm-agenda-name block">{{ view.order.customerName }}</span>
                  <span class="adm-agenda-meta block">
                    <span class="adm-agenda-status" [class]="'adm-ink-' + tones[view.order.status]">{{ statusLabels[view.order.status] }}</span>
                    · {{ view.prepSummary || ('#' + view.number) }}
                  </span>
                </span>
                <adm-icon name="chevron" />
              </a>
            }
          </div>
          @if (upcomingUnits() > 0) {
            <p class="adm-text-muted mt-2 px-1 text-xs">
              Producción de la semana: <strong class="adm-text">{{ upcomingUnits() }} und</strong> en pedidos confirmados y por confirmar.
            </p>
          }
        }
      </section>
    </div>

    <div class="adm-section-head">
      <h2 class="adm-section-title">Ventas</h2>
    </div>

    @if (metricsLoading()) {
      <div class="adm-kpis">
        @for (i of [1, 2, 3, 4]; track i) {
          <div class="adm-card adm-kpi"><div class="adm-skeleton h-3 w-20"></div><div class="adm-skeleton mt-3 h-6 w-28"></div></div>
        }
      </div>
    } @else if (metrics(); as m) {
      <div class="adm-kpis adm-stagger">
        <div class="adm-card-kpi adm-kpi">
          <p class="adm-kpi-label">Ventas del mes</p>
          <p class="adm-kpi-value">{{ m.revenue_month | cop }}</p>
          <p class="adm-kpi-sub">{{ weekTotalLabel() }}</p>
          @if (m.shipping_month) {
            <p class="adm-kpi-sub">Incluye {{ m.shipping_month | cop }} de domicilios</p>
          }
          @if (m.pending_revenue) {
            <p class="adm-kpi-sub">+ {{ m.pending_revenue | cop }} por confirmar pago</p>
          }
        </div>
        <div class="adm-card adm-kpi">
          <p class="adm-kpi-label">Ticket promedio</p>
          <p class="adm-kpi-value">{{ m.avg_ticket | cop }}</p>
          <p class="adm-kpi-sub">Por pedido con pago confirmado</p>
        </div>
        <div class="adm-card adm-kpi">
          <p class="adm-kpi-label">Ventas totales</p>
          <p class="adm-kpi-value">{{ m.revenue | cop }}</p>
          <p class="adm-kpi-sub">{{ m.delivered }} {{ m.delivered === 1 ? 'entregado' : 'entregados' }}</p>
          @if (m.shipping_total) {
            <p class="adm-kpi-sub">Incluye {{ m.shipping_total | cop }} de domicilios</p>
          }
        </div>
        <div class="adm-card adm-kpi">
          <p class="adm-kpi-label">Clientes</p>
          <p class="adm-kpi-value">{{ m.customers }}</p>
          <p class="adm-kpi-sub">{{ m.cancelled }} {{ m.cancelled === 1 ? 'cancelado' : 'cancelados' }}</p>
        </div>
      </div>

      <div class="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-5">
        <div class="adm-card p-5 lg:col-span-3">
          <div class="flex items-baseline justify-between gap-3">
            <h3 class="adm-text text-sm font-semibold">Últimos 7 días</h3>
            <span class="adm-text-muted text-xs">{{ weekTotal() | cop }}</span>
          </div>
          <div class="adm-chart mt-5" role="img" [attr.aria-label]="'Ventas de los últimos 7 días: ' + weekTotalLabel()">
            @for (point of m.sales_7d; track point.day; let last = $last) {
              <div class="adm-chart-col">
                <span class="adm-chart-value">{{ point.total > 0 ? compact(point.total) : '' }}</span>
                <div class="adm-chart-track">
                  <div
                    class="adm-bar"
                    [class.adm-bar-today]="last"
                    [style.height.%]="barHeight(point.total)"
                    [style.min-height.px]="4"
                  ></div>
                </div>
                <span class="adm-chart-day">{{ dayLabel(point.day) }}</span>
              </div>
            }
          </div>
        </div>

        <div class="adm-card p-5 lg:col-span-2">
          <h3 class="adm-text text-sm font-semibold">Más vendidos</h3>
          @if (m.top_products.length === 0) {
            <p class="adm-text-muted mt-4 text-sm">Aún no hay ventas para comparar.</p>
          } @else {
            <ul class="adm-rank mt-4">
              @for (tp of m.top_products; track tp.name) {
                <li>
                  <div class="mb-1.5 flex items-center justify-between gap-2 text-xs">
                    <span class="adm-text-secondary truncate font-medium">{{ tp.name }}</span>
                    <span class="adm-text shrink-0 font-bold">{{ tp.qty }}</span>
                  </div>
                  <div class="adm-rank-bar"><span [style.width.%]="topWidth(tp.qty)"></span></div>
                </li>
              }
            </ul>
          }
        </div>
      </div>
    } @else {
      <p class="adm-alert adm-alert-warning">No se pudieron cargar las ventas. Revisa la conexión e inténtalo de nuevo.</p>
    }
  `,
})
export class Dashboard implements OnInit {
  private readonly orderService = inject(OrderService);
  readonly store = inject(AdminOrdersStore);

  readonly statusLabels = ORDER_STATUS_LABELS;
  readonly tones = STATUS_TONES;
  readonly metrics = signal<DashboardMetrics | null>(lastMetrics);
  readonly metricsLoading = signal(lastMetrics === null);

  /** Se recalculan al volver a la app (la PWA puede quedar abierta días). */
  private readonly now = signal(new Date());
  readonly greeting = computed(() => this.greetingFor(this.now()));
  readonly dateLabel = computed(() => this.longDate(this.now()));

  private readonly views = computed<OrderView[]>(() => {
    const today = todayIso();
    return this.store
      .orders()
      .map((order) => toOrderView(order, today))
      .filter((view) => view.active)
      .sort((a, b) => a.sortKey.localeCompare(b.sortKey));
  });

  readonly lateCount = computed(() => this.views().filter((v) => v.urgency === 'late').length);

  /** Atrasados primero y luego los de hoy, por hora. */
  readonly today = computed(() => this.views().filter((v) => v.urgency !== null));

  private readonly week = computed(() => {
    const today = todayIso();
    const limit = addDaysIso(today, 7);
    return this.views().filter((v) => v.dateIso > today && v.dateIso <= limit);
  });

  readonly upcoming = computed(() => this.week().slice(0, 8));

  /** Toda la semana, no solo los 8 que caben en la lista. */
  readonly upcomingUnits = computed(() =>
    this.week().reduce((acc, v) => acc + v.partyUnits + v.breakfastUnits, 0),
  );

  readonly tiles = computed<TodoTile[]>(() => {
    const c = this.store.counts();
    return [
      { key: 'verificar', label: 'Pagos por verificar', hint: 'Revisa el comprobante', value: c.pending_payment, icon: 'wallet', tone: 'warning' },
      { key: 'preparar', label: 'Por preparar', hint: 'Pago confirmado', value: c.payment_validated, icon: 'pot', tone: 'info' },
      { key: 'cocina', label: 'En cocina', hint: 'Listos para enviar', value: c.preparing, icon: 'flame', tone: 'accent' },
      { key: 'camino', label: 'En camino', hint: 'Por entregar', value: c.on_the_way, icon: 'truck', tone: 'blue' },
    ];
  });

  readonly summary = computed(() => {
    if (!this.store.loaded()) {
      return 'Revisando tus pedidos…';
    }
    const todayCount = this.today().filter((v) => v.urgency === 'today').length;
    const pending = this.store.counts().pending_payment;
    const parts: string[] = [];
    if (todayCount > 0) {
      parts.push(`${todayCount} ${todayCount === 1 ? 'entrega' : 'entregas'} hoy`);
    }
    if (pending > 0) {
      parts.push(`${pending} ${pending === 1 ? 'pago' : 'pagos'} por verificar`);
    }
    if (parts.length === 0) {
      return this.store.activeCount() > 0
        ? 'Todo al día por ahora. Tus próximos pedidos están abajo.'
        : 'Todo al día. Aquí verás los pedidos apenas lleguen.';
    }
    return `Tienes ${parts.join(' y ')}.`;
  });

  readonly weekTotal = computed(() =>
    (this.metrics()?.sales_7d ?? []).reduce((acc, point) => acc + point.total, 0),
  );

  readonly weekTotalLabel = computed(() => `${formatCop(this.weekTotal())} en los últimos 7 días`);

  private readonly maxSales = computed(() =>
    Math.max(...(this.metrics()?.sales_7d ?? []).map((s) => s.total), 1),
  );

  private readonly maxQty = computed(() =>
    Math.max(...(this.metrics()?.top_products ?? []).map((t) => t.qty), 1),
  );

  private refreshTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    // Un pedido que cambia (pago validado, entregado…) mueve las ventas.
    let first = true;
    effect(() => {
      this.store.orders();
      if (first) {
        first = false;
        return;
      }
      this.scheduleRefresh();
    });
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        this.now.set(new Date());
        this.scheduleRefresh();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    inject(DestroyRef).onDestroy(() => {
      document.removeEventListener('visibilitychange', onVisible);
      if (this.refreshTimer) {
        clearTimeout(this.refreshTimer);
      }
    });
  }

  ngOnInit(): void {
    void this.loadMetrics();
  }

  private scheduleRefresh(): void {
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
    }
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null;
      void this.loadMetrics();
    }, 1500);
  }

  private async loadMetrics(): Promise<void> {
    try {
      const metrics = await this.orderService.getDashboardMetrics();
      lastMetrics = metrics;
      this.metrics.set(metrics);
    } catch (err) {
      console.error('No se pudieron cargar las métricas', err);
      // Si ya había cifras, se dejan en vez de cambiarlas por un error.
      if (!this.metrics()) {
        this.metrics.set(null);
      }
    } finally {
      this.metricsLoading.set(false);
    }
  }

  barHeight(total: number): number {
    return Math.round((total / this.maxSales()) * 100);
  }

  topWidth(qty: number): number {
    return Math.round((qty / this.maxQty()) * 100);
  }

  dayLabel(day: string): string {
    const [y, m, d] = day.split('-').map(Number);
    return WEEKDAYS_SHORT[new Date(y, m - 1, d).getDay()];
  }

  shortDay(iso: string): string {
    if (!iso) {
      return '';
    }
    const [y, m, d] = iso.split('-').map(Number);
    return `${WEEKDAYS_SHORT[new Date(y, m - 1, d).getDay()]} ${d}`;
  }

  /** $185.000 → "185 mil"; $1.250.000 → "1,3 M". */
  compact(value: number): string {
    if (value >= 1_000_000) {
      return `${(value / 1_000_000).toLocaleString('es-CO', { maximumFractionDigits: 1 })} M`;
    }
    if (value >= 1000) {
      return `${Math.round(value / 1000)} mil`;
    }
    return String(value);
  }

  private greetingFor(now: Date): string {
    const h = now.getHours();
    return h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches';
  }

  private longDate(now: Date): string {
    return `${WEEKDAYS[now.getDay()]} ${now.getDate()} de ${MONTHS[now.getMonth()]}`;
  }
}
