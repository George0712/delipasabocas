import { formatCop } from './format';

/** Más de 9 cifras no es un precio, y se saldría del campo. */
const MAX_DIGITS = 9;

/** Pesos escritos o pegados de cualquier forma: «25.000», «$ 25 000», «25000,00» → 25000. Vacío: `null`. */
export function parsePesos(raw: string): number | null {
  const digits = raw
    .replace(/,\d{1,2}$/, '')
    .replace(/(,\d{3})\.\d{1,2}$/, '$1')
    .replace(/\D/g, '')
    .replace(/^0+(?=\d)/, '');
  return digits ? Number(digits.slice(0, MAX_DIGITS)) : null;
}

export function pesosText(value: number | null | undefined): string {
  return value === null || value === undefined ? '' : formatCop(value);
}

/**
 * Lo escrito en un campo de pesos, que queda como «$ 25.000». El cursor sigue
 * detrás de la misma cifra, aunque se haya movido un punto.
 */
export function typedPesos(input: HTMLInputElement): number | null {
  const value = parsePesos(input.value);
  const text = pesosText(value);
  if (text !== input.value) {
    const before = input.value.slice(0, input.selectionStart ?? input.value.length);
    let left = before.replace(/\D/g, '').replace(/^0+(?=\d)/, '').length;
    let caret = text.search(/\d/);
    while (left > 0 && caret < text.length) {
      left -= /\d/.test(text[caret]) ? 1 : 0;
      caret += 1;
    }
    input.value = text;
    input.setSelectionRange(Math.max(caret, 0), Math.max(caret, 0));
  }
  return value;
}

/** Por qué conviene confirmar este precio antes de publicarlo, o `null` si es normal. */
export function priceDoubt(price: number, before: number | null): string | null {
  if (price === before) {
    return null;
  }
  if (before && Math.abs(price - before) > before / 2) {
    return `Antes costaba ${formatCop(before)}.`;
  }
  return price < 1000 ? 'Es menos de $ 1.000.' : null;
}
