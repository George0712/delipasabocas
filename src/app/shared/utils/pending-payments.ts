import { PaymentMethod } from '../../core/models/order.model';
import { isDeliveryDatePast } from './delivery-dates';

/**
 * Pedidos de este dispositivo que faltan por pagar. Al cambiar a la app del
 * banco el celular puede cerrar la tienda: con esto el cliente vuelve y
 * encuentra cuánto y por dónde pagar. No guarda datos personales; la cuenta
 * tampoco, siempre se lee de Ajustes.
 */
export interface PendingPayment {
  orderNumber: string;
  total: number;
  deliveryDate: string;
  deliveryTime: string;
  paymentMethod: PaymentMethod;
  /** Ya abrió WhatsApp para enviar el comprobante: en el inicio solo se le pregunta. */
  receiptSent?: boolean;
  /** No se supo la zona: el valor del domicilio lo confirma el negocio. */
  shippingToConfirm?: boolean;
  /** Se guardó antes de los últimos cambios del cliente: hay que decírselo también si recarga. */
  keptPrevious?: boolean;
}

const KEY = 'delisana.pending-payments';
const MAX = 3;

function isPending(value: unknown): value is PendingPayment {
  const v = value as Partial<PendingPayment> | null;
  return (
    typeof v?.orderNumber === 'string' &&
    typeof v.total === 'number' &&
    typeof v.deliveryDate === 'string' &&
    typeof v.deliveryTime === 'string' &&
    (v.paymentMethod === 'nequi' || v.paymentMethod === 'bancolombia')
  );
}

function write(list: PendingPayment[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX)));
  } catch {
    /* Almacenamiento no disponible (modo privado): se omite. */
  }
}

/** Del más reciente al más antiguo, sin los que ya pasaron su día de entrega. */
export function readPendingPayments(): PendingPayment[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(raw) ? raw.filter(isPending).filter((p) => !isDeliveryDatePast(p.deliveryDate)) : [];
  } catch {
    return [];
  }
}

export function findPendingPayment(orderNumber: string): PendingPayment | null {
  return readPendingPayments().find((p) => p.orderNumber === orderNumber) ?? null;
}

/** El que se recuerda en el inicio: primero el que falta por pagar; si no, el que espera revisión. */
export function pendingToRemind(): PendingPayment | null {
  const pending = readPendingPayments();
  return pending.find((p) => !p.receiptSent) ?? pending[0] ?? null;
}

export function savePendingPayment(payment: PendingPayment): void {
  write([payment, ...readPendingPayments().filter((p) => p.orderNumber !== payment.orderNumber)]);
}

/** El pedido se pagó, se canceló o ya no existe. */
export function forgetPendingPayment(orderNumber: string): void {
  write(readPendingPayments().filter((p) => p.orderNumber !== orderNumber));
}
