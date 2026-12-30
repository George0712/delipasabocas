import { Directive, ElementRef, inject } from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';

import { pesosText, typedPesos } from '../../../shared/utils/pesos';

/** Campo de pesos: se escribe «25000» o «25.000» y muestra «$ 25.000»; su valor es el número. */
@Directive({
  selector: 'input[admMoney]',
  host: {
    type: 'text',
    inputmode: 'numeric',
    autocomplete: 'off',
    '(input)': 'onInput()',
    '(blur)': 'touched()',
  },
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: AdmMoney, multi: true }],
})
export class AdmMoney implements ControlValueAccessor {
  private readonly input = inject<ElementRef<HTMLInputElement>>(ElementRef).nativeElement;
  private changed: (value: number | null) => void = () => undefined;
  protected touched: () => void = () => undefined;

  protected onInput(): void {
    this.changed(typedPesos(this.input));
  }

  writeValue(value: number | null): void {
    this.input.value = pesosText(value);
  }

  registerOnChange(fn: (value: number | null) => void): void {
    this.changed = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.touched = fn;
  }

  setDisabledState(disabled: boolean): void {
    this.input.disabled = disabled;
  }
}
