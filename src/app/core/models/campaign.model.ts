/**
 * Campañas para fechas especiales (Día de la Madre, Navidad, Amor y
 * Amistad...). Mientras están vigentes muestran un banner y una sección
 * especial con sus combos en el catálogo.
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
  createdAt?: string;
}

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

export type CampaignStatus = 'live' | 'scheduled' | 'ended' | 'paused';

export function campaignStatus(campaign: Campaign, today = todayIso()): CampaignStatus {
  if (!campaign.active) {
    return 'paused';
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
  scheduled: 'Programada',
  ended: 'Finalizada',
  paused: 'Pausada',
};

/** Días que faltan para que termine (0 = último día). */
export function daysLeft(campaign: Campaign, today = todayIso()): number {
  const end = new Date(`${campaign.endsOn}T00:00:00`);
  const now = new Date(`${today}T00:00:00`);
  return Math.max(0, Math.round((end.getTime() - now.getTime()) / 86_400_000));
}
