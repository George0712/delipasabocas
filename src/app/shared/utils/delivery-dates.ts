/**
 * Los pedidos se preparan con anticipación: no se agendan para el mismo día.
 * El servidor aplica la misma regla en create_order (hora de Colombia), así
 * que "hoy" se calcula en America/Bogota y no con la zona del teléfono:
 * un cliente con el teléfono en otra zona veía días que el servidor rechaza.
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

/** Suma días a una fecha YYYY-MM-DD. */
export function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  return localIso(new Date(y, m - 1, d + days));
}

/** Último día que se puede agendar: el servidor no acepta más de un año. */
export function latestDeliveryIso(now = new Date()): string {
  return addDaysIso(businessTodayIso(now), 365);
}

/** Primer día que se puede agendar (mañana en Colombia). */
export function earliestDeliveryIso(now = new Date()): string {
  return addDaysIso(businessTodayIso(now), MIN_LEAD_DAYS);
}

export function isDeliveryDateAllowed(iso: string | null | undefined, now = new Date()): boolean {
  return !!iso && iso >= earliestDeliveryIso(now);
}
