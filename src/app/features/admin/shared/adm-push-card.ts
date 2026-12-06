import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';

import { AdminPushService } from '../../../core/services/admin-push.service';
import { AdmIcon } from './adm-icon';

/**
 * Avisos de pedidos nuevos en este dispositivo.
 *  - compacta: invitación en Inicio mientras no estén activos.
 *  - completa: en Ajustes, con prueba y opción de apagarlos.
 */
@Component({
  selector: 'adm-push-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AdmIcon],
  template: `
    @if (compact()) {
      @if (push.shouldPrompt()) {
        <section class="adm-card adm-push adm-push-compact mb-4" aria-label="Avisos de pedidos">
          <span class="adm-push-icon"><adm-icon name="bell" /></span>
          <div class="min-w-0 flex-1">
            <p class="adm-push-title">Entérate de cada pedido al instante</p>
            <p class="adm-push-text">
              @if (push.state() === 'needs-install') {
                En iPhone: toca Compartir → «Agregar a inicio», abre el panel desde ese ícono y actívalos aquí.
              } @else {
                Te llega un aviso al celular aunque el panel esté cerrado.
              }
            </p>
            @if (push.error()) {
              <p class="adm-push-error">{{ push.error() }}</p>
            }
          </div>
          <div class="adm-push-actions">
            @if (push.state() !== 'needs-install') {
              <button type="button" class="adm-btn-primary" (click)="push.enable()" [disabled]="push.busy()">
                {{ push.busy() ? 'Activando...' : 'Activar' }}
              </button>
            }
            <button type="button" class="adm-icon-btn" (click)="push.dismissPrompt()" aria-label="Ahora no">
              <adm-icon name="close" />
            </button>
          </div>
        </section>
      }
    } @else {
      <section class="adm-card adm-push mb-4" aria-labelledby="push-title">
        <span class="adm-push-icon" [class.adm-push-icon-on]="push.state() === 'enabled'"><adm-icon name="bell" /></span>
        <div class="min-w-0 flex-1">
          <h2 id="push-title" class="adm-push-title">Avisos de pedidos nuevos</h2>
          <p class="adm-push-text">{{ description() }}</p>

          @if (push.error()) {
            <p class="adm-push-error">{{ push.error() }}</p>
          }
          @if (testResult(); as result) {
            <p class="adm-push-note">{{ result }}</p>
          }

          <div class="adm-push-buttons">
            @switch (push.state()) {
              @case ('enabled') {
                <button type="button" class="adm-btn-primary" (click)="test()" [disabled]="push.busy()">
                  {{ push.busy() ? 'Enviando...' : 'Enviar prueba' }}
                </button>
                <button type="button" class="adm-btn-ghost" (click)="push.disable()" [disabled]="push.busy()">
                  Desactivar aquí
                </button>
              }
              @case ('denied') {
                <button type="button" class="adm-btn-ghost" (click)="push.recheck()">Ya los permití</button>
              }
              @case ('prompt') {
                <button type="button" class="adm-btn-primary" (click)="push.enable()" [disabled]="push.busy()">
                  {{ push.busy() ? 'Activando...' : 'Activar en este dispositivo' }}
                </button>
              }
              @case ('off') {
                <button type="button" class="adm-btn-primary" (click)="push.enable()" [disabled]="push.busy()">
                  {{ push.busy() ? 'Activando...' : 'Activar en este dispositivo' }}
                </button>
              }
            }
          </div>
        </div>
      </section>
    }
  `,
})
export class AdmPushCard {
  readonly compact = input(false);
  readonly push = inject(AdminPushService);
  readonly testResult = signal<string | null>(null);

  description(): string {
    switch (this.push.state()) {
      case 'enabled':
        return 'Activos en este dispositivo: te avisamos de cada pedido aunque el panel esté cerrado. Al tocar el aviso se abre el pedido.';
      case 'denied':
        return 'Están bloqueados en este navegador. Toca el candado junto a la dirección → Notificaciones → Permitir, y luego «Ya los permití».';
      case 'needs-install':
        return 'En iPhone solo llegan con el panel instalado: toca Compartir → «Agregar a inicio», ábrelo desde ese ícono y actívalos aquí.';
      case 'unsupported':
        return 'Este navegador no recibe avisos. Usa Chrome en Android o en el computador, o el panel instalado en iPhone.';
      default:
        return 'Recibe un aviso en este dispositivo cada vez que entre un pedido, aunque el panel esté cerrado. Actívalo en cada celular que uses.';
    }
  }

  async test(): Promise<void> {
    this.testResult.set(null);
    const devices = await this.push.sendTest();
    if (this.push.error()) {
      return;
    }
    this.testResult.set(
      devices > 0
        ? `Enviada a ${devices} ${devices === 1 ? 'dispositivo' : 'dispositivos'}. Debe llegar en unos segundos.`
        : 'Este dispositivo aún no quedó registrado. Desactívalos y actívalos de nuevo.',
    );
  }
}
