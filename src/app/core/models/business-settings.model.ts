import { environment } from '../../../environments/environment';
import { FryingConfig } from './frying.model';
import { ShippingConfig } from './shipping.model';

/** Secciones del panel de configuración (extensible). */
export type SettingsSectionId = 'general' | 'contact' | 'payments' | 'shipping' | 'frying';

export interface SettingsSection {
  id: SettingsSectionId;
  label: string;
  description: string;
}

export const SETTINGS_SECTIONS: SettingsSection[] = [
  {
    id: 'general',
    label: 'General',
    description: 'Información base del negocio.',
  },
  {
    id: 'contact',
    label: 'Contacto',
    description: 'Canales visibles para tus clientes.',
  },
  {
    id: 'payments',
    label: 'Pagos',
    description: 'Datos para Nequi y Bancolombia.',
  },
  {
    id: 'shipping',
    label: 'Domicilio',
    description: 'Valor del domicilio y tarifas por distancia.',
  },
  {
    id: 'frying',
    label: 'Picadas fritas',
    description: 'Valor del servicio de freír por cada 100 unidades o fracción.',
  },
];

export interface BusinessSettings {
  whatsappNumber: string;
  nequi: string;
  bancolombiaAccount: string;
  bancolombiaHolder: string;
  shipping: ShippingConfig;
  frying: FryingConfig;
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
  shipping_reference_cost: number;
  shipping_per_km: number;
  shipping_max_cost: number;
  shipping_round_to: number;
  fry_price_per_100?: number | null;
  fry_min_units?: number | null;
  updated_at?: string;
}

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
    whatsappNumber: row.whatsapp_number,
    shipping: {
      origin: {
        lat: Number(row.shipping_origin_lat),
        lng: Number(row.shipping_origin_lng),
        label: row.shipping_origin_label,
      },
      freeRadiusKm: numberOr(row.shipping_free_radius_km, envShipping.freeRadiusKm),
      localCost: numberOr(row.shipping_local_cost, envShipping.localCost),
      malamboReferenceCost: numberOr(row.shipping_reference_cost, envShipping.malamboReferenceCost),
      perKmBeyondFree: numberOr(row.shipping_per_km, envShipping.perKmBeyondFree),
      maxCost: numberOr(row.shipping_max_cost, envShipping.maxCost),
      roundTo: numberOr(row.shipping_round_to, envShipping.roundTo),
    },
    frying: {
      pricePer100: numberOr(row.fry_price_per_100, envFrying.pricePer100),
    },
    updatedAt: row.updated_at,
  };
}
