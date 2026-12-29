import { inject, Injectable, signal } from '@angular/core';

import { environment } from '../../../environments/environment';
import {
  BusinessSettings,
  BusinessSettingsRow,
  mapBusinessSettingsRow,
} from '../models/business-settings.model';
import { FryingConfig } from '../models/frying.model';
import { PaymentSettings } from '../models/payment-account.model';
import { ShippingConfig } from '../models/shipping.model';
import { SupabaseService } from './supabase.service';

const TABLE = 'business_settings';
const ROW_ID = 1;
/** Tope con sus reintentos: con mala señal, mejor avisar que dejar al cliente esperando. */
const TIMEOUT_MS = 8000;

@Injectable({ providedIn: 'root' })
export class BusinessSettingsService {
  private readonly supabase = inject(SupabaseService);

  /** Vacío hasta que cargan los ajustes: nunca un número de respaldo. */
  readonly whatsappNumber = signal('');
  readonly shippingConfig = signal<ShippingConfig>(
    environment.business.shipping,
  );
  readonly fryingConfig = signal<FryingConfig>(environment.business.frying);
  /** Días en que el negocio no entrega (YYYY-MM-DD). */
  readonly closedDates = signal<readonly string[]>([]);
  /** Cuentas del negocio: `null` hasta que cargan, nunca unas de respaldo. */
  readonly payments = signal<PaymentSettings | null>(null);

  /** Termina cuando acaba la primera carga, haya podido o no. */
  readonly ready: Promise<void>;

  constructor() {
    const load = () => this.refresh().then(() => undefined, () => undefined);
    this.ready = load();
    // Abrió la tienda sin señal: al volver, aparecen los botones de WhatsApp.
    window.addEventListener('online', () => {
      if (!this.whatsappNumber()) {
        void load();
      }
    });
  }

  /**
   * Vuelve a leer los ajustes y los devuelve. Si no se pueden leer, falla:
   * quien muestre datos de pago debe avisar, no inventar otros.
   */
  async refresh(): Promise<BusinessSettings> {
    const settings = await this.get();
    if (!settings) {
      throw new Error('El negocio todavía no tiene ajustes guardados.');
    }
    this.applyToCache(settings);
    return settings;
  }

  private applyToCache(settings: BusinessSettings): void {
    this.whatsappNumber.set(settings.whatsappNumber);
    this.shippingConfig.set(settings.shipping);
    this.fryingConfig.set(settings.frying);
    this.closedDates.set(settings.closedDates ?? []);
    this.payments.set(settings);
  }

  private normalizeWhatsapp(value: string): string {
    return value.replace(/\D/g, '');
  }

  /** Los ajustes guardados, o `null` si todavía no hay. */
  async get(): Promise<BusinessSettings | null> {
    const { data, error } = await this.supabase.client
      .from(TABLE)
      .select('*')
      .eq('id', ROW_ID)
      .abortSignal(AbortSignal.timeout(TIMEOUT_MS))
      .maybeSingle();

    if (error) {
      throw new Error(error.message);
    }
    return data ? mapBusinessSettingsRow(data as BusinessSettingsRow) : null;
  }

  async save(settings: BusinessSettings): Promise<BusinessSettings> {
    const { shipping, frying } = settings;
    const payload = {
      id: ROW_ID,
      nequi: settings.nequi.trim(),
      bancolombia_account: settings.bancolombiaAccount.trim(),
      bancolombia_holder: settings.bancolombiaHolder.trim(),
      whatsapp_number: this.normalizeWhatsapp(settings.whatsappNumber),
      shipping_origin_lat: shipping.origin.lat,
      shipping_origin_lng: shipping.origin.lng,
      shipping_origin_label: shipping.origin.label.trim(),
      shipping_free_radius_km: shipping.freeRadiusKm,
      shipping_local_cost: shipping.localCost,
      shipping_malambo_cost: shipping.malamboCost,
      shipping_soledad_cost: shipping.soledadCost,
      shipping_far_cost: shipping.farCost,
      fry_price_per_100: frying.pricePer100,
      ...(settings.closedDates ? { closed_dates: settings.closedDates } : {}),
      updated_at: new Date().toISOString(),
    };

    const { data, error } = await this.supabase.client
      .from(TABLE)
      .upsert(payload, { onConflict: 'id' })
      .select('*')
      .single();

    if (error) {
      throw new Error(error.message);
    }

    const saved = mapBusinessSettingsRow(data as BusinessSettingsRow);
    this.applyToCache(saved);
    return saved;
  }
}
