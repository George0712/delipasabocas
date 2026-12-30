import { isMissingScreen } from './missing-screen';

/** Qué le falló a la persona. Los mismos de `report_error` en la base (20270107). */
export type ErrorKind = 'order' | 'payment' | 'menu' | 'tracking' | 'coupon' | 'open' | 'unexpected';
export type ErrorScreen = 'inicio' | 'entrega' | 'confirmacion' | 'seguimiento' | 'panel';

export interface ErrorReport {
  screen: ErrorScreen;
  what: ErrorKind;
  message: string;
  /** Archivo, línea y columna del código donde pasó. */
  place: string;
}

/** Por pantalla abierta: uno que se repite sin parar no llena el registro. */
const MAX_PER_VISIT = 10;
const NO_SIGNAL = /failed to fetch|load failed|networkerror|network request failed/i;

let send: ((report: ErrorReport) => void) | null = null;
let sent = new Set<string>();

/** Desde aquí los errores se anotan. Sin esto (pruebas) `reportError` no hace nada. */
export function connectErrorReports(to: ((report: ErrorReport) => void) | null): void {
  send = to;
  sent = new Set();
}

/** Anota un error que vio la persona, una sola vez por visita. Nunca falla. */
export function reportError(what: ErrorKind, error: unknown): void {
  if (!send) {
    return;
  }
  try {
    const report = describeError(what, error, location.pathname, location.origin);
    const key = JSON.stringify(report);
    if (report && !sent.has(key) && sent.size < MAX_PER_VISIT) {
      sent.add(key);
      send(report);
    }
  } catch {
    /* Anotar un error no debe causar otro. */
  }
}

/** Lo que se anota, o `null` si no es un fallo de la tienda. */
export function describeError(what: ErrorKind, error: unknown, path: string, origin: string): ErrorReport | null {
  // Zone envuelve lo que falla en una promesa.
  const real = (error as { rejection?: unknown } | null)?.rejection ?? error;
  const { message = String(real), stack, cause } = (real ?? {}) as { message?: string; stack?: string; cause?: { type?: string } };
  const place = codePlace(stack ?? '', origin);
  if (what === 'unexpected') {
    // De un programa ajeno (el navegador de Instagram, una extensión) o sin decir cuál fue:
    // Angular lo recibe como un evento sin error.
    if (real === null || real === undefined || cause?.type === 'error' || (stack && !place)) {
      return null;
    }
    // La pantalla que no se descargó ya tiene su propio aviso.
    if (isMissingScreen(real)) {
      return null;
    }
  }
  // Mala señal del cliente. Un pedido que no entró sí se anota siempre.
  if (what !== 'order' && NO_SIGNAL.test(message)) {
    return null;
  }
  return { screen: screenOf(path), what, message: message.slice(0, 1000), place };
}

/** Solo el nombre de la pantalla: la dirección puede traer el número del pedido. */
function screenOf(path: string): ErrorScreen {
  const first = path.split('/')[1];
  if (first === 'admin') {
    return 'panel';
  }
  return first === 'entrega' || first === 'confirmacion' || first === 'seguimiento' ? first : 'inicio';
}

/** Zone (`polyfills`) aparece en todo, también en lo que lanza un programa ajeno: no dice nada. */
function codePlace(stack: string, origin: string): string {
  for (const line of stack.split('\n')) {
    const at = line.indexOf(`${origin}/`);
    const found = at >= 0 ? /^([\w.-]+:\d+:\d+)/.exec(line.slice(at + origin.length + 1)) : null;
    if (found && !found[1].startsWith('polyfills')) {
      return found[1];
    }
  }
  return '';
}
