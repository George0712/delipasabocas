import {
  ChangeDetectionStrategy,
  Component,
  computed,
  forwardRef,
  input,
  signal,
} from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';

import { DialogFocus } from '../../directives/dialog-focus';
import { formatTime12 } from '../../utils/format';

interface TimeSlot {
  value: string;
  label: string;
  disabled: boolean;
}

interface SlotGroup {
  label: string;
  slots: TimeSlot[];
}

/** Franja de entregas: de 7:00 a. m. a 8:00 p. m., cada 30 minutos. */
const FIRST_SLOT_MINUTES = 7 * 60;
const LAST_SLOT_MINUTES = 20 * 60;
const SLOT_STEP_MINUTES = 30;

@Component({
  selector: 'app-time-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DialogFocus],
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => TimePicker),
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
      [attr.aria-label]="label() + ': ' + (value() ? display() : 'sin elegir')"
    >
      <span class="app-field-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" class="h-[18px] w-[18px]" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></svg>
      </span>
      <span class="app-field-main">
        <span class="app-field-label">{{ label() }}</span>
        <span class="app-field-value" [class.app-field-placeholder]="!value()">{{ value() ? display() : 'Elige la hora' }}</span>
      </span>
      <svg viewBox="0 0 24 24" class="app-text-muted h-4 w-4 shrink-0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 5 7 7-7 7" /></svg>
    </button>

    @if (open()) {
      <div class="app-modal-overlay" (click)="close()"></div>
      <div class="app-picker-sheet" appDialogFocus [appDialogFocusReturn]="field" role="dialog" aria-modal="true" aria-label="Elegir hora de entrega">
        <div class="app-sheet-handle"></div>
        <div class="px-5 pb-3 pt-4">
          <p class="app-eyebrow">Hora aproximada</p>
          <p class="app-picker-title">¿A qué hora lo quieres?</p>
        </div>

        <div class="app-picker-scroll px-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
          @for (group of groups(); track group.label) {
            @if (group.slots.length > 0) {
              <p class="app-subsection mb-2.5 mt-3 first:mt-0">{{ group.label }}</p>
              <div class="grid grid-cols-4 gap-2">
                @for (slot of group.slots; track slot.value) {
                  <button
                    type="button"
                    class="app-slot"
                    [class.app-slot-selected]="slot.value === value()"
                    [disabled]="slot.disabled"
                    (click)="pick(slot)"
                    [attr.aria-pressed]="slot.value === value()"
                  >
                    {{ slot.label }}
                  </button>
                }
              </div>
            }
          }
          @if (allDisabled()) {
            <p class="app-text-muted mt-4 text-center text-[13px]">Por hoy ya no hay horarios. Elige otro día.</p>
          }
        </div>
      </div>
    }
  `,
})
export class TimePicker implements ControlValueAccessor {
  /** Fecha seleccionada (YYYY-MM-DD) para bloquear horas pasadas si es hoy. */
  readonly minDate = input<string>('');
  readonly label = input('Hora');
  readonly invalid = input(false);

  readonly value = signal<string>('');
  readonly disabled = signal(false);
  readonly open = signal(false);

  private onChange: (value: string) => void = () => {};
  private onTouched: () => void = () => {};

  private readonly isToday = computed(() => {
    const d = this.minDate();
    if (!d) {
      return false;
    }
    const now = new Date();
    const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    return d === todayIso;
  });

  readonly groups = computed<SlotGroup[]>(() => {
    const now = new Date();
    const nowMinutes = now.getHours() * 60 + now.getMinutes();
    const blockPast = this.isToday() || this.open();
    const groups: SlotGroup[] = [
      { label: 'Mañana', slots: [] },
      { label: 'Tarde', slots: [] },
      { label: 'Noche', slots: [] },
    ];

    for (let t = FIRST_SLOT_MINUTES; t <= LAST_SLOT_MINUTES; t += SLOT_STEP_MINUTES) {
      const value = `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
      const slot: TimeSlot = {
        value,
        label: formatTime12(value).replace(/ [ap]\. m\./, ''),
        disabled: blockPast && this.isToday() && t <= nowMinutes,
      };
      const index = t < 12 * 60 ? 0 : t < 18 * 60 ? 1 : 2;
      groups[index].slots.push(slot);
    }
    return groups;
  });

  readonly allDisabled = computed(() =>
    this.groups().every((g) => g.slots.every((s) => s.disabled)),
  );

  display(): string {
    return formatTime12(this.value());
  }

  toggle(): void {
    if (this.disabled()) {
      return;
    }
    this.open.update((v) => !v);
    this.onTouched();
  }

  close(): void {
    this.open.set(false);
  }

  pick(slot: TimeSlot): void {
    if (slot.disabled) {
      return;
    }
    this.value.set(slot.value);
    this.onChange(slot.value);
    navigator.vibrate?.(6);
    this.close();
  }

  writeValue(value: string | null): void {
    this.value.set(value ?? '');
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
}
