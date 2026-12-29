import { ChangeDetectionStrategy, Component, computed, inject, output, signal } from '@angular/core';

import { CartService } from '../../../core/services/cart.service';
import { CatalogService } from '../../../core/services/catalog.service';
import { OrderStateService } from '../../../core/services/order-state.service';
import { DialogFocus } from '../../directives/dialog-focus';
import { readLastOrder } from '../../utils/order-draft';

/**
 * «Pedir lo mismo»: pone en el carrito el último pedido de este celular. Sin
 * pedido anterior, o si de aquello ya no se vende nada, no aparece.
 */
@Component({
  selector: 'app-repeat-order',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DialogFocus],
  host: { '(document:keydown.escape)': 'asking.set(false)' },
  template: `
    @if (visible()) {
      <button #entry type="button" class="app-track-link !mt-0 w-full text-left" [disabled]="busy()" [attr.aria-busy]="busy()" (click)="start()">
        <span class="app-track-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 12a7.5 7.5 0 0 1 13-5.1L20 9.5M20 4.5v5h-5M19.5 12a7.5 7.5 0 0 1-13 5.1L4 14.5M4 19.5v-5h5" /></svg>
        </span>
        <span class="min-w-0 flex-1">
          <span class="app-text block text-[14px] font-semibold">Pedir lo mismo</span>
          <span class="app-text-muted block truncate text-[12.5px]">{{ failed() ? 'No pudimos cargar el menú. Toca para reintentar.' : 'Tu último pedido: ' + summary() }}</span>
        </span>
        <svg viewBox="0 0 24 24" class="app-text-muted h-4 w-4 shrink-0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 5 7 7-7 7" /></svg>
      </button>

      @if (asking()) {
        <div class="app-modal-overlay" (click)="asking.set(false)"></div>
        <div class="app-picker-sheet" appDialogFocus [appDialogFocusReturn]="entry" role="dialog" aria-modal="true" aria-labelledby="repeat-title">
          <div class="app-sheet-handle"></div>
          <div class="px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-4">
            <h2 id="repeat-title" class="app-picker-title">Ya tienes un pedido empezado</h2>
            <p class="app-text-muted mt-1.5 text-[14px] leading-snug">
              Si pides lo mismo de la última vez, quitamos lo que elegiste ahora y ponemos: {{ summary() }}.
            </p>
            <button type="button" class="app-btn-primary mt-5 w-full" [disabled]="busy()" (click)="repeat()">Cambiar por mi último pedido</button>
            <button type="button" class="app-btn-ghost mt-1 w-full" (click)="asking.set(false)">Dejar lo que tengo</button>
          </div>
        </div>
      }
    }
  `,
})
export class RepeatOrder {
  private readonly catalog = inject(CatalogService);
  private readonly cart = inject(CartService);
  private readonly orderState = inject(OrderStateService);

  /** Ya está en el carrito. */
  readonly repeated = output<void>();

  private readonly last = readLastOrder();
  readonly asking = signal(false);
  readonly busy = signal(false);
  readonly failed = signal(false);

  /** Lo que se puede repetir hoy. Mientras llega el menú, todo. */
  private readonly today = computed<Record<string, number>>(() => {
    const cart = this.last?.cart ?? {};
    if (!this.catalog.loaded()) {
      return cart;
    }
    const onSale = new Set(this.catalog.products().map((p) => p.id));
    return Object.fromEntries(Object.entries(cart).filter(([id]) => onSale.has(id)));
  });

  /** «Combo 50 y 2 × Bandeja 25». */
  readonly summary = computed(() =>
    new Intl.ListFormat('es', { type: 'conjunction' }).format(
      Object.entries(this.today()).map(([id, quantity]) => {
        const name = this.last?.names[id] ?? 'Producto';
        return quantity > 1 ? `${quantity} × ${name}` : name;
      }),
    ),
  );

  /** Si ya es lo que hay en el carrito, no hay nada que repetir. */
  readonly visible = computed(
    () =>
      Object.keys(this.today()).length > 0 &&
      this.orderState.selectionKey() !== this.orderState.selectionKey(this.today(), this.last?.fried),
  );

  constructor() {
    if (this.last) {
      void this.catalog.load();
    }
  }

  start(): void {
    if (Object.keys(this.orderState.cart()).length > 0) {
      this.asking.set(true);
    } else {
      void this.repeat();
    }
  }

  async repeat(): Promise<void> {
    if (!this.last || this.busy()) {
      return;
    }
    this.busy.set(true);
    const done = await this.cart.repeat(this.last);
    this.busy.set(false);
    this.asking.set(false);
    this.failed.set(!done);
    if (done) {
      navigator.vibrate?.(8);
      this.repeated.emit();
    }
  }
}
