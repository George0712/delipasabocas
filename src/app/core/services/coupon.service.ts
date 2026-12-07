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

export interface CouponInput {
  id?: string | null;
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

  /** Valida un código para un pedido de este valor (sin domicilio). */
  async check(code: string, subtotal: number): Promise<CouponCheck> {
    const { data, error } = await this.supabase.client.rpc('check_coupon', {
      p_code: normalizeCouponCode(code),
      p_subtotal: subtotal,
    });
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
      : this.supabase.client.from(TABLE).insert(payload);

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
    default:
      return 'Ese código no existe o ya no está activo.';
  }
}
