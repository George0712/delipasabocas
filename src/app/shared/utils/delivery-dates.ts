/**
 * Los pedidos se preparan con anticipación: no se agendan para el mismo día.
 * El servidor aplica la misma regla en create_order (hora de Colombia).
 */
export const MIN_LEAD_DAYS = 1;

/** Fecha local en formato YYYY-MM-DD. */
export function localIso(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Primer día que se puede agendar (mañana). */
export function earliestDeliveryIso(now = new Date()): string {
  return localIso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + MIN_LEAD_DAYS));
}

export function isDeliveryDateAllowed(iso: string | null | undefined, now = new Date()): boolean {
  return !!iso && iso >= earliestDeliveryIso(now);
}
