import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import { OrderStateService } from '../../../core/services/order-state.service';
import { limitNotice, removedNotice } from '../../utils/removed-notice';

/** «Combo 50 ya no está disponible y lo quitamos»: sigue a la vista hasta que el cliente lo cierre. */
@Component({
  selector: 'app-cart-notice',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (text(); as message) {
      <div class="app-cart-notice" role="status">
        <p>{{ message }}</p>
        <button type="button" aria-label="Cerrar aviso" (click)="orderState.dismissRemoved()">
          <svg viewBox="0 0 24 24" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17" /></svg>
        </button>
      </div>
    }
  `,
  styles: `
    .app-cart-notice {
      display: flex;
      align-items: center;
      gap: 0.25rem;
      margin-bottom: 0.85rem;
      border-radius: 1rem;
      background: #fff4dc;
      padding: 0.2rem 0.2rem 0.2rem 1rem;
      font-size: 0.86rem;
      font-weight: 500;
      line-height: 1.4;
      color: #6b4600;
    }
    p {
      flex: 1;
      padding: 0.45rem 0;
    }
    button {
      display: grid;
      flex-shrink: 0;
      place-items: center;
      height: 2.75rem;
      width: 2.75rem;
      border-radius: 9999px;
    }
    button:active {
      background: rgba(107, 70, 0, 0.1);
    }
  `,
})
export class CartNotice {
  protected readonly orderState = inject(OrderStateService);
  readonly text = computed(() => [removedNotice(this.orderState.removed()), limitNotice(this.orderState.limitedTo())].filter(Boolean).join(' '));
}
