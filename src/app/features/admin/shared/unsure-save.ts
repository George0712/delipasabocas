/**
 * Avisa cuando falla el guardado y la hoja ya se cerró. Si se perdió la
 * respuesta pudo guardarse: se mira la lista antes de decir que no.
 */
export async function unsureSaveNotice(save: {
  name: string;
  /** Primer envío de algo nuevo: si sale en la lista, quedó entero. */
  isNew: boolean;
  /** Vuelve a leer la lista; false si no pudo. */
  reload: () => Promise<boolean>;
  /** ¿Sale en la lista? */
  listed: () => boolean;
  /** null: no hay nada que avisar. */
  show: (text: string | null) => void;
}): Promise<void> {
  const reloading = save.reload();
  // Sin señal, los reintentos de la lectura tardan unos 14 segundos.
  save.show(`Algo falló al guardar «${save.name}». Estamos mirando si quedó…`);
  if (!(await reloading)) {
    save.show(`No sabemos si se guardó «${save.name}». Actualiza la lista antes de intentarlo otra vez.`);
  } else if (!save.isNew) {
    save.show(`No pudimos confirmar si se guardó el cambio de «${save.name}». Revisa si quedó.`);
  } else {
    // Lo nuevo que sí quedó ya sale en la lista.
    save.show(save.listed() ? null : `No se guardó «${save.name}». Revisa la conexión e inténtalo de nuevo.`);
  }
}
