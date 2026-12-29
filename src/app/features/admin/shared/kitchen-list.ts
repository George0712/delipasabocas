import { formatFriendlyDate } from '../../../shared/utils/format';
import { itemsLine, OrderView, shortDay } from './order-view';

/** Un producto por preparar, sumando todos los pedidos del día. */
export interface KitchenLine {
  key: string;
  name: string;
  quantity: number;
  /** Piezas en total (null si el producto no dice cuántas trae). */
  units: number | null;
  /** "fritos", "congelados" o "congelados, tamaño grande" (desayunos). */
  how: string;
}

export interface KitchenList {
  day: string;
  /** Con el pago confirmado: se preparan. */
  confirmed: KitchenLine[];
  /** Sin confirmar el pago: todavía no son seguros. */
  unpaid: KitchenLine[];
  units: KitchenUnits;
  /** Por hora de entrega. */
  orders: OrderView[];
}

export interface KitchenUnits {
  confirmed: number;
  unpaid: number;
}

/** Lo que falta por cocinar: ni entregado, ni cancelado, ni en camino. */
export function toCook(views: OrderView[]): OrderView[] {
  return views.filter((v) => v.active && v.order.status !== 'on_the_way');
}

export function kitchenUnits(views: OrderView[]): KitchenUnits {
  const sum = (paid: boolean) =>
    views.filter((v) => v.paid === paid).reduce((acc, v) => acc + v.partyUnits + v.breakfastUnits, 0);
  return { confirmed: sum(true), unpaid: sum(false) };
}

/** "400 confirmadas · 400 por pagar". */
export function unitsLabel({ confirmed, unpaid }: KitchenUnits): string {
  const parts = [
    confirmed > 0 || unpaid === 0 ? `${confirmed} ${confirmed === 1 ? 'confirmada' : 'confirmadas'}` : '',
    unpaid > 0 ? `${unpaid} por pagar` : '',
  ];
  return parts.filter(Boolean).join(' · ');
}

/** «4:00 p. m.» o, si va atrasado, con su día: «28 dic · 4:00 p. m.». */
export function kitchenTime(view: OrderView): string {
  const time = view.timeLabel || 'Sin hora';
  return view.urgency === 'late' ? `${shortDay(view.dateIso)} · ${time}` : time;
}

/** Qué preparar para entregar en `day` (YYYY-MM-DD). Lo atrasado también se prepara hoy. */
export function kitchenList(views: OrderView[], day: string, today: string): KitchenList {
  const orders = toCook(views)
    .filter((v) => v.dateIso === day || (day === today && v.urgency === 'late'))
    .sort((a, b) => a.sortKey.localeCompare(b.sortKey));
  return {
    day,
    confirmed: sumLines(orders.filter((v) => v.paid)),
    unpaid: sumLines(orders.filter((v) => !v.paid)),
    units: kitchenUnits(orders),
    orders,
  };
}

/** Junta el mismo producto; frito y congelado van aparte, porque se preparan distinto. */
function sumLines(views: OrderView[]): KitchenLine[] {
  const lines = new Map<string, KitchenLine>();
  for (const view of views) {
    for (const { item, totalUnits } of view.lines) {
      const how =
        item.category === 'breakfast' ? 'congelados, tamaño grande' : view.fried ? 'fritos' : 'congelados';
      const key = `${item.productName}|${how}|${totalUnits === null}`;
      const line = lines.get(key) ?? { key, name: item.productName, quantity: 0, units: totalUnits === null ? null : 0, how };
      line.quantity += item.quantity;
      line.units = line.units === null ? null : line.units + (totalUnits ?? 0);
      lines.set(key, line);
    }
  }
  return [...lines.values()].sort((a, b) => (b.units ?? 0) - (a.units ?? 0) || a.name.localeCompare(b.name));
}

/** "200 unidades · fritos". */
export function kitchenDetail(line: KitchenLine): string {
  return line.units ? `${line.units} unidades · ${line.how}` : line.how;
}


/** La lista en texto, para mandarla por WhatsApp a quien cocina. */
export function kitchenText(list: KitchenList): string {
  const products = (title: string, units: number, lines: KitchenLine[]) =>
    lines.length === 0
      ? []
      : ['', units > 0 ? `${title}: ${units} unidades` : title, ...lines.map((l) => `• ${l.quantity}× ${l.name} (${kitchenDetail(l)})`)];
  return [
    `Para preparar: ${formatFriendlyDate(list.day)}`,
    ...products('CONFIRMADO', list.units.confirmed, list.confirmed),
    ...products('POR PAGAR', list.units.unpaid, list.unpaid),
    '',
    'PEDIDOS',
    ...list.orders.flatMap((v) => [
      `• ${v.urgency === 'late' ? 'Atrasado, ' : ''}${kitchenTime(v)}, ${v.order.customerName}${v.paid ? '' : ' (por pagar)'}: ${itemsLine(v)}${v.hasParty && v.fried ? ', fritos' : ''}`,
      ...(v.order.notes ? [`  Nota: ${v.order.notes.replace(/\s+/g, ' ')}`] : []),
    ]),
  ].join('\n');
}
