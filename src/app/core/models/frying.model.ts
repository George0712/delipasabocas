/**
 * Reglas del servicio de picadas fritas (solo pasabocas para fiestas).
 * Se pueden pedir fritas en cualquier cantidad: se cobra el valor completo
 * por cada bloque de 100 unidades o fracción.
 */
export interface FryingConfig {
  /** Valor del servicio de freír por cada bloque de 100 unidades (COP). */
  pricePer100: number;
}

export const FRY_PRICE_BLOCK = 100;

export function canFry(units: number): boolean {
  return units > 0;
}

/** Bloques de 100 que se cobran: 50 und → 1, 100 → 1, 101 → 2, 200 → 2. */
export function fryBlocks(units: number): number {
  return canFry(units) ? Math.ceil(units / FRY_PRICE_BLOCK) : 0;
}

/** Costo de freír `units` picadas: valor completo por cada 100 o fracción. */
export function calculateFryCost(units: number, config: FryingConfig): number {
  return fryBlocks(units) * config.pricePer100;
}
