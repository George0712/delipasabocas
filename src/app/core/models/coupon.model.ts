import { todayIso } from './campaign.model';

/** Cupón de domicilio gratis (migración 20261210). */
export interface Coupon {
  id: string;
  /** Siempre en mayúsculas: DOMIGRATIS. */
  code: string;
  description: string | null;
  active: boolean;
  /** Último día en que sirve (YYYY-MM-DD, incluido). Null: no vence. */
  expiresOn: string | null;
  /** Usos totales permitidos. Null: sin límite. */
  maxUses: number | null;
  /** Pedido mínimo (sin domicilio) para que aplique. */
  minSubtotal: number;
  usedCount: number;
  createdAt: string;
}

export interface CouponRow {
  id: string;
  code: string;
  description: string | null;
  active: boolean;
  expires_on: string | null;
  max_uses: number | null;
  min_subtotal: number | string;
  used_count: number;
  created_at: string;
}

export function mapCouponRow(row: CouponRow): Coupon {
  return {
    id: row.id,
    code: row.code,
    description: row.description,
    active: row.active,
    expiresOn: row.expires_on,
    maxUses: row.max_uses,
    minSubtotal: Number(row.min_subtotal ?? 0),
    usedCount: row.used_count ?? 0,
    createdAt: row.created_at,
  };
}

export type CouponStatus = 'live' | 'paused' | 'expired' | 'exhausted';

export const COUPON_STATUS_LABELS: Record<CouponStatus, string> = {
  live: 'Activo',
  paused: 'Pausado',
  expired: 'Vencido',
  exhausted: 'Agotado',
};

export function couponStatus(coupon: Coupon, today = todayIso()): CouponStatus {
  if (coupon.expiresOn && coupon.expiresOn < today) {
    return 'expired';
  }
  if (coupon.maxUses !== null && coupon.usedCount >= coupon.maxUses) {
    return 'exhausted';
  }
  return coupon.active ? 'live' : 'paused';
}

/** Mayúsculas, sin espacios ni tildes: "domi gratis" → "DOMIGRATIS". */
export function normalizeCouponCode(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, '')
    .toUpperCase();
}

export const COUPON_CODE_PATTERN = /^[A-Z0-9_-]{3,30}$/;
/** Los códigos nuevos tienen al menos 6 caracteres (más difíciles de adivinar). */
export const COUPON_CODE_MIN_NEW = 6;

/** Motivo por el que el servidor rechaza un cupón. */
export type CouponProblem =
  | 'not_found'
  | 'expired'
  | 'exhausted'
  | 'min_subtotal'
  | 'already_used'
  | 'rate_limited';

export interface CouponCheck {
  valid: boolean;
  code: string | null;
  reason: CouponProblem | null;
  minSubtotal: number | null;
}
