import { inject, Injectable } from '@angular/core';

import {
  addDaysIso,
  Campaign,
  CampaignRow,
  clampTeaserDays,
  mapCampaignRow,
  MAX_TEASER_DAYS,
  todayIso,
} from '../models/campaign.model';
import { SupabaseService } from './supabase.service';

const TABLE = 'campaigns';

/** Postgres: violación de la regla de exclusión (dos campañas activas que se cruzan). */
const EXCLUSION_VIOLATION = '23P01';

/** La base de datos rechazó guardar porque se cruza con otra campaña activa. */
export class CampaignOverlapError extends Error {
  constructor() {
    super('campaign_overlap');
    this.name = 'CampaignOverlapError';
  }
}

function campaignError(error: { code?: string; message: string }): Error {
  return error.code === EXCLUSION_VIOLATION ? new CampaignOverlapError() : new Error(error.message);
}

/** Con mala señal la tienda no espera sin fin (igual que los productos). */
const STOREFRONT_TIMEOUT_MS = 12_000;

@Injectable({ providedIn: 'root' })
export class CampaignService {
  private readonly supabase = inject(SupabaseService);

  /**
   * Lo que la tienda puede mostrar hoy: la campaña vigente y las que
   * empiezan dentro del máximo de días de aviso (cada una decide después
   * con sus propios días si ya se anuncia).
   */
  async getForStorefront(): Promise<Campaign[]> {
    const today = todayIso();
    const { data, error } = await this.supabase.client
      .from(TABLE)
      .select('*')
      .eq('active', true)
      .gte('ends_on', today)
      .lte('starts_on', addDaysIso(today, MAX_TEASER_DAYS))
      .order('starts_on', { ascending: true })
      .abortSignal(AbortSignal.timeout(STOREFRONT_TIMEOUT_MS));

    if (error) {
      throw new Error(error.message);
    }
    return (data as CampaignRow[]).map(mapCampaignRow);
  }

  async getAll(): Promise<Campaign[]> {
    const { data, error } = await this.supabase.client
      .from(TABLE)
      .select('*')
      .order('starts_on', { ascending: false });

    if (error) {
      throw new Error(error.message);
    }
    return (data as CampaignRow[]).map(mapCampaignRow);
  }

  /** `newId`: el de una nueva, creado en el celular; reintentar sin saber si se guardó no la repite. */
  async save(campaign: Omit<Campaign, 'id'> & { id?: string | null; newId: string }): Promise<Campaign> {
    const payload = {
      name: campaign.name.trim(),
      headline: campaign.headline.trim(),
      message: campaign.message?.trim() || null,
      emoji: campaign.emoji.trim() || '🎁',
      theme: campaign.theme,
      starts_on: campaign.startsOn,
      ends_on: campaign.endsOn,
      active: campaign.active,
      teaser_days: clampTeaserDays(campaign.teaserDays),
    };

    const query = campaign.id
      ? this.supabase.client.from(TABLE).update(payload).eq('id', campaign.id)
      : this.supabase.client.from(TABLE).upsert({ id: campaign.newId, ...payload }, { onConflict: 'id' });

    const { data, error } = await query.select('*').single();
    if (error) {
      throw campaignError(error);
    }
    return mapCampaignRow(data as CampaignRow);
  }

  async setActive(id: string, active: boolean): Promise<Campaign> {
    const { data, error } = await this.supabase.client
      .from(TABLE)
      .update({ active })
      .eq('id', id)
      .select('*')
      .single();
    if (error) {
      throw campaignError(error);
    }
    return mapCampaignRow(data as CampaignRow);
  }

  /** Borra una campaña pausada o finalizada; la base oculta sus combos (20261217). */
  async remove(id: string): Promise<void> {
    const { error } = await this.supabase.client.from(TABLE).delete().eq('id', id);
    if (error) {
      throw new Error(error.message);
    }
  }
}
