import { inject, Injectable, signal } from '@angular/core';

import { environment } from '../../../environments/environment';
import {
  BusinessSettings,
  BusinessSettingsRow,
  mapBusinessSettingsRow,
  RULE_COLUMNS,
  SettingsColumns,
  settingsColumns,
} from '../models/business-settings.model';
import { FryingConfig } from '../models/frying.model';
import { PaymentSettings } from '../models/payment-account.model';
import { DeliveryZone, ShippingConfig } from '../models/shipping.model';
import { DEFAULT_RULES, DeliveryRules } from '../../shared/utils/delivery-slots';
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
  /** Barrios y municipios con su propia tarifa. */
  readonly zones = signal<readonly DeliveryZone[]>([]);
  /** Horario, anticipación y máximo por producto. */
  readonly rules = signal<DeliveryRules>(DEFAULT_RULES);
  /** Ya se leyeron: antes de eso no se recorta nada de lo que el cliente eligió. */
  readonly rulesKnown = signal(false);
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
    this.zones.set(settings.zones ?? []);
    this.rules.set(settings.rules);
    this.rulesKnown.set(true);
    this.payments.set(settings);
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

  /** Guarda todos los ajustes: solo hace falta la primera vez, cuando todavía no hay. */
  async save(settings: BusinessSettings): Promise<BusinessSettings> {
    const columns: Partial<SettingsColumns> = settingsColumns(settings);
    if (!settings.savesRules) {
      RULE_COLUMNS.forEach((column) => delete columns[column]);
    }
    const payload = {
      id: ROW_ID,
      ...columns,
      ...(settings.closedDates ? { closed_dates: settings.closedDates } : {}),
      ...(settings.zones ? { shipping_zones: settings.zones } : {}),
      updated_at: new Date().toISOString(),
    };
    return this.saved(
      await this.supabase.client.from(TABLE).upsert(payload, { onConflict: 'id' }).select('*').single(),
    );
  }

  /** Guarda solo estas columnas: las demás quedan como estén en la base. */
  async saveChanges(changes: Partial<SettingsColumns> & { closed_dates?: string[]; shipping_zones?: DeliveryZone[] }): Promise<BusinessSettings> {
    const payload = { ...changes, updated_at: new Date().toISOString() };
    return this.saved(
      await this.supabase.client.from(TABLE).update(payload).eq('id', ROW_ID).select('*').single(),
    );
  }

  private saved({ data, error }: { data: unknown; error: { message: string } | null }): BusinessSettings {
    if (error) {
      throw new Error(error.message);
    }

    const settings = mapBusinessSettingsRow(data as BusinessSettingsRow);
    this.applyToCache(settings);
    return settings;
  }
}
