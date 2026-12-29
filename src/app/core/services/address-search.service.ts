import { inject, Injectable } from '@angular/core';

import {
  AddressData,
  AddressIndex,
  AddressSuggestion,
  buildAddressIndex,
  commaBeforePlace,
  namesVereda,
  onlyNamesPlace,
  pointInIndex,
  searchAddresses,
} from '../../shared/utils/address-index';
import { BusinessSettingsService } from './business-settings.service';

const DATA_URL = '/direcciones.json';
const DATA_TIMEOUT_MS = 10_000;
/** Sin señal, una cotización no espera la descarga una y otra vez. */
const RETRY_AFTER_MS = 20_000;

/**
 * Calles, barrios y sitios de la zona de entrega. La lista viene con la
 * tienda (npm run direcciones) y se descarga al llegar a la pantalla que la
 * usa: nada de lo que escribe el cliente sale a un buscador externo.
 */
@Injectable({ providedIn: 'root' })
export class AddressSearchService {
  private readonly settings = inject(BusinessSettingsService);
  private index: Promise<AddressIndex> | null = null;
  private failedAt = -Infinity;
  /** La lista, cuando ya llegó. */
  private loaded: AddressIndex = [];

  /** Adelanta la descarga para que la primera sugerencia salga al instante. */
  async preload(): Promise<void> {
    await this.load().catch(() => undefined);
  }

  /** ¿Solo dice el barrio o el municipio? Sin la lista solo se reconoce el municipio. */
  onlyNamesPlace(text: string): boolean {
    return onlyNamesPlace(this.loaded, text);
  }

  namesVereda(text: string): boolean {
    return namesVereda(this.loaded, text);
  }

  /** Pone la coma que faltó antes del barrio (ver commaBeforePlace). */
  async commaBeforePlace(text: string): Promise<{ address: string; clear: boolean }> {
    if (this.index || performance.now() - this.failedAt >= RETRY_AFTER_MS) {
      await this.preload();
    }
    return commaBeforePlace(this.loaded, text);
  }

  async search(text: string): Promise<AddressSuggestion[]> {
    return searchAddresses(await this.load(), text, this.settings.shippingConfig().origin);
  }

  /** Punto de un barrio o de una vía del municipio; null si no está o no cargó la lista. */
  async point(match: { words: string[]; street?: string; town: string }): Promise<{ lat: number; lng: number } | null> {
    if (!this.index && performance.now() - this.failedAt < RETRY_AFTER_MS) {
      return null;
    }
    try {
      return pointInIndex(await this.load(), match, this.settings.shippingConfig().origin);
    } catch {
      return null;
    }
  }

  private load(): Promise<AddressIndex> {
    if (!this.index) {
      this.index = download();
      // Si falla (sin señal), la próxima búsqueda lo intenta otra vez.
      this.index.then(
        (index) => (this.loaded = index),
        () => {
          this.index = null;
          this.failedAt = performance.now();
        },
      );
    }
    return this.index;
  }
}

async function download(): Promise<AddressIndex> {
  const response = await fetch(DATA_URL, { signal: withTimeout(DATA_TIMEOUT_MS) });
  if (!response.ok) {
    throw new Error(`direcciones ${response.status}`);
  }
  return buildAddressIndex((await response.json()) as AddressData);
}

/** Se cancela al vencer el plazo (sirve en iPhones sin AbortSignal.timeout). */
function withTimeout(ms: number): AbortSignal {
  const controller = new AbortController();
  setTimeout(() => controller.abort(), ms);
  return controller.signal;
}
