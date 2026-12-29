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
        <section class="adm-alert" aria-label="Avisos de pedidos">
          <span class="adm-glyph adm-tone-danger"><adm-icon name="bell" /></span>
          <div class="min-w-0 flex-1">
            <p class="font-semibold">Avisos de pedidos</p>
            <p class="adm-cell-sub">
              @if (push.state() === 'needs-install') {
                En iPhone: toca Compartir → «Agregar a inicio», abre el panel desde ese ícono y actívalos aquí.
              } @else {
                Te avisamos aunque el panel esté cerrado.
              }
            </p>
            @if (push.error()) {
              <p class="adm-cell-danger">{{ push.error() }}</p>
            }
          </div>
          @if (push.state() !== 'needs-install') {
            <button type="button" class="adm-btn adm-btn-primary" (click)="push.enable()" [disabled]="push.busy()">
              {{ push.busy() ? 'Activando…' : 'Activar' }}
            </button>
          }
          <button type="button" class="adm-toast-close -mr-2" (click)="push.dismissPrompt()" aria-label="Ahora no">
            <adm-icon name="close" />
          </button>
        </section>
      }
    } @else {
      <section class="adm-section">
        <div class="adm-group">
          <div class="adm-cell adm-cell-icon">
            <span class="adm-glyph adm-tone-danger"><adm-icon name="bell" /></span>
            <span class="adm-cell-main" id="push-title">Avisos de pedidos</span>
            @if (canToggle()) {
              <button
                type="button"
                role="switch"
                class="adm-switch"
                aria-labelledby="push-title"
                [attr.aria-checked]="push.state() === 'enabled'"
                [disabled]="push.busy()"
                (click)="push.state() === 'enabled' ? push.disable() : push.enable()"
              ></button>
            } @else {
              <span class="adm-cell-value">{{ push.state() === 'denied' ? 'Bloqueados' : 'No disponibles' }}</span>
            }
          </div>
          @if (push.state() === 'enabled') {
            <button type="button" class="adm-cell adm-cell-icon adm-cell-action !pl-[58px]" (click)="test()" [disabled]="push.busy()">
              Enviar una prueba
            </button>
          } @else if (push.state() === 'denied') {
            <button type="button" class="adm-cell adm-cell-icon adm-cell-action !pl-[58px]" (click)="push.recheck()">Ya los permití</button>
          }
        </div>
        <p class="adm-group-foot" role="status">{{ (push.state() === 'enabled' && testResult()) || description() }}</p>
        @if (push.error()) {
          <p class="adm-form-error" role="alert">{{ push.error() }}</p>
        }
      </section>
    }
  `,
})
export class AdmPushCard {
  readonly compact = input(false);
  readonly push = inject(AdminPushService);
  readonly testResult = signal<string | null>(null);

  canToggle(): boolean {
    return ['enabled', 'prompt', 'off'].includes(this.push.state());
  }

  description(): string {
    switch (this.push.state()) {
      case 'enabled':
        return 'Te avisamos en este dispositivo de cada pedido aunque el panel esté cerrado. Al tocar el aviso se abre el pedido.';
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
