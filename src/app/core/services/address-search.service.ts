import { inject, Injectable } from '@angular/core';

import { BusinessSettingsService } from './business-settings.service';

/** Sugerencia de dirección para el campo de entrega. */
export interface AddressSuggestion {
  id: string;
  /** Calle o lugar: "Calle 12", "Conjunto Villa Campestre". */
  title: string;
  /** Barrio y municipio: "El Concorde, Malambo". */
  subtitle: string;
  /** Municipio tal como lo usa el cálculo del domicilio. */
  city: string;
  lat: number;
  lng: number;
  /** street: falta el número de la casa; place: barrio, conjunto o sitio. */
  kind: 'street' | 'place';
}

interface PhotonFeature {
  geometry: { coordinates: [number, number] };
  properties: {
    osm_id?: number;
    osm_type?: string;
    osm_key?: string;
    osm_value?: string;
    type?: string;
    name?: string;
    street?: string;
    housenumber?: string;
    district?: string;
    locality?: string;
    city?: string;
    county?: string;
    state?: string;
  };
}

/**
 * Photon (komoot) está hecho para buscar mientras se escribe con datos de
 * OpenStreetMap. Nominatim no se usa aquí: sus reglas prohíben autocompletar.
 */
const PHOTON_URL = 'https://photon.komoot.io/api/';
/** Atlántico y alrededores: no sugerir direcciones de otras regiones. */
const BBOX = '-75.35,10.2,-74.55,11.15';
/** Orden de preferencia: primero Malambo, luego vecinos y Barranquilla. */
const CITY_RANK: [RegExp, number][] = [
  [/malambo/, 0],
  [/soledad/, 1],
  [/barranquilla/, 2],
  [/galapa|puerto colombia|sabanagrande|palmar/, 3],
];
const STREET_TYPES = new Set([
  'residential', 'tertiary', 'secondary', 'primary', 'trunk', 'unclassified',
  'living_street', 'service', 'pedestrian', 'road', 'footway', 'track',
]);
const MAX_RESULTS = 6;
const STREET_WORD = /^(calle|carrera|diagonal|transversal|avenida)\b/i;
/** Municipios que el cliente puede escribir después de la coma. */
const TOWNS = ['malambo', 'soledad', 'barranquilla', 'galapa', 'puerto colombia', 'sabanagrande', 'palmar de varela', 'palmar', 'baranoa', 'tubara'];
/** Palabras que no ayudan a ubicar: "Barrio El Carmen" → "carmen". */
const FILLER_WORDS = new Set(['barrio', 'sector', 'urbanizacion', 'urb', 'conjunto', 'vereda', 'atlantico', 'colombia', 'municipio']);

@Injectable({ providedIn: 'root' })
export class AddressSearchService {
  private readonly settings = inject(BusinessSettingsService);

  /**
   * Sugerencias para lo que el cliente va escribiendo. Se busca sin el
   * número de la casa ("Calle 12 #8-45" → "Calle 12"): OpenStreetMap casi
   * nunca lo tiene en Colombia y el número se conserva al elegir.
   */
  async search(text: string, signal?: AbortSignal): Promise<AddressSuggestion[]> {
    const street = expandAbbreviations(streetPart(text));
    if (street.length < 3) {
      return [];
    }
    // Lo escrito después de la coma (barrio o municipio) también se busca, y
    // solo se sugieren vías de ese sitio: si ninguna coincide, no se sugiere nada.
    const area = placeAfterComma(text);
    const query = [street, area.towns.join(' '), area.words.join(' ')].join(' ').replace(/\s+/g, ' ').trim();
    // "Calle 10…": solo vías, no paraderos ni tiendas que se llamen parecido.
    const typingStreet = STREET_WORD.test(street);

    const origin = this.settings.shippingConfig().origin;
    // Dos búsquedas a la vez: una pegada a Malambo (la cercanía manda) y otra
    // amplia para Soledad, Barranquilla y alrededores.
    const [near, wide] = await Promise.allSettled([
      photon(query, origin, { scale: '0.1', zoom: '14', limit: '10' }, signal),
      photon(query, origin, { scale: '0.6', zoom: '11', limit: '15' }, signal),
    ]);
    if (near.status === 'rejected' && wide.status === 'rejected') {
      throw near.reason;
    }
    const features = [
      ...(near.status === 'fulfilled' ? near.value : []),
      ...(wide.status === 'fulfilled' ? wide.value : []),
    ];

    const seen = new Set<string>();
    return features
      .map((feature, index) => toSuggestion(feature, index, origin))
      .filter((item): item is AddressSuggestion & { rank: number; distance: number; order: number; place: string } => {
        if (!item || !matchesPlace(item, area) || (typingStreet && item.kind !== 'street')) {
          return false;
        }
        const key = `${item.title}|${item.subtitle}`.toLowerCase();
        if (seen.has(key)) {
          return false;
        }
        seen.add(key);
        return true;
      })
      .sort((a, b) => a.rank - b.rank || a.order - b.order || a.distance - b.distance)
      .slice(0, MAX_RESULTS)
      .map(({ rank: _rank, distance: _distance, order: _order, place: _place, ...suggestion }) => suggestion);
  }
}

/**
 * Texto que va al campo al elegir una sugerencia. En una calle se deja
 * listo "Calle 12 #" con el número que el cliente ya hubiera escrito.
 */
export function addressFromSuggestion(suggestion: AddressSuggestion, typed: string): { value: string; caret: number } {
  const tail = suggestion.subtitle ? `, ${suggestion.subtitle}` : '';
  if (suggestion.kind === 'place') {
    const value = `${suggestion.title}${tail}`;
    return { value, caret: value.length };
  }
  const number = houseNumber(typed);
  const head = `${suggestion.title} # ${number}`.trimEnd();
  const value = `${number ? head : `${suggestion.title} # `}${tail}`;
  // Sin número: el cursor queda justo después del "#" para escribirlo.
  return { value, caret: number ? value.length : suggestion.title.length + 3 };
}

/** ¿Falta el número de la casa en una dirección armada desde una calle? */
export function missingHouseNumber(value: string): boolean {
  return /#\s*(,|$)/.test(value);
}

async function photon(
  query: string,
  origin: { lat: number; lng: number },
  bias: { scale: string; zoom: string; limit: string },
  signal?: AbortSignal,
): Promise<PhotonFeature[]> {
  const url = new URL(PHOTON_URL);
  url.searchParams.set('q', query);
  url.searchParams.set('limit', bias.limit);
  url.searchParams.set('lat', String(origin.lat));
  url.searchParams.set('lon', String(origin.lng));
  url.searchParams.set('location_bias_scale', bias.scale);
  url.searchParams.set('zoom', bias.zoom);
  url.searchParams.set('bbox', BBOX);
  // Si Photon no responde pronto se deja de esperar: la dirección se puede escribir igual.
  const response = await fetch(url.toString(), {
    signal: withTimeout(5000, signal),
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    throw new Error(`photon ${response.status}`);
  }
  const body = (await response.json()) as { features?: PhotonFeature[] };
  return body.features ?? [];
}

/** "Cll 10 #9-39, Centro" → "calle 10". */
export function streetName(text: string): string {
  return normalizePlace(expandAbbreviations(streetPart(text)));
}

/**
 * Punto de un barrio ("Caracolí") o de una vía dentro de él ("Calle 10" en
 * Caracolí) según Photon. Respaldo cuando Nominatim no responde o no
 * encuentra el cruce.
 */
export async function photonPoint(
  query: string,
  origin: { lat: number; lng: number },
  match: { words: string[]; street?: string; town?: string },
): Promise<{ lat: number; lng: number } | null> {
  let features: PhotonFeature[];
  try {
    features = await photon(query, origin, { scale: '0.3', zoom: '12', limit: '10' });
  } catch {
    return null;
  }
  const hit = features.find(({ properties: p }) => {
    const name = normalizePlace(p.name ?? '');
    const where = normalizePlace([p.district, p.locality, match.street ? '' : p.name].filter(Boolean).join(' '));
    const city = normalizePlace(p.city ?? '');
    const kindOk = match.street
      ? p.osm_key === 'highway' && name === match.street
      : p.osm_key === 'place' || p.osm_key === 'boundary';
    const townOk = !match.town || city.includes(match.town);
    return kindOk && townOk && match.words.every((word) => where.includes(word));
  });
  const [lng, lat] = hit?.geometry.coordinates ?? [];
  return typeof lat === 'number' && typeof lng === 'number' ? { lat, lng } : null;
}

/** Se cancela al vencer el plazo o cuando se cancela `signal` (sirve en iPhones sin AbortSignal.any). */
export function withTimeout(ms: number, signal?: AbortSignal): AbortSignal {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  const stop = () => {
    clearTimeout(timer);
    controller.abort();
  };
  if (signal?.aborted) {
    stop();
  } else {
    signal?.addEventListener('abort', stop, { once: true });
  }
  return controller.signal;
}

/** Abreviaturas de nomenclatura colombiana: "cll 18" → "calle 18". */
const ABBREVIATIONS: [RegExp, string][] = [
  [/^(cll|cl|cal|clle)\.?(?=\s|\d|$)/i, 'calle'],
  [/^(cra|kra|kr|cr|crr|carr|kar)\.?(?=\s|\d|$)/i, 'carrera'],
  [/^(dg|diag)\.?(?=\s|\d|$)/i, 'diagonal'],
  [/^(tv|tr|trans|transv)\.?(?=\s|\d|$)/i, 'transversal'],
  [/^(av|avda)\.?(?=\s|\d|$)/i, 'avenida'],
];

function expandAbbreviations(query: string): string {
  for (const [pattern, word] of ABBREVIATIONS) {
    if (pattern.test(query)) {
      return query.replace(pattern, word).replace(/^(\w+)(\d)/, '$1 $2');
    }
  }
  return query;
}

/** "Cra 10 #12-34 apto 2" → "Cra 10". */
function streetPart(text: string): string {
  return text
    .split(/#|\bn[o°º]\.?\s*\d|,/i)[0]
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Barrio y municipio escritos después de la primera coma:
 * "Calle 10 #24-32, Caracolí" → { towns: [], words: ["caracoli"] }.
 */
export function placeAfterComma(text: string): { towns: string[]; words: string[] } {
  const comma = text.indexOf(',');
  let rest = comma < 0 ? '' : normalizePlace(text.slice(comma + 1));
  const towns: string[] = [];
  for (const town of TOWNS) {
    if (new RegExp(`\\b${town}\\b`).test(rest)) {
      towns.push(town);
      rest = rest.replace(new RegExp(`\\b${town}\\b`, 'g'), ' ');
    }
  }
  const words = rest.split(/[^a-z0-9]+/).filter((word) => word.length >= 3 && !FILLER_WORDS.has(word));
  return { towns, words };
}

function normalizePlace(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
}

/** ¿La sugerencia queda en el barrio y el municipio escritos? */
function matchesPlace(item: AddressSuggestion & { place: string }, area: { towns: string[]; words: string[] }): boolean {
  const place = normalizePlace(item.place);
  const city = normalizePlace(item.city);
  // Sin municipio en el mapa (veredas como Caracolí) no se descarta por municipio.
  const townOk = area.towns.length === 0 || !city || area.towns.some((town) => city.includes(town));
  return townOk && area.words.every((word) => place.includes(word));
}

/** "Cra 10 #12-34, El Carmen" → "12-34". */
function houseNumber(text: string): string {
  const match = text.match(/(?:#|\bn[o°º]\.?)\s*([0-9]+[a-z]?\s*(?:-\s*[0-9]+[a-z]?)?)/i);
  return match ? match[1].replace(/\s+/g, '') : '';
}

function toSuggestion(
  feature: PhotonFeature,
  index: number,
  origin: { lat: number; lng: number },
): (AddressSuggestion & { rank: number; distance: number; order: number; place: string }) | null {
  const p = feature.properties;
  const [lng, lat] = feature.geometry?.coordinates ?? [];
  if (typeof lat !== 'number' || typeof lng !== 'number') {
    return null;
  }

  const city = p.city || p.locality || p.county || '';
  const isStreet = p.osm_key === 'highway' && STREET_TYPES.has(p.osm_value ?? '');
  let title: string;
  if (isStreet) {
    title = p.name ?? '';
  } else if (p.housenumber && p.street) {
    title = p.name ? p.name : `${p.street} # ${p.housenumber}`;
  } else {
    title = p.name ?? p.street ?? '';
  }
  if (!title || title === city) {
    return null;
  }

  const district = p.district && p.district !== title && p.district !== city ? p.district : '';
  const subtitle = [district, city].filter(Boolean).join(', ');
  const cityKey = city.toLowerCase();
  const rank = CITY_RANK.find(([pattern]) => pattern.test(cityKey))?.[1] ?? 4;

  return {
    id: `${p.osm_type ?? ''}${p.osm_id ?? index}-${index}`,
    title,
    subtitle,
    city,
    lat,
    lng,
    kind: isStreet ? 'street' : 'place',
    rank,
    // Photon ya ordena por parecido con lo escrito; se respeta dentro de cada municipio.
    order: index,
    distance: Math.hypot(lat - origin.lat, lng - origin.lng),
    // Todo lo que nombra el sitio, para comparar con el barrio escrito.
    place: [p.district, p.locality, p.city, p.county, isStreet ? '' : title].filter(Boolean).join(' '),
  };
}
