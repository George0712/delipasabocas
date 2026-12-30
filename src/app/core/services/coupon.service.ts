import { inject, Injectable } from '@angular/core';

import {
  Coupon,
  CouponCheck,
  CouponProblem,
  CouponRow,
  mapCouponRow,
  normalizeCouponCode,
} from '../models/coupon.model';
import { formatCop } from '../../shared/utils/format';
import { SupabaseService } from './supabase.service';

const TABLE = 'coupons';
/** Se espera con el botón bloqueado: sin respuesta, que pueda reintentar. */
const CHECK_TIMEOUT_MS = 8000;

export interface CouponInput {
  id?: string | null;
  /** Id de uno nuevo, creado en el celular: reintentar sin saber si se guardó no lo repite. */
  newId: string;
  code: string;
  description: string;
  active: boolean;
  expiresOn: string | null;
  maxUses: number | null;
  minSubtotal: number;
}

@Injectable({ providedIn: 'root' })
export class CouponService {
  private readonly supabase = inject(SupabaseService);

  /**
   * Valida un código para un pedido de este valor (sin domicilio).
   * Con el celular el servidor revisa que no haya usado ya el cupón y lo deja
   * validado para crear el pedido con ese número.
   */
  async check(code: string, subtotal: number, phone?: string | null): Promise<CouponCheck> {
    const digits = (phone ?? '').replace(/\D/g, '');
    const { data, error } = await this.supabase.client
      .rpc('check_coupon', {
        p_code: normalizeCouponCode(code),
        p_subtotal: subtotal,
        p_phone: digits.length >= 7 ? digits : null,
      })
      .abortSignal(AbortSignal.timeout(CHECK_TIMEOUT_MS));
    if (error) {
      throw new Error(error.message);
    }
    const row = (data ?? {}) as {
      valid?: boolean;
      code?: string | null;
      reason?: CouponProblem | null;
      min_subtotal?: number | string | null;
    };
    return {
      valid: row.valid === true,
      code: row.code ?? null,
      reason: row.reason ?? (row.valid ? null : 'not_found'),
      minSubtotal: row.min_subtotal == null ? null : Number(row.min_subtotal),
    };
  }

  async getAll(): Promise<Coupon[]> {
    const { data, error } = await this.supabase.client
      .from(TABLE)
      .select('*')
      .order('created_at', { ascending: false });
    if (error) {
      throw new Error(error.message);
    }
    return (data as CouponRow[]).map(mapCouponRow);
  }

  async save(coupon: CouponInput): Promise<Coupon> {
    const payload = {
      code: normalizeCouponCode(coupon.code),
      description: coupon.description.trim() || null,
      active: coupon.active,
      expires_on: coupon.expiresOn || null,
      max_uses: coupon.maxUses && coupon.maxUses > 0 ? Math.floor(coupon.maxUses) : null,
      min_subtotal: Math.max(0, Math.round(coupon.minSubtotal || 0)),
    };
    const query = coupon.id
      ? this.supabase.client.from(TABLE).update(payload).eq('id', coupon.id)
      : this.supabase.client.from(TABLE).upsert({ id: coupon.newId, ...payload }, { onConflict: 'id' });

    const { data, error } = await query.select('*').single();
    if (error) {
      throw Object.assign(new Error(error.message), { code: error.code });
    }
    return mapCouponRow(data as CouponRow);
  }

  async setActive(id: string, active: boolean): Promise<Coupon> {
    const { data, error } = await this.supabase.client
      .from(TABLE)
      .update({ active })
      .eq('id', id)
      .select('*')
      .single();
    if (error) {
      throw new Error(error.message);
    }
    return mapCouponRow(data as CouponRow);
  }

  async remove(id: string): Promise<void> {
    const { error } = await this.supabase.client.from(TABLE).delete().eq('id', id);
    if (error) {
      throw new Error(error.message);
    }
  }
}

/** Mensaje para el cliente cuando un cupón no aplica. */
export function couponProblemMessage(reason: CouponProblem | null, minSubtotal: number | null): string {
  switch (reason) {
    case 'expired':
      return 'Este cupón ya venció.';
    case 'exhausted':
      return 'Este cupón ya se agotó.';
    case 'min_subtotal':
      return minSubtotal
        ? `Este cupón aplica en pedidos desde ${formatCop(minSubtotal)}.`
        : 'Tu pedido no alcanza el mínimo de este cupón.';
    case 'already_used':
      return 'Ya usaste este cupón con este celular.';
    case 'rate_limited':
      return 'Hiciste muchos intentos seguidos. Espera unos minutos y vuelve a intentarlo.';
    default:
      return 'Ese código no existe o ya no está activo.';
  }
}
