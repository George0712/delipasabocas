import { inject, Injectable } from '@angular/core';

import {
  ShippingConfig,
  ShippingQuote,
  ShippingZone,
} from '../models/shipping.model';
import { photonPoint, placeAfterComma, streetName, withTimeout } from './address-search.service';
import { BusinessSettingsService } from './business-settings.service';

interface NominatimPlace {
  lat: string;
  lon: string;
  display_name: string;
  geojson?: { type: string; coordinates: unknown };
}

type LatLng = { lat: number; lng: number };

/** "Calle 10 #9-39": la calle 10 cruza con la carrera 9. */
export interface StreetCrossing {
  street: string;
  cross: string;
}

const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
/**
 * Recorrido en moto ≈ 1,4 × la línea recta: las calles no van derecho y
 * hay que salir a la vía. Igual que c_road_factor en shipping_cost_at (SQL).
 */
export const ROAD_FACTOR = 1.4;
/** Dos tramos que se acercan menos que esto se cruzan (los nodos del mapa coinciden). */
const CROSSING_TOLERANCE_KM = 0.03;
const GEOCODE_TIMEOUT_MS = 8000;

/** Tipos de vía y con cuál se cruzan en la nomenclatura colombiana. */
const STREET_TYPES: { pattern: RegExp; name: string; cross: string }[] = [
  { pattern: /^(calle|clle|cll|cal|cl)\.?/, name: 'Calle', cross: 'Carrera' },
  { pattern: /^(carrera|carr|kra|kar|cra|crr|kr|cr)\.?/, name: 'Carrera', cross: 'Calle' },
  { pattern: /^(diagonal|diag|dg)\.?/, name: 'Diagonal', cross: 'Carrera' },
  { pattern: /^(transversal|transv|trans|tv|tr)\.?/, name: 'Transversal', cross: 'Calle' },
];

/**
 * Lee la nomenclatura: "Calle 10 #9-39" → Calle 10 con Carrera 9;
 * "Cra 9 No. 10A-15" → Carrera 9 con Calle 10A. Sin nomenclatura, null.
 */
export function parseStreetCrossing(address: string): StreetCrossing | null {
  const text = address
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  for (const type of STREET_TYPES) {
    const head = text.match(type.pattern);
    if (!head) {
      continue;
    }
    const rest = text.slice(head[0].length);
    const match = rest.match(/^\s*(\d{1,3})\s*([a-z])?(?:\s*bis)?\s*(?:#|n[o°º]?\.?|numero)\s*(\d{1,3})\s*([a-z])?\b/);
    if (!match) {
      return null;
    }
    const [, number, letter, crossNumber, crossLetter] = match;
    return {
      street: `${type.name} ${number}${(letter ?? '').toUpperCase()}`,
      cross: `${type.cross} ${crossNumber}${(crossLetter ?? '').toUpperCase()}`,
    };
  }
  return null;
}

interface CityHint {
  keys: string[];
  distanceKm: number;
  zone: ShippingZone;
  label: string;
}

/** Recorrido aproximado en moto desde el punto de producción en Malambo (si no se ubica la dirección). */
const CITY_HINTS: CityHint[] = [
  { keys: ['malambo'], distanceKm: 0, zone: 'malambo', label: 'Malambo' },
  { keys: ['galapa'], distanceKm: 12, zone: 'nearby', label: 'Galapa' },
  { keys: ['palmar de varela', 'palmar'], distanceKm: 18, zone: 'nearby', label: 'Palmar de Varela' },
  { keys: ['soledad'], distanceKm: 16, zone: 'soledad', label: 'Soledad' },
  { keys: ['sabanagrande'], distanceKm: 22, zone: 'nearby', label: 'Sabanagrande' },
  {
    keys: ['barranquilla', 'bquilla', 'b/quilla'],
    distanceKm: 28,
    zone: 'barranquilla',
    label: 'Barranquilla',
  },
  { keys: ['puerto colombia'], distanceKm: 32, zone: 'far', label: 'Puerto Colombia' },
  { keys: ['tubara', 'tubará'], distanceKm: 35, zone: 'far', label: 'Tubará' },
];

@Injectable({ providedIn: 'root' })
export class ShippingService {
  private readonly settings = inject(BusinessSettingsService);

  private get config(): ShippingConfig {
    return this.settings.shippingConfig();
  }

  async estimate(address: string): Promise<ShippingQuote> {
    const normalized = this.normalize(address);
    if (normalized.length < 5) {
      return this.emptyQuote();
    }

    const coords = await this.locate(address, normalized);
    if (coords) {
      const distanceKm = this.haversineKm(this.config.origin, coords);
      // Si el cliente escribió el municipio, el aviso lo nombra ("Estimado Soledad").
      const city = this.matchCityHint(normalized);
      const place = city && city.zone !== 'malambo' ? city.label : undefined;
      return this.quoteFromDistance(distanceKm, this.zoneFromDistance(distanceKm), true, place, coords);
    }

    const hint = this.matchCityHint(normalized);
    if (hint) {
      // Las distancias de las pistas ya son de recorrido: se pasan a línea recta para no aplicar el factor dos veces.
      return this.quoteFromDistance(hint.distanceKm / ROAD_FACTOR, hint.zone, true, hint.label, null);
    }

    return {
      cost: this.roundCost(this.config.malamboReferenceCost + 6000),
      point: null,
      distanceKm: null,
      zone: 'unknown',
      label: 'Zona por confirmar',
      isEstimate: true,
    };
  }

  /** Cotiza con las coordenadas de una sugerencia elegida (sin geocodificar el texto). */
  estimateAt(point: { lat: number; lng: number }, placeLabel?: string): ShippingQuote {
    const distanceKm = this.haversineKm(this.config.origin, point);
    return this.quoteFromDistance(distanceKm, this.zoneFromDistance(distanceKm), true, placeLabel, {
      lat: point.lat,
      lng: point.lng,
    });
  }

  private quoteFromDistance(
    distanceKm: number,
    zone: ShippingZone,
    isEstimate: boolean,
    placeLabel: string | undefined,
    point: { lat: number; lng: number } | null,
  ): ShippingQuote {
    const cost = this.costForDistance(distanceKm);
    // Al cliente se le muestra el recorrido aproximado, que es lo que se cobra.
    const roadKm = distanceKm <= this.config.freeRadiusKm ? distanceKm : distanceKm * ROAD_FACTOR;
    const roundedDistance = Math.round(roadKm * 10) / 10;
    const label = this.buildLabel(zone, roundedDistance, placeLabel, cost);

    return {
      cost,
      point,
      distanceKm: roundedDistance,
      zone,
      label,
      isEstimate,
    };
  }

  private costForDistance(distanceKm: number): number {
    const {
      freeRadiusKm,
      localCost,
      malamboReferenceCost,
      perKmBeyondFree,
      maxCost,
    } = this.config;

    // La zona gratis se mide en línea recta desde el local.
    if (distanceKm <= freeRadiusKm) {
      return Math.max(0, localCost);
    }

    // Fuera de ella se cobra cada km de recorrido más allá de la zona.
    const extraKm = distanceKm * ROAD_FACTOR - freeRadiusKm;
    const raw = malamboReferenceCost + Math.max(0, extraKm) * perKmBeyondFree;

    return Math.min(maxCost, this.roundCost(raw));
  }

  private zoneFromDistance(distanceKm: number): ShippingZone {
    if (distanceKm <= this.config.freeRadiusKm) {
      return 'malambo';
    }
    if (distanceKm <= 20) {
      return 'nearby';
    }
    if (distanceKm <= 24) {
      return 'soledad';
    }
    if (distanceKm <= 32) {
      return 'barranquilla';
    }
    return 'far';
  }

  private buildLabel(
    zone: ShippingZone,
    distanceKm: number,
    placeLabel: string | undefined,
    cost: number,
  ): string {
    if (cost === 0) {
      return 'Gratis en Malambo';
    }
    if (zone === 'malambo') {
      return 'Domicilio en Malambo';
    }

    const place = placeLabel ?? this.defaultPlaceLabel(zone);
    const distance =
      distanceKm > 0 ? ` · ~${distanceKm.toLocaleString('es-CO')} km` : '';

    return `Estimado ${place}${distance}`;
  }

  private defaultPlaceLabel(zone: ShippingZone): string {
    switch (zone) {
      case 'soledad':
        return 'Soledad';
      case 'barranquilla':
        return 'Barranquilla';
      case 'far':
        return 'zona lejana';
      case 'nearby':
        return 'cerca de Malambo';
      default:
        return 'fuera de Malambo';
    }
  }

  private matchCityHint(address: string): CityHint | null {
    const matches = CITY_HINTS.filter((hint) =>
      hint.keys.some((key) => address.includes(key)),
    );

    if (matches.length === 0) {
      return null;
    }

    return matches.reduce((farther, current) =>
      current.distanceKm > farther.distanceKm ? current : farther,
    );
  }

  /**
   * Ubica la dirección. Si no nombra otro municipio se busca en Malambo:
   * casi todos los pedidos son de allí, y sin municipio "Calle 10" cae en
   * Barranquilla. Con nomenclatura se usa el cruce de las dos vías
   * (Calle 10 #9-39 → Calle 10 con Carrera 9) y el barrio para elegir.
   */
  private async locate(address: string, normalized: string): Promise<LatLng | null> {
    const otherCity = CITY_HINTS.find(
      (hint) => hint.zone !== 'malambo' && hint.keys.some((key) => normalized.includes(key)),
    );
    const town = otherCity?.label ?? 'Malambo';

    const barrio = placeAfterComma(address).words;
    const crossing = parseStreetCrossing(address);
    if (crossing) {
      const point = await this.crossingPoint(crossing, town, barrio);
      if (point) {
        return point;
      }
    }

    const origin = this.config.origin;
    const street = streetName(address);
    const townKey = normalizeText(town);
    // Sin cruce en el mapa, la vía dentro del barrio escrito o el barrio mismo
    // ubican bastante bien ("Calle 10 #24-32, Caracolí").
    if (barrio.length > 0) {
      const spot =
        (street && (await photonPoint(`${street} ${barrio.join(' ')}`, origin, { words: barrio, street }))) ||
        (await photonPoint(`${barrio.join(' ')} ${townKey}`, origin, { words: barrio })) ||
        (await this.geocode(`${barrio.join(' ')}, ${town}, Atlántico, Colombia`));
      if (spot) {
        return spot;
      }
    }

    const inTown = await this.geocode(`${address}, ${town}, Atlántico, Colombia`);
    if (inTown) {
      return inTown;
    }
    // Si Nominatim no responde, al menos la vía en el municipio (Photon).
    if (street) {
      const onStreet = await photonPoint(`${street} ${townKey}`, origin, { words: [], street, town: townKey });
      if (onStreet) {
        return onStreet;
      }
    }
    return otherCity ? null : this.geocode(`${address}, Atlántico, Colombia`);
  }

  /** Punto donde se cruzan las dos vías en el municipio; con varios, el del barrio o el más cercano. */
  private async crossingPoint(crossing: StreetCrossing, town: string, barrio: string[]): Promise<LatLng | null> {
    const [streets, crosses] = await Promise.all([
      this.streetLines(`${crossing.street}, ${town}, Atlántico, Colombia`),
      this.streetLines(`${crossing.cross}, ${town}, Atlántico, Colombia`),
    ]);
    const found: { point: LatLng; place: string }[] = [];
    for (const a of streets) {
      for (const b of crosses) {
        const point = touchPoint(a.points, b.points);
        if (point) {
          found.push({ point, place: normalizeText(`${a.place} ${b.place}`) });
        }
      }
    }
    if (found.length === 0) {
      return null;
    }
    const origin = this.config.origin;
    const score = (item: { point: LatLng; place: string }) =>
      (barrio.some((word) => item.place.includes(word)) ? 0 : 1000) + this.haversineKm(origin, item.point);
    return found.reduce((best, item) => (score(item) < score(best) ? item : best)).point;
  }

  /** Tramos de una vía con su forma en el mapa. */
  private async streetLines(query: string): Promise<{ place: string; points: LatLng[] }[]> {
    const results = await this.nominatim(query, { limit: '10', polygon_geojson: '1', dedupe: '0' });
    const out: { place: string; points: LatLng[] }[] = [];
    for (const result of results) {
      const geo = result.geojson;
      const lines =
        geo?.type === 'LineString'
          ? [geo.coordinates as [number, number][]]
          : geo?.type === 'MultiLineString'
            ? (geo.coordinates as [number, number][][])
            : [];
      for (const line of lines) {
        out.push({ place: result.display_name, points: line.map(([lng, lat]) => ({ lat, lng })) });
      }
    }
    return out;
  }

  private async geocode(query: string): Promise<LatLng | null> {
    const [hit] = await this.nominatim(query, { limit: '1' });
    return hit ? { lat: Number(hit.lat), lng: Number(hit.lon) } : null;
  }

  private async nominatim(query: string, params: Record<string, string>): Promise<NominatimPlace[]> {
    const url = new URL(NOMINATIM_URL);
    url.searchParams.set('q', query);
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('countrycodes', 'co');
    for (const [key, value] of Object.entries(params)) {
      url.searchParams.set(key, value);
    }
    try {
      const response = await fetch(url.toString(), {
        headers: { Accept: 'application/json' },
        signal: withTimeout(GEOCODE_TIMEOUT_MS),
      });
      return response.ok ? ((await response.json()) as NominatimPlace[]) : [];
    } catch {
      return [];
    }
  }

  private haversineKm(
    origin: { lat: number; lng: number },
    destination: { lat: number; lng: number },
  ): number {
    const toRad = (deg: number) => (deg * Math.PI) / 180;
    const earthRadiusKm = 6371;
    const dLat = toRad(destination.lat - origin.lat);
    const dLng = toRad(destination.lng - origin.lng);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(origin.lat)) *
        Math.cos(toRad(destination.lat)) *
        Math.sin(dLng / 2) ** 2;

    return earthRadiusKm * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  private roundCost(value: number): number {
    const step = this.config.roundTo;
    return Math.round(value / step) * step;
  }

  private normalize(address: string): string {
    return address
      .toLowerCase()
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private emptyQuote(): ShippingQuote {
    return {
      cost: 0,
      point: null,
      distanceKm: null,
      zone: 'unknown',
      label: 'Ingresa la dirección',
      isEstimate: false,
    };
  }
}

function normalizeText(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
}

/** Punto en que dos tramos se tocan (comparten un nodo del mapa), si se tocan. */
function touchPoint(a: LatLng[], b: LatLng[]): LatLng | null {
  for (const p of a) {
    for (const q of b) {
      const dy = (p.lat - q.lat) * 111.32;
      const dx = (p.lng - q.lng) * 111.32 * Math.cos((p.lat * Math.PI) / 180);
      if (Math.hypot(dx, dy) < CROSSING_TOLERANCE_KM) {
        return p;
      }
    }
  }
  return null;
}
