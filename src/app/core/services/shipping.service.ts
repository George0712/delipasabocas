import { inject, Injectable } from '@angular/core';

import {
  ShippingConfig,
  ShippingQuote,
  ShippingZone,
} from '../models/shipping.model';
import { ownTown, zoneFor, zoneKey, zoneLabel } from '../../shared/utils/delivery-zones';
import { namesOtherTownBarrio, onlyNamesStreet, placeAfterComma, streetName } from '../../shared/utils/address-index';
import { AddressSearchService } from './address-search.service';
import { BusinessSettingsService } from './business-settings.service';

interface NominatimPlace {
  lat: string;
  lon: string;
  display_name: string;
  geojson?: { type: string; coordinates: unknown };
}

type LatLng = { lat: number; lng: number };
type Located = { point: LatLng; town: string };

/** "Calle 10 #9-39": la calle 10 cruza con la carrera 9. */
export interface StreetCrossing {
  street: string;
  cross: string;
  /** Sin «#»: "calle 10 9 39". Solo ubica si el resto de la dirección está claro. */
  unmarked?: boolean;
}

const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
/** Sin municipio en el mapa (veredas como Caracolí), hasta aquí se toma como Malambo. */
const NEAR_MALAMBO_KM = 8;
/** Dos tramos que se acercan menos que esto se cruzan (los nodos del mapa coinciden). */
const CROSSING_TOLERANCE_KM = 0.03;
/** El mapa se consulta varias veces seguidas: este es el tope de todas juntas. */
const MAP_TIMEOUT_MS = 4500;
/** Un poco más, por si con el barrio alcanza sin el mapa. Después no se hace esperar al cliente. */
const LOCATE_TIMEOUT_MS = 5000;

/** Tipos de vía y con cuál se cruzan en la nomenclatura colombiana. */
const STREET_TYPES: { pattern: RegExp; name: string; cross: string }[] = [
  { pattern: /^(calle|clle|cll|cal|cl)\.?/, name: 'Calle', cross: 'Carrera' },
  { pattern: /^(carrera|carr|kra|kar|cra|crr|kr|cr)\.?/, name: 'Carrera', cross: 'Calle' },
  { pattern: /^(diagonal|diag|dg)\.?/, name: 'Diagonal', cross: 'Carrera' },
  { pattern: /^(transversal|transv|trans|tv|tr)\.?/, name: 'Transversal', cross: 'Calle' },
];

/**
 * Lee la nomenclatura: "Calle 10 #9-39" → Calle 10 con Carrera 9;
 * "Cra 9 No. 10A-15" → Carrera 9 con Calle 10A; "calle 10 9 39" y
 * "cra 14 9-20" también valen. Sin nomenclatura, null.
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
    const marked = rest.match(/^\s*(\d{1,3})\s*([a-z])?(?:\s*bis)?\s*(?:#|n[o°º]?\.?|numero)\s*(\d{1,3})\s*([a-z])?\b/);
    const match = marked ?? rest.match(/^\s*(\d{1,3})\s*([a-z])?(?:\s*bis)?\s+(\d{1,3})\s*([a-xz])?(?:\s*bis)?\s*[-–—\s]\s*\d{1,3}(?!\d)/);
    if (!match) {
      return null;
    }
    const [, number, letter, crossNumber, crossLetter] = match;
    return {
      street: `${type.name} ${number}${(letter ?? '').toUpperCase()}`,
      cross: `${type.cross} ${crossNumber}${(crossLetter ?? '').toUpperCase()}`,
      ...(marked ? {} : { unmarked: true }),
    };
  }
  return null;
}

interface CityHint {
  keys: string[];
  distanceKm: number;
  zone: ShippingZone;
  label: string;
  /** También es nombre de barrios y colegios: solo vale escrito tras la coma. */
  afterComma?: boolean;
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
  { keys: ['santo tomas'], distanceKm: 24, zone: 'far', label: 'Santo Tomás', afterComma: true },
  { keys: ['polonuevo'], distanceKm: 25, zone: 'far', label: 'Polonuevo', afterComma: true },
  { keys: ['baranoa'], distanceKm: 26, zone: 'far', label: 'Baranoa', afterComma: true },
  { keys: ['ponedera'], distanceKm: 30, zone: 'far', label: 'Ponedera', afterComma: true },
  { keys: ['usiacuri'], distanceKm: 35, zone: 'far', label: 'Usiacurí', afterComma: true },
  { keys: ['juan de acosta'], distanceKm: 45, zone: 'far', label: 'Juan de Acosta', afterComma: true },
  { keys: ['sabanalarga'], distanceKm: 45, zone: 'far', label: 'Sabanalarga', afterComma: true },
  { keys: ['piojo'], distanceKm: 55, zone: 'far', label: 'Piojó', afterComma: true },
  { keys: ['campo de la cruz'], distanceKm: 60, zone: 'far', label: 'Campo de la Cruz', afterComma: true },
  { keys: ['manati'], distanceKm: 65, zone: 'far', label: 'Manatí', afterComma: true },
  { keys: ['luruaco'], distanceKm: 70, zone: 'far', label: 'Luruaco', afterComma: true },
  { keys: ['repelon'], distanceKm: 75, zone: 'far', label: 'Repelón', afterComma: true },
];

/** Municipios que ya conoce la tienda, para no escribirlos de otra forma en Ajustes. */
export const KNOWN_TOWNS = CITY_HINTS.map((hint) => hint.label);

/** «barranquilla» o «Palmar» → el nombre con el que se cotiza; `null` si no es uno de esos. */
export function knownTown(name: string): string | null {
  const key = zoneKey(name);
  return CITY_HINTS.find((hint) => [hint.label, ...hint.keys].some((other) => zoneKey(other) === key))?.label ?? null;
}

function namesTown(hint: CityHint, address: string): boolean {
  const comma = address.indexOf(',');
  const text = !hint.afterComma ? address : comma < 0 ? '' : address.slice(comma);
  // «Santo Tomás de Aquino» es un colegio, no el municipio.
  return hint.keys.some((key) => text.replaceAll(`${key} de aquino`, '').includes(key));
}

@Injectable({ providedIn: 'root' })
export class ShippingService {
  private readonly settings = inject(BusinessSettingsService);
  private readonly addresses = inject(AddressSearchService);

  private get config(): ShippingConfig {
    return this.settings.shippingConfig();
  }

  async estimate(address: string): Promise<ShippingQuote> {
    const normalized = this.normalize(address);
    if (normalized.length < 5) {
      return this.emptyQuote();
    }

    const { written, located, late } = await this.locateInTime(address, normalized);
    const own = this.zoneQuote(address, written?.label ?? '', located?.point ?? null);
    if (own) {
      return own;
    }
    if (located) {
      return this.quoteAt(located.point, written?.label ?? located.town);
    }
    if (late && (!written || written.zone === 'malambo')) {
      // Pudo caer en la zona gratis: el valor lo confirma el negocio.
      return this.unknownQuote();
    }
    if (written) {
      // Sin ubicarla no se sabe si cae en la zona gratis: tarifa del municipio.
      return this.townQuote(written.label, null, null);
    }
    return this.unknownQuote();
  }

  /**
   * La misma cotización con las tarifas de ahora (cambiaron en Ajustes
   * mientras el cliente pedía). No vuelve a buscar la dirección en el mapa.
   */
  requote(point: LatLng | null, town: string, address: string): ShippingQuote {
    const own = this.zoneQuote(address, town, point);
    if (own) {
      return own;
    }
    if (point) {
      return this.quoteAt(point, town);
    }
    return town ? this.townQuote(town, null, null) : this.unknownQuote();
  }

  /** Cotiza con las coordenadas de una sugerencia elegida (sin geocodificar el texto). */
  estimateAt(point: { lat: number; lng: number }, city: string, address: string): ShippingQuote {
    return this.zoneQuote(address, city, point) ?? this.quoteAt(point, city);
  }

  /**
   * La tarifa propia del barrio o municipio que nombra la dirección: manda
   * sobre las demás, también dentro del centro. El servidor revisa lo mismo en
   * shipping_cost_written.
   */
  private zoneQuote(address: string, town: string, point: LatLng | null): ShippingQuote | null {
    const zone = zoneFor(this.settings.zones(), address, town);
    return zone && {
      cost: zone.cost,
      point: point && { lat: point.lat, lng: point.lng },
      town,
      distanceKm: point && Math.round(this.haversineKm(this.config.origin, point) * 10) / 10,
      zone: 'own',
      label: zoneLabel(zone),
      isEstimate: true,
    };
  }

  /**
   * Gratis dentro de la zona del centro (radio en línea recta desde el local);
   * fuera de ella, la tarifa fija del municipio. El servidor aplica la misma
   * regla en shipping_cost_check.
   */
  private quoteAt(point: LatLng, town: string): ShippingQuote {
    const km = this.haversineKm(this.config.origin, point);
    const distanceKm = Math.round(km * 10) / 10;
    const spot = { lat: point.lat, lng: point.lng };
    if (km <= this.config.freeRadiusKm) {
      const cost = Math.max(0, this.config.localCost);
      return {
        cost,
        point: spot,
        town,
        distanceKm,
        zone: 'malambo',
        label: cost === 0 ? 'Gratis en Malambo' : 'Domicilio en Malambo',
        isEstimate: true,
      };
    }
    return this.townQuote(town || (km <= NEAR_MALAMBO_KM ? 'Malambo' : ''), spot, distanceKm);
  }

  /** Tarifa fija del municipio. */
  private townQuote(town: string, point: LatLng | null, distanceKm: number | null): ShippingQuote {
    const { malamboCost, soledadCost, farCost } = this.config;
    const key = normalizeText(town);
    const base = { point, town, distanceKm, isEstimate: true };
    if (key.includes('malambo')) {
      return { ...base, cost: malamboCost, zone: 'malambo', label: 'Domicilio en Malambo' };
    }
    if (key.includes('soledad')) {
      return { ...base, cost: soledadCost, zone: 'soledad', label: 'Domicilio a Soledad' };
    }
    if (key.includes('barranquilla')) {
      return { ...base, cost: farCost, zone: 'barranquilla', label: 'Domicilio a Barranquilla' };
    }
    const name = town && town === town.toUpperCase() ? titleCase(town) : town;
    return { ...base, cost: farCost, zone: 'far', label: name ? `Domicilio a ${name}` : 'Domicilio fuera de Malambo' };
  }

  private matchCityHint(address: string): CityHint | null {
    const matches = CITY_HINTS.filter((hint) => namesTown(hint, address));

    if (matches.length === 0) {
      const own = ownTown(this.settings.zones(), address);
      return own && { keys: [], distanceKm: Infinity, zone: 'own', label: own.name };
    }

    return matches.reduce((farther, current) =>
      current.distanceKm > farther.distanceKm ? current : farther,
    );
  }

  /**
   * Lee la dirección y la ubica sin pasar del tope, que cuenta también la
   * espera por la lista de barrios; `late` si se acabó el tiempo. Lo que
   * llegue después no cuenta.
   */
  private async locateInTime(
    address: string,
    normalized: string,
  ): Promise<{ written: CityHint | null; located: Located | null; late: boolean }> {
    const map = new AbortController();
    const mapTimer = setTimeout(() => map.abort(), MAP_TIMEOUT_MS);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), LOCATE_TIMEOUT_MS)));
    try {
      const comma = await Promise.race([this.addresses.commaBeforePlace(address), limit]);
      const read = comma ? this.normalize(comma.address) : normalized;
      // Solo se cobra otro municipio si el cliente lo escribió.
      const written = this.matchCityHint(read);
      // Con solo el barrio o la vía no se sabe en qué parte queda la casa.
      const vague = this.addresses.onlyNamesPlace(address) || onlyNamesStreet(address);
      // «Calle 10 #5-20, Rebolo»: ese cruce también existe en Malambo, dentro de la zona gratis.
      const elsewhere = !written && namesOtherTownBarrio(address);
      const located = vague || elsewhere
        ? null
        : await Promise.race([this.locate(address, read, comma?.clear ?? false, map.signal), limit]);
      return { written, located, late: map.signal.aborted };
    } finally {
      clearTimeout(mapTimer);
      clearTimeout(timer);
    }
  }

  /**
   * Ubica la dirección. Si no nombra otro municipio se busca en Malambo:
   * casi todos los pedidos son de allí, y sin municipio "Calle 10" cae en
   * Barranquilla. Con nomenclatura se usa el cruce de las dos vías
   * (Calle 10 #9-39 → Calle 10 con Carrera 9) y el barrio para elegir.
   * `read` es lo mismo que `address` con la coma antes del barrio; `clear`,
   * si después del número no quedó nada sin entender.
   */
  private async locate(address: string, read: string, clear: boolean, signal: AbortSignal): Promise<Located | null> {
    const otherCity = CITY_HINTS.find((hint) => hint.zone !== 'malambo' && namesTown(hint, read));
    const town = (otherCity ?? this.matchCityHint(read))?.label ?? 'Malambo';

    const barrio = placeAfterComma(read).words;
    const street = streetName(address);
    const townKey = normalizeText(town);
    const crossing = parseStreetCrossing(read);
    if (crossing && (!crossing.unmarked || clear)) {
      const point = await this.crossingPoint(crossing, town, barrio, signal);
      if (point && crossing.unmarked && this.isFree(point) && barrio.length > 0 && barrio.join() !== 'centro') {
        // Sin «#» el cruce es una lectura nuestra: si no cuadra con el barrio escrito, no sale gratis.
        const spot = await this.addresses.point({ words: barrio, town: townKey });
        if (!spot || !this.isFree(spot)) {
          return null;
        }
      }
      if (point) {
        return { point, town };
      }
    }

    // Sin cruce en el mapa, la vía dentro del barrio escrito o el barrio mismo
    // ubican bastante bien ("Calle 10 #24-32, Caracolí").
    if (barrio.length > 0) {
      const spot =
        (street && (await this.addresses.point({ words: barrio, street, town: townKey }))) ||
        (await this.addresses.point({ words: barrio, town: townKey })) ||
        (await this.geocode(`${barrio.join(' ')}, ${town}, Atlántico, Colombia`, signal));
      if (spot) {
        return { point: spot, town };
      }
    }

    // Si tampoco está en su municipio no se busca en los demás: queda por confirmar.
    const inTown = await this.geocode(`${address}, ${town}, Atlántico, Colombia`, signal);
    return inTown && { point: inTown, town };
  }

  private isFree(point: LatLng): boolean {
    return this.haversineKm(this.config.origin, point) <= this.config.freeRadiusKm;
  }

  /** Punto donde se cruzan las dos vías en el municipio; con varios, el del barrio o el más cercano. */
  private async crossingPoint(
    crossing: StreetCrossing,
    town: string,
    barrio: string[],
    signal: AbortSignal,
  ): Promise<LatLng | null> {
    const [streets, crosses] = await Promise.all([
      this.streetLines(`${crossing.street}, ${town}, Atlántico, Colombia`, signal),
      this.streetLines(`${crossing.cross}, ${town}, Atlántico, Colombia`, signal),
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
  private async streetLines(query: string, signal: AbortSignal): Promise<{ place: string; points: LatLng[] }[]> {
    const results = await this.nominatim(query, { limit: '10', polygon_geojson: '1', dedupe: '0' }, signal);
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

  private async geocode(query: string, signal: AbortSignal): Promise<LatLng | null> {
    const [hit] = await this.nominatim(query, { limit: '1' }, signal);
    return hit ? { lat: Number(hit.lat), lng: Number(hit.lon) } : null;
  }

  private async nominatim(query: string, params: Record<string, string>, signal: AbortSignal): Promise<NominatimPlace[]> {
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
        signal,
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

  private normalize(address: string): string {
    return address
      .toLowerCase()
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /** Ni el mapa ni el texto dicen dónde es: tarifa de Malambo, por confirmar. */
  private unknownQuote(): ShippingQuote {
    return {
      cost: this.config.malamboCost,
      point: null,
      town: '',
      distanceKm: null,
      zone: 'unknown',
      label: 'Zona por confirmar',
      isEstimate: true,
    };
  }

  private emptyQuote(): ShippingQuote {
    return {
      cost: 0,
      point: null,
      town: '',
      distanceKm: null,
      zone: 'unknown',
      label: 'Ingresa la dirección',
      isEstimate: false,
    };
  }
}

/** "BARANOA" → "Baranoa". */
function titleCase(text: string): string {
  return text.toLowerCase().replace(/(^|\s)\p{L}/gu, (letter) => letter.toUpperCase());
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
