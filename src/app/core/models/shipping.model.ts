export interface ShippingOrigin {
  lat: number;
  lng: number;
  label: string;
}

export interface ShippingConfig {
  origin: ShippingOrigin;
  /** Radio en km (línea recta desde el local) de la zona del centro de Malambo. */
  freeRadiusKm: number;
  /** Valor del domicilio dentro de esa zona (0 = gratis). */
  localCost: number;
  /** Tarifa fija en el resto de Malambo (Mesolandia, Caracolí…). */
  malamboCost: number;
  /** Tarifa fija a Soledad. */
  soledadCost: number;
  /** Tarifa fija a Barranquilla y los demás municipios. */
  farCost: number;
}

/** Barrio o municipio con su propia tarifa, creado en Ajustes. */
export interface DeliveryZone {
  name: string;
  /** Municipio donde queda; vacío si la zona es el municipio mismo. */
  town: string;
  cost: number;
}

export type ShippingZone =
  | 'malambo'
  | 'nearby'
  | 'soledad'
  | 'barranquilla'
  | 'far'
  /** Una de `DeliveryZone`. */
  | 'own'
  | 'unknown';

/** Pedido con el domicilio por confirmar, según la etiqueta que guardó la tienda. */
export function isShippingToConfirm(label: string | null | undefined): boolean {
  return /confirmar|no se pudo/i.test(label ?? '');
}

export interface ShippingQuote {
  cost: number;
  /** Punto con el que se calculó (el servidor recalcula el domicilio con él). */
  point: { lat: number; lng: number } | null;
  /** Municipio con el que se cotizó ('' si no se supo): sirve para volver a cotizar. */
  town: string;
  distanceKm: number | null;
  zone: ShippingZone;
  label: string;
  isEstimate: boolean;
}
