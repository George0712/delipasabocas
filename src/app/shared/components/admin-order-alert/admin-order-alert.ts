import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';

import { AdminOrderNotifyService } from '../../../core/services/admin-order-notify.service';
import { AdmIcon } from '../../../features/admin/shared/adm-icon';
import { CopPipe } from '../../pipes/cop.pipe';

@Component({
  selector: 'app-admin-order-alert',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, CopPipe, AdmIcon],
  template: `
    <div class="pointer-events-none fixed inset-x-4 top-4 z-50 flex flex-col items-end gap-2 sm:inset-x-auto sm:right-4">
      @for (alert of notify.alerts(); track alert.id) {
        <div
          class="adm-card adm-modal pointer-events-auto w-full max-w-sm p-4"
          role="status"
          aria-live="polite"
        >
          <div class="flex items-start gap-3">
            <span
              class="grid h-10 w-10 shrink-0 place-items-center rounded-xl text-lg text-white"
              [style.background]="'var(--adm-primary)'"
              aria-hidden="true"
            >
              <adm-icon name="bell" />
            </span>
            <div class="min-w-0 flex-1">
              <p class="text-sm font-bold" [style.color]="'var(--adm-text)'">Nuevo pedido</p>
              <p class="mt-0.5 text-sm text-[var(--adm-primary)]">#{{ alert.orderNumber }}</p>
              <p class="mt-1 truncate text-xs" [style.color]="'var(--adm-text-muted)'">
                {{ alert.customerName }} · {{ alert.total | cop }}
              </p>
              <a
                routerLink="/admin/pedidos"
                [queryParams]="{ pedido: alert.orderNumber }"
                (click)="notify.dismiss(alert.id)"
                class="mt-2 inline-block text-xs font-semibold text-[var(--adm-primary)]"
              >
                Ver pedido →
              </a>
            </div>
            <button
              type="button"
              (click)="notify.dismiss(alert.id)"
              class="shrink-0 rounded-lg p-1 transition"
              [style.color]="'var(--adm-text-muted)'"
              aria-label="Cerrar alerta"
            >
              <adm-icon name="close" />
            </button>
          </div>
        </div>
      }
    </div>
  `,
})
export class AdminOrderAlert {
  readonly notify = inject(AdminOrderNotifyService);
}
