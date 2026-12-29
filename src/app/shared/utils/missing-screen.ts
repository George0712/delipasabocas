/** ¿Falló la descarga de una pantalla? Cada navegador lo dice a su manera. */
export function isMissingScreen(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /dynamically imported module|importing a module script failed|javascript mime type/i.test(message);
}
