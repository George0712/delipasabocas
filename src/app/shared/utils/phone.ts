/** Celular colombiano sin indicativo («300 123 4567», «+57 300…»), o `null` si no lo es. */
export function colombianMobile(raw: string): string | null {
  const digits = raw.replace(/\D/g, '').replace(/^(?:00)?57(?=\d{10}$)/, '');
  return /^3\d{9}$/.test(digits) ? digits : null;
}
