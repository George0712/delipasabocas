import { environment } from '../../../environments/environment';
import { DEFAULT_RULES, DeliveryRules } from '../../shared/utils/delivery-slots';
import { whatsappDigits } from '../../shared/utils/phone';
import { FryingConfig } from './frying.model';
import { DeliveryZone, ShippingConfig } from './shipping.model';

export interface BusinessSettings {
  whatsappNumber: string;
  nequi: string;
  bancolombiaAccount: string;
  bancolombiaHolder: string;
  shipping: ShippingConfig;
  frying: FryingConfig;
  rules: DeliveryRules;
  /** La base ya guarda el horario y los máximos (migración 20270106); si no, no se le mandan. */
  savesRules: boolean;
  /** Días sin entregas (YYYY-MM-DD). `null`: la base todavía no los guarda; al guardar, no se tocan. */
  closedDates: string[] | null;
  /** Barrios y municipios con su propia tarifa. `null`: como en `closedDates`. */
  zones: DeliveryZone[] | null;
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
  /** Migración 20270106. Las horas llegan con segundos: «07:00:00». */
  delivery_first_time?: string;
  delivery_last_time?: string;
  min_lead_days?: number;
  max_per_product?: number;
  /** Migración 20270109. */
  shipping_zones?: DeliveryZone[] | null;
  updated_at?: string;
}

/** Lo que se escribe en cada columna. Los días cerrados y las zonas van aparte: se juntan con los de la base. */
export function settingsColumns({ shipping, frying, rules, ...settings }: BusinessSettings) {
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
    delivery_first_time: rules.firstTime,
    delivery_last_time: rules.lastTime,
    min_lead_days: rules.leadDays,
    max_per_product: rules.maxPerProduct,
  };
}

export type SettingsColumns = ReturnType<typeof settingsColumns>;

/** Las de la migración 20270106. */
export const RULE_COLUMNS = ['delivery_first_time', 'delivery_last_time', 'min_lead_days', 'max_per_product'] as const satisfies readonly (keyof SettingsColumns)[];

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
    rules: {
      firstTime: row.delivery_first_time?.slice(0, 5) ?? DEFAULT_RULES.firstTime,
      lastTime: row.delivery_last_time?.slice(0, 5) ?? DEFAULT_RULES.lastTime,
      leadDays: numberOr(row.min_lead_days, DEFAULT_RULES.leadDays),
      maxPerProduct: numberOr(row.max_per_product, DEFAULT_RULES.maxPerProduct),
    },
    savesRules: row.delivery_first_time !== undefined,
    closedDates: row.closed_dates ?? null,
    zones: row.shipping_zones ?? null,
    updatedAt: row.updated_at,
  };
}
