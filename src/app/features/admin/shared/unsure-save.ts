/**
 * Qué avisar cuando falla el guardado y la hoja ya se cerró. Si se perdió la
 * respuesta pudo guardarse: se mira la lista antes de decir que no.
 * null: lo nuevo sí quedó, y ya sale en la lista.
 */
export async function unsureSaveNotice(save: {
  name: string;
  isNew: boolean;
  /** Vuelve a leer la lista; false si no pudo. */
  reload: () => Promise<boolean>;
  /** ¿Sale en la lista? */
  listed: () => boolean;
}): Promise<string | null> {
  if (!(await save.reload())) {
    return `No sabemos si se guardó «${save.name}». Actualiza la lista antes de intentarlo otra vez.`;
  }
  if (!save.isNew) {
    return `No pudimos confirmar si se guardó el cambio de «${save.name}». Revisa si quedó.`;
  }
  return save.listed() ? null : `No se guardó «${save.name}». Revisa la conexión e inténtalo de nuevo.`;
}
