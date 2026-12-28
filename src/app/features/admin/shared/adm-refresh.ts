import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  Injectable,
  input,
  NgZone,
  signal,
} from '@angular/core';

/** Rueda de actividad de iOS. Con `progress` (0–1) los rayos se encienden uno a uno. */
@Component({
  selector: 'adm-spinner',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'adm-spinner' },
  template: `
    <svg viewBox="0 0 24 24" [class.adm-spinning]="progress() === null" role="progressbar" aria-label="Cargando">
      @for (opacity of rays(); track $index) {
        <line x1="12" y1="2.8" x2="12" y2="7.2" [attr.transform]="'rotate(' + $index * 45 + ' 12 12)'" [attr.opacity]="opacity" />
      }
    </svg>
  `,
})
export class AdmSpinner {
  readonly progress = input<number | null>(null);

  protected readonly rays = computed(() => {
    const p = this.progress();
    return Array.from({ length: 8 }, (_, i) => (p === null ? 0.22 + (i / 7) * 0.78 : i < Math.ceil(p * 8) ? 0.7 : 0));
  });
}

/**
 * Actualizar la pantalla actual. Cada pantalla registra su carga y la llaman
 * el gesto de tirar hacia abajo y un segundo toque en la pestaña activa.
 */
@Injectable({ providedIn: 'root' })
export class AdmRefresh {
  private handler: (() => Promise<unknown>) | null = null;
  readonly refreshing = signal(false);

  get available(): boolean {
    return this.handler !== null;
  }

  register(handler: () => Promise<unknown>, destroyRef: DestroyRef): void {
    this.handler = handler;
    destroyRef.onDestroy(() => {
      if (this.handler === handler) {
        this.handler = null;
      }
    });
  }

  async run(): Promise<void> {
    if (!this.handler || this.refreshing()) {
      return;
    }
    this.refreshing.set(true);
    try {
      // Que la rueda se alcance a ver aunque la respuesta sea inmediata.
      await Promise.all([this.handler(), new Promise((resolve) => setTimeout(resolve, 500))]);
    } catch (err) {
      console.error('No se pudo actualizar', err); // cada pantalla muestra su propio aviso
    } finally {
      this.refreshing.set(false);
    }
  }
}

/** Distancia del dedo (px) para soltar y actualizar. */
const PULL_THRESHOLD = 90;

/** Tirar hacia abajo desde el principio de la pantalla para actualizarla. */
@Component({
  selector: 'adm-pull-refresh',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AdmSpinner],
  template: `
    @if (refresh.refreshing() || distance() > 6) {
      <div
        class="adm-pull"
        [style.opacity]="refresh.refreshing() ? 1 : distance() / 36"
        [style.transform]="'translate(-50%, ' + (refresh.refreshing() ? 0 : distance() / 9) + 'px)'"
      >
        <adm-spinner [progress]="refresh.refreshing() ? null : distance() / threshold" />
      </div>
    }
  `,
})
export class AdmPullRefresh {
  protected readonly refresh = inject(AdmRefresh);
  protected readonly threshold = PULL_THRESHOLD;
  protected readonly distance = signal(0);

  constructor() {
    const zone = inject(NgZone);
    let startX = 0;
    let startY: number | null = null;

    const end = (): void => {
      const release = startY !== null && this.distance() >= PULL_THRESHOLD;
      startY = null;
      if (this.distance() > 0) {
        this.distance.set(0);
      }
      if (release) {
        zone.run(() => void this.refresh.run());
      }
    };
    const start = (event: TouchEvent): void => {
      const usable =
        window.scrollY <= 0 &&
        event.touches.length === 1 &&
        this.refresh.available &&
        !this.refresh.refreshing() &&
        !document.documentElement.classList.contains('adm-sheet-open');
      startX = event.touches[0].clientX;
      startY = usable ? event.touches[0].clientY : null;
    };
    const move = (event: TouchEvent): void => {
      if (startY === null) {
        return;
      }
      const down = event.touches[0].clientY - startY;
      const side = Math.abs(event.touches[0].clientX - startX);
      if (this.distance() === 0 && side > Math.abs(down)) {
        startY = null; // desliza de lado: filtros o el botón del pedido
        return;
      }
      this.distance.set(window.scrollY <= 0 ? Math.min(PULL_THRESHOLD, Math.max(0, down)) : 0);
    };
    const passive = { passive: true } as const;
    zone.runOutsideAngular(() => {
      window.addEventListener('touchstart', start, passive);
      window.addEventListener('touchmove', move, passive);
      window.addEventListener('touchend', end, passive);
      window.addEventListener('touchcancel', end, passive);
    });
    inject(DestroyRef).onDestroy(() => {
      window.removeEventListener('touchstart', start);
      window.removeEventListener('touchmove', move);
      window.removeEventListener('touchend', end);
      window.removeEventListener('touchcancel', end);
    });
  }
}
