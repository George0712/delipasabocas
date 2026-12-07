import { DestroyRef, inject, Injectable } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { SwUpdate, VersionReadyEvent } from '@angular/service-worker';
import { filter } from 'rxjs';

/** Cada cuánto, como mínimo, se pregunta si hay una versión nueva al volver al panel. */
const CHECK_INTERVAL_MS = 15 * 60 * 1000;

/**
 * Mantiene el panel instalado al día. El service worker guarda la versión
 * con la que se abrió y en el iPhone la app casi nunca se cierra del todo,
 * así que una versión nueva podía tardar días en aparecer.
 *
 * Al volver a la app se busca una versión nueva; si ya está descargada se
 * recarga en ese momento, salvo que haya una hoja abierta (un formulario
 * a medias), en cuyo caso espera a la próxima vez.
 */
@Injectable({ providedIn: 'root' })
export class AdminUpdateService {
  private readonly updates = inject(SwUpdate);
  private readonly destroyRef = inject(DestroyRef);

  private started = false;
  private ready = false;
  private lastCheck = 0;

  start(): void {
    if (this.started || !this.updates.isEnabled) {
      return;
    }
    this.started = true;

    this.updates.versionUpdates
      .pipe(
        filter((event): event is VersionReadyEvent => event.type === 'VERSION_READY'),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(() => {
        this.ready = true;
        // Si el panel está en segundo plano, se aplica al volver.
        if (document.visibilityState === 'visible') {
          void this.applyIfIdle();
        }
      });

    // El caché del service worker quedó dañado: solo recargar lo arregla.
    this.updates.unrecoverable.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => location.reload());

    const onVisible = () => {
      if (document.visibilityState !== 'visible') {
        return;
      }
      if (this.ready) {
        void this.applyIfIdle();
      } else {
        this.check();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    this.destroyRef.onDestroy(() => document.removeEventListener('visibilitychange', onVisible));

    this.check();
  }

  private check(): void {
    const now = Date.now();
    if (now - this.lastCheck < CHECK_INTERVAL_MS) {
      return;
    }
    this.lastCheck = now;
    this.updates.checkForUpdate().catch((err) => console.warn('No se pudo buscar una versión nueva', err));
  }

  private async applyIfIdle(): Promise<void> {
    if (document.documentElement.classList.contains('adm-sheet-open')) {
      return;
    }
    try {
      await this.updates.activateUpdate();
    } catch (err) {
      console.warn('No se pudo activar la versión nueva', err);
    }
    location.reload();
  }
}
