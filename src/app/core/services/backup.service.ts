import { inject, Injectable } from '@angular/core';

import { Backup, BACKUP_TABLES, BACKUP_VERSION, BackupTable, dropOrphans, Row } from '../../shared/utils/backup';
import { NotAdminError } from './order.service';
import { SupabaseService } from './supabase.service';

/** Filas por petición: el servidor corta en 1000. */
const PAGE = 500;
const PAGE_TIMEOUT_MS = 20_000;

/** Lee toda la información del negocio para guardarla fuera de la base. */
@Injectable({ providedIn: 'root' })
export class BackupService {
  private readonly supabase = inject(SupabaseService);

  /** `onProgress` recibe cuántas filas van leídas. */
  async read(onProgress: (rows: number) => void = () => undefined): Promise<Backup> {
    await this.requireAdmin();
    const createdAt = new Date().toISOString();
    const tables = {} as Record<BackupTable, Row[]>;
    let total = 0;
    for (const table of BACKUP_TABLES) {
      tables[table] = await this.readTable(table, (rows) => onProgress(total + rows));
      total += tables[table].length;
    }
    return { app: 'delipasabocas', version: BACKUP_VERSION, createdAt, tables: dropOrphans(tables) };
  }

  /** Sin sesión la base no falla: devuelve 0 filas, y la copia saldría incompleta sin decirlo. */
  private async requireAdmin(): Promise<void> {
    const { data, error } = await this.supabase.client.rpc('is_admin').abortSignal(AbortSignal.timeout(PAGE_TIMEOUT_MS));
    if (error) {
      throw new Error(error.message);
    }
    if (data !== true) {
      throw new NotAdminError();
    }
  }

  /** Por id y no por posición: un pedido que entra a mitad de la lectura no corre las páginas. */
  private async readTable(table: BackupTable, onProgress: (rows: number) => void): Promise<Row[]> {
    const rows: Row[] = [];
    for (;;) {
      let query = this.supabase.client.from(table).select('*').order('id').limit(PAGE);
      if (rows.length > 0) {
        query = query.gt('id', rows[rows.length - 1]['id']);
      }
      const { data, error } = await query.abortSignal(AbortSignal.timeout(PAGE_TIMEOUT_MS));
      if (error) {
        throw new Error(error.message);
      }
      // Hasta la página vacía: una más corta puede ser el tope del servidor, no el final.
      if (data.length === 0) {
        // La sesión pudo perderse a mitad: entonces la página viene vacía aunque falten filas.
        await this.requireAdmin();
        return rows;
      }
      rows.push(...(data as Row[]));
      onProgress(rows.length);
    }
  }
}
