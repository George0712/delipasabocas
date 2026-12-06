import { inject, Injectable } from '@angular/core';

import { SupabaseService } from './supabase.service';

/** Bucket público de Supabase Storage (ver migración 20261208_fotos_productos.sql). */
export const PRODUCT_IMAGES_BUCKET = 'product-images';

/** Lado mayor de la foto guardada: nítida en tarjetas grandes y liviana en celular. */
const MAX_SIDE = 1200;
const QUALITY = 0.82;

export class ProductImageError extends Error {}

/**
 * Fotos propias de los productos: se comprimen en el navegador (WebP o JPEG,
 * máx. 1200 px) y se suben al bucket público. Devuelve la URL pública.
 */
@Injectable({ providedIn: 'root' })
export class ProductImageService {
  private readonly supabase = inject(SupabaseService);

  async upload(file: File): Promise<string> {
    if (!file.type.startsWith('image/')) {
      throw new ProductImageError('El archivo no es una imagen.');
    }
    const { blob, extension } = await compress(file);
    const path = `${crypto.randomUUID()}.${extension}`;
    const bucket = this.supabase.client.storage.from(PRODUCT_IMAGES_BUCKET);
    const { error } = await bucket.upload(path, blob, {
      contentType: blob.type,
      cacheControl: '31536000',
      upsert: false,
    });
    if (error) {
      throw new ProductImageError(
        /bucket not found/i.test(error.message)
          ? 'Falta crear el espacio de fotos: corre la migración 20261208_fotos_productos.sql en Supabase.'
          : 'No se pudo subir la foto. Revisa la conexión e inténtalo de nuevo.',
      );
    }
    return bucket.getPublicUrl(path).data.publicUrl;
  }

  /** Borra una foto del bucket si es nuestra (las URLs externas se ignoran). */
  async remove(url: string | null | undefined): Promise<void> {
    const path = pathInBucket(url);
    if (!path) {
      return;
    }
    const { error } = await this.supabase.client.storage.from(PRODUCT_IMAGES_BUCKET).remove([path]);
    if (error) {
      console.warn('No se pudo borrar la foto anterior', error);
    }
  }
}

function pathInBucket(url: string | null | undefined): string | null {
  const marker = `/storage/v1/object/public/${PRODUCT_IMAGES_BUCKET}/`;
  const index = url?.indexOf(marker) ?? -1;
  return url && index >= 0 ? decodeURIComponent(url.slice(index + marker.length).split('?')[0]) : null;
}

async function compress(file: File): Promise<{ blob: Blob; extension: string }> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new ProductImageError('No se pudo leer la foto. Usa una imagen JPG, PNG o WebP.');
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) {
    bitmap.close();
    throw new ProductImageError('Tu navegador no pudo procesar la foto.');
  }
  // Fondo crema por si la imagen trae transparencia (JPEG no la soporta).
  context.fillStyle = '#fffcf7';
  context.fillRect(0, 0, width, height);
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  // Safari antiguo no codifica WebP y devuelve PNG: en ese caso, JPEG.
  const webp = await toBlob(canvas, 'image/webp');
  if (webp?.type === 'image/webp') {
    return { blob: webp, extension: 'webp' };
  }
  const jpeg = await toBlob(canvas, 'image/jpeg');
  if (!jpeg) {
    throw new ProductImageError('Tu navegador no pudo procesar la foto.');
  }
  return { blob: jpeg, extension: 'jpg' };
}

function toBlob(canvas: HTMLCanvasElement, type: string): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, QUALITY));
}
