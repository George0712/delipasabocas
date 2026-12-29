/** Formatea un valor numérico como pesos colombianos: 25000 → "$25.000". */
export function formatCop(value: number): string {
  return new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    maximumFractionDigits: 0,
  }).format(value ?? 0);
}

/** Formatea una fecha ISO (YYYY-MM-DD) a dd/mm/aaaa. */
export function formatDateCo(value: string | null | undefined): string {
  if (!value) {
    return '';
  }
  // Soporta tanto "YYYY-MM-DD" como ISO completo "YYYY-MM-DDTHH:mm:ss".
  const datePart = value.split('T')[0];
  const [y, m, d] = datePart.split('-');
  if (!y || !m || !d) {
    return value;
  }
  return `${d.padStart(2, '0')}/${m.padStart(2, '0')}/${y}`;
}

/** Formatea una hora 24h (HH:mm) a hh:mm am/pm. */
export function formatTimeCo(value: string | null | undefined): string {
  if (!value) {
    return '';
  }
  const [hStr, mStr] = value.split(':');
  const hours = Number(hStr);
  if (Number.isNaN(hours)) {
    return value;
  }
  const minutes = (mStr ?? '00').padStart(2, '0');
  const period = hours >= 12 ? 'PM' : 'AM';
  const hour12 = hours % 12 === 0 ? 12 : hours % 12;
  return `${String(hour12).padStart(2, '0')}:${minutes} ${period}`;
}

/** Formatea un timestamp ISO a "dd/mm/aaaa hh:mm am/pm". */
export function formatDateTimeCo(value: string | null | undefined): string {
  if (!value) {
    return '';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  const d = String(date.getDate()).padStart(2, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const y = date.getFullYear();
  const time = formatTimeCo(
    `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`,
  );
  return `${d}/${m}/${y} ${time}`;
}

const MONTHS = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];
const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

/** Hora 24h (HH:mm) en formato corto colombiano: "15:30" → "3:30 p. m.". */
export function formatTime12(value: string): string {
  const [h, m] = value.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) {
    return value;
  }
  const period = h >= 12 ? 'p. m.' : 'a. m.';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${period}`;
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function daysFrom(today: Date, date: Date): number {
  return Math.round((startOfDay(date).getTime() - startOfDay(today).getTime()) / 86_400_000);
}

/**
 * Fecha ISO (YYYY-MM-DD) en lenguaje natural:
 * "Hoy, sábado 6 dic" · "Mañana, domingo 7 dic" · "Lunes 8 de diciembre".
 */
export function formatFriendlyDate(value: string | null | undefined, today = new Date()): string {
  if (!value) {
    return '';
  }
  const [y, m, d] = value.split('T')[0].split('-').map(Number);
  if (!y || !m || !d) {
    return value;
  }
  const date = new Date(y, m - 1, d);
  const weekday = WEEKDAYS[date.getDay()];
  const month = MONTHS[date.getMonth()];
  const diff = daysFrom(today, date);
  if (diff === 0 || diff === 1) {
    return `${diff === 0 ? 'Hoy' : 'Mañana'}, ${weekday} ${d} ${month.slice(0, 3)}`;
  }
  const text = `${weekday} ${d} de ${month}`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Fecha ISO (YYYY-MM-DD) corta: "9 dic". */
export function formatShortDate(value: string | null | undefined): string {
  if (!value) {
    return '';
  }
  const [y, m, d] = value.split('T')[0].split('-').map(Number);
  if (!y || !m || !d) {
    return value;
  }
  return `${d} ${MONTHS[m - 1].slice(0, 3)}`;
}

/** Marca de tiempo corta: "Hoy, 2:15 p. m." · "Ayer, 9:00 a. m." · "6 dic, 2:15 p. m.". */
export function formatStampCo(value: string | null | undefined, today = new Date()): string {
  if (!value) {
    return '';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  const time = formatTime12(`${date.getHours()}:${date.getMinutes()}`);
  const diff = daysFrom(today, date);
  if (diff === 0) {
    return `Hoy, ${time}`;
  }
  if (diff === -1) {
    return `Ayer, ${time}`;
  }
  return `${date.getDate()} ${MONTHS[date.getMonth()].slice(0, 3)}, ${time}`;
}

const LEGACY_GENERIC_ITEM = 'Ítem personalizado';
const FRY_SERVICE_PATTERN = /servicio\s*fritas|picadas?\s*fritas|^fritas\b/i;

export interface OrderItemLabelInput {
  productId: string | null;
  productName: string;
  quantity: number;
  unitPrice: number;
}

/** Detecta el cargo adicional por freír las bandejas del pedido. */
export function isFryServiceItem(item: OrderItemLabelInput): boolean {
  if (item.productId !== null) {
    return false;
  }

  const name = item.productName?.trim() ?? '';
  if (FRY_SERVICE_PATTERN.test(name)) {
    return true;
  }

  if (name && name !== LEGACY_GENERIC_ITEM) {
    return false;
  }

  // Pedidos antiguos sin nombre: precio unitario bajo típico del servicio de fritas.
  return item.unitPrice > 0 && item.unitPrice <= 10000;
}

function fryServiceLabel(quantity: number): string {
  const trays = quantity === 1 ? '1 bandeja' : `${quantity} bandejas`;
  return `Picadas fritas (${trays})`;
}

/** Nombre legible del ítem para mostrar en el panel admin y resúmenes. */
export function formatOrderItemName(item: OrderItemLabelInput): string {
  const name = item.productName?.trim() ?? '';

  if (isFryServiceItem(item)) {
    // Formato actual: "Picadas fritas (150 und)" ya trae el detalle.
    return /\(.+\)/.test(name) ? name : fryServiceLabel(item.quantity);
  }

  if (!name || name === LEGACY_GENERIC_ITEM) {
    return 'Producto sin detalle';
  }

  if (FRY_SERVICE_PATTERN.test(name)) {
    return fryServiceLabel(item.quantity);
  }

  return name;
}

/** Número de pedido como lo escriba el cliente: «#DPB-123456», «dpb 123456» o solo «123456». */
export function normalizeOrderNumber(raw: string): string {
  const clean = raw.toUpperCase().replace(/[\s#]/g, '');
  const digits = /^(?:DPB)?[-–—]?(\d+)$/.exec(clean)?.[1];
  return digits ? `DPB-${digits}` : clean;
}
