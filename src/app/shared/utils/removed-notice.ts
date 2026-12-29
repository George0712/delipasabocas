const list = new Intl.ListFormat('es', { type: 'conjunction' });

/** Aviso de lo que se quitó del pedido porque dejó de venderse. `''` es un producto sin nombre conocido. */
export function removedNotice(names: string[]): string {
  if (names.length === 0) {
    return '';
  }
  const known = names.filter(Boolean);
  const unknown = names.length - known.length;
  if (unknown > 0) {
    known.push(unknown > 1 ? `${unknown} productos` : known.length ? 'otro producto' : 'Un producto');
  }
  return names.length === 1
    ? `${known[0]} ya no está disponible y lo quitamos.`
    : `${list.format(known)} ya no están disponibles y los quitamos.`;
}
