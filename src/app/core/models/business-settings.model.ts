import { environment } from '../../../environments/environment';
import { whatsappDigits } from '../../shared/utils/phone';
import { FryingConfig } from './frying.model';
import { ShippingConfig } from './shipping.model';

export interface BusinessSettings {
  whatsappNumber: string;
  nequi: string;
  bancolombiaAccount: string;
  bancolombiaHolder: string;
  shipping: ShippingConfig;
  frying: FryingConfig;
  /** Días sin entregas (YYYY-MM-DD). `null`: la base todavía no los guarda; al guardar, no se tocan. */
  closedDates: string[] | null;
  updatedAt?: string;
}

export interface BusinessSettingsRow {
  id: number;
  nequi: string;
  bancolombia_account: string;
  bancolombia_holder: string;
  whatsapp_number: string;
  shipping_origin_lat: number;
  shipping_origin_lng: number;
  shipping_origin_label: string;
  shipping_free_radius_km: number;
  shipping_local_cost?: number | null;
  shipping_malambo_cost?: number | null;
  shipping_soledad_cost?: number | null;
  shipping_far_cost?: number | null;
  fry_price_per_100?: number | null;
  /** Migración 20270102. */
  closed_dates?: string[] | null;
  updated_at?: string;
}

/** Lo que se escribe en cada columna. Los días cerrados van aparte: se juntan con los de la base. */
export function settingsColumns({ shipping, frying, ...settings }: BusinessSettings) {
  return {
    nequi: settings.nequi.trim(),
    bancolombia_account: settings.bancolombiaAccount.trim(),
    bancolombia_holder: settings.bancolombiaHolder.trim(),
    whatsapp_number: whatsappDigits(settings.whatsappNumber),
    shipping_origin_lat: shipping.origin.lat,
    shipping_origin_lng: shipping.origin.lng,
    shipping_origin_label: shipping.origin.label.trim(),
    shipping_free_radius_km: shipping.freeRadiusKm,
    shipping_local_cost: shipping.localCost,
    shipping_malambo_cost: shipping.malamboCost,
    shipping_soledad_cost: shipping.soledadCost,
    shipping_far_cost: shipping.farCost,
    fry_price_per_100: frying.pricePer100,
  };
}

export type SettingsColumns = ReturnType<typeof settingsColumns>;

/** Usa el valor de la fila o, si la columna aún no existe, el de respaldo. */
function numberOr(value: number | null | undefined, fallback: number): number {
  if (value === null || value === undefined) {
    return fallback;
  }
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function mapBusinessSettingsRow(row: BusinessSettingsRow): BusinessSettings {
  const envShipping = environment.business.shipping;
  const envFrying = environment.business.frying;

  return {
    nequi: row.nequi,
    bancolombiaAccount: row.bancolombia_account,
    bancolombiaHolder: row.bancolombia_holder,
    // Los enlaces de WhatsApp lo piden con el 57, también si se guardó sin él.
    whatsappNumber: whatsappDigits(row.whatsapp_number),
    shipping: {
      origin: {
        lat: Number(row.shipping_origin_lat),
        lng: Number(row.shipping_origin_lng),
        label: row.shipping_origin_label,
      },
      freeRadiusKm: numberOr(row.shipping_free_radius_km, envShipping.freeRadiusKm),
      localCost: numberOr(row.shipping_local_cost, envShipping.localCost),
      malamboCost: numberOr(row.shipping_malambo_cost, envShipping.malamboCost),
      soledadCost: numberOr(row.shipping_soledad_cost, envShipping.soledadCost),
      farCost: numberOr(row.shipping_far_cost, envShipping.farCost),
    },
    frying: {
      pricePer100: numberOr(row.fry_price_per_100, envFrying.pricePer100),
    },
    closedDates: row.closed_dates ?? null,
    updatedAt: row.updated_at,
  };
}
