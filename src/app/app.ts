import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';

import { AdminPwaService } from './core/services/admin-pwa.service';
import { ScreenRecoveryService } from './core/services/screen-recovery.service';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <router-outlet />
    @if (recovery.failedUrl(); as url) {
      <div class="app-screen-failed" role="alert">
        <span>No pudimos abrir la pantalla. Revisa tu conexión.</span>
        <button type="button" [disabled]="recovery.checking()" (click)="recovery.retry(url)">{{ recovery.checking() ? 'Abriendo…' : 'Reintentar' }}</button>
      </div>
    }
  `,
  styles: `
    .app-screen-failed {
      position: fixed;
      inset-inline: 0.75rem;
      top: calc(0.75rem + env(safe-area-inset-top));
      z-index: 100;
      display: flex;
      max-width: 34rem;
      margin-inline: auto;
      align-items: center;
      justify-content: space-between;
      gap: 1rem;
      border-radius: 1rem;
      background: #2a2420;
      padding: 0.55rem 0.55rem 0.55rem 1rem;
      font-size: 0.85rem;
      color: #fbeee2;
      box-shadow: 0 18px 36px -16px rgba(0, 0, 0, 0.6);
    }
    .app-screen-failed button {
      min-height: 2.75rem;
      flex-shrink: 0;
      padding: 0 0.9rem;
      font-weight: 700;
      color: #ffd29a;
    }
  `,
})
export class App {
  protected readonly recovery = inject(ScreenRecoveryService);

  /** Inicializa el control de PWA solo-admin al arrancar la app. */
  constructor(_adminPwa: AdminPwaService) {}
}
