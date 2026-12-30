import { ORDER_STATUS_LABELS, OrderStatus } from '../../core/models/order.model';

export type Row = Record<string, unknown>;

/**
 * Qué lleva la copia, en el orden en que se lee. Los pedidos van primero: lo
 * que entre después ya no está en la lista y su detalle se descarta entero.
 */
export const BACKUP_TABLES = [
  'orders',
  'order_items',
  'payments',
  'status_history',
  'products',
  'campaigns',
  'coupons',
  'business_settings',
] as const;
export type BackupTable = (typeof BACKUP_TABLES)[number];
export const BACKUP_VERSION = 1;

export interface Backup {
  app: 'delipasabocas';
  version: number;
  createdAt: string;
  tables: Record<BackupTable, Row[]>;
}

/** Quita el detalle de pedidos que entraron mientras se leía: la copia queda completa por pedido. */
export function dropOrphans(tables: Backup['tables']): Backup['tables'] {
  const orders = new Set(tables.orders.map((order) => order['id']));
  const mine = (rows: Row[]) => rows.filter((row) => orders.has(row['order_id']));
  return {
    ...tables,
    order_items: mine(tables.order_items),
    payments: mine(tables.payments),
    status_history: mine(tables.status_history),
  };
}

export type SalesPeriod = 'month' | 'previous' | 'all';

/** Los mismos estados que cuentan como venta en Inicio (order_is_sale en la base). */
const SALE: readonly OrderStatus[] = ['payment_validated', 'preparing', 'on_the_way', 'delivered'];
const METHODS: Record<string, string> = { nequi: 'Nequi', bancolombia: 'Bancolombia' };

const bogota = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' });
const dayOf = (instant: string) => bogota.format(new Date(instant));

function groupByOrder(rows: Row[]): Map<unknown, Row[]> {
  const groups = new Map<unknown, Row[]>();
  for (const row of rows) {
    const group = groups.get(row['order_id']);
    if (group) {
      group.push(row);
    } else {
      groups.set(row['order_id'], [row]);
    }
  }
  return groups;
}

const latest = (values: unknown[]) =>
  values
    .filter((value): value is string => typeof value === 'string')
    .reduce<string | null>((max, value) => (!max || Date.parse(value) > Date.parse(max) ? value : max), null);

export interface Sale {
  /** Día en que se confirmó el pago, como en Inicio. */
  day: string;
  amount: number;
  order: Row;
  items: Row[];
  method: string;
}

/** Ventas confirmadas del periodo, por día de pago. */
export function salesOf(backup: Backup, period: SalesPeriod, now = new Date()): Sale[] {
  const items = groupByOrder(backup.tables.order_items);
  const payments = groupByOrder(backup.tables.payments);
  const history = groupByOrder(backup.tables.status_history);
  const month = dayOf(now.toISOString()).slice(0, 7);
  const [year, number] = month.split('-').map(Number);
  const previous = number === 1 ? `${year - 1}-12` : `${year}-${String(number - 1).padStart(2, '0')}`;

  return backup.tables.orders
    .filter((order) => SALE.includes(order['status'] as OrderStatus))
    .map((order) => {
      const paid = payments.get(order['id']) ?? [];
      const moves = (history.get(order['id']) ?? []).filter((move) => move['status'] === 'payment_validated');
      const instant =
        latest(paid.map((payment) => payment['validated_at'])) ??
        latest(moves.map((move) => move['created_at'])) ??
        String(order['created_at']);
      return {
        day: dayOf(instant),
        amount: Number(order['total']) - Number(order['balance_due'] ?? 0),
        order,
        items: items.get(order['id']) ?? [],
        method: paid.map((payment) => METHODS[String(payment['method'])] ?? String(payment['method'])).join(', '),
      };
    })
    .filter(({ day }) => period === 'all' || (period === 'month' ? day >= `${month}-01` : day.startsWith(previous)))
    .sort((a, b) => (a.day === b.day ? 0 : a.day < b.day ? -1 : 1));
}

/** Un texto del cliente que empieza por =, +, - o @ se abriría en Excel como fórmula. */
function cell(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value);
  const safe = typeof value === 'string' && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[";\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

const HEADERS = [
  'Día de pago', 'Pedido', 'Cliente', 'Celular', 'Dirección', 'Productos', 'Valor productos', 'Domicilio',
  'Cobrado', 'Por cobrar', 'Descuento en domicilio', 'Medio de pago', 'Entrega', 'Estado',
];

/** Hoja de cálculo: con punto y coma, que es lo que separa las columnas donde la coma es decimal. */
export function salesCsv(sales: Sale[]): string {
  const rows = sales.map(({ day, amount, order, items, method }) => [
    day,
    order['order_number'],
    order['customer_name'],
    order['customer_phone'],
    order['address'],
    // La fritura ya viene como un producto más, y su valor dentro del subtotal.
    items.map((item) => `${item['quantity']} × ${item['product_name'] ?? 'Producto'}`).join(', '),
    Number(order['subtotal']),
    Number(order['shipping_cost'] ?? 0),
    amount,
    Number(order['balance_due'] ?? 0),
    Number(order['shipping_discount'] ?? 0),
    method,
    order['delivery_date'],
    ORDER_STATUS_LABELS[order['status'] as OrderStatus],
  ]);
  // La marca inicial le dice a Excel que las tildes están en UTF-8.
  return '\uFEFF' + [HEADERS, ...rows].map((row) => row.map(cell).join(';')).join('\r\n') + '\r\n';
}
