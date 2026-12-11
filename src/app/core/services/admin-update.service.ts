import { DestroyRef, inject, Injectable } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { SwUpdate, VersionReadyEvent } from '@angular/service-worker';
import { filter } from 'rxjs';

import { AdminOrdersStore } from './admin-orders.store';

/** Cada cuánto, como mínimo, se pregunta si hay una versión nueva al volver al panel. */
const CHECK_INTERVAL_MS = 15 * 60 * 1000;
/** Espera tras volver al panel: deja llegar el aviso de "abrir pedido" de una notificación. */
const APPLY_DELAY_MS = 800;
/** Tras abrir un pedido desde una notificación no se recarga por un rato. */
const OPEN_GRACE_MS = 60 * 1000;

/**
 * Mantiene el panel instalado al día. El service worker guarda la versión
 * con la que se abrió y en el iPhone la app casi nunca se cierra del todo,
 * así que una versión nueva podía tardar días en aparecer.
 *
 * Al volver a la app se busca una versión nueva. Cuando ya está descargada
 * se aplica (recargando) la siguiente vez que se vuelve a la app, nunca
 * mientras se está usando: así no interrumpe un cambio de estado ni borra
 * lo que se estaba escribiendo. Tampoco recarga si hay una hoja abierta, un
 * formulario con cambios sin guardar o si se acaba de abrir un pedido desde
 * una notificación.
 */
@Injectable({ providedIn: 'root' })
export class AdminUpdateService {
  private readonly updates = inject(SwUpdate);
  private readonly destroyRef = inject(DestroyRef);
  private readonly orders = inject(AdminOrdersStore);

  private started = false;
  private ready = false;
  private lastCheck = 0;
  private openedFromNotificationAt = 0;
  private applyTimer: ReturnType<typeof setTimeout> | null = null;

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
        // Se aplica al volver a la app, no en medio de lo que se esté haciendo.
        this.ready = true;
      });

    // El caché del service worker quedó dañado: solo recargar lo arregla.
    this.updates.unrecoverable.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => location.reload());

    const onWorkerMessage = (event: MessageEvent): void => {
      if ((event.data as { type?: string } | null)?.type === 'delisana-open') {
        this.openedFromNotificationAt = Date.now();
      }
    };
    navigator.serviceWorker?.addEventListener('message', onWorkerMessage);

    const onVisible = (): void => {
      if (document.visibilityState !== 'visible') {
        if (this.applyTimer) {
          clearTimeout(this.applyTimer);
          this.applyTimer = null;
        }
        return;
      }
      if (this.ready) {
        this.applyTimer = setTimeout(() => {
          this.applyTimer = null;
          void this.applyIfIdle();
        }, APPLY_DELAY_MS);
      } else {
        this.check();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    this.destroyRef.onDestroy(() => {
      document.removeEventListener('visibilitychange', onVisible);
      navigator.serviceWorker?.removeEventListener('message', onWorkerMessage);
      if (this.applyTimer) {
        clearTimeout(this.applyTimer);
      }
    });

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
    if (
      document.visibilityState !== 'visible' ||
      document.documentElement.classList.contains('adm-sheet-open') ||
      // Angular marca con ng-dirty los formularios con cambios sin guardar.
      document.querySelector('form.ng-dirty') ||
      // Recién se movió un pedido: la recarga cortaría su aviso de WhatsApp.
      this.orders.isBusy() ||
      Date.now() - this.openedFromNotificationAt < OPEN_GRACE_MS
    ) {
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
