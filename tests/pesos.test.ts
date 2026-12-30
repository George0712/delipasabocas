import '@angular/compiler';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parsePesos, priceDoubt, typedPesos } from '../src/app/shared/utils/pesos';

/** Un campo con el cursor donde está la «|». */
function field(typed: string) {
  const caret = typed.indexOf('|');
  const input = {
    value: typed.replace('|', ''),
    selectionStart: caret,
    setSelectionRange: (at: number) => void (input.selectionStart = at),
  };
  return input;
}

/** Lo que queda en el campo después de escribir eso, con el cursor marcado. */
function after(typed: string): string {
  const input = field(typed);
  typedPesos(input as unknown as HTMLInputElement);
  const { value, selectionStart: at } = input;
  return `${value.slice(0, at)}|${value.slice(at)}`.replace('\u00a0', ' ');
}

test('un precio se entiende con puntos, espacios, «$» o decimales', () => {
  for (const raw of ['25000', '25.000', '25,000', '$ 25.000', '$\u00a025 000', '25.000,00', '25,000.00', ' 025000 ']) {
    assert.equal(parsePesos(raw), 25000, raw);
  }
  assert.equal(parsePesos('1.250.000'), 1250000);
  assert.equal(parsePesos('0'), 0);
  assert.equal(parsePesos('$ '), null);
  assert.equal(parsePesos(''), null);
});

test('al escribir se ponen los puntos y el cursor no salta', () => {
  assert.equal(after('2|'), '$ 2|');
  assert.equal(after('$ 2500|'), '$ 2.500|');
  assert.equal(after('$ 2.5000|'), '$ 25.000|');
  // Una cifra en la mitad, y borrar la primera o la última.
  assert.equal(after('$ 251|.000'), '$ 251|.000');
  assert.equal(after('$ 29|5.000'), '$ 29|5.000');
  assert.equal(after('$ 1|25.0000'), '$ 1|.250.000');
  assert.equal(after('$ |5.000'), '$ |5.000');
  assert.equal(after('$ 25.00|'), '$ 2.500|');
  assert.equal(after('$ |'), '|');
  assert.equal(after('$ 05|'), '$ 5|');
});

test('se pregunta por los precios raros y no por los normales', () => {
  assert.equal(priceDoubt(25000, null), null);
  assert.equal(priceDoubt(27000, 25000), null);
  assert.equal(priceDoubt(500, 500), null);
  assert.match(priceDoubt(25, null) ?? '', /menos de/);
  assert.match(priceDoubt(2500, 25000) ?? '', /Antes costaba/);
  assert.match(priceDoubt(250000, 25000) ?? '', /Antes costaba/);
});
