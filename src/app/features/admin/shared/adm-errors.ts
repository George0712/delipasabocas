import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';

import { ErrorLogService, LoggedError } from '../../../core/services/error-log.service';
import { MissingMigrationError, NotAdminError } from '../../../core/services/order.service';
import { ErrorKind, ErrorScreen } from '../../../shared/utils/error-report';
import { formatStampCo } from '../../../shared/utils/format';
import { AdmIcon } from './adm-icon';
import { AdmSpinner } from './adm-refresh';

const WHAT: Record<ErrorKind, string> = {
  order: 'No se pudo hacer un pedido',
  payment: 'No cargaron los datos de pago',
  menu: 'No cargó el menú',
  tracking: 'No se pudo consultar un pedido',
  coupon: 'No se pudo revisar un cupón',
  open: 'No abrió una pantalla',
  unexpected: 'Error inesperado',
};
const SCREENS: Record<ErrorScreen, string> = {
  inicio: 'Menú',
  entrega: 'Entrega y pago',
  confirmacion: 'Confirmación',
  seguimiento: 'Seguimiento',
  panel: 'Panel',
};

/** Todo lo que hace falta para buscar la causa, listo para pegar en un mensaje. */
export function errorsText(errors: readonly LoggedError[]): string {
  return errors
    .map((e) => [
      `${WHAT[e.what]} · ${SCREENS[e.screen]} · ${e.times === 1 ? '1 vez' : `${e.times} veces`} · ${formatStampCo(e.lastAt)}`,
      e.message,
      [e.place, e.version].filter(Boolean).join(' · '),
    ].filter(Boolean).join('\n'))
    .join('\n\n');
}

/** Lo que les ha fallado a los clientes en los últimos 30 días. */
@Component({
  selector: 'adm-errors',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AdmIcon, AdmSpinner],
  template: `
    @if (errors(); as list) {
      @if (list.length === 0) {
        <div class="adm-empty adm-section">
          <adm-icon name="check" />
          <p class="adm-empty-title">Sin errores</p>
          <p class="adm-empty-text">Si a un cliente le falla algo, aparece aquí.</p>
        </div>
      } @else {
        <ul class="adm-group adm-section">
          @for (error of list; track error.id) {
            <li class="adm-cell">
              <span class="adm-cell-main">
                <span class="adm-cell-title">{{ what[error.what] }}</span>
                <span class="adm-cell-sub">{{ screens[error.screen] }} · {{ stamp(error.lastAt) }}</span>
                @if (error.message) {
                  <span class="adm-cell-sub">{{ error.message }}</span>
                }
              </span>
              @if (error.times > 1) {
                <span class="adm-cell-value">{{ error.times }} veces</span>
              }
            </li>
          }
        </ul>
        <div class="adm-group mt-3">
          <button type="button" class="adm-cell adm-cell-action" (click)="copy(list)">Copiar los detalles</button>
        </div>
        <p class="adm-group-foot">Pégalos en un mensaje para quien te ayuda con la página.</p>
        @if (copied() === 'yes') {
          <p class="adm-alert adm-tone-success" role="status"><adm-icon name="check" /> Copiados.</p>
        } @else if (copied() === 'no') {
          <p class="adm-form-error" role="alert">No se pudieron copiar. Inténtalo de nuevo.</p>
        }
      }
      <p class="adm-group-foot">
        No guarda el nombre, el celular ni la dirección del cliente. Se borran solos a los 30 días. Si uno se repite 3 veces
        en el día, te avisamos en tus dispositivos con notificaciones.
      </p>
    } @else if (problem()) {
      <div class="adm-alert adm-tone-danger" role="alert">
        <adm-icon name="alert" />
        <span class="min-w-0 flex-1">{{ problem() }}</span>
        <button type="button" class="adm-btn" (click)="load()">Reintentar</button>
      </div>
    } @else {
      <div class="adm-loading"><adm-spinner /></div>
    }
  `,
})
export class AdmErrors {
  private readonly log = inject(ErrorLogService);

  readonly what = WHAT;
  readonly screens = SCREENS;
  readonly stamp = formatStampCo;
  readonly errors = signal<LoggedError[] | null>(null);
  readonly problem = signal('');
  readonly copied = signal<'yes' | 'no' | null>(null);

  constructor() {
    void this.load();
  }

  async load(): Promise<void> {
    this.problem.set('');
    try {
      this.errors.set(await this.log.recent());
    } catch (err) {
      console.error('No se pudieron leer los errores', err);
      this.problem.set(
        err instanceof MissingMigrationError
          ? 'Falta actualizar la base de datos para usar el registro.'
          : err instanceof NotAdminError
            ? 'Tu sesión se cerró. Vuelve a entrar para verlos.'
            : 'No se pudieron leer. Revisa la conexión y vuelve a intentarlo.',
      );
    }
  }

  async copy(errors: readonly LoggedError[]): Promise<void> {
    this.copied.set(null);
    try {
      await navigator.clipboard.writeText(errorsText(errors));
      this.copied.set('yes');
    } catch (err) {
      console.warn('No se pudo copiar', err);
      this.copied.set('no');
    }
  }
}
