import { ChangeDetectionStrategy, Component, computed, input, OnInit, output, signal, viewChild } from '@angular/core';

import { ItemsChange } from '../../../core/services/order.service';
import { CopPipe } from '../../../shared/pipes/cop.pipe';
import { admAsk, DISCARD_QUESTION } from '../shared/adm-ask';
import { AdmIcon } from '../shared/adm-icon';
import { AdmSheet } from '../shared/adm-sheet';
import { OrderView, paymentNote } from '../shared/order-view';
import { LinesEditor, OrderLines } from './order-lines';

/** Cambia los productos de un pedido: dice el total nuevo y la diferencia antes de guardar. */
@Component({
  selector: 'app-order-items-sheet',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CopPipe, AdmIcon, AdmSheet, OrderLines],
  template: `
    <adm-sheet labelledBy="items-edit-title" [canClose]="canClose" (closed)="closed.emit()">
      <form novalidate (submit)="$event.preventDefault(); submit()">
        <div class="adm-sheet-bar">
          <button type="button" class="adm-round" aria-label="Volver" (click)="sheet()?.requestClose()"><adm-icon name="close" /></button>
          <h2 id="items-edit-title" class="adm-sheet-title">Cambiar productos</h2>
          <button type="submit" class="adm-btn adm-btn-primary" [disabled]="saving() || !edit.changed()">
            {{ saving() ? 'Guardando…' : 'Guardar' }}
          </button>
          @if (error()) {
            <p class="adm-form-error" role="alert">{{ error() }}</p>
          }
        </div>

        <app-order-lines [editor]="edit" />
        <p class="adm-group-foot">Lo que ya estaba conserva su precio; lo que agregues va al de hoy.</p>

        <section class="adm-section" aria-live="polite">
          <div class="adm-group">
            <p class="adm-cell">
              <span class="adm-cell-main">Total anterior</span><span class="adm-cell-value">{{ view().order.total | cop }}</span>
            </p>
            <p class="adm-cell adm-cell-strong">
              <span class="adm-cell-main">
                Total nuevo
                @if (view().order.shippingCost > 0) {
                  <span class="adm-cell-sub !font-normal">Con {{ view().order.shippingCost | cop }} de domicilio</span>
                }
              </span>
              <span class="adm-cell-value">{{ total() | cop }}</span>
            </p>
            @if (difference() !== 0) {
              <p class="adm-cell">
                <span class="adm-cell-main">{{ difference() > 0 ? 'Sube' : 'Baja' }}</span>
                <span class="adm-cell-value">{{ (difference() > 0 ? difference() : -difference()) | cop }}</span>
              </p>
            }
          </div>
          @if (difference() !== 0) {
            <p class="adm-group-foot">{{ paymentNote(view(), difference(), 'cambia los productos') }}</p>
          }
        </section>
      </form>
    </adm-sheet>
  `,
})
export class OrderItemsSheet implements OnInit {
  readonly view = input.required<OrderView>();
  readonly saving = input(false);
  readonly save = output<ItemsChange>();
  readonly closed = output<void>();
  protected readonly sheet = viewChild(AdmSheet);

  readonly error = signal<string | null>(null);
  readonly edit = new LinesEditor(() => this.error.set(null));
  readonly total = computed(() => this.edit.subtotal() + this.view().order.shippingCost);
  readonly difference = computed(() => this.total() - this.view().order.total);
  protected readonly paymentNote = paymentNote;

  readonly canClose = (): true | Promise<boolean> => !this.edit.changed() || admAsk(DISCARD_QUESTION);

  ngOnInit(): void {
    this.edit.start(this.view());
  }

  dismiss(): void {
    this.sheet()?.dismiss();
  }

  /** El servidor no lo guardó porque un precio o un producto ya no era el mismo. */
  pricesChanged(): void {
    this.error.set('Un precio cambió mientras tanto. Revisa el total y guarda otra vez.');
    void this.edit.refreshPrices();
  }

  submit(): void {
    if (this.saving() || !this.edit.changed()) {
      return;
    }
    if (this.edit.isEmpty()) {
      this.error.set('Deja al menos un producto. Para anular el pedido, usa «Cancelar pedido».');
      return;
    }
    this.save.emit({ ...this.edit.value(), total: this.total() });
  }
}
