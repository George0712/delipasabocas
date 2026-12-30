/**
 * Los pedidos se preparan con anticipación: no se agendan para el mismo día.
 * El servidor aplica la misma regla en create_order (hora de Colombia), así
 * que "hoy" se calcula en America/Bogota y no con la zona del teléfono:
 * un cliente con el teléfono en otra zona veía días que el servidor rechaza.
 * Es el mínimo: el negocio puede pedir más días en Ajustes.
 */
export const MIN_LEAD_DAYS = 1;

const BUSINESS_TIME_ZONE = 'America/Bogota';

const bogotaDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: BUSINESS_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Fecha local en formato YYYY-MM-DD. */
export function localIso(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Hoy en Colombia (YYYY-MM-DD), sin importar la zona horaria del teléfono. */
export function businessTodayIso(now = new Date()): string {
  return bogotaDate.format(now);
}

/** El día en Colombia de una marca de tiempo del servidor (YYYY-MM-DD). */
export function businessDayIso(stamp: string): string {
  return bogotaDate.format(new Date(stamp));
}

/** Suma días a una fecha YYYY-MM-DD. */
export function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  return localIso(new Date(y, m - 1, d + days));
}

/** Último día que se puede agendar: el servidor no acepta más de un año. */
export function latestDeliveryIso(now = new Date()): string {
  return addDaysIso(businessTodayIso(now), 365);
}

/** El día de entrega ya terminó en Colombia (el mismo día todavía cuenta). */
export function isDeliveryDatePast(iso: string | null | undefined, now = new Date()): boolean {
  return !!iso && iso.slice(0, 10) < businessTodayIso(now);
}

/** Primer día que se puede agendar en Colombia: mañana, o después si el negocio pide más anticipación. */
export function earliestDeliveryIso(now = new Date(), leadDays = MIN_LEAD_DAYS): string {
  return addDaysIso(businessTodayIso(now), leadDays);
}

/** Primer día que se puede agendar, saltando los que el negocio cerró. */
export function firstOpenDeliveryIso(closed: readonly string[], now = new Date(), leadDays = MIN_LEAD_DAYS): string {
  let day = earliestDeliveryIso(now, leadDays);
  while (closed.includes(day)) {
    day = addDaysIso(day, 1);
  }
  return day;
}

/** Tope de la lista (el mismo de la base). */
export const MAX_CLOSED_DATES = 60;

/** Días cerrados como se guardan: en orden, sin repetir y sin los que ya pasaron. */
export function upcomingClosedDates(dates: readonly string[], now = new Date()): string[] {
  const today = businessTodayIso(now);
  return [...new Set(dates)].filter((day) => day >= today).sort();
}

/**
 * Días cerrados al guardar: a los que hay ahora se les aplica solo lo que esta
 * persona agregó y quitó, para no deshacer lo que cerraron desde otro celular.
 */
export function mergeClosedDates(saved: readonly string[], seen: readonly string[], mine: readonly string[], now = new Date()): string[] {
  const kept = saved.filter((day) => !seen.includes(day) || mine.includes(day));
  return upcomingClosedDates([...kept, ...mine.filter((day) => !seen.includes(day))], now);
}

/** Fiestas de fin de año cercanas que todavía se pueden cerrar. */
export function nearbyHolidays(closed: readonly string[], now = new Date()): string[] {
  const first = earliestDeliveryIso(now);
  const last = addDaysIso(first, 45);
  const year = Number(first.slice(0, 4));
  return [`${year}-01-01`, `${year}-12-25`, `${year}-12-31`, `${year + 1}-01-01`].filter(
    (day) => day >= first && day <= last && !closed.includes(day),
  );
}

export function isDeliveryDateAllowed(iso: string | null | undefined, now = new Date(), leadDays = MIN_LEAD_DAYS): boolean {
  return !!iso && iso >= earliestDeliveryIso(now, leadDays);
}
