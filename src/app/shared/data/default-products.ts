import {
  Product,
  ProductCategory,
  ProductKind,
} from '../../core/models/product.model';

function item(
  id: string,
  category: ProductCategory,
  kind: ProductKind,
  name: string,
  description: string,
  price: number,
  units: number,
  extra: Partial<Product> = {},
): Product {
  return {
    id,
    name,
    description,
    price,
    units,
    category,
    kind,
    stock: null,
    imageUrl: null,
    available: true,
    deleted: false,
    referencePrice: null,
    trayCount: 1,
    campaignId: null,
    ...extra,
  };
}

/**
 * Catálogo de respaldo cuando aún no hay conexión a Supabase.
 * En producción lo gestiona el admin desde el panel de productos.
 */
export const DEFAULT_PRODUCTS: Product[] = [
  // Fiestas · combos
  item('combo-50', 'party', 'combo', 'Combo 50', '25 empanadas + 25 deditos', 58000, 50, {
    referencePrice: 63000,
    trayCount: 2,
  }),
  item('combo-100', 'party', 'combo', 'Combo 100', '50 empanadas + 50 deditos', 110000, 100, {
    referencePrice: 121000,
    trayCount: 4,
  }),
  item('combo-150', 'party', 'combo', 'Combo 150', '75 empanadas + 75 deditos', 165000, 150, {
    referencePrice: 184000,
    trayCount: 6,
  }),
  // Fiestas · bandejas
  item('tray-emp-25', 'party', 'tray', 'Bandeja 25', 'Empanadas de pollo', 25000, 25),
  item('tray-emp-50', 'party', 'tray', 'Bandeja 50', 'Empanadas de pollo', 45000, 50),
  item('tray-ded-25', 'party', 'tray', 'Bandeja 25', 'Deditos de queso', 38000, 25),
  item('tray-mixta', 'party', 'tray', 'Bandeja Mixta', '25 empanadas + 25 deditos', 48000, 50),
  // Desayunos · congeladas tamaño grande
  item('bf-emp-12', 'breakfast', 'tray', 'Empanadas de desayuno', 'Tamaño grande · congeladas, listas para freír', 24000, 12),
  item('bf-ded-12', 'breakfast', 'tray', 'Deditos de desayuno', 'Queso costeño · tamaño grande, congelados', 30000, 12),
  item('bf-mix-12', 'breakfast', 'tray', 'Mixta de desayuno', '6 empanadas + 6 deditos grandes, congelados', 27000, 12),
];
