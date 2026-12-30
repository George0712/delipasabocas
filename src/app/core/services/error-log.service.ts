import { ErrorHandler, inject, Injectable } from '@angular/core';

import { connectErrorReports, ErrorKind, ErrorScreen, reportError } from '../../shared/utils/error-report';
import { MissingMigrationError, NotAdminError } from './order.service';
import { SupabaseService } from './supabase.service';

const TIMEOUT_MS = 10_000;
const MAX_ROWS = 100;

/** Un error del registro: el mismo, el mismo día, es una sola fila. */
export interface LoggedError {
  id: number;
  screen: ErrorScreen;
  what: ErrorKind;
  message: string;
  place: string;
  version: string;
  times: number;
  lastAt: string;
}

/** Lo que no esperaba nadie también se anota, además de salir en la consola. */
@Injectable()
export class ReportingErrorHandler extends ErrorHandler {
  override handleError(error: unknown): void {
    super.handleError(error);
    reportError('unexpected', error);
  }
}

/** Registro de errores de la tienda (tabla `app_errors`, solo la lee el panel). */
@Injectable({ providedIn: 'root' })
export class ErrorLogService {
  private readonly supabase = inject(SupabaseService);

  /** Empieza a anotar. Sin la migración 20270107 el servidor responde que no existe, y no pasa nada. */
  start(): void {
    const version = /main-[\w-]+\.js/.exec(document.querySelector<HTMLScriptElement>('script[src*="main-"]')?.src ?? '')?.[0] ?? '';
    connectErrorReports(({ screen, what, message, place }) => {
      void this.supabase.client
        .rpc('report_error', { p_screen: screen, p_what: what, p_message: message, p_place: place, p_version: version })
        .abortSignal(AbortSignal.timeout(TIMEOUT_MS))
        .then(() => undefined, () => undefined);
    });
  }

  /** Los más recientes primero. */
  async recent(): Promise<LoggedError[]> {
    const { data, error } = await this.supabase.client
      .from('app_errors')
      .select('id, screen, what, message, place, version, times, last_at')
      .order('last_at', { ascending: false })
      .limit(MAX_ROWS)
      .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
    if (error) {
      throw error.code === 'PGRST205' ? new MissingMigrationError() : new Error(error.message);
    }
    // Sin sesión la base no falla: responde vacío, y parecería que no hay errores.
    if (data.length === 0) {
      const admin = await this.supabase.client.rpc('is_admin').abortSignal(AbortSignal.timeout(TIMEOUT_MS));
      if (admin.error) {
        throw new Error(admin.error.message);
      }
      if (admin.data !== true) {
        throw new NotAdminError();
      }
    }
    return data.map(({ last_at, ...row }) => ({ ...row, lastAt: last_at }) as LoggedError);
  }
}
