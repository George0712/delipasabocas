import { inject, Injectable, signal } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';

import { isMissingScreen } from '../../shared/utils/missing-screen';

const RELOAD_KEY = 'delisana.screen-reload';
/** Si recargar no lo arregló hace un momento, no se insiste solo. */
const RELOAD_GUARD_MS = 20 * 1000;
const CHECK_TIMEOUT_MS = 6000;

/**
 * Cada pantalla se descarga al abrirla. Si se publicó una versión nueva o se
 * fue la señal, la descarga falla y el botón parecía no hacer nada. Con
 * conexión se abre la pantalla recargando (trae la versión nueva); sin ella
 * se avisa y se abre sola cuando vuelva.
 */
@Injectable({ providedIn: 'root' })
export class ScreenRecoveryService {
  private readonly _failedUrl = signal<string | null>(null);
  /** Pantalla que no se pudo abrir. */
  readonly failedUrl = this._failedUrl.asReadonly();

  constructor() {
    inject(Router)
      .events.pipe(filter((event) => event instanceof NavigationEnd))
      .subscribe(() => this._failedUrl.set(null));
    window.addEventListener('online', () => {
      const url = this._failedUrl();
      if (url) {
        void this.recover(url);
      }
    });
  }

  async handle(error: unknown, url: string): Promise<void> {
    if (isMissingScreen(error)) {
      await this.recover(url);
    }
  }

  private async recover(url: string): Promise<void> {
    if (!this.justReloaded() && (await this.isReachable())) {
      this.open(url);
    } else {
      this._failedUrl.set(url);
    }
  }

  open(url: string): void {
    try {
      sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
    } catch {
      /* Almacenamiento no disponible (modo privado): se omite. */
    }
    location.assign(url);
  }

  /** Recargar sin conexión dejaría la página de error del navegador. */
  private async isReachable(): Promise<boolean> {
    try {
      const response = await fetch('/', {
        method: 'HEAD',
        cache: 'no-store',
        signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  private justReloaded(): boolean {
    try {
      return Date.now() - Number(sessionStorage.getItem(RELOAD_KEY) ?? 0) < RELOAD_GUARD_MS;
    } catch {
      // Sin dónde anotarlo no se podría frenar una recarga tras otra.
      return true;
    }
  }
}
