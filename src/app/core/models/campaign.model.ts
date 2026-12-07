/**
 * Campañas para fechas especiales (Día de la Madre, Navidad, Amor y
 * Amistad...). Mientras están vigentes muestran un banner y una sección
 * especial con sus combos en el catálogo. Unos días antes de empezar se
 * anuncian como «Próximamente» (sus combos se ven, pero no se venden).
 *
 * Solo puede haber una campaña activa a la vez: dos activas no pueden
 * cruzar sus fechas (la base de datos lo impide).
 */
export type CampaignTheme = 'rose' | 'gold' | 'emerald' | 'violet' | 'ocean' | 'wine';

export interface CampaignThemeMeta {
  id: CampaignTheme;
  label: string;
  /** Degradado del banner. */
  gradient: string;
  /** Color de acento para insignias y bordes. */
  accent: string;
}

export const CAMPAIGN_THEMES: CampaignThemeMeta[] = [
  { id: 'rose', label: 'Rosa', gradient: 'linear-gradient(135deg, #e11d74 0%, #9d174d 100%)', accent: '#e11d74' },
  { id: 'gold', label: 'Dorado', gradient: 'linear-gradient(135deg, #f59e0b 0%, #b45309 100%)', accent: '#d97706' },
  { id: 'emerald', label: 'Verde', gradient: 'linear-gradient(135deg, #10b981 0%, #065f46 100%)', accent: '#059669' },
  { id: 'violet', label: 'Violeta', gradient: 'linear-gradient(135deg, #8b5cf6 0%, #5b21b6 100%)', accent: '#7c3aed' },
  { id: 'ocean', label: 'Azul', gradient: 'linear-gradient(135deg, #0ea5e9 0%, #1e40af 100%)', accent: '#0284c7' },
  { id: 'wine', label: 'Vino (marca)', gradient: 'linear-gradient(135deg, #9a2d3b 0%, #420e17 100%)', accent: '#7a1d2b' },
];

export function campaignTheme(id: CampaignTheme): CampaignThemeMeta {
  return CAMPAIGN_THEMES.find((t) => t.id === id) ?? CAMPAIGN_THEMES[CAMPAIGN_THEMES.length - 1];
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

/** Fecha local de hoy en formato YYYY-MM-DD. */
export function todayIso(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function clampTeaserDays(days: number): number {
  const value = Math.round(Number(days));
  if (!Number.isFinite(value)) {
    return DEFAULT_TEASER_DAYS;
  }
  return Math.min(MAX_TEASER_DAYS, Math.max(0, value));
}

/** Suma días a una fecha YYYY-MM-DD (sin saltos por zona horaria). */
export function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  return todayIso(new Date(y, m - 1, d + days));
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

/** Días que faltan para que termine (0 = último día). */
export function daysLeft(campaign: Campaign, today = todayIso()): number {
  return Math.max(0, daysBetween(today, campaign.endsOn));
}
