import { Product, productTypeLabel } from '../../core/models/product.model';

/**
 * Fotografías de stock con Licencia Unsplash (uso comercial gratuito, sin
 * atribución obligatoria). Se sirven desde el CDN de Unsplash, que entrega
 * WebP/AVIF recortado al tamaño pedido. Cuando el admin sube una foto propia
 * al producto (imageUrl), esa tiene prioridad.
 */
const PHOTOS = {
  empanadasDoradas: '1769254870299-338bfd99aabd',
  empanadasBandeja: '1624128082323-beb6b8b508db',
  empanadasCanasta: '1727018427695-35a6048c91e7',
  empanadasHorno: '1619683551918-8479aaa01a94',
  deditosSalsa: '1734774924912-dcbb467f8599',
  deditosOscuro: '1778449665117-2c607bbc7415',
  deditosCrocantes: '1593895647433-5a608a3bd379',
  picadaSalsas: '1623653387945-2fd25214f8fc',
} as const;

/**
 * Fotos propias del negocio, recortadas y retocadas (public/images).
 * La línea de desayunos se vende cruda y congelada: siempre usa esta foto.
 * La tarjeta de fiestas usa un primer plano de la misma picada del hero
 * (deditos, empanadas y bolitas), con otro encuadre para no repetir la foto.
 */
export const OWN_PHOTOS = {
  picadaFrita: '/images/fiestas-deditos.webp',
  /** La caja completa del hero: empanadas, deditos, bolitas y ojitos de buey. */
  picadaCaja: {
    small: '/images/hero-picada-600.webp',
    large: '/images/hero-picada.webp',
  },
  deditosCrudos: {
    small: '/images/deditos-crudos-480.webp',
    large: '/images/deditos-crudos.webp',
  },
} as const;

export type StockPhotoId = (typeof PHOTOS)[keyof typeof PHOTOS];

export function unsplashUrl(id: string, width: number, height?: number): string {
  const size = height ? `&w=${width}&h=${height}` : `&w=${width}`;
  return `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&q=72${size}`;
}

const POOLS: Record<string, readonly string[]> = {
  empanadas: [PHOTOS.empanadasDoradas, PHOTOS.empanadasBandeja, PHOTOS.empanadasCanasta],
  deditos: [PHOTOS.deditosSalsa, PHOTOS.deditosCrocantes, PHOTOS.deditosOscuro],
  mixta: [PHOTOS.picadaSalsas, PHOTOS.empanadasCanasta, PHOTOS.empanadasBandeja],
  combo: [PHOTOS.picadaSalsas, PHOTOS.empanadasBandeja, PHOTOS.empanadasHorno],
};

/** Índice estable por producto para que no se repita la misma foto en fila. */
function stableIndex(seed: string, length: number): number {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return Math.abs(hash) % length;
}

/** Foto de stock según el tipo de pasabocas (empanadas, deditos, mixta, combo). */
export function stockPhotoFor(product: Product): string {
  const pool = POOLS[productTypeLabel(product)] ?? POOLS['mixta'];
  return pool[stableIndex(product.id || product.name, pool.length)];
}

/** Hasta este ancho (en px de pantalla) basta la versión pequeña de una foto propia. */
const SMALL_WIDTH = 300;

/**
 * Las fotos subidas desde el panel se guardan en dos tamaños: «…-g.webp» y
 * «…-p.webp». Las de antes solo tienen uno y quedan como están.
 */
export function smallPhotoUrl(url: string): string {
  return url.replace(/([0-9a-f]{12})-g(\.(?:webp|jpg))$/, '$1-p$2');
}

/** URL lista para <img>: la foto del admin o la de stock al tamaño pedido. */
export function productPhotoUrl(product: Product, width: number, height?: number): string {
  if (product.imageUrl) {
    return width <= SMALL_WIDTH ? smallPhotoUrl(product.imageUrl) : product.imageUrl;
  }
  if (product.category === 'breakfast') {
    return width <= 480 ? OWN_PHOTOS.deditosCrudos.small : OWN_PHOTOS.deditosCrudos.large;
  }
  return unsplashUrl(stockPhotoFor(product), width, height);
}

/**
 * Foto de un combo de campaña: la del admin si la subió; si no, una caja
 * propia del negocio (nunca stock: una foto ajena desentona en la edición
 * especial). Se alternan las dos cajas para no repetir la misma en fila.
 */
export function campaignPhotoUrl(product: Product, width: number): string {
  if (product.imageUrl || product.category === 'breakfast') {
    return productPhotoUrl(product, width);
  }
  const box = width <= 640 ? OWN_PHOTOS.picadaCaja.small : OWN_PHOTOS.picadaCaja.large;
  return stableIndex(product.id || product.name, 2) === 0 ? box : OWN_PHOTOS.picadaFrita;
}
