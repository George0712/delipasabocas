/** Celular colombiano sin indicativo («300 123 4567», «+57 300…»), o `null` si no lo es. */
export function colombianMobile(raw: string): string | null {
  const digits = raw.replace(/\D/g, '').replace(/^(?:00)?57(?=\d{10}$)/, '');
  return /^3\d{9}$/.test(digits) ? digits : null;
}

/** Como lo piden los enlaces de WhatsApp, con el 57; si no es un celular colombiano, sus cifras tal cual. */
export function whatsappDigits(raw: string): string {
  const mobile = colombianMobile(raw);
  return mobile ? `57${mobile}` : raw.replace(/\D/g, '');
}
