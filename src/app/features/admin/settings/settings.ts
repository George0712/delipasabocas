import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  OnInit,
  signal,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, NavigationEnd, Router, RouterLink } from '@angular/router';

import { environment } from '../../../../environments/environment';
import { BusinessSettings } from '../../../core/models/business-settings.model';
import { calculateFryCost } from '../../../core/models/frying.model';
import { nequiQrMatches } from '../../../core/models/payment-account.model';
import { AdminPushService } from '../../../core/services/admin-push.service';
import { AdminThemeChoice, AdminThemeService } from '../../../core/services/admin-theme.service';
import { AuthService } from '../../../core/services/auth.service';
import { BusinessSettingsService } from '../../../core/services/business-settings.service';
import { formatCop } from '../../../shared/utils/format';
import { admAsk } from '../shared/adm-ask';
import { AdmBar } from '../shared/adm-bar';
import { AdmIcon, AdmIconName } from '../shared/adm-icon';
import { AdmPushCard } from '../shared/adm-push-card';
import { AdmSpinner } from '../shared/adm-refresh';

type SectionId = 'contact' | 'payments' | 'shipping' | 'frying';

const SECTIONS: { id: SectionId; label: string; icon: AdmIconName; tone: string }[] = [
  { id: 'contact', label: 'Contacto', icon: 'phone', tone: 'success' },
  { id: 'payments', label: 'Pagos', icon: 'wallet', tone: 'warning' },
  { id: 'shipping', label: 'Domicilios', icon: 'truck', tone: 'blue' },
  { id: 'frying', label: 'Picadas fritas', icon: 'flame', tone: 'tint' },
];

const THEMES: { value: AdminThemeChoice; label: string }[] = [
  { value: 'auto', label: 'Automática' },
  { value: 'light', label: 'Clara' },
  { value: 'dark', label: 'Oscura' },
];

@Component({
  selector: 'app-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, RouterLink, AdmBar, AdmIcon, AdmPushCard, AdmSpinner],
  template: `
    <adm-bar [heading]="meta()?.label ?? 'Ajustes'" [backLabel]="meta() ? 'Ajustes' : 'la pantalla anterior'" (back)="goBack()">
      @if (form.dirty && !loadFailed() && !loading()) {
        <button type="button" class="adm-btn adm-btn-primary !h-10" [disabled]="form.invalid || saving()" (click)="save()">
          {{ saving() ? 'Guardando…' : 'Guardar' }}
        </button>
      }
    </adm-bar>

    @if (error()) {
      <div class="adm-alert adm-tone-danger" role="alert">
        <adm-icon name="alert" />
        <span class="min-w-0 flex-1">{{ error() }}</span>
        @if (loadFailed()) {
          <button type="button" class="adm-btn" [disabled]="loading()" (click)="load()">Reintentar</button>
        }
      </div>
    } @else if (success() && !form.dirty) {
      <p class="adm-alert adm-tone-success" role="status"><adm-icon name="check" /> {{ success() }}</p>
    }

    <form [formGroup]="form" (ngSubmit)="save()">
    @if (!meta()) {
      <div class="adm-rise">
        <div class="adm-group adm-section">
          <div class="adm-business">
            <img src="/favicon.svg" alt="" width="58" height="58" />
            <div>
              <p class="adm-business-name">{{ businessName }}</p>
              <p class="adm-cell-sub">{{ businessCity }}</p>
            </div>
          </div>
          <a href="/" target="_blank" rel="noopener" class="adm-cell">
            <span class="adm-cell-main adm-cell-action">Ver la tienda</span>
            <adm-icon name="external" class="adm-chevron" />
          </a>
        </div>

        <adm-push-card />

        <section class="adm-section">
          <h2 class="adm-group-title">Lo que ven tus clientes</h2>
          <div class="adm-group">
            @for (section of sections; track section.id) {
              <a routerLink="." [queryParams]="{ seccion: section.id }" class="adm-cell adm-cell-icon" (click)="fromList = true">
                <span class="adm-glyph" [class]="'adm-tone-' + section.tone"><adm-icon [name]="section.icon" /></span>
                <span class="adm-cell-main">{{ section.label }}</span>
                <adm-icon name="chevron" class="adm-chevron" />
              </a>
            }
          </div>
          @if (form.dirty) {
            <p class="adm-group-foot">
              Tienes cambios sin guardar.@if (form.invalid) { Falta completar algún dato.}
            </p>
          }
        </section>

        <section class="adm-section">
          <h2 class="adm-group-title">Apariencia</h2>
          <div class="adm-segmented" role="radiogroup" aria-label="Apariencia" [style.--adm-part]="themeIndex()">
            @for (option of themes; track option.value) {
              <button type="button" role="radio" [attr.aria-checked]="theme.choice() === option.value" (click)="theme.setChoice(option.value)">{{ option.label }}</button>
            }
          </div>
        </section>

        <div class="adm-group adm-section">
          <button type="button" class="adm-cell adm-cell-center adm-cell-danger" (click)="logout()">Cerrar sesión</button>
        </div>
        <p class="adm-group-foot">Este dispositivo deja de recibir avisos de pedidos.</p>
      </div>
    } @else if (loading()) {
      <div class="adm-loading"><adm-spinner /></div>
    } @else {
      <div class="mt-5">
        @switch (meta()?.id) {
          @case ('contact') {
            <div formGroupName="contact" class="adm-group">
              <label class="adm-cell">
                <span class="adm-field-label">WhatsApp</span>
                <input type="tel" formControlName="whatsappNumber" placeholder="573001234567" class="adm-field" />
              </label>
            </div>
            <p class="adm-group-foot">Código de país y celular, sin espacios ni el signo +.</p>
          }

          @case ('payments') {
            <div formGroupName="payments">
              <div class="adm-group">
                <label class="adm-cell">
                <span class="adm-field-label">Nequi</span>
                <input type="tel" formControlName="nequi" placeholder="3001234567" class="adm-field" />
              </label>
              </div>
              <p class="adm-group-foot">{{ qrHint() }}</p>
              <section class="adm-section">
                <h2 class="adm-group-title">Bancolombia</h2>
                <div class="adm-group">
                  <label class="adm-cell">
                <span class="adm-field-label">Ahorros</span>
                <input type="text" inputmode="numeric" formControlName="bancolombiaAccount" placeholder="123 456 78910" class="adm-field" />
              </label>
                  <label class="adm-cell">
                <span class="adm-field-label">Titular</span>
                <input type="text" formControlName="bancolombiaHolder" placeholder="Deli Pasabocas" class="adm-field" />
              </label>
                </div>
              </section>
            </div>
          }

          @case ('shipping') {
            <div formGroupName="shipping">
              <h2 class="adm-group-title">Centro de Malambo</h2>
              <div class="adm-group">
                <label class="adm-cell">
                <span class="adm-field-label">Domicilio</span>
                <input type="number" inputmode="numeric" min="0" step="500" formControlName="localCost" class="adm-field" />
              </label>
                <label class="adm-cell">
                <span class="adm-field-label">Radio</span>
                <input type="number" inputmode="decimal" min="0" step="0.5" formControlName="freeRadiusKm" class="adm-field" />
                <span class="adm-field-unit">km</span>
              </label>
              </div>
              <p class="adm-group-foot">
                {{ localCostHint() }} El radio va en línea recta desde el local: 2,5 km cubre el centro hasta El Concorde.
              </p>

              <section class="adm-section">
                <h2 class="adm-group-title">Fuera del centro</h2>
                <div class="adm-group">
                  <label class="adm-cell">
                <span class="adm-field-label">Resto de Malambo</span>
                <input type="number" inputmode="numeric" min="0" step="500" formControlName="malamboCost" class="adm-field" />
              </label>
                  <label class="adm-cell">
                <span class="adm-field-label">Soledad</span>
                <input type="number" inputmode="numeric" min="0" step="500" formControlName="soledadCost" class="adm-field" />
              </label>
                  <label class="adm-cell">
                <span class="adm-field-label">Barranquilla y otros</span>
                <input type="number" inputmode="numeric" min="0" step="500" formControlName="farCost" class="adm-field" />
              </label>
                </div>
                <p class="adm-group-foot">Tarifa fija por municipio. Resto de Malambo incluye Mesolandia y Caracolí.</p>
              </section>

              <section class="adm-section" formGroupName="origin">
                <h2 class="adm-group-title">Punto de producción</h2>
                <div class="adm-group">
                  <label class="adm-cell">
                <span class="adm-field-label">Nombre</span>
                <input type="text" formControlName="label" placeholder="DelisAna, Malambo" class="adm-field" />
              </label>
                  <label class="adm-cell">
                <span class="adm-field-label">Latitud</span>
                <input type="number" step="0.000001" formControlName="lat" class="adm-field" />
              </label>
                  <label class="adm-cell">
                <span class="adm-field-label">Longitud</span>
                <input type="number" step="0.000001" formControlName="lng" class="adm-field" />
              </label>
                </div>
                <p class="adm-group-foot">En Google Maps, mantén presionada tu cocina y copia las coordenadas.</p>
              </section>
            </div>
          }

          @case ('frying') {
            <div formGroupName="frying" class="adm-group">
              <label class="adm-cell">
                <span class="adm-field-label">Cada 100 unidades</span>
                <input type="number" inputmode="numeric" min="0" step="500" formControlName="pricePer100" class="adm-field" />
              </label>
            </div>
            <p class="adm-group-foot">
              Se cobra completo por cada 100 unidades o fracción: {{ fryExample() }}
              Solo para pasabocas de fiesta; los desayunos se entregan congelados.
            </p>
          }
        }
        @if (form.dirty && form.invalid) {
          <p class="adm-form-error">Revisa los datos: falta alguno o no es válido.</p>
        }
      </div>
    }
    </form>
  `,
})
export class Settings implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly settingsService = inject(BusinessSettingsService);

  private readonly auth = inject(AuthService);
  private readonly push = inject(AdminPushService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  readonly theme = inject(AdminThemeService);

  readonly sections = SECTIONS;
  readonly themes = THEMES;
  readonly themeIndex = computed(() => THEMES.findIndex((option) => option.value === this.theme.choice()));
  readonly businessName = environment.business.name;
  readonly businessCity = environment.business.city;

  readonly loading = signal(true);
  /** La configuración real no cargó: no se deja guardar encima de ella. */
  readonly loadFailed = signal(false);
  readonly saving = signal(false);
  readonly success = signal<string | null>(null);
  readonly error = signal<string | null>(null);

  private readonly params = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  /** Sección abierta (?seccion=pagos: el gesto de volver del iPhone regresa a la lista). */
  readonly meta = computed(() => SECTIONS.find((s) => s.id === this.params().get('seccion')) ?? null);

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
      malamboCost: [0, [Validators.required, Validators.min(0)]],
      soledadCost: [0, [Validators.required, Validators.min(0)]],
      farCost: [0, [Validators.required, Validators.min(0)]],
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

  /** Mientras escribe el número ya sabe qué pasa con el QR. */
  readonly qrHint = computed(() =>
    nequiQrMatches(this.formValue().payments?.nequi ?? '')
      ? 'Tus clientes también ven el código QR de este número. Si lo cambias, el código se oculta y pagan copiando el nuevo.'
      : 'El código QR guardado es de otro número, así que no se muestra: tus clientes pagan copiando este. Si quieres un código nuevo, pídeselo a quien te ayuda con la página.',
  );

  readonly fryExample = computed(() => {
    const frying = this.formValue().frying;
    const config = { pricePer100: Number(frying?.pricePer100 ?? 0) };
    return `50 o 100 und fritas suman ${formatCop(calculateFryCost(100, config))}; 150 o 200 und suman ${formatCop(
      calculateFryCost(200, config),
    )}.`;
  });

  /** Si se llegó desde la lista o desde otra pantalla del panel (y no por enlace). */
  protected fromList = false;
  private fromPanel = this.cameFromPanel();
  /** La flecha ya preguntó: la ruta no vuelve a hacerlo en esa salida. */
  private leaveConfirmed = false;

  constructor() {
    this.router.events.pipe(takeUntilDestroyed()).subscribe((event) => {
      if (event instanceof NavigationEnd) {
        // El historial llevó a otra sección de Ajustes: el permiso no se guarda para después.
        this.leaveConfirmed = false;
      }
    });
  }

  ngOnInit(): void {
    void this.load();
  }

  /** Lo pregunta la ruta antes de salir de Ajustes. */
  async canLeave(): Promise<boolean> {
    const gesture = this.router.getCurrentNavigation()?.trigger === 'popstate';
    if (this.leaveConfirmed) {
      // Vale una vez: si el historial lo trae de nuevo aquí, se vuelve a preguntar.
      this.leaveConfirmed = false;
      return true;
    }
    if (await this.confirmLeave()) {
      return true;
    }
    if (gesture) {
      // Con el gesto de volver, el historial ya retrocedió: la flecha no puede contar con él.
      this.fromPanel = false;
    }
    return false;
  }

  /** El ingreso no cuenta: con la sesión abierta devuelve aquí mismo. */
  private cameFromPanel(): boolean {
    const url = this.router.getCurrentNavigation()?.previousNavigation?.finalUrl?.toString() ?? '';
    return url.startsWith('/admin') && !url.startsWith('/admin/login');
  }

  private async confirmLeave(): Promise<boolean> {
    return (
      !this.form.dirty ||
      this.auth.leaving ||
      admAsk({ title: '¿Descartar los cambios?', text: 'Todavía no los has guardado.', ok: 'Descartar', danger: true })
    );
  }

  async goBack(): Promise<void> {
    if (!this.meta()) {
      // Se pregunta antes de tocar el historial: cancelar después lo dejaría un paso atrás.
      if (!(await this.confirmLeave())) {
        return;
      }
      this.leaveConfirmed = true;
    }
    // Abierta directo por enlace no hay a dónde volver en el historial.
    if (this.meta() ? this.fromList : this.fromPanel) {
      history.back();
    } else {
      void this.router.navigate([this.meta() ? '/admin/configuracion' : '/admin/dashboard'], { replaceUrl: true });
    }
  }

  async logout(): Promise<void> {
    const unsaved = this.form.dirty ? ' Los cambios sin guardar se pierden.' : '';
    const ok = await admAsk({
      title: '¿Cerrar sesión?',
      text: `Este dispositivo dejará de recibir avisos de pedidos nuevos.${unsaved}`,
      ok: 'Cerrar sesión',
      danger: true,
    });
    if (!ok) {
      return;
    }
    this.auth.leaving = true;
    await this.push.forgetDevice();
    await this.auth.signOut();
    void this.router.navigate(['/admin/login']);
  }

  /**
   * Antes, si fallaba la carga se llenaba el formulario con los valores de
   * ejemplo y se podía guardar encima de los datos reales de pago y WhatsApp.
   */
  async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      this.patchForm(await this.settingsService.get());
      this.loadFailed.set(false);
    } catch {
      this.loadFailed.set(true);
      this.error.set('No se pudo cargar la configuración. Revisa la conexión y vuelve a intentarlo.');
    } finally {
      this.loading.set(false);
    }
  }

  async save(): Promise<void> {
    if (this.form.invalid || this.loadFailed()) {
      return;
    }

    const ok = await admAsk({
      title: '¿Guardar los cambios?',
      text: 'Tus clientes los verán de inmediato.',
      ok: 'Guardar',
    });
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
          malamboCost: raw.shipping.malamboCost,
          soledadCost: raw.shipping.soledadCost,
          farCost: raw.shipping.farCost,
        },
        frying: raw.frying,
      });
      this.form.markAsPristine();
      this.success.set('Cambios guardados.');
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
      window.scrollTo({ top: 0, behavior: 'smooth' }); // el resultado se lee arriba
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
}
