import { ChangeDetectionStrategy, Component, DestroyRef, inject, input, NgZone, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';

import { AdminOrdersStore } from '../../../core/services/admin-orders.store';
import { AdmIcon } from './adm-icon';
import { AdmRefresh } from './adm-refresh';

/**
 * Cabecera de pantalla: título grande que, al bajar, se recoge en un chip
 * de vidrio ajustado al texto (tocarlo sube al principio). A la derecha van
 * las acciones de la pantalla y el acceso a Ajustes; con `back`, a la
 * izquierda va el botón de volver.
 */
@Component({
  selector: 'adm-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AdmIcon, RouterLink],
  template: `
    <div class="adm-bar-edge" [class.adm-bar-on]="collapsed()" aria-hidden="true"></div>
    <button
      type="button"
      class="adm-bar-chip"
      [class.adm-bar-on]="collapsed()"
      [attr.tabindex]="collapsed() ? 0 : -1"
      [attr.aria-hidden]="!collapsed()"
      title="Volver arriba"
      (click)="toTop()"
    >
      {{ heading() }}
    </button>
    <div class="adm-bar-tools">
      @if (backLabel(); as label) {
        <button type="button" class="adm-round" [attr.aria-label]="'Volver a ' + label" (click)="back.emit()">
          <adm-icon name="back" />
        </button>
      }
      <span class="flex-1"></span>
      <ng-content />
      @if (refresh.available) {
        <!-- En el celular se desliza hacia abajo; con mouse hace falta un botón. -->
        <button type="button" class="adm-round adm-bar-refresh" aria-label="Actualizar" title="Actualizar" [disabled]="refresh.refreshing()" (click)="refresh.run()">
          <adm-icon name="refresh" />
        </button>
      }
      @if (!backLabel()) {
        <a routerLink="/admin/configuracion" class="adm-round adm-bar-settings" aria-label="Ajustes">
          <adm-icon name="gear" />
        </a>
      }
    </div>
    <header class="adm-bar">
      @if (eyebrow(); as text) {
        <p class="adm-bar-eyebrow">{{ text }}</p>
      }
      <h1 class="adm-bar-title" [class.adm-bar-hidden]="collapsed()">{{ heading() }}</h1>
      @if (detail(); as text) {
        <p class="adm-bar-detail">{{ text }}</p>
      }
    </header>
    @if (store.stale()) {
      <div class="adm-alert" role="status">
        <adm-icon name="alert" />
        <span class="min-w-0 flex-1">No pudimos actualizar los pedidos. Puede haber nuevos que no ves.</span>
        <button type="button" class="adm-btn" [disabled]="store.loading()" (click)="store.load()">Reintentar</button>
      </div>
    }
  `,
})
export class AdmBar {
  readonly heading = input.required<string>();
  readonly eyebrow = input<string>();
  readonly detail = input<string>();
  /** Nombre de la pantalla anterior; sin él no hay botón de volver. */
  readonly backLabel = input<string>();
  readonly back = output<void>();

  protected readonly store = inject(AdminOrdersStore);
  protected readonly refresh = inject(AdmRefresh);
  protected readonly collapsed = signal(false);

  constructor() {
    let frame = 0;
    const onScroll = (): void => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        this.collapsed.set(window.scrollY > 44);
      });
    };
    inject(NgZone).runOutsideAngular(() => window.addEventListener('scroll', onScroll, { passive: true }));
    inject(DestroyRef).onDestroy(() => {
      window.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(frame);
    });
  }

  protected toTop(): void {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
}
