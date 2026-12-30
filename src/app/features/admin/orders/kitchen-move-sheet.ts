import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal, viewChild } from '@angular/core';

import { Order, ORDER_STATUS_LABELS } from '../../../core/models/order.model';
import { AdminOrdersStore, BatchResult } from '../../../core/services/admin-orders.store';
import { formatCop, formatFriendlyDate, formatShortDate } from '../../../shared/utils/format';
import { AdmIcon } from '../shared/adm-icon';
import { AdmSheet } from '../shared/adm-sheet';
import { customerMessage, isDueOn, nationalPhone, OrderView, toOrderView, whatsappLink } from '../shared/order-view';

/** Por qué un pedido no cambió, dicho para quien lo lee en el celular. */
export function batchProblem({ order, outcome, now }: BatchResult): string {
  if (outcome === 'failed') {
    return 'No hubo respuesta. Revisa la conexión e inténtalo de nuevo.';
  }
  if (now && now.status !== order.status) {
    return `Lo cambiaron desde otro teléfono: ahora está «${ORDER_STATUS_LABELS[now.status]}».`;
  }
  return now && now.deliveryDate !== order.deliveryDate
    ? `Lo cambiaron desde otro teléfono: se entrega el ${formatShortDate(now.deliveryDate)}.`
    : 'Lo cambiaron desde otro teléfono.';
}

const count = (n: number) => `${n} ${n === 1 ? 'pedido' : 'pedidos'}`;

/**
 * Pasa a cocina los pedidos ya pagados de un día. Primero dice cuáles son;
 * después, cuáles pasaron y cuáles no, con el aviso para cada cliente y
 * «Deshacer».
 */
@Component({
  selector: 'app-kitchen-move-sheet',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AdmIcon, AdmSheet],
  template: `
    <adm-sheet labelledBy="kitchen-move-title" [canClose]="canClose" (closed)="closed.emit()">
      <div class="adm-sheet-bar">
        <button type="button" class="adm-round" aria-label="Cerrar" [disabled]="working()" (click)="sheet().requestClose()"><adm-icon name="close" /></button>
        <span class="adm-sheet-title">A cocina</span>
        @if (toUndo().length > 0) {
          <button type="button" class="adm-btn" [disabled]="working()" (click)="undo()">Deshacer</button>
        } @else {
          <span></span>
        }
      </div>

      <header class="adm-detail-head" aria-live="polite">
        <h2 id="kitchen-move-title">{{ title() }}</h2>
        @if (detail()) {
          <p>{{ detail() }}</p>
        }
      </header>

      @if (phase() === 'ask') {
        @if (waiting().length > 0) {
          <div class="adm-group">
            @for (view of waiting(); track view.order.id) {
              <div class="adm-cell adm-cell-when">
                <span class="adm-when">{{ view.timeLabel || 'Sin hora' }}</span>
                <span class="adm-cell-main">
                  <span class="adm-cell-title font-semibold">{{ view.order.customerName }}</span>
                  <span class="adm-cell-sub">{{ view.prepSummary || '#' + view.number }}</span>
                  @if (view.shippingToConfirm) {
                    <span class="adm-cell-sub adm-state adm-tone-warning">Verificar domicilio</span>
                  }
                  @if (view.balance > 0) {
                    <span class="adm-cell-sub adm-state adm-tone-warning">Falta cobrar {{ cop(view.balance) }}</span>
                  }
                </span>
              </div>
            }
          </div>
        }
      } @else {
        @if (missing().length > 0) {
          <section class="adm-section">
            <h3 class="adm-group-title">{{ phase() === 'moved' ? 'No pasaron' : 'No volvieron' }}</h3>
            <div class="adm-group">
              @for (result of missing(); track result.order.id) {
                <div class="adm-cell">
                  <span class="adm-cell-main">
                    <span class="adm-cell-title font-semibold">{{ result.order.customerName }}</span>
                    <span class="adm-cell-sub">#{{ result.order.orderNumber }}</span>
                    <span class="adm-cell-sub !text-[color:var(--adm-red-ink)]">{{ problem(result) }}</span>
                  </span>
                </div>
              }
            </div>
          </section>
        }
        @if (already().length > 0) {
          <section class="adm-section">
            <h3 class="adm-group-title">{{ already().length === 1 ? 'Ya estaba en cocina' : 'Ya estaban en cocina' }}</h3>
            <div class="adm-group">
              @for (result of already(); track result.order.id) {
                <div class="adm-cell">
                  <span class="adm-cell-main">
                    <span class="adm-cell-title font-semibold">{{ result.order.customerName }}</span>
                    <span class="adm-cell-sub">#{{ result.order.orderNumber }}</span>
                  </span>
                </div>
              }
            </div>
            <p class="adm-group-foot">Si falta avisarle al cliente, escríbele desde su pedido en «En cocina».</p>
          </section>
        }
        @if (moved().length > 0) {
          <section class="adm-section">
            <h3 class="adm-group-title">Avísales a tus clientes</h3>
            <div class="adm-group">
              @for (result of moved(); track result.order.id) {
                <a class="adm-cell" [href]="messageLink(result.order)" target="_blank" rel="noopener" (click)="markTold(result.order)">
                  <span class="adm-cell-main">
                    <span class="adm-cell-title font-semibold">{{ result.order.customerName }}</span>
                    <span class="adm-cell-sub">#{{ result.order.orderNumber }}</span>
                  </span>
                  @if (told().has(result.order.id ?? '')) {
                    <span class="adm-cell-sub">Abierto</span>
                    <adm-icon name="check" class="text-[var(--adm-green-ink)]" />
                  } @else {
                    <span class="adm-cell-action">Avisar</span>
                    <adm-icon name="whatsapp" class="adm-cell-action" />
                  }
                </a>
              }
            </div>
            <p class="adm-group-foot">También puedes avisarles después, con el botón de WhatsApp de cada pedido en «En cocina».</p>
          </section>
        }
      }

      @if (toMove().length > 0) {
        <div class="adm-detail-foot">
          <button type="button" class="adm-btn adm-btn-large adm-btn-primary" [disabled]="working()" (click)="move()">
            {{ working() ? 'Guardando…' : phase() === 'moved' ? 'Intentar de nuevo' : 'Pasar ' + pedidos(toMove().length) + ' a cocina' }}
          </button>
        </div>
      }
    </adm-sheet>
  `,
})
export class KitchenMoveSheet {
  /** Día de entrega (YYYY-MM-DD). */
  readonly day = input.required<string>();
  readonly closed = output<void>();
  /** Volvieron todos; con cuántos eran. */
  readonly undone = output<number>();

  private readonly store = inject(AdminOrdersStore);
  protected readonly sheet = viewChild.required(AdmSheet);

  /** Los que se están pasando: la lista no cambia mientras se guardan. */
  private readonly taken = signal<OrderView[] | null>(null);
  /** Los confirmados de ese día, al momento. */
  readonly waiting = computed<OrderView[]>(
    () =>
      this.taken() ??
      this.store
        .orders()
        .filter((o) => o.status === 'payment_validated' && isDueOn(o, this.day()))
        .map((o) => toOrderView(o))
        .sort((a, b) => a.sortKey.localeCompare(b.sortKey)),
  );
  /** Antes de pasarlos, después, o tras un «Deshacer» que no devolvió a todos. */
  readonly phase = signal<'ask' | 'moved' | 'undone'>('ask');
  /** Qué pasó con cada uno en el último paso. */
  readonly results = signal<BatchResult[]>([]);
  readonly working = signal(false);
  /** Cuántos volvieron con «Deshacer». */
  private readonly back = signal(0);
  readonly moved = computed(() => (this.phase() === 'moved' ? this.results().filter((r) => r.outcome === 'done') : []));
  /** Los pasó otro teléfono: están donde deben, pero «Deshacer» no los toca. */
  readonly already = computed(() =>
    this.phase() === 'moved' ? this.results().filter((r) => r.outcome === 'changed' && r.now?.status === 'preparing') : [],
  );
  readonly missing = computed(() => this.results().filter((r) => r.outcome !== 'done' && !this.already().includes(r)));
  /** Los que no tuvieron respuesta: se pueden volver a intentar. */
  private readonly unanswered = computed(() => this.missing().filter((r) => r.outcome === 'failed').map((r) => r.order));
  readonly toMove = computed<Order[]>(() => {
    const phase = this.phase();
    return phase === 'ask' ? this.waiting().map((v) => v.order) : phase === 'moved' ? this.unanswered() : [];
  });
  readonly toUndo = computed<Order[]>(() => (this.phase() === 'undone' ? this.unanswered() : this.moved().map((r) => r.order)));
  /** A quiénes ya se les abrió WhatsApp. */
  readonly told = signal<ReadonlySet<string>>(new Set());

  readonly title = computed(() => {
    const back = this.back();
    switch (this.phase()) {
      case 'moved':
        if (this.moved().length > 0) {
          return `${count(this.moved().length)} en cocina`;
        }
        if (this.missing().length > 0) {
          return 'Ninguno pasó a cocina';
        }
        return `${count(this.already().length)} ya ${this.already().length === 1 ? 'estaba' : 'estaban'} en cocina`;
      case 'undone':
        return back > 0 ? `${count(back)} ${back === 1 ? 'volvió' : 'volvieron'} a «Por preparar»` : 'Ninguno volvió a «Por preparar»';
    }
    return this.waiting().length > 0 ? `¿Pasar ${count(this.waiting().length)} a cocina?` : 'Nada por pasar a cocina';
  });
  readonly detail = computed(() => {
    const missing = this.missing().length;
    if (missing > 0) {
      const [one, many] = this.phase() === 'moved' ? ['pasó', 'pasaron'] : ['volvió', 'volvieron'];
      return `${missing === 1 ? `1 no ${one}` : `${missing} no ${many}`}. Abajo ves por qué.`;
    }
    const day = formatFriendlyDate(this.day());
    return `Entrega: ${day.charAt(0).toLowerCase()}${day.slice(1)}.${this.phase() === 'ask' && this.waiting().length > 0 ? ' Con el pago ya confirmado.' : ''}`;
  });

  protected readonly problem = batchProblem;
  protected readonly pedidos = count;
  protected readonly cop = formatCop;
  /** Mientras se guarda no se cierra: se perdería cuáles pasaron. */
  protected readonly canClose = (): true | Promise<boolean> => (this.working() ? Promise.resolve(false) : true);

  messageLink(order: Order): string {
    return whatsappLink(nationalPhone(order.customerPhone), customerMessage(toOrderView(order), 'preparing', order.total));
  }

  markTold(order: Order): void {
    this.told.update((ids) => new Set(ids).add(order.id ?? ''));
  }

  async move(): Promise<void> {
    if (this.working() || this.toMove().length === 0) {
      return;
    }
    this.working.set(true);
    this.taken.set(this.waiting());
    const settled = this.results().filter((r) => r.outcome !== 'failed');
    const results = await this.store.startPreparing(this.toMove());
    this.results.set([...settled, ...results]);
    this.phase.set('moved');
    this.working.set(false);
  }

  async undo(): Promise<void> {
    if (this.working() || this.toUndo().length === 0) {
      return;
    }
    this.working.set(true);
    const results = await this.store.undoPreparing(this.toUndo());
    // Los que ya habían seguido su camino se siguen viendo si se repite por los demás.
    const settled = this.phase() === 'undone' ? this.missing().filter((r) => r.outcome === 'changed') : [];
    const stuck = [...settled, ...results.filter((r) => r.outcome !== 'done')];
    this.back.update((n) => n + results.filter((r) => r.outcome === 'done').length);
    this.results.set(stuck);
    this.phase.set('undone');
    this.working.set(false);
    if (stuck.length === 0) {
      this.sheet().dismiss();
      this.undone.emit(this.back());
    }
  }
}
