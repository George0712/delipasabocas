export type ProductKind = 'tray' | 'combo';

/**
 * Línea de producto que ve el cliente:
 * - breakfast: picadas congeladas para desayunos, tamaño más grande.
 * - party: pasabocas para fiestas, congelados o fritos.
 */
export type ProductCategory = 'breakfast' | 'party';

export interface ProductCategoryMeta {
  id: ProductCategory;
  label: string;
  tagline: string;
  description: string;
  emoji: string;
}

export const PRODUCT_CATEGORIES: ProductCategoryMeta[] = [
  {
    id: 'party',
    label: 'Fiestas',
    tagline: 'Congelados o fritos',
    description:
      'Tamaño pasabocas, ideales para eventos. Pídelos congelados o fritos y listos para servir.',
    emoji: '🎉',
  },
  {
    id: 'breakfast',
    label: 'Desayunos',
    tagline: 'Bien rellenas y congeladas',
    description:
      'Deditos y empanadas con full relleno, congelados y listos para freír en casa. Perfectos para el desayuno.',
    emoji: '☕',
  },
];

export const PRODUCT_CATEGORY_LABELS: Record<ProductCategory, string> = {
  party: 'Fiestas',
  breakfast: 'Desayunos',
};

export interface Product {
  id: string;
  name: string;
  description: string | null;
  price: number;
  stock: number | null;
  imageUrl: string | null;
  available: boolean;
  deleted: boolean;
  kind: ProductKind;
  category: ProductCategory;
  /** Unidades (piezas) que trae el producto. Base para cobrar las fritas. */
  units: number;
  /** Precio de referencia (bandejas sueltas) para mostrar ahorro en combos. */
  referencePrice: number | null;
  /** Bandejas físicas que representa (logística). */
  trayCount: number;
  /** Campaña de fecha especial a la que pertenece (solo se vende mientras esté vigente). */
  campaignId: string | null;
  /** Su lugar en la tienda: `null` es al final. Sin la migración 20270104 no existe. */
  sortOrder?: number | null;
  createdAt?: string;
  updatedAt?: string;
}

/** Fila tal cual la entrega Supabase (snake_case). */
export interface ProductRow {
  id: string;
  name: string;
  description: string | null;
  price: number;
  stock: number | null;
  image_url: string | null;
  available: boolean;
  deleted: boolean;
  kind: ProductKind;
  category?: ProductCategory | null;
  units?: number | null;
  reference_price: number | null;
  tray_count: number;
  campaign_id?: string | null;
  sort_order?: number | null;
  created_at?: string;
  updated_at?: string;
}

/**
 * Deduce las unidades a partir del nombre ("Bandeja 25", "Combo 100") o de la
 * descripción ("25 empanadas + 25 deditos"). Respaldo para filas sin `units`.
 */
export function inferUnits(name: string, description: string | null): number {
  const inName = name.match(/\d+/);
  if (inName) {
    return Number(inName[0]);
  }
  const inDescription = (description ?? '').match(/\d+/g);
  if (inDescription) {
    return inDescription.reduce((acc, n) => acc + Number(n), 0);
  }
  return 0;
}

export function mapProductRow(row: ProductRow): Product {
  const units =
    row.units === null || row.units === undefined
      ? inferUnits(row.name, row.description)
      : Number(row.units);

  return {
    id: row.id,
    name: row.name,
    description: row.description,
    price: Number(row.price),
    stock: row.stock === null || row.stock === undefined ? null : Number(row.stock),
    imageUrl: row.image_url,
    available: row.available,
    deleted: row.deleted ?? false,
    kind: row.kind ?? 'tray',
    category: row.category === 'breakfast' ? 'breakfast' : 'party',
    units,
    referencePrice:
      row.reference_price === null || row.reference_price === undefined
        ? null
        : Number(row.reference_price),
    trayCount: row.tray_count ?? 1,
    campaignId: row.campaign_id ?? null,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Como salen en la tienda: primero los que tienen lugar y después los demás en
 * el orden en que llegan, que es por fecha. Se ordena aquí y no en la consulta,
 * que fallaría sin la migración 20270104.
 */
export function inStoreOrder(products: Product[]): Product[] {
  const place = (p: Product): number => p.sortOrder ?? Number.MAX_SAFE_INTEGER;
  return [...products].sort((a, b) => place(a) - place(b));
}

export function isCombo(product: Product): boolean {
  return product.kind === 'combo';
}

export function productSavings(product: Product): number {
  if (!product.referencePrice || product.referencePrice <= product.price) {
    return 0;
  }
  return product.referencePrice - product.price;
}

/** Paleta del mosaico tipográfico que reemplaza la foto del producto. */
export type ProductTone = 'dough' | 'butter' | 'wine' | 'frost';

export function productTone(product: Product): ProductTone {
  if (product.category === 'breakfast') {
    return 'frost';
  }
  const text = `${product.name} ${product.description ?? ''}`.toLowerCase();
  if (product.kind === 'combo' || text.includes('mixta') || text.includes('+')) {
    return 'wine';
  }
  if (text.includes('dedito') || text.includes('queso')) {
    return 'butter';
  }
  return 'dough';
}

/** Rótulo corto del tipo de pasabocas para el mosaico. */
export function productTypeLabel(product: Product): string {
  const text = `${product.name} ${product.description ?? ''}`.toLowerCase();
  if (product.kind === 'combo') {
    return 'combo';
  }
  if (text.includes('mixta') || text.includes('+')) {
    return 'mixta';
  }
  if (text.includes('dedito') || text.includes('queso')) {
    return 'deditos';
  }
  if (text.includes('empanada')) {
    return 'empanadas';
  }
  return 'unidades';
}

/** Lo que trae, en corto: «Queso costeño · tamaño grande» → «Queso costeño». */
export function shortDescription(product: Product): string {
  return product.description?.split(' · ')[0].trim() ?? '';
}
