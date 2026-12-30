import { environment } from '../../../environments/environment';

/** Lo que el negocio decide en Ajustes → Horario y pedidos. El servidor aplica lo mismo en create_order. */
export interface DeliveryRules {
  /** Primera y última hora de entrega (HH:mm). */
  firstTime: string;
  lastTime: string;
  /** Días de anticipación: con 1, quien pide hoy recibe desde mañana. */
  leadDays: number;
  /** Cuántas unidades del mismo producto caben en un pedido. */
  maxPerProduct: number;
}

/** Mientras cargan los ajustes, o si la base todavía no los guarda. */
export const DEFAULT_RULES: DeliveryRules = {
  firstTime: '07:00',
  lastTime: '20:00',
  leadDays: 1,
  maxPerProduct: environment.business.maxPerProduct,
};

/** Hasta dónde se pueden mover (los mismos límites de la base). */
export const RULE_LIMITS = { firstTime: '05:00', lastTime: '22:00', leadDays: 15, maxPerProduct: 200 } as const;

const SLOT_STEP_MINUTES = 30;

const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** Horas (HH:mm) cada 30 minutos entre esas dos, incluidas. */
export function deliverySlots({ firstTime, lastTime }: Pick<DeliveryRules, 'firstTime' | 'lastTime'>): string[] {
  const slots: string[] = [];
  for (let t = minutes(firstTime); t <= minutes(lastTime); t += SLOT_STEP_MINUTES) {
    slots.push(`${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`);
  }
  return slots;
}

/** ¿Esa hora (HH:mm) está dentro del horario? */
export function isDeliveryTimeAllowed(time: string, { firstTime, lastTime }: DeliveryRules): boolean {
  return time >= firstTime && time <= lastTime;
}
