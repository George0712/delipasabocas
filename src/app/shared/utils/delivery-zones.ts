import { DeliveryZone } from '../../core/models/shipping.model';

/** Topes del servidor (shipping_zones_valid). */
export const MAX_ZONES = 60;
export const MAX_ZONE_COST = 100_000;

/**
 * Qué puede ir justo antes y justo después del nombre. La base usa los mismos
 * textos en shipping_names_zone: una prueba revisa que no se separen.
 */
export const ZONE_BEFORE = ' (?:[^ ]*[0-9][^ ]*|[b-df-np-xz]|barrio|barr|sector|urbanizacion|urb|conjunto|vereda|municipio) $';
export const ZONE_AFTER =
  '^ (?:[^ ]*[0-9][^ ]*|[a-z]|casa|cs|apto|apartamento|torre|bloque|manzana|mz|lote|local|piso|etapa|sector|segunda|primera|frente|cerca|diagonal|detras|junto|por|en|con|entre|esquina|atlantico|colombia) ';
const before = new RegExp(ZONE_BEFORE);
const after = new RegExp(ZONE_AFTER);

/** Cómo se compara un nombre: sin tildes, signos ni artículos. «El Carmen» → «carmen». */
export function zoneKey(text: string): string {
  const plain = text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ');
  return ` ${plain} `.replace(/( (el|la|los|las|de|del))+(?= )/g, '').trim();
}

export function sameZone(a: DeliveryZone, b: DeliveryZone): boolean {
  return zoneKey(a.name) === zoneKey(b.name) && zoneKey(a.town) === zoneKey(b.town);
}

/**
 * ¿La dirección dice que queda ahí? El nombre va al comienzo, tras la coma o
 * tras el número de la casa: «Villa del Carmen» y «tienda El Carmen» no son
 * El Carmen.
 */
function namesZone(address: string, zone: DeliveryZone): boolean {
  const town = zoneKey(zone.town);
  return address.split(',').some((part) => {
    const bits = ` ${zoneKey(part)} `.split(` ${zoneKey(zone.name)} `);
    return bits.slice(0, -1).some((bit, i) => {
      const head = `${bit} `;
      const tail = ` ${bits[i + 1]}`;
      return (
        (!head.trim() || before.test(head)) &&
        (!tail.trim() || after.test(tail) || (town !== '' && tail.startsWith(` ${town} `)))
      );
    });
  });
}

/** Con varias, la de nombre más largo («Villa Rica II» antes que «Villa Rica»). */
function mostPrecise(zones: DeliveryZone[]): DeliveryZone | null {
  return [...zones].sort((a, b) => zoneKey(b.name).length - zoneKey(a.name).length || b.cost - a.cost)[0] ?? null;
}

/** Municipio que solo está en las zonas del negocio, si la dirección lo nombra. */
export function ownTown(zones: readonly DeliveryZone[], address: string): DeliveryZone | null {
  return mostPrecise(zones.filter((zone) => !zone.town && namesZone(address, zone)));
}

/** La zona que cobra esa dirección: su barrio o, si no, su municipio. Sin municipio escrito es Malambo. */
export function zoneFor(zones: readonly DeliveryZone[], address: string, town: string): DeliveryZone | null {
  const here = zoneKey(town) || 'malambo';
  return (
    mostPrecise(zones.filter((zone) => zone.town && zoneKey(zone.town) === here && namesZone(address, zone))) ??
    mostPrecise(zones.filter((zone) => !zone.town && zoneKey(zone.name) === here))
  );
}

/** «El Concorde» o «Rebolo, Barranquilla». */
export function zoneName(zone: DeliveryZone): string {
  return zone.town && zone.town !== 'Malambo' ? `${zone.name}, ${zone.town}` : zone.name;
}

export function zoneLabel(zone: DeliveryZone): string {
  return `${zone.cost > 0 ? 'Domicilio a' : 'Gratis en'} ${zoneName(zone)}`;
}

export function sortZones(zones: readonly DeliveryZone[]): DeliveryZone[] {
  return [...zones].sort((a, b) => zoneName(a).localeCompare(zoneName(b), 'es'));
}

/**
 * Zonas al guardar: a las que hay ahora se les aplica solo lo que esta persona
 * agregó, cambió y quitó, para no deshacer lo que se hizo desde otro celular.
 */
export function mergeZones(saved: readonly DeliveryZone[], seen: readonly DeliveryZone[], mine: readonly DeliveryZone[]): DeliveryZone[] {
  const find = (list: readonly DeliveryZone[], zone: DeliveryZone) => list.find((other) => sameZone(other, zone));
  const touched = mine.filter((zone) => {
    const old = find(seen, zone);
    return !old || old.cost !== zone.cost || old.name !== zone.name;
  });
  const kept = saved.filter((zone) => !find(touched, zone) && (!find(seen, zone) || find(mine, zone)));
  return sortZones([...kept, ...touched]);
}
