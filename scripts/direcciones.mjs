/**
 * Arma public/direcciones.json: las vías, barrios y sitios de Malambo y sus
 * vecinos que se sugieren al escribir la dirección de entrega.
 *
 *   npm run direcciones              descarga los datos de OpenStreetMap (Overpass)
 *   npm run direcciones -- datos.json   usa una respuesta de Overpass ya guardada
 *
 * Con OVERPASS_URL se elige otro servidor de Overpass. Solo hace falta
 * repetirlo de vez en cuando, para traer calles nuevas.
 * Datos © colaboradores de OpenStreetMap, licencia ODbL.
 */
import { readFileSync, writeFileSync } from 'node:fs';

/** Sur, oeste, norte, este: de Palmar de Varela a Barranquilla. */
const BBOX = '10.70,-75.03,11.10,-74.70';
const OUT = new URL('../public/direcciones.json', import.meta.url);
const TOWNS = [
  'Malambo', 'Soledad', 'Barranquilla', 'Galapa', 'Puerto Colombia',
  'Sabanagrande', 'Santo Tomás', 'Palmar de Varela', 'Baranoa', 'Tubará', 'Polonuevo',
];
/** Una vía sin barrio dibujado toma el del centro más cercano, hasta aquí. */
const NEAR_KM = 0.6;
const RURAL_KM = 1.5;

const QUERY = `[out:json][timeout:170];
rel["boundary"="administrative"]["admin_level"="6"](${BBOX}); out geom;
way["highway"~"^(residential|tertiary|secondary|primary|trunk|unclassified|living_street|service|pedestrian|road|footway|track)$"]["name"](${BBOX}); out tags center;
nwr["place"~"^(neighbourhood|suburb|quarter|village|hamlet)$"]["name"](${BBOX}); out geom;
wr["landuse"="residential"]["name"](${BBOX}); out geom;
nwr["amenity"~"^(hospital|clinic|school|college|university)$"]["name"](${BBOX}); out tags center;
nwr["shop"~"^(mall|supermarket)$"]["name"](${BBOX}); out tags center;
nwr["leisure"~"^(park|stadium|sports_centre)$"]["name"](${BBOX}); out tags center;
nwr["building"~"^(apartments|residential)$"]["name"](${BBOX}); out tags center;`;

async function load() {
  const file = process.argv[2];
  if (file) {
    return JSON.parse(readFileSync(file, 'utf8')).elements;
  }
  const response = await fetch(process.env.OVERPASS_URL ?? 'https://overpass-api.de/api/interpreter', {
    method: 'POST',
    headers: { 'User-Agent': 'direcciones-script/1.0' },
    body: new URLSearchParams({ data: QUERY }),
  });
  if (!response.ok) {
    throw new Error(`Overpass respondió ${response.status}. Prueba más tarde o con otro OVERPASS_URL.`);
  }
  return (await response.json()).elements;
}

const plain = (text) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
/** "Calle 13 A" y "Calle 13A" son la misma vía. */
const tidy = (name) => name.replace(/\s+/g, ' ').replace(/(\d) ([A-Za-z])(?= |$)/g, (_, n, l) => n + l.toUpperCase()).trim();

function km(a, b) {
  const dy = (a.lat - b.lat) * 111.32;
  const dx = (a.lon - b.lon) * 111.32 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(dx, dy);
}

/** Tramos del contorno. El conteo de cruces no necesita que vengan en orden. */
function edges(element) {
  const lines = element.type === 'way' ? [element.geometry] : (element.members ?? []).filter((m) => m.type === 'way' && m.role !== 'label').map((m) => m.geometry);
  const out = [];
  for (const line of lines) {
    const points = (line ?? []).filter(Boolean);
    for (let i = 1; i < points.length; i++) {
      out.push([points[i - 1], points[i]]);
    }
  }
  return out;
}

function area(element) {
  const list = edges(element);
  if (list.length < 3) {
    return null;
  }
  const lats = list.flatMap(([a, b]) => [a.lat, b.lat]);
  const lons = list.flatMap(([a, b]) => [a.lon, b.lon]);
  const box = [Math.min(...lats), Math.min(...lons), Math.max(...lats), Math.max(...lons)];
  return {
    size: (box[2] - box[0]) * (box[3] - box[1]),
    center: { lat: (box[0] + box[2]) / 2, lon: (box[1] + box[3]) / 2 },
    has(p) {
      if (p.lat < box[0] || p.lat > box[2] || p.lon < box[1] || p.lon > box[3]) {
        return false;
      }
      let inside = false;
      for (const [a, b] of list) {
        if (a.lat > p.lat !== b.lat > p.lat && p.lon < ((b.lon - a.lon) * (p.lat - a.lat)) / (b.lat - a.lat) + a.lon) {
          inside = !inside;
        }
      }
      return inside;
    },
  };
}

const elements = await load();
const pointOf = (e) => e.center ?? (e.type === 'node' ? { lat: e.lat, lon: e.lon } : null);

const towns = [];
for (const e of elements) {
  if (e.tags?.boundary === 'administrative') {
    const index = TOWNS.findIndex((t) => plain(e.tags.name ?? '').includes(plain(t)));
    if (index >= 0) {
      towns.push({ index, area: area(e) });
    }
  }
}
const missing = TOWNS.filter((_, i) => !towns.some((t) => t.index === i));
if (missing.length > 0) {
  console.warn(`Sin límite en el mapa: ${missing.join(', ')}`);
}
const townAt = (p) => towns.find((t) => t.area?.has(p))?.index ?? -1;

const places = [];
for (const e of elements) {
  const t = e.tags ?? {};
  if (t.boundary === 'administrative' || t.highway || !(t.place || t.landuse === 'residential')) {
    continue;
  }
  const shape = e.type === 'node' ? null : area(e);
  const center = pointOf(e) ?? shape?.center;
  const town = center ? townAt(center) : -1;
  // "Malambo, Malambo": la cabecera no es un barrio.
  if (town < 0 || plain(t.name) === plain(TOWNS[town])) {
    continue;
  }
  places.push({ name: tidy(t.name), town, center, shape, kind: t.place ?? 'landuse' });
}
const byArea = places.filter((p) => p.shape).sort((a, b) => a.shape.size - b.shape.size);

function placeAt(point, town) {
  const inside = byArea.find((p) => p.town === town && p.shape.has(point));
  if (inside) {
    return inside.name;
  }
  let best = null;
  let bestKm = Infinity;
  for (const p of places) {
    const d = p.town === town ? km(p.center, point) : Infinity;
    if (d < bestKm && d <= (/village|hamlet/.test(p.kind) ? RURAL_KM : NEAR_KM)) {
      best = p.name;
      bestKm = d;
    }
  }
  return best ?? '';
}

const zones = [];
const zoneIndex = new Map();
function zone(name, town) {
  const key = `${name}|${town}`;
  if (!zoneIndex.has(key)) {
    zoneIndex.set(key, zones.length);
    zones.push([name, town]);
  }
  return zoneIndex.get(key);
}
/** Grados con cuatro decimales (unos 11 metros) contados desde 10, -76. */
const pack = (p) => [Math.round((p.lat - 10) * 1e4), Math.round((p.lon + 76) * 1e4)];

const streets = new Map();
const sites = new Map();
function addSite(name, town, zoneName, center) {
  const key = `${plain(name)}|${town}`;
  if (!sites.has(key)) {
    sites.set(key, [name, zone(zoneName === name ? '' : zoneName, town), ...pack(center)]);
  }
}
for (const p of places) {
  addSite(p.name, p.town, '', p.center);
}
for (const e of elements) {
  const t = e.tags ?? {};
  const center = pointOf(e);
  if (!t.name || !center || t.place || t.landuse || t.boundary) {
    continue;
  }
  const town = townAt(center);
  if (town < 0) {
    continue;
  }
  const name = tidy(t.name);
  const place = placeAt(center, town);
  if (!t.highway) {
    addSite(name, town, place, center);
    continue;
  }
  const zones_ = streets.get(name) ?? streets.set(name, new Map()).get(name);
  const id = zone(place, town);
  zones_.set(id, [...(zones_.get(id) ?? []), center]);
}

/** El tramo más central de la vía dentro del barrio: siempre es un punto de la vía. */
function middle(points) {
  const mean = {
    lat: points.reduce((sum, p) => sum + p.lat, 0) / points.length,
    lon: points.reduce((sum, p) => sum + p.lon, 0) / points.length,
  };
  return points.reduce((best, p) => (km(p, mean) < km(best, mean) ? p : best));
}

const order = (a, b) => a[0].localeCompare(b[0], 'es', { numeric: true });
const data = {
  fuente: '© colaboradores de OpenStreetMap (ODbL)',
  fecha: new Date().toISOString().slice(0, 10),
  municipios: TOWNS,
  zonas: zones,
  vias: [...streets].map(([name, list]) => [name, [...list].flatMap(([id, points]) => [id, ...pack(middle(points))])]).sort(order),
  sitios: [...sites.values()].sort(order),
};
writeFileSync(OUT, `${JSON.stringify(data)}\n`);
const count = data.vias.reduce((sum, [, list]) => sum + list.length / 3, 0);
console.log(`${data.vias.length} vías en ${count} barrios o tramos, ${data.sitios.length} barrios y sitios, ${zones.length} zonas`);
