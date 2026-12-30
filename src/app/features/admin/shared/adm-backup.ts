import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';

import { NotAdminError } from '../../../core/services/order.service';
import { BackupService } from '../../../core/services/backup.service';
import { Backup, SalesPeriod, salesCsv, salesOf } from '../../../shared/utils/backup';
import { formatCop } from '../../../shared/utils/format';
import { todayIso } from '../../../core/models/campaign.model';
import { AdmIcon } from './adm-icon';
import { AdmSpinner } from './adm-refresh';

const PERIODS: { value: SalesPeriod; label: string; file: string }[] = [
  { value: 'month', label: 'Este mes', file: 'este-mes' },
  { value: 'previous', label: 'Mes pasado', file: 'mes-pasado' },
  { value: 'all', label: 'Todas', file: 'todas' },
];

/**
 * Guarda la información del negocio en el teléfono. Va en dos toques: primero
 * se lee todo y después se guarda, porque el iPhone solo abre el menú de
 * compartir justo al tocar un botón, no después de esperar a la red.
 */
@Component({
  selector: 'adm-backup',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AdmIcon, AdmSpinner],
  template: `
    @if (backup(); as ready) {
      <section class="adm-section">
        <h2 class="adm-group-title">Copia completa</h2>
        <div class="adm-group">
          <p class="adm-cell">
            <span class="adm-cell-main">{{ summary() }}</span>
          </p>
          <button type="button" class="adm-cell adm-cell-action" (click)="saveBackup(ready)">Guardar la copia</button>
        </div>
        <p class="adm-group-foot">
          Trae pedidos, pagos, productos, campañas, cupones y ajustes. Las fotos no van dentro. Tiene datos de tus
          clientes: guárdala donde solo entres tú.
        </p>
      </section>

      <section class="adm-section">
        <h2 class="adm-group-title">Ventas para Excel</h2>
        <div class="adm-segmented" role="radiogroup" aria-label="Periodo" [style.--adm-part]="periodIndex()">
          @for (option of periods; track option.value) {
            <button type="button" role="radio" [attr.aria-checked]="period() === option.value" (click)="period.set(option.value)">{{ option.label }}</button>
          }
        </div>
        <div class="adm-group mt-3">
          <p class="adm-cell">
            <span class="adm-cell-main">{{ sales().length === 1 ? '1 venta' : sales().length + ' ventas' }}</span>
            <span class="adm-cell-value">{{ total() }}</span>
          </p>
          <button type="button" class="adm-cell adm-cell-action disabled:opacity-40" [disabled]="sales().length === 0" (click)="saveSales()">
            Guardar las ventas
          </button>
        </div>
        <p class="adm-group-foot">Una fila por pedido pagado, según el día en que confirmaste el pago, igual que en Inicio.</p>
      </section>
    } @else {
      <div class="adm-group adm-section">
        <button type="button" class="adm-cell adm-cell-action" [disabled]="reading()" (click)="prepare()">
          @if (reading()) {
            <adm-spinner /> <span role="status">Leyendo tu información… {{ rows() }}</span>
          } @else {
            Preparar la copia
          }
        </button>
      </div>
      <p class="adm-group-foot">
        Lee todo lo que tienes guardado. Después eliges si guardas la copia completa o solo las ventas para Excel.
      </p>
    }
    @if (error()) {
      <p class="adm-form-error" role="alert">{{ error() }}</p>
    } @else if (saved()) {
      <p class="adm-alert adm-tone-success" role="status"><adm-icon name="check" /> {{ saved() }}</p>
    }
  `,
})
export class AdmBackup {
  private readonly service = inject(BackupService);

  readonly periods = PERIODS;
  readonly period = signal<SalesPeriod>('month');
  readonly periodIndex = computed(() => PERIODS.findIndex((option) => option.value === this.period()));
  readonly backup = signal<Backup | null>(null);
  readonly reading = signal(false);
  readonly rows = signal(0);
  readonly error = signal('');
  readonly saved = signal('');

  readonly summary = computed(() => {
    const tables = this.backup()?.tables;
    const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
    return tables
      ? `${count(tables.orders.length, 'pedido', 'pedidos')} y ${count(tables.products.filter((p) => !p['deleted']).length, 'producto', 'productos')}`
      : '';
  });
  readonly sales = computed(() => {
    const backup = this.backup();
    return backup ? salesOf(backup, this.period()) : [];
  });
  readonly total = computed(() => formatCop(this.sales().reduce((sum, sale) => sum + sale.amount, 0)));

  async prepare(): Promise<void> {
    if (this.reading()) {
      return;
    }
    this.reading.set(true);
    this.rows.set(0);
    this.error.set('');
    try {
      this.backup.set(await this.service.read((rows) => this.rows.set(rows)));
    } catch (err) {
      console.error('No se pudo leer la copia', err);
      this.error.set(
        err instanceof NotAdminError
          ? 'Tu sesión se cerró. Vuelve a entrar para hacer la copia.'
          : 'No se pudo leer todo, así que no hay copia. Revisa la conexión y vuelve a intentarlo.',
      );
    } finally {
      this.reading.set(false);
    }
  }

  saveBackup(backup: Backup): Promise<void> {
    return this.save(`delisana-copia-${todayIso()}.json`, JSON.stringify(backup), 'application/json');
  }

  saveSales(): Promise<void> {
    const period = PERIODS[this.periodIndex()].file;
    return this.save(`delisana-ventas-${period}-${todayIso()}.csv`, salesCsv(this.sales()), 'text/csv');
  }

  /** El menú de compartir del celular («Guardar en Archivos») o, donde no lo hay, una descarga. */
  private async save(name: string, text: string, type: string): Promise<void> {
    this.error.set('');
    this.saved.set('');
    const file = new File([text], name, { type });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        this.saved.set('Listo.');
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return; // cerró el menú sin guardar
        }
      }
    }
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    this.saved.set(`Descargado: ${name}`);
  }
}
