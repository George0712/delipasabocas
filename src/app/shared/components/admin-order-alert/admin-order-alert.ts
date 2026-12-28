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
    <div class="adm-notices" aria-live="polite">
      @for (alert of notify.alerts(); track alert.id) {
        <div class="adm-notice" role="status">
          <a routerLink="/admin/pedidos" [queryParams]="{ pedido: alert.orderNumber }" class="adm-notice-link" (click)="notify.dismiss(alert.id)">
            <img src="/favicon.svg" alt="" width="38" height="38" />
            <span class="adm-toast-text">
              <strong>Pedido nuevo de {{ alert.customerName }}</strong>
              #{{ alert.orderNumber }} · {{ alert.total | cop }}
            </span>
          </a>
          <button type="button" class="adm-toast-close mr-2" (click)="notify.dismiss(alert.id)" aria-label="Cerrar aviso">
            <adm-icon name="close" />
          </button>
        </div>
      }
    </div>
  `,
})
export class AdminOrderAlert {
  readonly notify = inject(AdminOrderNotifyService);
}
