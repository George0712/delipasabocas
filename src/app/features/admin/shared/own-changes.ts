import { admChoose } from './adm-ask';

/** Cómo se nombra un dato al contar que otra persona también lo cambió. */
export interface FieldText {
  /** Con artículo: «el Nequi». Los datos con el mismo nombre se preguntan una sola vez. */
  label: string;
  show?: (value: unknown) => string;
}

export function sameValue(a: unknown, b: unknown): boolean {
  return (a ?? null) === (b ?? null);
}

/**
 * Lo que hay que guardar: solo lo que esta persona cambió desde que abrió la
 * pantalla (`seen`), para no devolver lo que otra haya cambiado mientras tanto
 * (`now`). Si las dos cambiaron lo mismo, pregunta cuál queda; `null` es que no
 * eligió, y entonces no se guarda nada.
 */
export async function ownChanges<T extends object>(
  seen: T,
  mine: T,
  now: T,
  fields: Record<keyof T, FieldText>,
): Promise<Partial<T> | null> {
  const changed = (Object.keys(mine) as (keyof T)[]).filter(
    (key) => !sameValue(mine[key], seen[key]) && !sameValue(mine[key], now[key]),
  );
  /** Nombre del dato → ¿queda lo mío? */
  const answers = new Map<string, boolean>();
  for (const key of changed) {
    const { label, show = String } = fields[key];
    if (sameValue(now[key], seen[key]) || answers.has(label)) {
      continue;
    }
    const [theirs, own] = [now[key], mine[key]].map((v) => (sameValue(v, null) || v === '' ? 'vacío' : show(v)));
    const keepMine = await admChoose({
      title: `Otra persona cambió ${label}`,
      // Dos fotos no se distinguen con palabras.
      text: `${theirs === own ? '' : `Ahora: ${theirs}. Tú pusiste: ${own}. `}¿Cuál dejamos?`,
      cancel: 'El suyo',
      ok: 'El mío',
    });
    if (keepMine === null) {
      return null;
    }
    answers.set(label, keepMine);
  }
  const kept = changed.filter((key) => answers.get(fields[key].label) !== false);
  return Object.fromEntries(kept.map((key) => [key, mine[key]])) as Partial<T>;
}
