/**
 * Búsqueda de direcciones en la lista propia de vías, barrios y sitios
 * (public/direcciones.json, la arma scripts/direcciones.mjs con datos de
 * OpenStreetMap). Sin Angular ni red: solo reglas.
 */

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

/** Archivo tal como se descarga: coordenadas en diezmilésimas de grado desde 10, -76. */
export interface AddressData {
  municipios: string[];
  /** [barrio, municipio] */
  zonas: [string, number][];
  /** [vía, [zona, lat, lng, zona, lat, lng…]] */
  vias: [string, number[]][];
  /** [nombre, zona, lat, lng] */
  sitios: [string, number, number, number][];
}

type LatLng = { lat: number; lng: number };

interface Entry {
  title: string;
  /** Nombre sin tildes ni espacios sobrantes: "calle 10a". */
  key: string;
  zone: string;
  city: string;
  /** Posición en `municipios`, que va de más a menos pedidos: Malambo primero. */
  rank: number;
  lat: number;
  lng: number;
  kind: 'street' | 'place';
}

export type AddressIndex = Entry[];

const byName = new Intl.Collator('es', { numeric: true });
const MAX_RESULTS = 6;
/** Con el mismo nombre en varios municipios, el primero no ocupa toda la lista. */
const MAX_PER_CITY = 4;
const NUMBERED_STREET = /^(calle|carrera|diagonal|transversal|avenida)\b/;
/** Municipios que el cliente puede escribir después de la coma. */
const TOWNS = [
  'malambo', 'soledad', 'barranquilla', 'galapa', 'puerto colombia', 'sabanagrande', 'santo tomas', 'palmar de varela', 'palmar', 'baranoa', 'tubara', 'polonuevo',
  // Fuera de la lista de direcciones, pero no son barrios de Malambo.
  'ponedera', 'usiacuri', 'juan de acosta', 'sabanalarga', 'piojo', 'campo de la cruz', 'manati', 'luruaco', 'repelon',
];
/**
 * Barrios de Barranquilla y Soledad con nombre propio, que no se confunden con
 * uno de Malambo. La lista de direcciones no alcanza para saberlo: le faltan
 * barrios de Malambo (Bellavista, Loma Fresca) que también hay en Barranquilla.
 */
const OTHER_TOWN_BARRIOS = [
  'rebolo', 'barranquillita', 'evaristo sourdis', 'me quejo', 'siape', 'riomar', 'alto prado', 'villa country', 'villa santos', 'lipaya', 'carlos meisel',
  'ciudad modesto', 'caribe verde', 'alameda del rio', 'villas de san pablo', 'juan mina', 'ciudadela 20 de julio', 'la chinita',
  'ciudad bolivar', 'hipodromo', 'villa katanga', 'villa estadio', 'ciudad salitre', 'villa muvdi', 'ciudadela metropolitana', 'costa hermosa',
];
/** Palabras que no ayudan a ubicar: "Barrio El Carmen" → "carmen". */
const FILLER_WORDS = new Set(['barrio', 'sector', 'urbanizacion', 'urb', 'conjunto', 'vereda', 'atlantico', 'colombia', 'municipio']);

export function buildAddressIndex(data: AddressData): AddressIndex {
  const entry = (title: string, zoneId: number, lat: number, lng: number, kind: Entry['kind']): Entry => {
    const [zone, town] = data.zonas[zoneId];
    return {
      title,
      key: compact(title),
      zone,
      city: data.municipios[town],
      rank: town,
      lat: 10 + lat / 1e4,
      lng: -76 + lng / 1e4,
      kind,
    };
  };
  const out: AddressIndex = [];
  for (const [title, spots] of data.vias) {
    for (let i = 0; i + 2 < spots.length; i += 3) {
      out.push(entry(title, spots[i], spots[i + 1], spots[i + 2], 'street'));
    }
  }
  for (const [title, zone, lat, lng] of data.sitios) {
    out.push(entry(title, zone, lat, lng, 'place'));
  }
  return out;
}

/**
 * Sugerencias para lo que el cliente va escribiendo. Se busca sin el número
 * de la casa ("Calle 12 #8-45" → "Calle 12"): el mapa casi nunca lo tiene en
 * Colombia y el número se conserva al elegir.
 */
export function searchAddresses(index: AddressIndex, text: string, origin: LatLng): AddressSuggestion[] {
  const place = townAfterComma(text);
  const query = compact(expandAbbreviations(streetPart(place)));
  if (query.length < 3) {
    return [];
  }
  const found = matches(index, query, placeAfterComma(place), origin);
  if (found.length > 0) {
    return found;
  }
  // "Calle 10 con carrera 9", "calle 10 9-39": se busca solo la vía.
  const street = query.match(/^(?:calle|carrera|diagonal|transversal|avenida) \d+[a-z]?\d*(?= )/);
  return street ? matches(index, street[0], placeAfterComma(place), origin) : [];
}

function matches(index: AddressIndex, query: string, area: { towns: string[]; words: string[] }, origin: LatLng): AddressSuggestion[] {
  // "Calle 10…": solo vías, no parques ni colegios que se llamen parecido.
  const typingStreet = NUMBERED_STREET.test(query);
  const words = query.split(' ').filter((word) => !FILLER_WORDS.has(word));
  if (words.length === 0) {
    return [];
  }

  const found: { entry: Entry; quality: number; distance: number }[] = [];
  for (const entry of index) {
    if (typingStreet && entry.kind !== 'street') {
      continue;
    }
    const quality = typingStreet ? streetMatch(entry.key, query) : wordsMatch(entry, words);
    // Lo escrito después de la coma (barrio o municipio) manda: si nada
    // coincide allí, no se sugiere nada. Cuenta el municipio a medio escribir.
    if (quality !== null && inArea(entry, area, entry.city)) {
      found.push({ entry, quality, distance: Math.hypot(entry.lat - origin.lat, entry.lng - origin.lng) });
    }
  }
  found.sort((a, b) =>
    a.quality - b.quality
    || a.entry.rank - b.entry.rank
    || byName.compare(a.entry.key, b.entry.key)
    || a.distance - b.distance);

  const seen = new Set<string>();
  const perCity = new Map<string, number>();
  const first: AddressSuggestion[] = [];
  const rest: AddressSuggestion[] = [];
  for (const { entry } of found) {
    const subtitle = [entry.zone, entry.city].filter(Boolean).join(', ');
    // "Avenida Murillo" tiene un tramo en cada barrio: basta con uno por municipio.
    const named = entry.kind === 'street' && !/\d/.test(entry.key);
    const id = `${entry.title}|${named ? entry.city : subtitle}`;
    if (seen.has(id)) {
      continue;
    }
    seen.add(id);
    const count = (perCity.get(entry.city) ?? 0) + 1;
    perCity.set(entry.city, count);
    const { title, city, lat, lng, kind } = entry;
    (count <= MAX_PER_CITY ? first : rest).push({ id, title, subtitle, city, lat, lng, kind });
    if (first.length === MAX_RESULTS) {
      break;
    }
  }
  return [...first, ...rest].slice(0, MAX_RESULTS);
}

/** 0: la misma vía; 1: con letra (Calle 10 → Calle 10A); 2: empieza igual (Calle 1 → Calle 12). */
function streetMatch(key: string, query: string): number | null {
  if (!key.startsWith(query)) {
    return null;
  }
  const next = key.charAt(query.length);
  return next === '' ? 0 : /\d/.test(next) && /\d$/.test(query) ? 2 : 1;
}

/** Cada palabra escrita empieza alguna palabra del nombre: "conc" → "El Concorde". */
function wordsMatch(entry: Entry, words: string[]): number | null {
  const title = entry.key.split(' ');
  if (!words.every((word) => title.some((part) => part.startsWith(word)))) {
    return null;
  }
  const meaningful = title.filter((part) => !FILLER_WORDS.has(part) && !/^(el|la|los|las|de|del|y)$/.test(part));
  const isPlace = entry.kind === 'place' && entry.zone === '';
  // Primero los barrios y lo que se llama tal cual; luego lo que solo lo menciona.
  return (meaningful.length <= words.length ? 0 : 1) + (isPlace ? 0 : 1);
}

/** ¿Queda en el barrio y el municipio escritos? `extra`: otro texto donde también valen las palabras. */
function inArea(entry: Entry, area: { towns: string[]; words: string[] }, extra = ''): boolean {
  const city = normalizePlace(entry.city);
  if (area.towns.length > 0 && !area.towns.some((town) => city.includes(town))) {
    return false;
  }
  const place = normalizePlace(`${entry.zone} ${entry.kind === 'street' ? '' : entry.title} ${extra}`);
  return area.words.every((word) => place.includes(word));
}

/**
 * Punto de un barrio ("Caracolí") o de una vía dentro de él ("Calle 10" en
 * Caracolí), el más cercano al local. Ubica el domicilio cuando el cruce de
 * las dos vías no está en el mapa.
 */
export function pointInIndex(
  index: AddressIndex,
  match: { words: string[]; street?: string; town: string },
  origin: LatLng,
): LatLng | null {
  const street = match.street ? compact(match.street) : null;
  let best: Entry | null = null;
  let bestDistance = Infinity;
  for (const entry of index) {
    const isBarrio = entry.kind === 'place' && entry.zone === '';
    if (street ? entry.kind !== 'street' || entry.key !== street : !isBarrio) {
      continue;
    }
    if (!inArea(entry, { towns: [match.town], words: match.words })) {
      continue;
    }
    const distance = Math.hypot(entry.lat - origin.lat, entry.lng - origin.lng);
    if (distance < bestDistance) {
      best = entry;
      bestDistance = distance;
    }
  }
  return best && { lat: best.lat, lng: best.lng };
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

/** ¿Aparece la frase completa? "calle 1" no coincide dentro de "calle 15". */
function containsPhrase(text: string, phrase: string): boolean {
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, 'u').test(text);
}

/** El texto sigue siendo el sitio elegido: solo se le agregó el número o detalles. Con otro barrio ya es otro sitio. */
export function matchesPlace(address: string, place: { title: string; area?: string; city: string }): boolean {
  const text = normalizeAddress(address);
  return [place.title, ...(place.area?.split(',') ?? []), place.city]
    .map(normalizeAddress)
    .every((part) => !part || containsPhrase(text, part));
}

function normalizeAddress(value: string): string {
  return value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').trim();
}

/** ¿Falta el número de la casa en una dirección armada desde una calle? */
export function missingHouseNumber(value: string): boolean {
  return /#\s*(,|$)/.test(value);
}

/** "Cll 10 #9-39, Centro" → "calle 10". */
export function streetName(text: string): string {
  return normalizePlace(expandAbbreviations(streetPart(text)));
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

/** "Calle 10 soledad" → "calle 10, soledad": el municipio también se escribe sin coma. */
function townAfterComma(text: string): string {
  if (text.includes(',')) {
    return text;
  }
  const plain = normalizePlace(text).trim();
  const town = TOWNS.find((name) => plain.endsWith(` ${name}`));
  const head = town ? plain.slice(0, -town.length).trim() : '';
  return head.split(/\s+/).some((word) => word.length >= 3 && !FILLER_WORDS.has(word)) ? `${head}, ${town}` : text;
}

/** Vía, cruce y casa al inicio: "calle 10 #9-39", "carrera 14 9-20", "calle 10 9 39". */
const HOUSE_ADDRESS =
  /^(?:calle|carrera|diagonal|transversal) \d{1,3} ?[a-z]? ?(?:bis)?(?: ?(?:#|n[o°º]?\.?|numero) ?| )\d{1,3} ?[a-xz]? ?(?:bis ?)?(?:-| ) ?\d{1,3}(?: ?[a-z](?![a-z]))?(?![a-z\d])/;
/** "apto 301", "casa 2": no dicen en qué barrio es. */
const UNIT_DETAIL = /\b(?:apto|apartamento|apt|casa|piso|local|torre|bloque|interior|int)\b\.?(?: ?\d+[a-z]?\b| [a-z]\b)/g;

/**
 * Pone la coma que faltó antes del barrio o del municipio:
 * "Carrera 14 #9-20 Centro" → "carrera 14 #9-20, centro". Solo si todo lo que
 * sigue al número es un barrio o un municipio conocido. `clear`: después del
 * número no quedó nada sin entender ("calle 10 9 39 frente al parque" no es claro).
 */
export function commaBeforePlace(index: AddressIndex, text: string): { address: string; clear: boolean } {
  const [head, ...after] = text.split(',');
  const plain = expandAbbreviations(normalizeAddress(head).replace(/[–—]/g, '-'));
  const number = plain.match(HOUSE_ADDRESS)?.[0];
  if (!number) {
    return { address: text, clear: false };
  }
  const tail = plain.slice(number.length).replace(UNIT_DETAIL, ' ');
  const { place, town } = splitTown(tail);
  if (place && !isBarrio(index, place, town || 'malambo')) {
    return { address: text, clear: false };
  }
  const rest = normalizeAddress(after.join(',')).replace(UNIT_DETAIL, ' ');
  const address = [number, place, town, rest].filter(Boolean).join(', ');
  // «Barrio Atlántico», «La Fe», «conjunto 4»: dice que hay un barrio, pero no se sabe cuál.
  const unknown = placeAfterComma(address).words.length === 0
    && (/\b(?:barrio|sector|urbanizacion|urb|conjunto|vereda)\b/.test(`${tail} ${rest}`) || rest.split(',').some((part) => splitTown(part).place));
  return { address, clear: !unknown };
}

/** Con estas palabras el nombre ya es un sitio al que se puede llegar, no un barrio. */
const BUILDING = /\b(?:conjunto|condominio|edificio|unidad|residencial|apartamentos|torres?|towers?|club|house|village|plaza|colegio)\b|^parques?\b/;

/**
 * ¿Solo dice el barrio o el municipio? "Malambo", "El Concorde, Malambo": falta
 * dónde queda la casa. Fuera de Malambo la lista mezcla barrios con colegios,
 * centros comerciales y conjuntos: allí solo cuentan los barrios.
 */
export function onlyNamesPlace(index: AddressIndex, text: string): boolean {
  const parts = text.split(',').map((part) => ({ ...splitTown(part), name: normalizeAddress(part) })).filter((part) => part.name);
  const town = parts.find((part) => part.town)?.town ?? 'malambo';
  const places = parts.filter((part) => part.place);
  if (town === 'malambo') {
    return parts.length > 0 && places.every(({ place }) => isBarrio(index, place, town));
  }
  return places.length === 0 || (places.length === 1 && !BUILDING.test(places[0].name)
    && (places[0].place === 'centro' || barriosOf(index).some((barrio) => barrio.isZone && barrio.key === places[0].place && barrio.town.includes(town))));
}

/** ¿Nombra un sitio de otro municipio, además del municipio? "Rebolo, Barranquilla" sí; "Barranquilla" no. */
export function namesPlaceOutside(text: string): boolean {
  const parts = text.split(',').map(splitTown);
  return parts.some(({ town }) => town !== '' && town !== 'malambo') && parts.some(({ place }) => place !== '');
}

/** ¿Es una vereda? Allí no hay calles ni manzanas: basta una referencia. */
export function namesVereda(index: AddressIndex, text: string): boolean {
  return /\bvereda\b/.test(normalizeAddress(text)) || text.split(',').some((part) => {
    const { place } = splitTown(part);
    // El Carmen también es un barrio.
    return place !== 'carmen' && barriosOf(index).some((barrio) => barrio.isVereda && barrio.key === place && barrio.town === 'malambo');
  });
}

/**
 * Justo antes de un nombre: es una referencia o un negocio, no el barrio ("al
 * lado de Riomar", "tienda La Chinita"). Parques, colegios o estaciones no
 * están: suelen llevar el nombre del barrio donde quedan.
 */
const REFERENCE_BEFORE = new RegExp(
  ' (?:(?:lado|frente|enfrente|diagonal|cerca|cercano|detras|atras|junto|contiguo|vuelta|cuadras?|metros|pasos|antes|despues|pasando)(?: (?:a|al|de|del|el|la|los|las))*'
  + '|(?:tienda|negocio|almacen|minimercado|supermercado|granero|fruteria|pescaderia|panaderia|carniceria|drogueria|farmacia|ferreteria|papeleria|peluqueria|barberia|restaurante|asadero|estadero|billares|bar|hotel|taller)(?: (?:el|la|los|las))?'
  + '|no) $',
);

/**
 * ¿Dice que queda en un barrio que solo hay en Barranquilla o Soledad?
 * "Calle 10 #5-20, Rebolo". En una referencia no cuenta; ante la duda, sí.
 */
export function namesOtherTownBarrio(text: string): boolean {
  return text.split(',').some((part) => {
    const plain = ` ${normalizeAddress(part.replace(/[^\p{L}\p{N}\p{M}]+/gu, ' '))} `;
    return OTHER_TOWN_BARRIOS.some((barrio) =>
      plain.split(` ${barrio} `).slice(0, -1).some((before) => !REFERENCE_BEFORE.test(` ${before} `)));
  });
}

/** ¿Es solo la vía, sin casa ni barrio? "Calle 10, Malambo": tiene tramos dentro y fuera de la zona gratis. */
export function onlyNamesStreet(text: string): boolean {
  return /^(?:calle|carrera|diagonal|transversal) \d{1,3} ?[a-z]? ?(?:bis)?$/.test(splitTown(streetName(text)).place)
    && !/\d/.test(normalizeAddress(text).replace(/^\D*\d+/, ''))
    && placeAfterComma(text).words.length === 0;
}

/** "barrio el concorde malambo" → { place: "concorde", town: "malambo" }. */
function splitTown(text: string): { place: string; town: string } {
  const plain = normalizeAddress(text.replace(/[^\p{L}\p{N}]+/gu, ' ')).replace(/(puerto colombia)?(?: atlantico| colombia)*$/, '$1');
  const town = TOWNS.find((name) => plain === name || plain.endsWith(` ${name}`)) ?? '';
  return { place: placeKey(plain.slice(0, plain.length - town.length)), town };
}

/** Nombre completo de un barrio de ese municipio; "Villa Rica" vale por "Villa Rica II". */
function isBarrio(index: AddressIndex, place: string, town: string): boolean {
  // El centro no viene con ese nombre en la lista.
  return place === 'centro' || barriosOf(index).some((barrio) =>
    barrio.town.includes(town)
    && (barrio.key === place || (barrio.key.startsWith(`${place} `) && /^ (?:etapa )?(?:\d+|[ivx]+)$/.test(barrio.key.slice(place.length)))));
}

interface Barrio {
  key: string;
  town: string;
  /** También da nombre a la zona de otras vías: es un barrio y no un sitio suelto. */
  isZone: boolean;
  isVereda: boolean;
}

const barriosCache = new WeakMap<AddressIndex, Barrio[]>();

function barriosOf(index: AddressIndex): Barrio[] {
  let barrios = barriosCache.get(index);
  if (!barrios) {
    const zones = new Set(index.map((entry) => `${entry.zone}|${entry.city}`));
    barrios = index
      .filter((entry) => entry.kind === 'place' && entry.zone === '')
      .map((entry) => ({
        key: placeKey(entry.title),
        town: normalizePlace(entry.city),
        isZone: zones.has(`${entry.title}|${entry.city}`) && !BUILDING.test(normalizeAddress(entry.title)),
        isVereda: /^vereda /i.test(entry.title),
      }));
    barriosCache.set(index, barrios);
  }
  return barrios;
}

/** Solo las palabras que nombran: "Barrio La Victoria" → "victoria". */
function placeKey(text: string): string {
  return normalizePlace(text)
    .split(/[^a-z0-9]+/)
    .filter((word) => word && !FILLER_WORDS.has(word) && !/^(el|la|los|las|de|del|y)$/.test(word))
    .join(' ');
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
      query = query.replace(pattern, word);
      break;
    }
  }
  return query.replace(/^(calle|carrera|diagonal|transversal|avenida)(\d)/i, '$1 $2');
}

/** "Cra 10 #12-34 apto 2" → "Cra 10". */
function streetPart(text: string): string {
  return text
    .split(/#|\bn(?:[uú]mero|[o°º])\.?\s*\d|,/i)[0]
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizePlace(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
}

/** "Calle  13 A" → "calle 13a", "Avenida Calle 30" → "calle 30": la misma vía se escribe de varias formas. */
function compact(text: string): string {
  return normalizePlace(text)
    .replace(/[.\s]+/g, ' ')
    .trim()
    .replace(/(\d) ([a-z])(?= |$)/g, '$1$2')
    .replace(/^avenida (?=(?:calle|carrera)\b)/, '');
}

/** "Cra 10 #12-34, El Carmen" → "12-34". */
function houseNumber(text: string): string {
  const match =
    text.match(/(?:#|\bn(?:[uú]mero|[o°º])\.?)\s*([0-9]+[a-z]?\s*(?:-\s*[0-9]+[a-z]?)?)/i) ??
    text.match(/\d\s*[a-z]?\s+([0-9]+[a-z]?\s*-\s*[0-9]+[a-z]?)/i) ?? // "calle 10 9-39"
    text.match(/^\D*\d+\s*[a-z]?\s+([0-9]+[a-z]?\s+[0-9]+[a-z]?)\b/i); // "calle 10 9 39"
  return match ? match[1].trim().replace(/^(\w+)\s+(\d)/, '$1-$2').replace(/\s+/g, '') : '';
}
