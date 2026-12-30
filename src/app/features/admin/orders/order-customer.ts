import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';

import { ORDER_STATUS_LABELS } from '../../../core/models/order.model';
import { CustomerOrder, OrderService } from '../../../core/services/order.service';
import { businessDayIso, businessTodayIso } from '../../../shared/utils/delivery-dates';
import { formatShortDate } from '../../../shared/utils/format';
import { AdmIcon } from '../shared/adm-icon';

/** Lo que se dice de los otros pedidos de esa persona. `last` es el más reciente. */
export interface CustomerSummary {
  title: string;
  text: string;
  last: CustomerOrder | null;
}

/** Los cancelados no cuentan como pedidos, pero se dicen aparte. */
export function customerSummary(others: readonly CustomerOrder[], today = businessTodayIso()): CustomerSummary {
  if (others.length === 0) {
    return { title: 'Es su primer pedido', text: 'Con este celular no hay otros.', last: null };
  }
  const cancelled = others.filter((o) => o.status === 'cancelled').length;
  const kept = others.length - cancelled;
  const last = [...others].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const day = businessDayIso(last.createdAt);
  const year = day.slice(0, 4) === today.slice(0, 4) ? '' : ` ${day.slice(0, 4)}`;
  const cancelledText = cancelled === 1 ? '1 cancelado' : `${cancelled} cancelados`;
  return {
    title: kept === 0 ? `Otros pedidos: ${cancelledText}` : `${kept === 1 ? 'Tiene otro pedido' : `Tiene otros ${kept} pedidos`}${cancelled ? ` y ${cancelledText}` : ''}`,
    text: `El último lo hizo el ${formatShortDate(day)}${year} · ${ORDER_STATUS_LABELS[last.status]}`,
    last,
  };
}

/** En el pedido abierto: cuántos otros tiene esa persona y cuándo hizo el último, que se abre al tocarlo. */
@Component({
  selector: 'app-order-customer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AdmIcon],
  template: `
    <div class="adm-group adm-section" aria-live="polite">
      @if (summary(); as s) {
        @if (s.last; as last) {
          <button type="button" class="adm-cell" (click)="open.emit(last.orderNumber)">
            <span class="adm-cell-main">
              <span class="adm-cell-title">{{ s.title }}</span>
              <span class="adm-cell-sub">{{ s.text }}</span>
            </span>
            <adm-icon name="chevron" class="adm-chevron" />
          </button>
        } @else {
          <p class="adm-cell">
            <span class="adm-cell-main">
              <span class="adm-cell-title">{{ s.title }}</span>
              <span class="adm-cell-sub">{{ s.text }}</span>
            </span>
          </p>
        }
      } @else {
        <p class="adm-cell">
          <span class="adm-cell-main">
            <span class="adm-cell-title">Otros pedidos</span>
            <span class="adm-cell-sub">{{ failed() ? 'No se pudieron consultar. Revisa la conexión.' : 'Consultando…' }}</span>
          </span>
        </p>
      }
    </div>
  `,
})
export class OrderCustomer {
  private readonly orders = inject(OrderService);

  readonly orderId = input.required<string>();
  readonly phone = input.required<string>();
  /** Número del pedido que se quiere ver. */
  readonly open = output<string>();

  private readonly found = signal<CustomerOrder[] | null>(null);
  readonly failed = signal(false);
  readonly summary = computed(() => {
    const found = this.found();
    return found ? customerSummary(found.filter((o) => o.id !== this.orderId())) : null;
  });

  constructor() {
    let turn = 0;
    effect(() => {
      const phone = this.phone();
      this.orderId();
      const mine = ++turn;
      untracked(() => {
        this.found.set(null);
        this.failed.set(false);
        this.orders.listByPhone(phone).then(
          (list) => mine === turn && this.found.set(list),
          (err) => {
            console.error('No se pudieron consultar los otros pedidos del cliente', err);
            if (mine === turn) {
              this.failed.set(true);
            }
          },
        );
      });
    });
  }
}
