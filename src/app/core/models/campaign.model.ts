import { addDaysIso, businessTodayIso as todayIso, firstOpenDeliveryIso, MIN_LEAD_DAYS } from '../../shared/utils/delivery-dates';
import { formatShortDate } from '../../shared/utils/format';

// «Hoy» es el de Colombia, como en el servidor, sin importar el teléfono.
export { addDaysIso, todayIso };

/**
 * Campañas para fechas especiales (Día de la Madre, Navidad, Amor y
 * Amistad...). Mientras están vigentes muestran un banner y una sección
 * especial con sus combos en el catálogo. Unos días antes de empezar se
 * anuncian como «Próximamente» (sus combos se ven, pero no se venden).
 *
 * Solo puede haber una campaña activa a la vez: dos activas no pueden
 * cruzar sus fechas (la base de datos lo impide).
 */
/**
 * Tema de la campaña. Las ocasiones (Navidad, Amor y Amistad...) traen su
 * propia personalidad: paleta, ilustración y partículas, y mientras la
 * campaña está vigente toda la tienda se viste con ella. Los colores
 * sueltos (rosa, dorado...) son los temas anteriores y se siguen
 * aceptando para campañas ya creadas.
 */
export type CampaignOccasion = 'navidad' | 'amor' | 'madre' | 'padre' | 'halloween' | 'fin-de-ano';
export type CampaignColor = 'rose' | 'gold' | 'emerald' | 'violet' | 'ocean' | 'wine';
export type CampaignTheme = CampaignOccasion | CampaignColor;

/** Ilustración de línea que acompaña a la campaña (en vez del emoji). */
export type CampaignOrnament = 'pino' | 'corazones' | 'flor' | 'corbata' | 'luna' | 'destellos';

/** Lo que cae o flota, muy sutil, sobre la portada de la campaña. */
export type CampaignParticleKind = 'nieve' | 'corazones' | 'petalos' | 'estrellas' | 'chispas';

/** Colores de la tienda mientras la campaña está vigente. */
export interface CampaignPalette {
  primary: string;
  primaryHover: string;
  primarySoft: string;
  primaryInk: string;
  accent: string;
  accentSoft: string;
  bg: string;
  bgSubtle: string;
  border: string;
}

export interface CampaignThemeMeta {
  id: CampaignTheme;
  label: string;
  /** Es una ocasión con personalidad propia (no solo un color). */
  occasion: boolean;
  /** Resumen del estilo para el panel: "Pino, oro y nieve". */
  mood: string;
  /** Degradado del banner y de las tarjetas del panel. */
  gradient: string;
  /** Color de acento para insignias y bordes sobre crema. */
  accent: string;
  /** Fondo profundo de la portada y de la banda. */
  deep: string;
  deep2: string;
  /** "Oro" de la ocasión: titulares en cursiva, botones y filetes sobre el fondo profundo. */
  foil: string;
  /** Segundo acento para detalles de la ilustración. */
  berry: string;
  /**
   * Cinta y moño de regalo sobre las fotos de los combos: un color que
   * resalte sobre la comida (clara u oscura) y el borde que lo recorta.
   */
  ribbon: { fill: string; line: string };
  ornament: CampaignOrnament;
  particles: CampaignParticleKind | null;
  palette: CampaignPalette;
}

const BRAND_PALETTE: CampaignPalette = {
  primary: '#7a1d2b',
  primaryHover: '#64172a',
  primarySoft: '#9a2d3b',
  primaryInk: '#4a0f19',
  accent: '#e07a2f',
  accentSoft: '#fbe6d3',
  bg: '#f6f0e7',
  bgSubtle: '#eee5d8',
  border: '#e6dccd',
};

const deepGradient = (from: string, to: string) => `linear-gradient(150deg, ${from} 0%, ${to} 100%)`;

export const CAMPAIGN_THEMES: CampaignThemeMeta[] = [
  {
    id: 'navidad',
    label: 'Navidad',
    occasion: true,
    mood: 'Pino, oro y nieve',
    gradient: deepGradient('#1d4a37', '#0b241a'),
    accent: '#1f5c43',
    deep: '#0f2e22',
    deep2: '#1f5a42',
    foil: '#e3bc6a',
    berry: '#d2414f',
    ribbon: { fill: '#d2414f', line: '#e3bc6a' },
    ornament: 'pino',
    particles: 'nieve',
    palette: {
      primary: '#a51f33',
      primaryHover: '#8a1a2b',
      primarySoft: '#c0384a',
      primaryInk: '#4d0d18',
      accent: '#b8862f',
      accentSoft: '#f4e6c8',
      bg: '#f4efe5',
      bgSubtle: '#e9e2d3',
      border: '#e0d6c3',
    },
  },
  {
    id: 'amor',
    label: 'Amor y Amistad',
    occasion: true,
    mood: 'Vino, rosa y oro rosa',
    gradient: deepGradient('#7a1d3c', '#3d0a1d'),
    accent: '#a3264d',
    deep: '#4a0f24',
    deep2: '#83224a',
    foil: '#f4bfb6',
    berry: '#ff8fa8',
    ribbon: { fill: '#c8264f', line: '#f4bfb6' },
    ornament: 'corazones',
    particles: 'corazones',
    palette: {
      primary: '#a3264d',
      primaryHover: '#86203f',
      primarySoft: '#c23d66',
      primaryInk: '#4a0f24',
      accent: '#d7707f',
      accentSoft: '#fbe3e4',
      bg: '#f8f0ee',
      bgSubtle: '#efe3e1',
      border: '#e8d6d3',
    },
  },
  {
    id: 'madre',
    label: 'Día de la Madre',
    occasion: true,
    mood: 'Ciruela, flores y champaña',
    gradient: deepGradient('#66335f', '#2e1229'),
    accent: '#7d3a70',
    deep: '#3d1d3a',
    deep2: '#6e3866',
    foil: '#efcb94',
    berry: '#f0a3b8',
    ribbon: { fill: '#b04a78', line: '#efcb94' },
    ornament: 'flor',
    particles: 'petalos',
    palette: {
      primary: '#7d3a70',
      primaryHover: '#672f5c',
      primarySoft: '#9a5189',
      primaryInk: '#3d1d3a',
      accent: '#c98a3c',
      accentSoft: '#f7e6d0',
      bg: '#f7f0f0',
      bgSubtle: '#ede2e3',
      border: '#e4d5d6',
    },
  },
  {
    id: 'padre',
    label: 'Día del Padre',
    occasion: true,
    mood: 'Tinta, cobre y cuero',
    gradient: deepGradient('#27466b', '#0d1a2b'),
    accent: '#24507c',
    deep: '#16283f',
    deep2: '#2c4f78',
    foil: '#dda577',
    berry: '#8fb7e0',
    ribbon: { fill: '#24507c', line: '#dda577' },
    ornament: 'corbata',
    particles: 'estrellas',
    palette: {
      primary: '#1f4e79',
      primaryHover: '#193f63',
      primarySoft: '#2f6596',
      primaryInk: '#10243b',
      accent: '#b8743f',
      accentSoft: '#f3e3d4',
      bg: '#f2f0eb',
      bgSubtle: '#e6e3dc',
      border: '#dcd7ce',
    },
  },
  {
    id: 'halloween',
    label: 'Halloween',
    occasion: true,
    mood: 'Noche, luna y calabaza',
    gradient: deepGradient('#2f2456', '#0e0a1c'),
    accent: '#c2560c',
    deep: '#17122b',
    deep2: '#352a62',
    foil: '#f59b45',
    berry: '#b9a6ff',
    ribbon: { fill: '#e2690f', line: '#17122b' },
    ornament: 'luna',
    particles: 'estrellas',
    palette: {
      primary: '#c2560c',
      primaryHover: '#a1470a',
      primarySoft: '#dc6c1d',
      primaryInk: '#3a1a05',
      accent: '#6d4fc7',
      accentSoft: '#ebe4fb',
      bg: '#f5efe6',
      bgSubtle: '#ebe3d6',
      border: '#e0d5c4',
    },
  },
  {
    id: 'fin-de-ano',
    label: 'Fin de año',
    occasion: true,
    mood: 'Medianoche y champaña',
    gradient: deepGradient('#24365a', '#080f1d'),
    accent: '#2a4170',
    deep: '#0f1a2e',
    deep2: '#2a3f68',
    foil: '#ead08a',
    berry: '#f3e7c4',
    // Cinta medianoche con filete de champaña: el crema se perdía sobre la comida dorada.
    ribbon: { fill: '#243c70', line: '#f0d48a' },
    ornament: 'destellos',
    particles: 'chispas',
    palette: {
      primary: '#1c2f52',
      primaryHover: '#152440',
      primarySoft: '#2c4677',
      primaryInk: '#0b1424',
      accent: '#b8913a',
      accentSoft: '#f4ead0',
      bg: '#f3f1ec',
      bgSubtle: '#e8e5dd',
      border: '#ddd8cd',
    },
  },
  ...(
    [
      ['rose', 'Rosa', '#e11d74', '#9d174d', '#be185d'],
      ['gold', 'Dorado', '#f59e0b', '#b45309', '#b45309'],
      ['emerald', 'Verde', '#10b981', '#065f46', '#047857'],
      ['violet', 'Violeta', '#8b5cf6', '#5b21b6', '#6d28d9'],
      ['ocean', 'Azul', '#0ea5e9', '#1e40af', '#1d4ed8'],
      ['wine', 'Vino (marca)', '#9a2d3b', '#420e17', '#7a1d2b'],
    ] as const
  ).map(
    ([id, label, from, to, primary]): CampaignThemeMeta => ({
      id,
      label,
      occasion: false,
      mood: 'Solo color',
      gradient: `linear-gradient(135deg, ${from} 0%, ${to} 100%)`,
      accent: primary,
      deep: to,
      deep2: from,
      foil: '#fff1dc',
      berry: '#ffffff',
      ribbon: { fill: primary, line: '#fff1dc' },
      ornament: 'destellos',
      particles: null,
      palette: { ...BRAND_PALETTE, primary, primaryHover: to, primarySoft: from },
    }),
  ),
];

export const CAMPAIGN_OCCASIONS = CAMPAIGN_THEMES.filter((t) => t.occasion);
export const CAMPAIGN_COLORS = CAMPAIGN_THEMES.filter((t) => !t.occasion);

export function campaignTheme(id: CampaignTheme): CampaignThemeMeta {
  return CAMPAIGN_THEMES.find((t) => t.id === id) ?? CAMPAIGN_THEMES.find((t) => t.id === 'wine')!;
}

/** Variables de la portada, la banda y la previa (siempre con la esencia de la campaña). */
export function campaignSkinVars(theme: CampaignThemeMeta): Record<string, string> {
  return {
    '--skin-deep': theme.deep,
    '--skin-deep-2': theme.deep2,
    '--skin-foil': theme.foil,
    '--skin-berry': theme.berry,
    '--skin-ribbon': theme.ribbon.fill,
    '--skin-ribbon-line': theme.ribbon.line,
  };
}

/** Variables con las que toda la tienda adopta la campaña mientras está vigente. */
export function campaignPageVars(theme: CampaignThemeMeta): Record<string, string> {
  const p = theme.palette;
  return {
    ...campaignSkinVars(theme),
    '--app-primary': p.primary,
    '--app-primary-hover': p.primaryHover,
    '--app-primary-soft': p.primarySoft,
    '--app-primary-ink': p.primaryInk,
    '--app-accent': p.accent,
    '--app-accent-soft': p.accentSoft,
    '--app-bg': p.bg,
    '--app-bg-subtle': p.bgSubtle,
    '--app-border': p.border,
    '--app-header': `color-mix(in srgb, ${p.bg} 86%, transparent)`,
    '--app-footer': `color-mix(in srgb, ${p.bg} 94%, transparent)`,
    '--app-ring': `color-mix(in srgb, ${p.primary} 16%, transparent)`,
    '--app-cart-bg': `radial-gradient(80% 140% at 0% 0%, color-mix(in srgb, ${theme.deep2} 85%, transparent), transparent 60%), linear-gradient(150deg, ${theme.deep2} 0%, ${theme.deep} 100%)`,
    '--app-cart-accent': theme.foil,
    // Tarjeta del estado en el rastreo: el fondo profundo de la ocasión.
    '--app-kpi-accent': `linear-gradient(140deg, ${theme.deep2} 0%, ${theme.deep} 75%)`,
  };
}

/** "Tu mesa navideña, lista" → ["Tu mesa navideña,", "lista"] (la última palabra va en cursiva). */
export function splitHeadline(text: string): [string, string] {
  const trimmed = text.trim();
  const cut = trimmed.lastIndexOf(' ');
  return cut > 0 ? [trimmed.slice(0, cut), trimmed.slice(cut + 1)] : ['', trimmed];
}

/** Momento exacto en que empieza en Colombia el día YYYY-MM-DD. */
export function startOfDayIso(iso: string): Date {
  return new Date(`${iso}T00:00:00-05:00`);
}

export interface Countdown {
  days: number;
  hours: number;
  minutes: number;
}

/** Tiempo que falta hasta `target` (nunca negativo). */
export function countdownTo(target: Date, now = new Date()): Countdown {
  const ms = Math.max(0, target.getTime() - now.getTime());
  const totalMinutes = Math.floor(ms / 60_000);
  return {
    days: Math.floor(totalMinutes / 1440),
    hours: Math.floor((totalMinutes % 1440) / 60),
    minutes: totalMinutes % 60,
  };
}

export interface Campaign {
  id: string;
  name: string;
  /** Titular del banner: "Consiente a mamá". */
  headline: string;
  /** Texto de apoyo que anima a comprar. */
  message: string | null;
  emoji: string;
  theme: CampaignTheme;
  /** Fechas YYYY-MM-DD (inclusive). */
  startsOn: string;
  endsOn: string;
  active: boolean;
  /** Días antes de empezar en que se anuncia como «Próximamente» (0 = sin aviso). */
  teaserDays: number;
  createdAt?: string;
}

export const DEFAULT_TEASER_DAYS = 7;
export const MAX_TEASER_DAYS = 30;

export interface CampaignRow {
  id: string;
  name: string;
  headline: string;
  message: string | null;
  emoji: string | null;
  theme: string | null;
  starts_on: string;
  ends_on: string;
  active: boolean;
  teaser_days?: number | null;
  created_at?: string;
}

export function mapCampaignRow(row: CampaignRow): Campaign {
  const theme = CAMPAIGN_THEMES.some((t) => t.id === row.theme)
    ? (row.theme as CampaignTheme)
    : 'wine';
  return {
    id: row.id,
    name: row.name,
    headline: row.headline,
    message: row.message,
    emoji: row.emoji || '🎁',
    theme,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    active: row.active,
    teaserDays: clampTeaserDays(row.teaser_days ?? DEFAULT_TEASER_DAYS),
    createdAt: row.created_at,
  };
}

export function clampTeaserDays(days: number): number {
  const value = Math.round(Number(days));
  if (!Number.isFinite(value)) {
    return DEFAULT_TEASER_DAYS;
  }
  return Math.min(MAX_TEASER_DAYS, Math.max(0, value));
}

/** Días entre dos fechas YYYY-MM-DD (b − a). */
export function daysBetween(a: string, b: string): number {
  const from = new Date(`${a}T00:00:00`);
  const to = new Date(`${b}T00:00:00`);
  return Math.round((to.getTime() - from.getTime()) / 86_400_000);
}

/** Primer día en que la tienda muestra el aviso, o null si no se anuncia. */
export function teaserStartsOn(campaign: Campaign): string | null {
  return campaign.teaserDays > 0 ? addDaysIso(campaign.startsOn, -campaign.teaserDays) : null;
}

/** ¿La tienda la está anunciando hoy como «Próximamente»? */
export function isAnnounced(campaign: Campaign, today = todayIso()): boolean {
  const from = teaserStartsOn(campaign);
  return campaign.active && from !== null && today >= from && today < campaign.startsOn;
}

/** Días que faltan para que empiece (0 = empieza hoy). */
export function daysUntilStart(campaign: Campaign, today = todayIso()): number {
  return Math.max(0, daysBetween(today, campaign.startsOn));
}

/** Las fechas de las dos campañas comparten al menos un día. */
export function campaignsOverlap(
  a: Pick<Campaign, 'startsOn' | 'endsOn'>,
  b: Pick<Campaign, 'startsOn' | 'endsOn'>,
): boolean {
  return a.startsOn <= b.endsOn && b.startsOn <= a.endsOn;
}

/**
 * Otra campaña activa cuyas fechas se cruzan con estas (solo puede haber
 * una activa a la vez). Null si no hay cruce o si esta queda pausada.
 */
export function findActiveOverlap(
  candidate: Pick<Campaign, 'startsOn' | 'endsOn' | 'active'> & { id?: string | null },
  campaigns: Campaign[],
): Campaign | null {
  if (!candidate.active) {
    return null;
  }
  return (
    campaigns.find((c) => c.active && c.id !== candidate.id && campaignsOverlap(c, candidate)) ??
    null
  );
}

export type CampaignStatus = 'live' | 'announced' | 'scheduled' | 'ended' | 'paused';

export function campaignStatus(campaign: Campaign, today = todayIso()): CampaignStatus {
  if (!campaign.active) {
    return 'paused';
  }
  if (isAnnounced(campaign, today)) {
    return 'announced';
  }
  if (today < campaign.startsOn) {
    return 'scheduled';
  }
  if (today > campaign.endsOn) {
    return 'ended';
  }
  return 'live';
}

export const CAMPAIGN_STATUS_LABELS: Record<CampaignStatus, string> = {
  live: 'Vigente',
  announced: 'Anunciada',
  scheduled: 'Programada',
  ended: 'Finalizada',
  paused: 'Pausada',
};

export interface CampaignOrders {
  /** Hoy todavía se puede pedir para recibir dentro de la campaña. */
  open: boolean;
  /** Último día para pedirlo (YYYY-MM-DD). */
  lastOrderDay: string;
  /** «Pide hasta el 30 y recibe el 31» · «Pide hoy y recibe mañana» · «Entregas desde mañana». */
  label: string;
}

/**
 * Hasta cuándo un pedido alcanza a llegar dentro de la campaña. No es su
 * último día: ese día ya solo se entrega después, y anunciarlo como el
 * último para pedir vendería una fiesta a la que el pedido no llega.
 * `closed`: días en que el negocio no entrega; `leadDays`: con cuántos de
 * anticipación hay que pedir.
 */
export function campaignOrders(
  campaign: Pick<Campaign, 'endsOn'>,
  closed: readonly string[],
  now = new Date(),
  leadDays = MIN_LEAD_DAYS,
): CampaignOrders {
  const today = todayIso(now);
  const arrives = (orderDay: string) => firstOpenDeliveryIso(closed, startOfDayIso(orderDay), leadDays);
  let lastOrderDay = campaign.endsOn;
  while (lastOrderDay >= today && arrives(lastOrderDay) > campaign.endsOn) {
    lastOrderDay = addDaysIso(lastOrderDay, -1);
  }
  const open = lastOrderDay >= today;
  const arrival = open ? arrives(lastOrderDay) : firstOpenDeliveryIso(closed, now, leadDays);
  const when = arrival === addDaysIso(today, 1) ? 'mañana' : `el ${formatShortDate(arrival)}`;
  if (!open) {
    return { open, lastOrderDay, label: `Entregas desde ${when}` };
  }
  if (lastOrderDay === today) {
    return { open, lastOrderDay, label: `Pide hoy y recibe ${when}` };
  }
  // El mes solo hace falta si alguno de los dos días no es de este.
  const sameMonth = [lastOrderDay, arrival].every((iso) => iso.slice(0, 7) === today.slice(0, 7));
  const day = (iso: string) => (sameMonth ? String(Number(iso.slice(8))) : formatShortDate(iso));
  return { open, lastOrderDay, label: `Pide hasta el ${day(lastOrderDay)} y recibe el ${day(arrival)}` };
}
