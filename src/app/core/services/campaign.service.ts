import { inject, Injectable } from '@angular/core';

import {
  Campaign,
  CampaignRow,
  mapCampaignRow,
  todayIso,
} from '../models/campaign.model';
import { SupabaseService } from './supabase.service';

const TABLE = 'campaigns';

@Injectable({ providedIn: 'root' })
export class CampaignService {
  private readonly supabase = inject(SupabaseService);

  /** Campañas activas cuya fecha incluye hoy (lectura pública). */
  async getLive(): Promise<Campaign[]> {
    const today = todayIso();
    const { data, error } = await this.supabase.client
      .from(TABLE)
      .select('*')
      .eq('active', true)
      .lte('starts_on', today)
      .gte('ends_on', today)
      .order('ends_on', { ascending: true });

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

  async save(campaign: Omit<Campaign, 'id'> & { id?: string | null }): Promise<Campaign> {
    const payload = {
      name: campaign.name.trim(),
      headline: campaign.headline.trim(),
      message: campaign.message?.trim() || null,
      emoji: campaign.emoji.trim() || '🎁',
      theme: campaign.theme,
      starts_on: campaign.startsOn,
      ends_on: campaign.endsOn,
      active: campaign.active,
    };

    const query = campaign.id
      ? this.supabase.client.from(TABLE).update(payload).eq('id', campaign.id)
      : this.supabase.client.from(TABLE).insert(payload);

    const { data, error } = await query.select('*').single();
    if (error) {
      throw new Error(error.message);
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
      throw new Error(error.message);
    }
    return mapCampaignRow(data as CampaignRow);
  }

  /** Borra la campaña; sus combos quedan sin campaña (on delete set null). */
  async remove(id: string): Promise<void> {
    const { error } = await this.supabase.client.from(TABLE).delete().eq('id', id);
    if (error) {
      throw new Error(error.message);
    }
  }
}
