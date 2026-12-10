import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  OnInit,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';

import { environment } from '../../../../environments/environment';
import {
  SETTINGS_SECTIONS,
  SettingsSectionId,
  BusinessSettings,
} from '../../../core/models/business-settings.model';
import { calculateFryCost } from '../../../core/models/frying.model';
import { BusinessSettingsService } from '../../../core/services/business-settings.service';
import { formatCop } from '../../../shared/utils/format';
import { AdmPushCard } from '../shared/adm-push-card';

const inputClass = 'adm-input';

@Component({
  selector: 'app-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, AdmPushCard],
  template: `
    <header class="adm-pagehead">
      <div>
        <h1 class="adm-heading">Configuración</h1>
        <p class="adm-subheading">Pagos, contacto, domicilios y fritos: lo que tus clientes ven al pedir.</p>
      </div>
    </header>

    <adm-push-card />

    @if (loading()) {
      <p class="text-sm" [style.color]="'var(--adm-text-muted)'">Cargando...</p>
    } @else {
      <div class="flex flex-col gap-4 lg:flex-row lg:items-start">
        <nav
          class="adm-card flex gap-2 overflow-x-auto p-2 lg:w-56 lg:flex-col lg:overflow-visible"
          aria-label="Secciones de configuración"
        >
          @for (section of sections; track section.id) {
            <button
              type="button"
              (click)="activeSection.set(section.id)"
              class="shrink-0 rounded-xl px-3 py-2.5 text-left transition lg:w-full"
              [class.adm-chip-active]="activeSection() === section.id"
              [style.color]="activeSection() === section.id ? '#fff' : 'var(--adm-text-secondary)'"
              [style.background]="activeSection() === section.id ? 'var(--adm-primary)' : 'transparent'"
            >
              <span class="block text-sm font-semibold">{{ section.label }}</span>
              <span
                class="mt-0.5 hidden text-[11px] lg:block"
                [style.color]="activeSection() === section.id ? 'rgba(255,255,255,0.75)' : 'var(--adm-text-muted)'"
              >
                {{ section.description }}
              </span>
            </button>
          }
        </nav>

        <form
          [formGroup]="form"
          (ngSubmit)="save()"
          class="adm-card min-w-0 flex-1 overflow-hidden"
        >
          <div class="adm-divider border-b px-5 py-4">
            <h2 class="adm-section-title">{{ activeMeta().label }}</h2>
            <p class="adm-subheading">{{ activeMeta().description }}</p>
          </div>

          <div class="space-y-4 p-5">
            @switch (activeSection()) {
              @case ('general') {
                <div class="adm-surface-inset px-4 py-3">
                  <p class="adm-text-muted text-xs uppercase tracking-wide">Negocio</p>
                  <p class="adm-text mt-1 text-sm font-semibold">{{ businessName }}</p>
                  <p class="adm-text-secondary text-sm">{{ businessCity }}</p>
                </div>
                <p class="adm-text-secondary text-sm">
                  Nombre y ciudad se definen en el despliegue de la app. Aquí podrás
                  agregar más opciones generales en futuras versiones (horarios,
                  pedido mínimo, mensajes automáticos, etc.).
                </p>
              }

              @case ('contact') {
                <div formGroupName="contact">
                  <label class="block space-y-1.5">
                    <span class="adm-label">Número de WhatsApp</span>
                    <input
                      type="tel"
                      formControlName="whatsappNumber"
                      placeholder="573001234567"
                      [class]="inputClass"
                    />
                    <span class="adm-text-muted text-xs">
                      Código de país + celular, sin espacios ni el signo +.
                    </span>
                  </label>
                </div>
              }

              @case ('payments') {
                <div formGroupName="payments" class="space-y-4">
                  <label class="block space-y-1.5">
                    <span class="adm-label">Número Nequi</span>
                    <input type="tel" formControlName="nequi" placeholder="3001234567" [class]="inputClass" />
                  </label>
                  <label class="block space-y-1.5">
                    <span class="adm-label">Cuenta Bancolombia (ahorros)</span>
                    <input
                      type="text"
                      formControlName="bancolombiaAccount"
                      placeholder="123 456 78910"
                      [class]="inputClass"
                    />
                  </label>
                  <label class="block space-y-1.5">
                    <span class="adm-label">Titular de la cuenta</span>
                    <input
                      type="text"
                      formControlName="bancolombiaHolder"
                      placeholder="Deli Pasabocas"
                      [class]="inputClass"
                    />
                  </label>
                  <p class="adm-text-muted text-xs">
                    El código QR de Nequi se actualiza subiendo la imagen en
                    <code class="adm-code">public/nequi-qr2.jpeg</code>.
                  </p>
                </div>
              }

              @case ('shipping') {
                <div formGroupName="shipping" class="space-y-4">
                  <div formGroupName="origin" class="adm-surface-inset space-y-4 p-4">
                    <p class="adm-text-muted text-xs font-semibold uppercase tracking-wide">
                      Punto de producción
                    </p>
                    <label class="block space-y-1.5">
                      <span class="adm-label">Nombre del lugar</span>
                      <input
                        type="text"
                        formControlName="label"
                        placeholder="DelisAna, Malambo"
                        [class]="inputClass"
                      />
                    </label>
                    <div class="grid grid-cols-2 gap-3">
                      <label class="block space-y-1.5">
                        <span class="adm-label">Latitud</span>
                        <input type="number" step="0.000001" formControlName="lat" [class]="inputClass" />
                      </label>
                      <label class="block space-y-1.5">
                        <span class="adm-label">Longitud</span>
                        <input type="number" step="0.000001" formControlName="lng" [class]="inputClass" />
                      </label>
                    </div>
                    <p class="adm-text-muted text-xs">
                      Usa Google Maps: clic derecho en tu cocina → copiar coordenadas.
                    </p>
                  </div>

                  <div class="adm-surface-inset space-y-4 p-4">
                    <p class="adm-text-muted text-xs font-semibold uppercase tracking-wide">
                      Zona local (Malambo)
                    </p>
                    <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <label class="block space-y-1.5">
                        <span class="adm-label">Valor del domicilio (COP)</span>
                        <input
                          type="number"
                          min="0"
                          step="500"
                          formControlName="localCost"
                          [class]="inputClass"
                        />
                        <span class="adm-text-muted text-xs">
                          {{ localCostHint() }}
                        </span>
                      </label>
                      <label class="block space-y-1.5">
                        <span class="adm-label">Radio de la zona local (km)</span>
                        <input
                          type="number"
                          min="0"
                          step="0.5"
                          formControlName="freeRadiusKm"
                          [class]="inputClass"
                        />
                        <span class="adm-text-muted text-xs">Gratis dentro de este radio en línea recta desde el local (1,5 km llega hasta El Concorde).</span>
                      </label>
                    </div>
                  </div>

                  <p class="adm-text-muted text-xs font-semibold uppercase tracking-wide">
                    Fuera de la zona local
                  </p>
                  <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <label class="block space-y-1.5">
                      <span class="adm-label">Base fuera de zona (COP)</span>
                      <input
                        type="number"
                        min="0"
                        step="500"
                        formControlName="malamboReferenceCost"
                        [class]="inputClass"
                      />
                      <span class="adm-text-muted text-xs">Se suma al cobro por km extra.</span>
                    </label>
                    <label class="block space-y-1.5">
                      <span class="adm-label">Cobro por km de recorrido (COP)</span>
                      <input
                        type="number"
                        min="0"
                        step="50"
                        formControlName="perKmBeyondFree"
                        [class]="inputClass"
                      />
                      <span class="adm-text-muted text-xs">El recorrido en moto se estima como 1,4 veces la línea recta.</span>
                    </label>
                    <label class="block space-y-1.5">
                      <span class="adm-label">Tope máximo (COP)</span>
                      <input
                        type="number"
                        min="0"
                        step="500"
                        formControlName="maxCost"
                        [class]="inputClass"
                      />
                    </label>
                    <label class="block space-y-1.5 sm:col-span-2">
                      <span class="adm-label">Redondeo (COP)</span>
                      <input
                        type="number"
                        min="100"
                        step="100"
                        formControlName="roundTo"
                        [class]="inputClass"
                      />
                      <span class="adm-text-muted text-xs">Ej. 500 redondea a $10.500, $11.000...</span>
                    </label>
                  </div>
                </div>
              }

              @case ('frying') {
                <div formGroupName="frying" class="space-y-4">
                  <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <label class="block space-y-1.5 sm:col-span-2">
                      <span class="adm-label">Valor por cada 100 unidades (COP)</span>
                      <input
                        type="number"
                        min="0"
                        step="500"
                        formControlName="pricePer100"
                        [class]="inputClass"
                      />
                      <span class="adm-text-muted text-xs">
                        Se cobra este valor completo por cada 100 unidades o fracción: de 1 a 100 und se cobra una vez; de 101 a 200, dos veces.
                      </span>
                    </label>
                  </div>
                  <div class="adm-surface-inset px-4 py-3">
                    <p class="adm-text-muted text-xs uppercase tracking-wide">Ejemplo</p>
                    <p class="adm-text mt-1 text-sm">{{ fryExample() }}</p>
                    <p class="adm-text-muted mt-1 text-xs">
                      Aplica solo a pasabocas de fiesta. Las picadas de desayuno se entregan congeladas.
                    </p>
                  </div>
                </div>
              }
            }

            @if (success()) {
              <p class="adm-alert adm-alert-success">{{ success() }}</p>
            }
            @if (error()) {
              <p class="adm-alert adm-alert-error">{{ error() }}</p>
            }
          </div>

          <div class="adm-footer px-5 py-4">
            <button
              type="submit"
              [disabled]="form.invalid || saving()"
              class="adm-btn-primary w-full sm:w-auto sm:px-8"
            >
              {{ saving() ? 'Guardando...' : 'Guardar cambios' }}
            </button>
          </div>
        </form>
      </div>
    }
  `,
})
export class Settings implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly settingsService = inject(BusinessSettingsService);

  readonly sections = SETTINGS_SECTIONS;
  readonly inputClass = inputClass;
  readonly businessName = environment.business.name;
  readonly businessCity = environment.business.city;

  readonly activeSection = signal<SettingsSectionId>('general');
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly success = signal<string | null>(null);
  readonly error = signal<string | null>(null);

  readonly activeMeta = computed(
    () => this.sections.find((s) => s.id === this.activeSection()) ?? this.sections[0],
  );

  readonly form = this.fb.nonNullable.group({
    contact: this.fb.nonNullable.group({
      whatsappNumber: ['', [Validators.required, Validators.minLength(10)]],
    }),
    payments: this.fb.nonNullable.group({
      nequi: ['', [Validators.required, Validators.minLength(10)]],
      bancolombiaAccount: ['', Validators.required],
      bancolombiaHolder: ['', Validators.required],
    }),
    shipping: this.fb.nonNullable.group({
      origin: this.fb.nonNullable.group({
        label: ['', Validators.required],
        lat: [0, [Validators.required, Validators.min(-90), Validators.max(90)]],
        lng: [0, [Validators.required, Validators.min(-180), Validators.max(180)]],
      }),
      freeRadiusKm: [0, [Validators.required, Validators.min(0)]],
      localCost: [0, [Validators.required, Validators.min(0)]],
      malamboReferenceCost: [0, [Validators.required, Validators.min(0)]],
      perKmBeyondFree: [0, [Validators.required, Validators.min(0)]],
      maxCost: [0, [Validators.required, Validators.min(0)]],
      roundTo: [500, [Validators.required, Validators.min(100)]],
    }),
    frying: this.fb.nonNullable.group({
      pricePer100: [0, [Validators.required, Validators.min(0)]],
    }),
  });

  private readonly formValue = toSignal(this.form.valueChanges, {
    initialValue: this.form.getRawValue(),
  });

  readonly localCostHint = computed(() => {
    const cost = Number(this.formValue().shipping?.localCost ?? 0);
    return cost > 0
      ? `Los clientes en Malambo pagarán ${formatCop(cost)}.`
      : 'En 0 el domicilio en Malambo es gratis.';
  });

  readonly fryExample = computed(() => {
    const frying = this.formValue().frying;
    const config = { pricePer100: Number(frying?.pricePer100 ?? 0) };
    return `50 o 100 und fritas suman ${formatCop(calculateFryCost(100, config))}; 150 o 200 und suman ${formatCop(
      calculateFryCost(200, config),
    )}.`;
  });

  async ngOnInit(): Promise<void> {
    try {
      this.patchForm(await this.settingsService.get());
    } catch {
      this.patchFormFromEnv();
      this.error.set('No se pudo cargar la configuración. Se muestran valores por defecto.');
    } finally {
      this.loading.set(false);
    }
  }

  async save(): Promise<void> {
    if (this.form.invalid) {
      return;
    }

    const ok = confirm(
      '¿Guardar los cambios de configuración? Los clientes verán contacto, pagos, domicilio y fritas actualizados.',
    );
    if (!ok) {
      return;
    }

    this.saving.set(true);
    this.success.set(null);
    this.error.set(null);

    try {
      const raw = this.form.getRawValue();
      await this.settingsService.save({
        whatsappNumber: raw.contact.whatsappNumber,
        nequi: raw.payments.nequi,
        bancolombiaAccount: raw.payments.bancolombiaAccount,
        bancolombiaHolder: raw.payments.bancolombiaHolder,
        shipping: {
          origin: raw.shipping.origin,
          freeRadiusKm: raw.shipping.freeRadiusKm,
          localCost: raw.shipping.localCost,
          malamboReferenceCost: raw.shipping.malamboReferenceCost,
          perKmBeyondFree: raw.shipping.perKmBeyondFree,
          maxCost: raw.shipping.maxCost,
          roundTo: raw.shipping.roundTo,
        },
        frying: raw.frying,
      });
      this.success.set('Configuración guardada correctamente.');
    } catch (err) {
      console.error('No se pudo guardar la configuración', err);
      const message = err instanceof Error ? err.message : '';
      this.error.set(
        /column|schema cache/i.test(message)
          ? 'Falta aplicar la migración de base de datos (supabase/migrations). Ejecútala en Supabase y vuelve a intentar.'
          : 'No se pudo guardar. Inténtalo de nuevo.',
      );
    } finally {
      this.saving.set(false);
    }
  }

  private patchForm(settings: BusinessSettings | null): void {
    if (!settings) {
      return;
    }
    this.form.patchValue({
      contact: { whatsappNumber: settings.whatsappNumber },
      payments: {
        nequi: settings.nequi,
        bancolombiaAccount: settings.bancolombiaAccount,
        bancolombiaHolder: settings.bancolombiaHolder,
      },
      shipping: settings.shipping,
      frying: settings.frying,
    });
  }

  private patchFormFromEnv(): void {
    this.patchForm({
      whatsappNumber: environment.whatsappNumber,
      nequi: environment.business.nequi,
      bancolombiaAccount: environment.business.bancolombiaAccount,
      bancolombiaHolder: environment.business.bancolombiaHolder,
      shipping: environment.business.shipping,
      frying: environment.business.frying,
    });
  }
}
