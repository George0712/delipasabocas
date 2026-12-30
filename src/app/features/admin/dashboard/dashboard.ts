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
import { formatCop, formatFriendlyDate } from '../../../shared/utils/format';
import { AdmBar } from '../shared/adm-bar';
import { AdmIcon, AdmIconName } from '../shared/adm-icon';
import { AdmPushCard } from '../shared/adm-push-card';
import { AdmRefresh, AdmSpinner } from '../shared/adm-refresh';
import { kitchenList, kitchenUnits, toCook, unitsLabel } from '../shared/kitchen-list';
import { addDaysIso, OrderView, shortDay, STATUS_TONES, todayIso, toOrderView } from '../shared/order-view';
import { KitchenSheet } from './kitchen-sheet';

interface TodoTile {
  key: string;
  label: string;
  value: number;
  icon: AdmIconName;
  tone: string;
}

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
  imports: [CopPipe, RouterLink, AdmBar, AdmIcon, AdmPushCard, AdmSpinner, KitchenSheet],
  template: `
    <adm-bar [heading]="greeting()" [eyebrow]="dateLabel()" [detail]="summary()" />

    <adm-push-card [compact]="true" />

    @if (lateCount() > 0) {
      <a routerLink="/admin/pedidos" [queryParams]="{ ver: 'activos' }" class="adm-alert adm-press adm-tone-danger">
        <adm-icon name="alert" />
        <span class="min-w-0 flex-1">
          <strong class="font-semibold">{{ lateCount() }} {{ lateCount() === 1 ? 'pedido atrasado' : 'pedidos atrasados' }}.</strong>
          Su fecha de entrega ya pasó.
        </span>
        <adm-icon name="chevron" class="adm-chevron" />
      </a>
    }

    <div class="adm-tiles adm-wide adm-rise">
      @for (tile of tiles(); track tile.key) {
        <a routerLink="/admin/pedidos" [queryParams]="{ ver: tile.key }" class="adm-tile" [class.adm-tile-zero]="tile.value === 0">
          <span class="adm-glyph" [class]="'adm-tone-' + tile.tone"><adm-icon [name]="tile.icon" /></span>
          <span class="adm-tile-value">{{ store.loaded() ? tile.value : '–' }}</span>
          <span class="adm-tile-label">{{ tile.label }}</span>
        </a>
      }
    </div>

    @if (failed()) {
      <div class="adm-empty">
        <adm-icon name="alert" />
        <p class="adm-empty-title">No se pudieron cargar los pedidos</p>
        <p class="adm-empty-text">Revisa la conexión a internet e inténtalo de nuevo.</p>
        <button type="button" class="adm-btn" (click)="retry()">Reintentar</button>
      </div>
    }

    <div class="adm-columns">
      @if (!failed()) {
        <section class="adm-section">
          <div class="adm-section-head">
            <h2 class="adm-section-title">Entregas de hoy</h2>
          </div>
          @if (!store.loaded()) {
            <div class="adm-group adm-loading !py-9"><adm-spinner /></div>
          } @else if (today().length === 0) {
            <div class="adm-group">
              <div class="adm-empty">
                <adm-icon name="check" />
                <p class="adm-empty-title">Nada para entregar hoy</p>
                <p class="adm-empty-text">Los pedidos de hoy aparecen aquí por hora.</p>
              </div>
            </div>
          } @else {
            <div class="adm-group">
              @if (todayToCook(); as units) {
                <button type="button" class="adm-cell adm-cell-icon" (click)="kitchenDay.set(todayDate())">
                  <span class="adm-glyph adm-tone-accent"><adm-icon name="pot" /></span>
                  <span class="adm-cell-main">
                    <span class="adm-cell-title font-semibold">Para preparar hoy</span>
                    <span class="adm-cell-sub">{{ units }}</span>
                  </span>
                  <adm-icon name="chevron" class="adm-chevron" />
                </button>
              }
              @for (view of today(); track view.order.id) {
                <a routerLink="/admin/pedidos" [queryParams]="{ pedido: view.number }" class="adm-cell adm-cell-when">
                  <span class="adm-when" [class.adm-when-late]="view.urgency === 'late'">
                    {{ view.timeLabel || 'Sin hora' }}
                    @if (view.urgency === 'late') {
                      <small class="!text-inherit">{{ shortDay(view.dateIso) }}</small>
                    }
                  </span>
                  <span class="adm-cell-main">
                    <span class="adm-cell-title font-semibold">{{ view.order.customerName }}</span>
                    <span class="adm-cell-sub">{{ view.prepSummary || '#' + view.number }}</span>
                    <span class="adm-cell-sub adm-state" [class]="'adm-tone-' + tones[view.order.status]">{{ statusLabels[view.order.status] }}</span>
                  </span>
                  <adm-icon name="chevron" class="adm-chevron" />
                </a>
              }
            </div>
          }
        </section>

        <section class="adm-section">
          <div class="adm-section-head">
            <h2 class="adm-section-title">Próximos días</h2>
          </div>
          @if (!store.loaded()) {
            <div class="adm-group adm-loading !py-9"><adm-spinner /></div>
          } @else if (days().length === 0) {
            <div class="adm-group">
              <div class="adm-empty">
                <adm-icon name="clock" />
                <p class="adm-empty-title">Sin pedidos agendados</p>
                <p class="adm-empty-text">Aquí ves los de los próximos 7 días para planear la producción.</p>
              </div>
            </div>
          } @else {
            <div class="adm-group">
              @for (day of days(); track day.iso) {
                <button type="button" class="adm-cell" (click)="kitchenDay.set(day.iso)">
                  <span class="adm-cell-main">
                    <span class="adm-cell-title font-semibold">{{ day.label }}</span>
                    <span class="adm-cell-sub">{{ day.orders }} {{ day.orders === 1 ? 'pedido' : 'pedidos' }}@if (day.units) { · {{ day.units }}}</span>
                  </span>
                  <adm-icon name="chevron" class="adm-chevron" />
                </button>
              }
            </div>
            @if (weekUnits(); as units) {
              <p class="adm-group-foot">Producción de la semana (unidades): {{ units }}.</p>
            }
          }
        </section>
      }

      <section class="adm-section">
        <div class="adm-section-head">
          <h2 class="adm-section-title">Ventas</h2>
        </div>
        @if (metricsLoading()) {
          <div class="adm-group adm-loading !py-9"><adm-spinner /></div>
        } @else if (metrics(); as m) {
          <div class="adm-group">
            <div class="adm-sales">
              <p class="adm-sales-label">Este mes</p>
              <p class="adm-sales-value">{{ m.revenue_month | cop }}</p>
              <div class="adm-chart" role="img" [attr.aria-label]="'Ventas por día: ' + weekTotalLabel()">
                @for (point of m.sales_7d; track point.day; let last = $last) {
                  <div class="adm-chart-col">
                    <span>{{ point.total > 0 ? compact(point.total) : '' }}</span>
                    <div class="adm-chart-track">
                      <div class="adm-chart-bar" [class.adm-chart-today]="last" [style.height.%]="barHeight(point.total)"></div>
                    </div>
                    <span>{{ last ? 'hoy' : dayLabel(point.day) }}</span>
                  </div>
                }
              </div>
            </div>
            <p class="adm-cell">
              <span class="adm-cell-main">Hoy</span>
              <span class="adm-cell-value">{{ m.sales_7d.at(-1)?.total ?? 0 | cop }}</span>
            </p>
            <p class="adm-cell">
              <span class="adm-cell-main">Últimos 7 días</span>
              <span class="adm-cell-value">{{ weekTotal() | cop }}</span>
            </p>
            @if (m.revenue_prev_month !== undefined) {
              <p class="adm-cell">
                <span class="adm-cell-main">
                  Mes pasado
                  <span class="adm-cell-sub">Todo {{ prevMonth() }}</span>
                </span>
                <span class="adm-cell-value">{{ m.revenue_prev_month | cop }}</span>
              </p>
            }
            @if (m.pending_revenue) {
              <p class="adm-cell">
                <span class="adm-cell-main">
                  Por confirmar pago
                  <span class="adm-cell-sub">Pedidos de cualquier fecha</span>
                </span>
                <span class="adm-cell-value">{{ m.pending_revenue | cop }}</span>
              </p>
            }
            @if (m.shipping_month) {
              <p class="adm-cell">
                <span class="adm-cell-main">Domicilios del mes</span>
                <span class="adm-cell-value">{{ m.shipping_month | cop }}</span>
              </p>
            }
          </div>
          @if (m.shipping_month) {
            <p class="adm-group-foot">Las ventas incluyen los domicilios.</p>
          }
        } @else {
          <div class="adm-group">
            <div class="adm-empty">
              <adm-icon name="chart" />
              <p class="adm-empty-title">No se pudieron cargar las ventas</p>
              <p class="adm-empty-text">Revisa la conexión y actualiza la pantalla.</p>
            </div>
          </div>
        }
      </section>

      @if (metrics(); as m) {
        <div>
          <section class="adm-section">
            <div class="adm-section-head">
              <h2 class="adm-section-title">Más vendidos</h2>
            </div>
            <div class="adm-group">
              @for (tp of m.top_products; track tp.name) {
                <div class="adm-cell">
                  <span class="adm-cell-main">
                    <span class="flex justify-between gap-3">
                      <span class="adm-ellipsis">{{ tp.name }}</span>
                      <span class="adm-cell-value">{{ tp.qty }}</span>
                    </span>
                    <span class="adm-rank-bar"><span [style.width.%]="topWidth(tp.qty)"></span></span>
                  </span>
                </div>
              } @empty {
                <div class="adm-empty">
                  <adm-icon name="chart" />
                  <p class="adm-empty-title">Aún no hay ventas para comparar</p>
                </div>
              }
            </div>
            @if (m.top_products.length > 0) {
              <p class="adm-group-foot">Cantidad vendida desde el principio.</p>
            }
          </section>

          <section class="adm-section">
            <h2 class="adm-group-title">Desde el principio</h2>
            <div class="adm-group">
              <p class="adm-cell">
                <span class="adm-cell-main">Ventas</span>
                <span class="adm-cell-value">{{ m.revenue | cop }}</span>
              </p>
              @if (m.shipping_total) {
                <p class="adm-cell">
                  <span class="adm-cell-main">Domicilios</span>
                  <span class="adm-cell-value">{{ m.shipping_total | cop }}</span>
                </p>
              }
              <p class="adm-cell">
                <span class="adm-cell-main">Promedio por pedido</span>
                <span class="adm-cell-value">{{ m.avg_ticket | cop }}</span>
              </p>
              <p class="adm-cell">
                <span class="adm-cell-main">Pedidos entregados</span>
                <span class="adm-cell-value">{{ m.delivered }}</span>
              </p>
              <p class="adm-cell">
                <span class="adm-cell-main">Pedidos cancelados</span>
                <span class="adm-cell-value">{{ m.cancelled }}</span>
              </p>
              <p class="adm-cell">
                <span class="adm-cell-main">Clientes</span>
                <span class="adm-cell-value">{{ m.customers }}</span>
              </p>
            </div>
          </section>
        </div>
      }
    </div>

    @if (kitchen(); as list) {
      <app-kitchen-sheet [list]="list" (closed)="kitchenDay.set(null)" />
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

  /** Los próximos días con pedidos, cada uno con lo que hay que preparar. */
  readonly days = computed(() =>
    [...new Set(this.week().map((v) => v.dateIso))].map((iso) => {
      const views = this.week().filter((v) => v.dateIso === iso);
      return { iso, label: formatFriendlyDate(iso), orders: views.length, units: this.unitsToCook(views) };
    }),
  );

  /** Lo confirmado aparte de lo que está por pagar: así no se cocina de más. */
  readonly weekUnits = computed(() => this.unitsToCook(this.week()));

  readonly todayDate = computed(() => (this.now(), todayIso()));
  readonly prevMonth = computed(() => MONTHS[(Number(this.todayDate().slice(5, 7)) + 10) % 12]);
  readonly todayToCook = computed(() => this.unitsToCook(this.today()));

  /** Día abierto en la lista de cocina. */
  readonly kitchenDay = signal<string | null>(null);
  readonly kitchen = computed(() => {
    const day = this.kitchenDay();
    return day ? kitchenList(this.views(), day, todayIso()) : null;
  });

  readonly tiles = computed<TodoTile[]>(() => {
    const c = this.store.counts();
    return [
      { key: 'verificar', label: 'Pagos por verificar', value: c.pending_payment, icon: 'wallet', tone: 'warning' },
      { key: 'preparar', label: 'Por preparar', value: c.payment_validated, icon: 'pot', tone: 'info' },
      { key: 'cocina', label: 'En cocina', value: c.preparing, icon: 'flame', tone: 'accent' },
      { key: 'camino', label: 'En camino', value: c.on_the_way, icon: 'truck', tone: 'blue' },
    ];
  });

  /** Nunca se pudieron leer los pedidos; si ya había, se dejan a la vista. */
  readonly failed = computed(() => this.store.failed() && !this.store.loaded() && !this.store.loading());

  readonly summary = computed(() => {
    if (this.failed()) {
      return '';
    }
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
    const destroyRef = inject(DestroyRef);
    inject(AdmRefresh).register(() => {
      this.now.set(new Date());
      return Promise.all([this.store.load(true), this.loadMetrics()]);
    }, destroyRef);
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
    destroyRef.onDestroy(() => {
      document.removeEventListener('visibilitychange', onVisible);
      if (this.refreshTimer) {
        clearTimeout(this.refreshTimer);
      }
    });
  }

  ngOnInit(): void {
    void this.loadMetrics();
  }

  retry(): void {
    void this.store.load();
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
    return shortDay(day).split(' ')[0];
  }

  readonly shortDay = shortDay;

  /** "400 confirmadas · 400 por pagar", o vacío si no queda nada por preparar. */
  private unitsToCook(views: OrderView[]): string {
    const units = kitchenUnits(toCook(views));
    return units.confirmed + units.unpaid > 0 ? unitsLabel(units) : '';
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
