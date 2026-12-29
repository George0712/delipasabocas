import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';

import { formatFriendlyDate } from '../../../shared/utils/format';
import { AdmIcon } from '../shared/adm-icon';
import { AdmSheet } from '../shared/adm-sheet';
import { kitchenDetail, KitchenList, kitchenText, kitchenTime } from '../shared/kitchen-list';
import { itemsLine } from '../shared/order-view';

/**
 * Qué preparar para un día: cada producto con su total, lo confirmado aparte
 * de lo que está por pagar, y los pedidos por hora. Se puede compartir.
 */
@Component({
  selector: 'app-kitchen-sheet',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AdmIcon, AdmSheet],
  template: `
    <adm-sheet labelledBy="kitchen-title" (closed)="onClosed()">
      <div class="adm-sheet-bar">
        <button type="button" class="adm-round" aria-label="Cerrar" (click)="sheet().dismiss()"><adm-icon name="close" /></button>
        <span class="adm-sheet-title">Para preparar</span>
        <button type="button" class="adm-btn adm-btn-primary" [disabled]="list().orders.length === 0" (click)="share()">
          {{ copied() ? 'Copiado' : 'Compartir' }}
        </button>
        @if (failed()) {
          <p class="adm-form-error" role="alert">No se pudo compartir ni copiar la lista.</p>
        }
      </div>
      <span class="sr-only" aria-live="polite">{{ copied() ? 'Lista copiada' : '' }}</span>

      <header class="adm-detail-head">
        <h2 id="kitchen-title">{{ title() }}</h2>
      </header>

      @for (part of parts(); track part.title) {
        <section class="adm-section">
          <div class="adm-section-head">
            <h3 class="adm-section-title">
              <span class="adm-state" [class]="part.tone">{{ part.title }}</span>
            </h3>
            @if (part.units > 0) {
              <span class="adm-section-count">{{ part.units }} unidades</span>
            }
          </div>
          <div class="adm-group">
            @for (line of part.lines; track line.key) {
              <p class="adm-cell">
                <span class="adm-kitchen-qty">{{ line.quantity }}</span>
                <span class="adm-cell-main">
                  <span class="adm-cell-title font-semibold">{{ line.name }}</span>
                  <span class="adm-cell-sub">{{ detail(line) }}</span>
                </span>
              </p>
            }
          </div>
          @if (part.note) {
            <p class="adm-group-foot">{{ part.note }}</p>
          }
        </section>
      }

      @if (list().orders.length > 0) {
        <section class="adm-section">
          <div class="adm-section-head">
            <h3 class="adm-section-title">Pedidos</h3>
            <span class="adm-section-count">{{ list().orders.length }}</span>
          </div>
          <div class="adm-group">
            @for (view of list().orders; track view.order.id) {
              <button type="button" class="adm-cell adm-cell-when" (click)="openOrder(view.number)">
                <span class="adm-when" [class.adm-when-late]="view.urgency === 'late'">{{ time(view) }}</span>
                <span class="adm-cell-main">
                  <span class="adm-cell-title font-semibold">{{ view.order.customerName }}</span>
                  <span class="adm-cell-sub">{{ itemsLine(view) }}</span>
                  @if (view.order.notes) {
                    <span class="adm-cell-sub">«{{ view.order.notes }}»</span>
                  }
                  @if (!view.paid) {
                    <span class="adm-cell-sub adm-state adm-tone-warning">Por pagar</span>
                  }
                </span>
                <adm-icon name="chevron" class="adm-chevron" />
              </button>
            }
          </div>
        </section>
      } @else {
        <div class="adm-group">
          <div class="adm-empty">
            <adm-icon name="check" />
            <p class="adm-empty-title">Nada por preparar</p>
            <p class="adm-empty-text">Los pedidos de este día ya salieron de la cocina.</p>
          </div>
        </div>
      }
    </adm-sheet>
  `,
})
export class KitchenSheet {
  readonly list = input.required<KitchenList>();
  readonly closed = output<void>();

  private readonly router = inject(Router);
  protected readonly sheet = viewChild.required(AdmSheet);

  readonly title = computed(() => formatFriendlyDate(this.list().day));
  readonly parts = computed(() => {
    const { confirmed, unpaid, units } = this.list();
    return [
      { title: 'Confirmado', tone: 'adm-tone-success', units: units.confirmed, lines: confirmed, note: '' },
      { title: 'Por pagar', tone: 'adm-tone-warning', units: units.unpaid, lines: unpaid, note: 'Todavía no has confirmado el pago de estos.' },
    ].filter((part) => part.lines.length > 0);
  });

  readonly copied = signal(false);
  readonly failed = signal(false);
  /** Pedido que se abre al terminar de cerrarse la hoja. */
  private next: string | null = null;

  protected readonly detail = kitchenDetail;
  protected readonly time = kitchenTime;
  protected readonly itemsLine = itemsLine;

  /** El menú de compartir del celular o, donde no lo hay, copiar el texto. */
  async share(): Promise<void> {
    const text = kitchenText(this.list());
    this.failed.set(false);
    if ('share' in navigator) {
      try {
        await navigator.share({ text });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return; // cerró el menú sin compartir
        }
      }
    }
    try {
      await navigator.clipboard.writeText(text);
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 2000);
    } catch {
      this.failed.set(true);
    }
  }

  openOrder(number: string): void {
    this.next = number;
    this.sheet().dismiss();
  }

  onClosed(): void {
    this.closed.emit();
    if (this.next) {
      void this.router.navigate(['/admin/pedidos'], { queryParams: { pedido: this.next } });
    }
  }
}
