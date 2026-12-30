import {
  Order,
  OrderItem,
  OrderStatus,
  ORDER_STATUS_FLOW,
  PaymentMethod,
} from '../../../core/models/order.model';
import { paymentAccount, PaymentSettings } from '../../../core/models/payment-account.model';
import { isShippingToConfirm } from '../../../core/models/shipping.model';
import { addDaysIso, businessTodayIso as todayIso } from '../../../shared/utils/delivery-dates';
import {
  formatCop,
  formatFriendlyDate,
  formatStampCo,
  formatTime12,
  isFryServiceItem,
} from '../../../shared/utils/format';

/**
 * Vista de un pedido para el panel: todo lo que hace falta para atenderlo,
 * ya calculado (piezas, fritos, contacto, urgencia y siguiente paso).
 */
export interface OrderLine {
  item: OrderItem;
  /** Piezas totales de la línea (cantidad × unidades del producto). */
  totalUnits: number | null;
}

export type OrderUrgency = 'today' | 'late' | null;

export interface OrderView {
  order: Order;
  number: string;
  lines: OrderLine[];
  fryLine: OrderItem | null;
  fried: boolean;
  productsSubtotal: number;
  partyUnits: number;
  breakfastUnits: number;
  hasParty: boolean;
  hasBreakfast: boolean;
  /** "75 und de fiesta, fritos · 20 und de desayuno". */
  prepSummary: string;
  received: string;
  /** Fecha de entrega (YYYY-MM-DD). */
  dateIso: string;
  /** "3:00 p. m." (vacío si no hay hora). */
  timeLabel: string;
  /** "Hoy, sábado 6 dic · 3:00 p. m.". */
  delivery: string;
  /** Para mensajes: "hoy a las 3:00 p. m." · "el lunes 8 de diciembre". */
  deliveryPhrase: string;
  urgency: OrderUrgency;
  /** Clave para ordenar por entrega (fecha + hora). */
  sortKey: string;
  active: boolean;
  firstName: string;
  phoneDisplay: string;
  telHref: string;
  /** WhatsApp con el mensaje que corresponde al estado actual. */
  whatsappHref: string;
  mapHref: string;
  /** El domicilio no cuadra con la dirección o no se pudo calcular: hay que revisarlo. */
  shippingToConfirm: boolean;
  paymentLabel: string;
  /** «por Nequi al número 300 111 2222»: a dónde transfiere el cliente (vacío si no eligió medio). */
  payTo: string;
  /** Pago verificado (o el pedido ya avanzó más allá de "Pendiente pago"). */
  paid: boolean;
  /** > 0 falta cobrarle al cliente; < 0 hay que devolverle. */
  balance: number;
  /** Ese saldo viene, entero o en parte, de cambiar los productos (y no solo el domicilio). */
  balanceOfProducts: boolean;
  /** Lo que el cliente ya pagó (0 si no se ha confirmado su pago). */
  amountPaid: number;
  /** Pedido cancelado y pagado: el pago por devolver, sin contar el saldo (va en `balance`). */
  refund: number;
  nextStatus: OrderStatus | null;
}

export const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  nequi: 'Nequi',
  bancolombia: 'Bancolombia',
};

/** Verbo del siguiente paso, tal como lo hace quien atiende el pedido. */
export const NEXT_ACTION_LABELS: Record<OrderStatus, string> = {
  pending_payment: 'Confirmar pago',
  payment_validated: 'Empezar a preparar',
  preparing: 'Enviar pedido',
  on_the_way: 'Marcar entregado',
  delivered: '',
  cancelled: '',
};

/** Tono visual de cada estado (clases adm-tone-*). */
export const STATUS_TONES: Record<OrderStatus, string> = {
  pending_payment: 'warning',
  payment_validated: 'info',
  preparing: 'accent',
  on_the_way: 'blue',
  delivered: 'success',
  cancelled: 'muted',
};

export function isActiveStatus(status: OrderStatus): boolean {
  return status !== 'delivered' && status !== 'cancelled';
}

/** ¿Hay que atenderlo para ese día (YYYY-MM-DD)? Lo entregado y lo cancelado no cuenta. */
export function isDueOn(order: Order, iso: string): boolean {
  return isActiveStatus(order.status) && !!order.deliveryDate?.startsWith(iso);
}

export function nextStatusOf(status: OrderStatus): OrderStatus | null {
  const idx = ORDER_STATUS_FLOW.indexOf(status);
  return idx === -1 || idx >= ORDER_STATUS_FLOW.length - 1 ? null : ORDER_STATUS_FLOW[idx + 1];
}

export { addDaysIso, todayIso };

/** Solo dígitos y sin el indicativo 57 (los clientes lo escriben de varias formas). */
export function nationalPhone(raw: string): string {
  const digits = (raw ?? '').replace(/[^0-9]/g, '');
  return digits.length === 12 && digits.startsWith('57') ? digits.slice(2) : digits;
}

function displayPhone(digits: string): string {
  return digits.length === 10 ? `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}` : digits;
}

/** "Hoy, 2:15 p. m." → "hoy, 2:15 p. m." para leerse tras "Recibido". */
function lowerFirst(text: string): string {
  return /^(Hoy|Ayer)/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text;
}

export function trackingUrl(orderNumber: string): string {
  const origin = typeof location !== 'undefined' ? location.origin : '';
  return `${origin}/seguimiento/${encodeURIComponent(orderNumber)}`;
}

/** A dónde transfiere el cliente, para leerse tras «transfiere $ 62.000». */
function payToPhrase(method: PaymentMethod | undefined, payments: PaymentSettings | null): string {
  if (!method) {
    return '';
  }
  const account = paymentAccount(payments, method);
  if (!account) {
    return `por ${PAYMENT_LABELS[method]}`;
  }
  const holder = account.holder ? `, a nombre de ${account.holder}` : '';
  return method === 'nequi'
    ? `por Nequi al número ${account.number}${holder}`
    : `a la cuenta de ahorros Bancolombia ${account.number}${holder}`;
}

/** Mensaje de WhatsApp para el cliente según el estado del pedido. */
export function customerMessage(
  view: Pick<OrderView, 'firstName' | 'number' | 'deliveryPhrase' | 'payTo'>,
  status: OrderStatus,
  total: number,
): string {
  const hi = view.firstName ? `¡Hola ${view.firstName}!` : '¡Hola!';
  const n = `#${view.number}`;
  const link = trackingUrl(view.number);
  switch (status) {
    case 'pending_payment':
      return `${hi} Recibimos tu pedido ${n} en DelisAna. Para confirmarlo, transfiere ${[formatCop(total), view.payTo].filter(Boolean).join(' ')} y envíanos el comprobante por aquí. Los datos de pago y el estado de tu pedido están aquí: ${link}`;
    case 'payment_validated':
      return `${hi} Confirmamos el pago de tu pedido ${n} y quedó agendado para ${endSentence(view.deliveryPhrase || 'la fecha acordada')} Puedes seguirlo aquí: ${link}`;
    case 'preparing':
      return `${hi} Ya estamos preparando tu pedido ${n}. Puedes seguirlo aquí: ${link}`;
    case 'on_the_way':
      return `${hi} Tu pedido ${n} va en camino. Síguelo en vivo: ${link}`;
    case 'delivered':
      return `${hi} Tu pedido ${n} fue entregado. ¡Gracias por elegir DelisAna! Que lo disfruten.`;
    case 'cancelled':
      return `Hola${view.firstName ? ' ' + view.firstName : ''}, tu pedido ${n} fue cancelado. Si tienes alguna duda, escríbenos por aquí.`;
  }
}

/** Cobro del saldo que quedó al cambiar el domicilio o los productos de un pedido ya pagado. */
export function balanceMessage(view: Pick<OrderView, 'firstName' | 'number' | 'balance' | 'balanceOfProducts'>): string {
  const hi = view.firstName ? `¡Hola ${view.firstName}!` : '¡Hola!';
  return `${hi} De tu pedido #${view.number} en DelisAna está pendiente ${view.balanceOfProducts ? 'la diferencia' : 'el domicilio'}: ${formatCop(view.balance)}. Puedes transferirlo a la misma cuenta y enviarnos el comprobante por aquí.`;
}

/** Cierra la frase con un solo punto: "a. m." ya trae el suyo. */
export function endSentence(text: string): string {
  return text.endsWith('.') ? text : `${text}.`;
}

/** Aviso al cliente después de cambiar el día o la hora de entrega. */
export function rescheduleMessage(view: Pick<OrderView, 'firstName' | 'number' | 'deliveryPhrase'>): string {
  const hi = view.firstName ? `¡Hola ${view.firstName}!` : '¡Hola!';
  return `${hi} Tu pedido #${view.number} quedó para ${endSentence(view.deliveryPhrase)} Puedes seguirlo aquí: ${trackingUrl(view.number)}`;
}

/** Aviso al cliente después de corregir la dirección o el domicilio (y quizá también la fecha). */
export function deliveryChangeMessage(view: OrderView, previousTotal: number, rescheduled = false): string {
  const { order } = view;
  const hi = view.firstName ? `¡Hola ${view.firstName}!` : '¡Hola!';
  const when = rescheduled ? ` La entrega queda para ${endSentence(view.deliveryPhrase)}` : '';
  const intro = `${hi} Verificamos la dirección de tu pedido #${view.number}: ${order.address}.${when}`;
  const cost = `El domicilio ${order.shippingCost > 0 ? `cuesta ${formatCop(order.shippingCost)}` : 'es gratis'}`;
  const difference = order.total - previousTotal;
  if (difference === 0) {
    return `${intro} ${cost} y el total sigue siendo ${formatCop(order.total)}.`;
  }
  if (view.balance !== 0) {
    return `${intro} ${cost}. ${dueSentence(view, previousTotal)}`;
  }
  if (view.paid) {
    return `${intro} ${cost} y no tienes nada pendiente por pagar.`;
  }
  return `${intro} ${cost}, así que el total queda en ${formatCop(order.total)}. ${dueSentence(view, previousTotal)}`;
}

/** Aviso al cliente después de cambiar los productos. */
export function itemsChangeMessage(view: OrderView, previousTotal: number): string {
  const { order } = view;
  const hi = view.firstName ? `¡Hola ${view.firstName}!` : '¡Hola!';
  const items = view.lines.map(({ item }) => `${item.quantity}× ${item.productName}`).join(', ');
  const shipping = order.shippingCost > 0 ? ', con el domicilio' : '';
  const intro = `${hi} Tu pedido #${view.number} quedó así: ${items}${view.fryLine ? ` (${view.hasBreakfast ? 'los de fiesta, fritos' : 'fritos'})` : ''}.`;
  return order.total === previousTotal
    ? `${intro} El total sigue siendo ${formatCop(order.total)}.`
    : `${intro} El total queda en ${formatCop(order.total)}${shipping}. ${dueSentence(view, previousTotal)}`;
}

/** Qué le toca pagar, o recibir, después de un cambio en el total. */
function dueSentence(view: OrderView, previousTotal: number): string {
  if (view.balance > 0) {
    return `Como ya recibimos tu pago, solo falta transferir ${formatCop(view.balance)} a la misma cuenta y enviarnos el comprobante por aquí.`;
  }
  if (view.balance < 0) {
    return `Como ya pagaste, te devolveremos ${formatCop(-view.balance)}.`;
  }
  if (view.paid) {
    return 'No tienes nada pendiente por pagar.';
  }
  const difference = view.order.total - previousTotal;
  const already = difference > 0 ? ` Si ya habías transferido ${formatCop(previousTotal)}, solo faltan ${formatCop(difference)}.` : '';
  return `Puedes ${['transferirlo', view.payTo].filter(Boolean).join(' ')} y enviarnos el comprobante por aquí.${already}`;
}

/** Para quien atiende, antes de guardar: qué pasa con el pago si el total cambia en `difference`. */
export function paymentNote(view: OrderView, difference: number, retry: string): string {
  if (!view.paid) {
    return `Aún no has confirmado su pago. Si ya te transfirió ${formatCop(view.order.total)}, cierra, confirma primero el pago y luego ${retry}: así solo queda pendiente la diferencia.`;
  }
  const balance = (view.order.balanceDue ?? 0) + difference;
  if (balance === 0) {
    return 'Queda a paz y salvo.';
  }
  return `Ya pagó el pedido: quedará «${balance > 0 ? `Falta cobrar ${formatCop(balance)}» hasta que lo recibas` : `Por devolver ${formatCop(-balance)}»`}.`;
}

export function whatsappLink(phone: string, message: string): string {
  return `https://wa.me/57${phone}?text=${encodeURIComponent(message)}`;
}

export function toOrderView(order: Order, today = todayIso(), payments: PaymentSettings | null = null): OrderView {
  const fryLine = order.items.find((item) => isFryServiceItem(item)) ?? null;
  const lines: OrderLine[] = order.items
    .filter((item) => item !== fryLine)
    .map((item) => ({ item, totalUnits: item.units ? item.units * item.quantity : null }));

  const party = lines.filter((line) => line.item.category !== 'breakfast');
  const breakfast = lines.filter((line) => line.item.category === 'breakfast');
  const sumUnits = (list: OrderLine[]) => list.reduce((acc, line) => acc + (line.totalUnits ?? 0), 0);
  const partyUnits = sumUnits(party);
  const breakfastUnits = sumUnits(breakfast);
  const fried = order.fried ?? fryLine !== null;

  const active = isActiveStatus(order.status);
  const dateIso = order.deliveryDate?.split('T')[0] ?? '';
  let urgency: OrderUrgency = null;
  if (active && dateIso) {
    urgency = dateIso < today ? 'late' : dateIso === today ? 'today' : null;
  }

  const time24 = order.deliveryTime ? order.deliveryTime.slice(0, 5) : '';
  const timeLabel = time24 ? formatTime12(time24) : '';
  const phone = nationalPhone(order.customerPhone);
  const firstName = order.customerName.trim().split(/\s+/)[0] ?? '';
  const number = order.orderNumber ?? '';
  const delivery = [formatFriendlyDate(dateIso), timeLabel].filter(Boolean).join(' · ');
  const paymentLabel = order.paymentMethod ? PAYMENT_LABELS[order.paymentMethod] : 'transferencia';

  const prep: string[] = [];
  if (party.length > 0) {
    const units = partyUnits > 0 ? `${partyUnits} und de fiesta` : 'Fiesta';
    prep.push(`${units}, ${fried ? 'fritos' : 'congelados'}`);
  }
  if (breakfast.length > 0) {
    prep.push(breakfastUnits > 0 ? `${breakfastUnits} und de desayuno` : 'Desayuno');
  }

  const view: OrderView = {
    order,
    number,
    lines,
    fryLine,
    fried,
    productsSubtotal: lines.reduce((acc, line) => acc + line.item.subtotal, 0),
    partyUnits,
    breakfastUnits,
    hasParty: party.length > 0,
    hasBreakfast: breakfast.length > 0,
    prepSummary: prep.join(' · '),
    received: lowerFirst(formatStampCo(order.createdAt)),
    dateIso,
    timeLabel,
    delivery,
    deliveryPhrase: deliveryPhrase(dateIso, timeLabel, today),
    urgency,
    sortKey: `${dateIso || '9999-99-99'}T${time24 || '99:99'}`,
    active,
    firstName,
    phoneDisplay: displayPhone(phone),
    telHref: `tel:+57${phone}`,
    whatsappHref: '',
    mapHref: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
      `${order.address}, Atlántico, Colombia`,
    )}`,
    shippingToConfirm: !!order.shippingReview || isShippingToConfirm(order.shippingLabel),
    paymentLabel,
    payTo: payToPhrase(order.paymentMethod, payments),
    // Manda el estado: mientras esté «Pendiente pago» no se cocina ni se da por cobrado.
    paid: order.status === 'cancelled' ? !!order.paymentValidated : order.status !== 'pending_payment',
    balance: 0,
    balanceOfProducts: !!order.balanceProducts,
    amountPaid: 0,
    refund: 0,
    nextStatus: nextStatusOf(order.status),
  };
  // De un pedido cancelado ya no se cobra nada, pero sí queda lo que hay que devolver.
  view.balance = order.status === 'cancelled' ? Math.min(0, order.balanceDue ?? 0) : (order.balanceDue ?? 0);
  view.amountPaid = view.paid ? order.total - (order.balanceDue ?? 0) : 0;
  view.refund = order.status === 'cancelled' ? view.amountPaid + view.balance : 0;
  view.whatsappHref = whatsappLink(
    phone,
    view.balance > 0 ? balanceMessage(view) : customerMessage(view, order.status, order.total),
  );
  return view;
}

/** "2× Combo 50 · 1× Bandeja de queso". */
export function itemsLine(view: OrderView): string {
  return view.lines.map(({ item }) => `${item.quantity}× ${item.productName}`).join(' · ');
}

/** "hoy a las 3:00 p. m." · "mañana" · "el lunes 8 de diciembre a las 7:30 a. m.". */
export function deliveryPhrase(dateIso: string, timeLabel: string, today = todayIso()): string {
  if (!dateIso) {
    return '';
  }
  let day: string;
  if (dateIso === today) {
    day = 'hoy';
  } else if (dateIso === addDaysIso(today, 1)) {
    day = 'mañana';
  } else {
    const text = formatFriendlyDate(dateIso);
    day = `el ${text.charAt(0).toLowerCase()}${text.slice(1)}`;
  }
  return timeLabel ? `${day} a las ${timeLabel}` : day;
}

const WEEKDAYS_SHORT = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];

/** "dom 27", o vacío si no hay fecha. */
export function shortDay(iso: string): string {
  if (!iso) {
    return '';
  }
  const [y, m, d] = iso.split('-').map(Number);
  return `${WEEKDAYS_SHORT[new Date(y, m - 1, d).getDay()]} ${d}`;
}

/** Encabezado del grupo por día de entrega: "Atrasados", "Hoy", "Mañana"… */
export function dayGroupLabel(dateIso: string, today = todayIso()): string {
  if (!dateIso) {
    return 'Sin fecha';
  }
  if (dateIso < today) {
    return 'Atrasados';
  }
  if (dateIso === today) {
    return 'Hoy';
  }
  if (dateIso === addDaysIso(today, 1)) {
    return 'Mañana';
  }
  return formatFriendlyDate(dateIso);
}
