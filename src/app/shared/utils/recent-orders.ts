/**
 * Últimos números de pedido del cliente en este dispositivo, para
 * rastrearlos con un toque. Solo guarda números, nunca datos personales.
 */
const RECENT_KEY = 'delisana.recent-orders';
const RECENT_MAX = 3;

export function readRecentOrders(): string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(raw)
      ? raw.filter((n): n is string => typeof n === 'string').slice(0, RECENT_MAX)
      : [];
  } catch {
    return [];
  }
}

/** Pone el número de primero en la lista y devuelve la lista nueva. */
export function rememberOrder(orderNumber: string): string[] {
  const list = [orderNumber, ...readRecentOrders().filter((n) => n !== orderNumber)].slice(0, RECENT_MAX);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch {
    /* Almacenamiento no disponible (modo privado): se omite. */
  }
  return list;
}
