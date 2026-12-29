import {
  ChangeDetectionStrategy,
  Component,
  computed,
  forwardRef,
  input,
  output,
  signal,
} from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';

import { DialogFocus } from '../../directives/dialog-focus';
import { businessTodayIso } from '../../utils/delivery-dates';
import { formatFriendlyDate } from '../../utils/format';

interface DayCell {
  day: number;
  iso: string;
  disabled: boolean;
  closed: boolean;
  isToday: boolean;
}

const WEEKDAYS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];
const MONTHS = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];
const FRIENDLY = new Intl.DateTimeFormat('es-CO', { weekday: 'long', day: 'numeric', month: 'long' });

@Component({
  selector: 'app-date-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DialogFocus],
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => DatePicker),
      multi: true,
    },
  ],
  host: { '(document:keydown.escape)': 'close()' },
  template: `
    <button
      #field
      type="button"
      class="app-field app-field-button"
      [class.app-field-invalid]="invalid()"
      (click)="toggle()"
      [disabled]="disabled()"
      [attr.aria-expanded]="open()"
      [attr.aria-label]="label() + ': ' + (value() ? friendly() : 'sin elegir')"
    >
      <span class="app-field-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" class="h-[18px] w-[18px]" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="5" width="17" height="15.5" rx="3" /><path d="M3.5 10h17M8 3v4M16 3v4" /></svg>
      </span>
      <span class="app-field-main">
        <span class="app-field-label">{{ label() }}</span>
        <span class="app-field-value" [class.app-field-placeholder]="!value()">{{ value() ? friendly() : 'Elige el día' }}</span>
      </span>
      <svg viewBox="0 0 24 24" class="app-text-muted h-4 w-4 shrink-0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 5 7 7-7 7" /></svg>
    </button>

    @if (open()) {
      <div class="app-modal-overlay" (click)="close()"></div>
      <div class="app-picker-sheet" appDialogFocus [appDialogFocusReturn]="field" role="dialog" aria-modal="true" aria-label="Elegir fecha de entrega">
        <div class="app-sheet-handle"></div>
        <div class="flex items-center justify-between px-5 pb-4 pt-4">
          <div>
            <p class="app-eyebrow">Fecha de entrega</p>
            <p class="app-picker-title capitalize">{{ monthName() }} <span class="app-text-muted font-normal">{{ viewYear() }}</span></p>
            @if (hint()) {
              <p class="app-text-muted mt-0.5 text-[12px]">{{ hint() }}</p>
            }
          </div>
          <div class="flex gap-2">
            <button type="button" class="app-icon-btn !h-11 !w-11" (click)="prevMonth()" [disabled]="!canGoBack()" aria-label="Mes anterior">
              <svg viewBox="0 0 24 24" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7" /></svg>
            </button>
            <button type="button" class="app-icon-btn !h-11 !w-11" (click)="nextMonth()" aria-label="Mes siguiente">
              <svg viewBox="0 0 24 24" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 5 7 7-7 7" /></svg>
            </button>
          </div>
        </div>

        <div class="px-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
          <div class="app-text-muted mb-1.5 grid grid-cols-7 text-center text-[11px] font-semibold tracking-wider">
            @for (wd of weekdays; track $index) {
              <span>{{ wd }}</span>
            }
          </div>

          <div class="grid grid-cols-7 gap-y-1">
            @for (blank of leadingBlanks(); track $index) {
              <span></span>
            }
            @for (cell of days(); track cell.iso) {
              <button
                type="button"
                class="app-day"
                [class.app-day-selected]="cell.iso === value() && !cell.closed"
                [class.app-day-closed]="cell.closed"
                [class.app-day-today]="cell.isToday"
                [disabled]="cell.disabled"
                (click)="pick(cell)"
                [attr.aria-label]="ariaLabel(cell)"
                [attr.aria-pressed]="cell.iso === value()"
              >
                {{ cell.day }}
                @if (cell.closed) {
                  <span class="app-day-note">Cerrado</span>
                }
              </button>
            }
          </div>
        </div>
      </div>
    }
  `,
})
export class DatePicker implements ControlValueAccessor {
  readonly label = input('Fecha');
  /** Primer día elegible (YYYY-MM-DD). Vacío: desde hoy. */
  readonly minDate = input<string>('');
  /** Días que no se pueden elegir porque el negocio cierra (YYYY-MM-DD). */
  readonly closedDates = input<readonly string[]>([]);
  /** Nota corta bajo el título del calendario. */
  readonly hint = input<string>('');
  /** Marca el campo en rojo (por ejemplo, al intentar continuar sin fecha). */
  readonly invalid = input(false);
  /** Avisa cuando el cliente elige un día (para pasar directo a la hora). */
  readonly picked = output<string>();

  readonly value = signal<string>('');
  readonly disabled = signal(false);
  readonly open = signal(false);

  readonly weekdays = WEEKDAYS;

  private readonly today = this.startOfToday();
  readonly viewYear = signal(this.today.getFullYear());
  readonly viewMonth = signal(this.today.getMonth());

  /** Primer día que se puede elegir: hoy o la fecha mínima, la que sea mayor. */
  private readonly firstDay = computed(() => {
    const min = this.fromIso(this.minDate());
    return min && min > this.today ? min : this.today;
  });

  readonly canGoBack = computed(() => {
    const first = this.firstDay();
    return (
      this.viewYear() > first.getFullYear() ||
      (this.viewYear() === first.getFullYear() && this.viewMonth() > first.getMonth())
    );
  });

  private onChange: (value: string) => void = () => {};
  private onTouched: () => void = () => {};

  /** "Hoy, sábado 6 dic" / "Mañana, domingo 7 dic" / "Lunes 8 de diciembre". */
  friendly(): string {
    return formatFriendlyDate(this.value(), this.today);
  }

  ariaLabel(cell: DayCell): string {
    const date = this.fromIso(cell.iso);
    return `${date ? FRIENDLY.format(date) : cell.iso}${cell.closed ? ', cerrado' : ''}`;
  }

  monthName(): string {
    return MONTHS[this.viewMonth()];
  }

  leadingBlanks(): number[] {
    const first = new Date(this.viewYear(), this.viewMonth(), 1).getDay();
    // getDay: 0=domingo. Queremos semana iniciando en lunes.
    const offset = (first + 6) % 7;
    return Array.from({ length: offset });
  }

  days(): DayCell[] {
    const year = this.viewYear();
    const month = this.viewMonth();
    const total = new Date(year, month + 1, 0).getDate();
    const todayIso = this.toIso(this.today);

    return Array.from({ length: total }, (_, i) => {
      const day = i + 1;
      const date = new Date(year, month, day);
      const iso = this.toIso(date);
      const closed = date > this.today && this.closedDates().includes(iso);
      return {
        day,
        iso,
        disabled: closed || date < this.firstDay(),
        closed,
        isToday: iso === todayIso,
      };
    });
  }

  toggle(): void {
    if (this.disabled()) {
      return;
    }
    if (!this.open()) {
      this.showFirstAvailableMonth();
    }
    this.open.update((v) => !v);
    this.onTouched();
  }

  close(): void {
    this.open.set(false);
  }

  prevMonth(): void {
    if (!this.canGoBack()) {
      return;
    }
    const m = this.viewMonth();
    if (m === 0) {
      this.viewMonth.set(11);
      this.viewYear.update((y) => y - 1);
    } else {
      this.viewMonth.set(m - 1);
    }
  }

  nextMonth(): void {
    const m = this.viewMonth();
    if (m === 11) {
      this.viewMonth.set(0);
      this.viewYear.update((y) => y + 1);
    } else {
      this.viewMonth.set(m + 1);
    }
  }

  pick(cell: DayCell): void {
    if (cell.disabled) {
      return;
    }
    this.value.set(cell.iso);
    this.onChange(cell.iso);
    navigator.vibrate?.(6);
    this.close();
    this.picked.emit(cell.iso);
  }

  writeValue(value: string | null): void {
    this.value.set(value ?? '');
    if (value) {
      const [y, m] = value.split('-').map(Number);
      this.viewYear.set(y);
      this.viewMonth.set(m - 1);
    }
  }

  registerOnChange(fn: (value: string) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }

  setDisabledState(isDisabled: boolean): void {
    this.disabled.set(isDisabled);
  }

  /** Sin fecha elegida (o una ya vencida), abre en el mes del primer día disponible. */
  private showFirstAvailableMonth(): void {
    const first = this.firstDay();
    const selected = this.fromIso(this.value());
    if (selected && selected >= first) {
      return;
    }
    this.viewYear.set(first.getFullYear());
    this.viewMonth.set(first.getMonth());
  }

  /** Hoy en Colombia: el mismo "hoy" con el que el servidor valida la fecha. */
  private startOfToday(): Date {
    return this.fromIso(businessTodayIso()) ?? new Date();
  }

  private fromIso(value: string): Date | null {
    const [y, m, d] = value.split('-').map(Number);
    return y && m && d ? new Date(y, m - 1, d) : null;
  }

  private toIso(date: Date): string {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
}
