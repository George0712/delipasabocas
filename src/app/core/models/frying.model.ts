/**
 * Reglas del servicio de picadas fritas (solo pasabocas para fiestas).
 * Se pueden pedir fritas en cualquier cantidad: el valor lo define el
 * administrador por cada 100 unidades y se cobra proporcional.
 */
export interface FryingConfig {
  /** Valor del servicio de freír por cada 100 unidades (COP). */
  pricePer100: number;
}

export const FRY_PRICE_BLOCK = 100;

export function canFry(units: number): boolean {
  return units > 0;
}

/**
 * Costo de freír `units` picadas: proporcional al valor por cada 100,
 * redondeado a la centena (25 und = un cuarto del valor).
 */
export function calculateFryCost(units: number, config: FryingConfig): number {
  if (!canFry(units)) {
    return 0;
  }
  const raw = (units / FRY_PRICE_BLOCK) * config.pricePer100;
  return Math.round(raw / 100) * 100;
}
