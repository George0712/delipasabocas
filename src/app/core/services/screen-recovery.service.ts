import { inject, Injectable, signal } from '@angular/core';
import { NavigationEnd, NavigationStart, Router } from '@angular/router';

import { reportError } from '../../shared/utils/error-report';
import { isMissingScreen } from '../../shared/utils/missing-screen';

/** Ya se recargó y todavía no abre ninguna pantalla: no se insiste solo. */
const RELOADED_KEY = 'delisana.screen-reload';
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
  /** Mirando si ya hay conexión para abrirla. */
  readonly checking = signal(false);
  /** Cuántas veces ha ido a otra pantalla. */
  private moves = 0;
  /** Última pantalla que falló, aunque ya se esté mirando la conexión por otra. */
  private wanted: { url: string; moves: number } | null = null;

  constructor() {
    inject(Router).events.subscribe((event) => {
      if (event instanceof NavigationStart) {
        this.moves++;
      } else if (event instanceof NavigationEnd) {
        this._failedUrl.set(null);
        this.setReloaded(false);
      }
    });
    window.addEventListener('online', () => {
      const url = this._failedUrl();
      // En el panel puede haber un formulario a medias: allá decide el botón.
      if (url && !url.startsWith('/admin')) {
        void this.retry(url);
      }
    });
  }

  async handle(error: unknown, url: string): Promise<void> {
    if (!isMissingScreen(error)) {
      return;
    }
    if (this.wasReloaded()) {
      reportError('open', new Error(`No se descargó ${url.split(/[/?#]/)[1] || 'inicio'}`));
      this._failedUrl.set(url);
    } else {
      await this.retry(url);
    }
  }

  /** Abre la pantalla recargando, si hay conexión y no se fue a otra entretanto. */
  async retry(url: string): Promise<void> {
    this.wanted = { url, moves: this.moves };
    if (this.checking()) {
      return;
    }
    this.checking.set(true);
    const reachable = await this.isReachable();
    this.checking.set(false);
    // Si tocó otra vez mientras tanto, cuenta el último toque.
    const last = this.wanted;
    if (last.moves !== this.moves) {
      return;
    }
    if (reachable) {
      this.setReloaded(true);
      location.assign(last.url);
    } else {
      this._failedUrl.set(last.url);
    }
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

  private setReloaded(value: boolean): void {
    try {
      if (value) {
        sessionStorage.setItem(RELOADED_KEY, '1');
      } else {
        sessionStorage.removeItem(RELOADED_KEY);
      }
    } catch {
      /* Almacenamiento no disponible (modo privado): se omite. */
    }
  }

  private wasReloaded(): boolean {
    try {
      return sessionStorage.getItem(RELOADED_KEY) !== null;
    } catch {
      // Sin dónde anotarlo no se podría frenar una recarga tras otra.
      return true;
    }
  }
}
