import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  OnInit,
  signal,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { AbstractControl, FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, NavigationEnd, Router, RouterLink } from '@angular/router';

import { environment } from '../../../../environments/environment';
import { BusinessSettings, SettingsColumns, settingsColumns } from '../../../core/models/business-settings.model';
import { calculateFryCost } from '../../../core/models/frying.model';
import { Order } from '../../../core/models/order.model';
import { DeliveryZone } from '../../../core/models/shipping.model';
import { AdminOrdersStore } from '../../../core/services/admin-orders.store';
import { nequiQrMatches } from '../../../core/models/payment-account.model';
import { AdminPushService } from '../../../core/services/admin-push.service';
import { AdminThemeChoice, AdminThemeService } from '../../../core/services/admin-theme.service';
import { AuthService } from '../../../core/services/auth.service';
import { BusinessSettingsService } from '../../../core/services/business-settings.service';
import {
  earliestDeliveryIso,
  firstOpenDeliveryIso,
  latestDeliveryIso,
  MAX_CLOSED_DATES,
  mergeClosedDates,
  nearbyHolidays,
  upcomingClosedDates,
} from '../../../shared/utils/delivery-dates';
import { MAX_ZONES, mergeZones, sameZone, sortZones } from '../../../shared/utils/delivery-zones';
import { DEFAULT_RULES, deliverySlots, RULE_LIMITS } from '../../../shared/utils/delivery-slots';
import { formatCop, formatFriendlyDate, formatTime12 } from '../../../shared/utils/format';
import { colombianMobile } from '../../../shared/utils/phone';
import { admAsk, DISCARD_QUESTION } from '../shared/adm-ask';
import { AdmBackup } from '../shared/adm-backup';
import { AdmBar } from '../shared/adm-bar';
import { AdmErrors } from '../shared/adm-errors';
import { AdmIcon, AdmIconName } from '../shared/adm-icon';
import { AdmMoney } from '../shared/adm-money';
import { AdmPushCard } from '../shared/adm-push-card';
import { AdmSpinner } from '../shared/adm-refresh';
import { isDueOn } from '../shared/order-view';
import { FieldText, ownChanges, sameValue } from '../shared/own-changes';
import { ZoneSheet } from './zone-sheet';

type SectionId = 'contact' | 'payments' | 'shipping' | 'hours' | 'closed' | 'frying' | 'backup' | 'errors';

const SECTIONS: { id: SectionId; label: string; icon: AdmIconName; tone: string }[] = [
  { id: 'contact', label: 'Contacto', icon: 'phone', tone: 'success' },
  { id: 'payments', label: 'Pagos', icon: 'wallet', tone: 'warning' },
  { id: 'shipping', label: 'Domicilios', icon: 'truck', tone: 'blue' },
  { id: 'hours', label: 'Horario y pedidos', icon: 'clock', tone: 'tint' },
  { id: 'closed', label: 'Días cerrados', icon: 'calendar', tone: 'danger' },
  { id: 'frying', label: 'Picadas fritas', icon: 'flame', tone: 'tint' },
];
/** No lo ven los clientes: va aparte en la lista y no espera a que carguen los ajustes. */
const PRIVATE_SECTIONS: typeof SECTIONS = [
  { id: 'backup', label: 'Copia y ventas', icon: 'copy', tone: 'success' },
  { id: 'errors', label: 'Errores de la tienda', icon: 'alert', tone: 'danger' },
];

const THEMES: { value: AdminThemeChoice; label: string }[] = [
  { value: 'auto', label: 'Automática' },
  { value: 'light', label: 'Clara' },
  { value: 'dark', label: 'Oscura' },
];

/** Un día cerrado con los pedidos que ya tenía: el enlace abre los mismos que cuenta. */
export function closedDayRow(iso: string, orders: Order[]) {
  const due = orders.filter((order) => isDueOn(order, iso)).length;
  return {
    iso,
    label: formatFriendlyDate(iso),
    link: due > 0 ? { text: `${due === 1 ? 'Ver el pedido' : `Ver los ${due} pedidos`} de ese día`, params: { dia: iso } } : null,
  };
}

const pesos = (value: unknown) => formatCop(Number(value));
const hour = (value: unknown) => formatTime12(String(value));

const HOURS = deliverySlots(RULE_LIMITS).map((value) => ({ value, label: hour(value) }));
const LEAD_DAYS = Array.from({ length: RULE_LIMITS.leadDays }, (_, i) => ({ value: i + 1, label: i ? `${i + 1} días` : '1 día' }));

/** Cada ajuste: dónde está en el formulario y cómo se nombra si otra persona también lo cambió. */
const FIELDS: Record<keyof SettingsColumns, FieldText & { control: string }> = {
  whatsapp_number: { control: 'contact.whatsappNumber', label: 'el WhatsApp' },
  nequi: { control: 'payments.nequi', label: 'el Nequi' },
  bancolombia_account: { control: 'payments.bancolombiaAccount', label: 'la cuenta de Bancolombia' },
  bancolombia_holder: { control: 'payments.bancolombiaHolder', label: 'el titular de Bancolombia' },
  shipping_origin_label: { control: 'shipping.origin.label', label: 'el nombre del punto de producción' },
  shipping_origin_lat: { control: 'shipping.origin.lat', label: 'la ubicación del punto de producción' },
  shipping_origin_lng: { control: 'shipping.origin.lng', label: 'la ubicación del punto de producción' },
  shipping_free_radius_km: { control: 'shipping.freeRadiusKm', label: 'el radio del centro', show: (km) => `${km} km` },
  shipping_local_cost: { control: 'shipping.localCost', label: 'el domicilio del centro', show: pesos },
  shipping_malambo_cost: { control: 'shipping.malamboCost', label: 'el domicilio del resto de Malambo', show: pesos },
  shipping_soledad_cost: { control: 'shipping.soledadCost', label: 'el domicilio a Soledad', show: pesos },
  shipping_far_cost: { control: 'shipping.farCost', label: 'el domicilio a Barranquilla y otros', show: pesos },
  fry_price_per_100: { control: 'frying.pricePer100', label: 'el precio de las fritas', show: pesos },
  delivery_first_time: { control: 'rules.firstTime', label: 'la primera hora de entrega', show: hour },
  delivery_last_time: { control: 'rules.lastTime', label: 'la última hora de entrega', show: hour },
  min_lead_days: { control: 'rules.leadDays', label: 'los días de anticipación' },
  max_per_product: { control: 'rules.maxPerProduct', label: 'el máximo por producto' },
};
const COLUMNS = Object.keys(FIELDS) as (keyof SettingsColumns)[];

@Component({
  selector: 'app-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, RouterLink, AdmBackup, AdmBar, AdmErrors, AdmIcon, AdmMoney, AdmPushCard, AdmSpinner, ZoneSheet],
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
            @for (section of sections(); track section.id) {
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
          <h2 class="adm-group-title">Tu información</h2>
          <div class="adm-group">
            @for (section of privateSections; track section.id) {
              <a routerLink="." [queryParams]="{ seccion: section.id }" class="adm-cell adm-cell-icon" (click)="fromList = true">
                <span class="adm-glyph" [class]="'adm-tone-' + section.tone"><adm-icon [name]="section.icon" /></span>
                <span class="adm-cell-main">{{ section.label }}</span>
                <adm-icon name="chevron" class="adm-chevron" />
              </a>
            }
          </div>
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
    } @else if (meta()?.id === 'backup') {
      <adm-backup />
    } @else if (meta()?.id === 'errors') {
      <adm-errors />
    } @else if (loading()) {
      <div class="adm-loading"><adm-spinner /></div>
    } @else {
      <div class="mt-5">
        @switch (meta()?.id) {
          @case ('contact') {
            <div formGroupName="contact" class="adm-group">
              <label class="adm-cell">
                <span class="adm-field-label">WhatsApp</span>
                <input type="tel" formControlName="whatsappNumber" placeholder="300 123 4567" class="adm-field" />
              </label>
            </div>
            <p class="adm-group-foot">El celular donde te escriben tus clientes. El 57 se agrega solo.</p>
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
                <input admMoney formControlName="localCost" class="adm-field" />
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
                <input admMoney formControlName="malamboCost" class="adm-field" />
              </label>
                  <label class="adm-cell">
                <span class="adm-field-label">Soledad</span>
                <input admMoney formControlName="soledadCost" class="adm-field" />
              </label>
                  <label class="adm-cell">
                <span class="adm-field-label">Barranquilla y otros</span>
                <input admMoney formControlName="farCost" class="adm-field" />
              </label>
                </div>
                <p class="adm-group-foot">Tarifa fija por municipio. Resto de Malambo incluye Mesolandia y Caracolí.</p>
              </section>

              @if (canSetZones()) {
                <section class="adm-section">
                  <h2 class="adm-group-title">Zonas con su propia tarifa</h2>
                  <div class="adm-group">
                    @for (zone of zones(); track zone) {
                      <button type="button" class="adm-cell" (click)="openZone(zone)">
                        <span class="adm-cell-main">
                          <span class="adm-cell-title">{{ zone.name }}</span>
                          <span class="adm-cell-sub">{{ zone.town || 'Municipio' }}</span>
                        </span>
                        <span class="adm-cell-value">{{ zone.cost > 0 ? pesos(zone.cost) : 'Gratis' }}</span>
                        <adm-icon name="chevron" class="adm-chevron" />
                      </button>
                    }
                    @if (zones().length < maxZones) {
                      <button type="button" class="adm-cell adm-cell-action" (click)="openZone(null)">Añadir barrio o municipio</button>
                    }
                  </div>
                  <p class="adm-group-foot">
                    Se cobran cuando la dirección los nombra y mandan sobre las tarifas de arriba. Los pedidos que ya tengas no cambian.
                  </p>
                </section>
              }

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

          @case ('hours') {
            <div formGroupName="rules">
              <h2 class="adm-group-title">Horas de entrega</h2>
              <div class="adm-group">
                <label class="adm-cell adm-cell-select">
                  <span class="adm-field-label">Primera</span>
                  <select formControlName="firstTime">
                    @for (option of hours; track option.value) { <option [value]="option.value">{{ option.label }}</option> }
                  </select>
                  <adm-icon name="updown" />
                </label>
                <label class="adm-cell adm-cell-select">
                  <span class="adm-field-label">Última</span>
                  <select formControlName="lastTime">
                    @for (option of hours; track option.value) { <option [value]="option.value">{{ option.label }}</option> }
                  </select>
                  <adm-icon name="updown" />
                </label>
              </div>
              <p class="adm-group-foot">Tus clientes eligen una hora cada 30 minutos entre estas dos.</p>

              <section class="adm-section">
                <h2 class="adm-group-title">Cada pedido</h2>
                <div class="adm-group">
                  <label class="adm-cell adm-cell-select">
                    <span class="adm-field-label">Anticipación</span>
                    <select formControlName="leadDays">
                      @for (option of leadOptions; track option.value) { <option [ngValue]="option.value">{{ option.label }}</option> }
                    </select>
                    <adm-icon name="updown" />
                  </label>
                  <label class="adm-cell">
                    <span class="adm-field-label">Máximo por producto</span>
                    <input type="number" inputmode="numeric" min="1" [max]="limits.maxPerProduct" step="1" formControlName="maxPerProduct" class="adm-field" />
                  </label>
                </div>
                <p class="adm-group-foot">{{ leadExample() }} Los pedidos que ya tengas no cambian.</p>
              </section>
            </div>
          }

          @case ('closed') {
            <h2 class="adm-group-title">Próximos</h2>
            <div class="adm-group">
              @for (day of closedDays(); track day.iso) {
                <div class="adm-cell">
                  @if (day.link; as link) {
                    <a class="adm-cell-main -my-3 py-3" routerLink="/admin/pedidos" [queryParams]="link.params">
                      <span class="adm-cell-title">{{ day.label }}</span>
                      <span class="adm-cell-sub !text-[color:var(--adm-tint)]">{{ link.text }}</span>
                    </a>
                  } @else {
                    <span class="adm-cell-main">
                      <span class="adm-cell-title">{{ day.label }}</span>
                    </span>
                  }
                  <button type="button" class="adm-cell-danger -my-3 min-h-11 pl-3" [attr.aria-label]="'Quitar ' + day.label" (click)="openDay(day.iso)">Quitar</button>
                </div>
              } @empty {
                <p class="adm-cell adm-cell-sub">{{ loadFailed() ? 'No se pudieron cargar.' : 'Ninguno: haces entregas todos los días.' }}</p>
              }
            </div>
            <p class="adm-group-foot">Tus clientes no pueden elegir estos días. Los pedidos que ya tengas no cambian.</p>

            <section class="adm-section">
              <h2 class="adm-group-title">Cerrar otro día</h2>
              <div class="adm-group">
                <label class="adm-cell">
                  <span class="adm-field-label">Fecha</span>
                  <input
                    #dayInput
                    type="date"
                    class="adm-field"
                    [min]="firstDay"
                    [max]="lastDay"
                    [value]="pickedDay()"
                    (input)="pickedDay.set(dayInput.value)"
                    (keydown.enter)="$event.preventDefault(); closePickedDay()"
                  />
                </label>
                <button type="button" class="adm-cell adm-cell-action disabled:opacity-40" [disabled]="!pickedDay() || !!dayProblem()" (click)="closePickedDay()">
                  Agregar
                </button>
                @for (day of suggestedDays(); track day.iso) {
                  <button type="button" class="adm-cell" [attr.aria-label]="'Cerrar ' + day.label" (click)="closeDay(day.iso)">
                    <span class="adm-cell-main">{{ day.label }}</span>
                    <adm-icon name="plus" class="adm-cell-action" />
                  </button>
                }
              </div>
              @if (dayProblem()) {
                <p class="adm-form-error" role="status">{{ dayProblem() }}</p>
              }
            </section>
          }

          @case ('frying') {
            <div formGroupName="frying" class="adm-group">
              <label class="adm-cell">
                <span class="adm-field-label">Cada 100 unidades</span>
                <input admMoney formControlName="pricePer100" class="adm-field" />
              </label>
            </div>
            <p class="adm-group-foot">
              Se cobra completo por cada 100 unidades o fracción: {{ fryExample() }}
              Solo para pasabocas de fiesta; los desayunos se entregan congelados.
            </p>
          }
        }
        @if (form.dirty && form.invalid) {
          <p class="adm-form-error">
            {{ invalidText() }}
          </p>
        }
      </div>
    }
    </form>

    @if (editingZone(); as editing) {
      <app-zone-sheet
        [zone]="editing.zone"
        [others]="editing.others"
        (save)="putZone($event, editing.zone)"
        (remove)="removeZone(editing.zone)"
        (closed)="editingZone.set(null)"
      />
    }
  `,
})
export class Settings implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly settingsService = inject(BusinessSettingsService);

  private readonly auth = inject(AuthService);
  private readonly push = inject(AdminPushService);
  private readonly orders = inject(AdminOrdersStore);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  readonly theme = inject(AdminThemeService);

  /** Sin la migración 20270102 no hay dónde guardar los días cerrados: no se muestran. */
  private readonly canCloseDays = signal(true);
  /** Lo mismo con el horario y los máximos (migración 20270106). */
  private readonly canSetRules = signal(true);
  /** Y con las zonas (migración 20270109). */
  protected readonly canSetZones = signal(true);
  readonly sections = computed(() =>
    SECTIONS.filter((s) => (s.id !== 'closed' || this.canCloseDays()) && (s.id !== 'hours' || this.canSetRules())),
  );
  readonly hours = HOURS;
  readonly leadOptions = LEAD_DAYS;
  readonly limits = RULE_LIMITS;
  protected readonly maxZones = MAX_ZONES;
  protected readonly pesos = pesos;
  readonly privateSections = PRIVATE_SECTIONS;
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
  readonly meta = computed(
    () => [...this.sections(), ...PRIVATE_SECTIONS].find((s) => s.id === this.params().get('seccion')) ?? null,
  );

  readonly form = this.fb.nonNullable.group({
    contact: this.fb.nonNullable.group({
      // Uno ya guardado que no sirve no impide cambiar lo demás: solo se exige al escribirlo.
      whatsappNumber: ['', (control: AbstractControl<string>) =>
        colombianMobile(control.value) || (control.pristine && control.value) ? null : { notMobile: true }],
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
    rules: this.fb.nonNullable.group({
      firstTime: DEFAULT_RULES.firstTime,
      lastTime: DEFAULT_RULES.lastTime,
      leadDays: DEFAULT_RULES.leadDays,
      maxPerProduct: [DEFAULT_RULES.maxPerProduct, [
        Validators.required, Validators.min(1), Validators.max(RULE_LIMITS.maxPerProduct), Validators.pattern(/^\d+$/),
      ]],
    }, {
      validators: (group: AbstractControl<{ firstTime: string; lastTime: string }>) =>
        group.value.firstTime <= group.value.lastTime ? null : { hoursReversed: true },
    }),
    closedDates: this.fb.nonNullable.control<string[]>([]),
    zones: this.fb.nonNullable.control<DeliveryZone[]>([]),
  });

  /** Lo guardado que esta pantalla tenía al empezar a editar: lo distinto es lo que cambió esta persona. */
  private seen = settingsColumns(this.formSettings());
  private seenClosedDates: readonly string[] = [];
  private seenZones: readonly DeliveryZone[] = [];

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

  /** «Quien pida hoy recibe desde mañana.» */
  readonly leadExample = computed(() => {
    const day = firstOpenDeliveryIso(this.closedDates(), new Date(), this.formValue().rules?.leadDays);
    const when = day === earliestDeliveryIso() ? 'mañana' : `el ${formatFriendlyDate(day, new Date(0)).toLowerCase()}`;
    return `Quien pida hoy recibe desde ${when}.`;
  });

  readonly firstDay = earliestDeliveryIso();
  readonly lastDay = latestDeliveryIso();
  /** Fecha elegida que todavía no está en la lista. */
  readonly pickedDay = signal('');

  private readonly closedDates = computed(() => upcomingClosedDates(this.formValue().closedDates ?? []));
  readonly closedDays = computed(() => this.closedDates().map((iso) => closedDayRow(iso, this.orders.orders())));
  readonly suggestedDays = computed(() =>
    this.closedDates().length < MAX_CLOSED_DATES
      ? nearbyHolidays(this.closedDates()).map((iso) => ({ iso, label: formatFriendlyDate(iso) }))
      : [],
  );
  readonly dayProblem = computed(() => {
    const day = this.pickedDay();
    if (!day) {
      return '';
    }
    if (day < this.firstDay || day > this.lastDay) {
      return 'Elige un día desde mañana y hasta dentro de un año.';
    }
    if (this.closedDates().includes(day)) {
      return 'Ese día ya está en la lista.';
    }
    return this.closedDates().length >= MAX_CLOSED_DATES
      ? `Puedes cerrar hasta ${MAX_CLOSED_DATES} días. Quita alguno para agregar otro.`
      : '';
  });

  readonly zones = computed(() => sortZones(this.formValue().zones ?? []));
  /** La hoja abierta: la zona que cambia (`null` si es nueva) y las demás. */
  readonly editingZone = signal<{ zone: DeliveryZone | null; others: DeliveryZone[] } | null>(null);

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
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void this.catchUp();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    inject(DestroyRef).onDestroy(() => document.removeEventListener('visibilitychange', onVisible));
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
      admAsk(DISCARD_QUESTION)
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

  invalidText(): string {
    const { contact, rules } = this.form.controls;
    if (contact.invalid) {
      return 'El WhatsApp debe ser un celular colombiano: 10 números que empiezan por 3.';
    }
    if (rules.hasError('hoursReversed')) {
      return 'La última hora de entrega no puede ser antes de la primera.';
    }
    return rules.invalid
      ? `El máximo por producto va de 1 a ${RULE_LIMITS.maxPerProduct}.`
      : 'Revisa los datos: falta alguno o no es válido.';
  }

  closePickedDay(): void {
    if (this.pickedDay() && !this.dayProblem()) {
      this.closeDay(this.pickedDay());
      this.pickedDay.set('');
    }
  }

  closeDay(iso: string): void {
    this.setClosedDates([...this.closedDates(), iso]);
  }

  openDay(iso: string): void {
    this.setClosedDates(this.closedDates().filter((day) => day !== iso));
  }

  private setClosedDates(days: string[]): void {
    this.form.controls.closedDates.setValue(upcomingClosedDates(days));
    this.form.controls.closedDates.markAsDirty();
  }

  openZone(zone: DeliveryZone | null): void {
    this.editingZone.set({ zone, others: this.zones().filter((other) => other !== zone) });
  }

  /** Pone la zona de la hoja, en lugar de la que se abrió. */
  putZone(zone: DeliveryZone, old: DeliveryZone | null): void {
    this.setZones([...this.withoutZone(old).filter((other) => !sameZone(other, zone)), zone]);
  }

  removeZone(zone: DeliveryZone | null): void {
    this.setZones(this.withoutZone(zone));
  }

  /** Con la hoja abierta la lista pudo volver a cargarse: se busca por nombre. */
  private withoutZone(zone: DeliveryZone | null): DeliveryZone[] {
    return this.zones().filter((other) => !zone || !sameZone(other, zone));
  }

  private setZones(zones: DeliveryZone[]): void {
    this.form.controls.zones.setValue(zones);
    this.form.controls.zones.markAsDirty();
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

  /**
   * De vuelta en la app (puede quedar abierta días): trae lo que otra persona
   * cambió, sin tocar lo que esta tiene a medias.
   */
  private async catchUp(): Promise<void> {
    if (this.loading() || this.saving()) {
      return;
    }
    if (this.loadFailed()) {
      return this.load();
    }
    const now = await this.settingsService.get().catch(() => null); // al guardar se vuelve a leer
    if (!now || this.saving()) {
      return;
    }
    this.bring(now, this.seen);
    if (this.form.controls.closedDates.dirty) {
      const mine = mergeClosedDates(now.closedDates ?? [], this.seenClosedDates, this.form.controls.closedDates.value);
      this.form.controls.closedDates.setValue(mine);
      this.seenClosedDates = now.closedDates ?? [];
    } else {
      this.showClosedDates(now.closedDates ?? []);
    }
    if (this.form.controls.zones.dirty) {
      this.form.controls.zones.setValue(mergeZones(now.zones ?? [], this.seenZones, this.form.controls.zones.value));
      this.seenZones = now.zones ?? [];
    } else {
      this.showZones(now.zones ?? []);
    }
  }

  /** Pone lo guardado en lo que sigue igual que en `base`. */
  private bring(saved: BusinessSettings, base: SettingsColumns): void {
    const mine = settingsColumns(this.formSettings());
    const latest = settingsColumns(saved);
    for (const column of COLUMNS.filter((c) => sameValue(mine[c], base[c]))) {
      this.seen = { ...this.seen, [column]: latest[column] };
      const control = this.form.get(FIELDS[column].control);
      if (control && !sameValue(control.value, latest[column])) {
        control.setValue(latest[column]);
      }
    }
  }

  async save(): Promise<void> {
    if (this.form.invalid || this.loadFailed() || this.saving()) {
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
      // Solo lo que se cambió, y sobre lo de ahora: otra persona pudo cambiar algo mientras tanto.
      const mine = this.formSettings();
      const sent = settingsColumns(mine);
      const now = await this.settingsService.get();
      const closedDates = this.form.controls.closedDates.dirty
        ? mergeClosedDates(now?.closedDates ?? [], this.seenClosedDates, mine.closedDates ?? [])
        : null;
      const zones = this.form.controls.zones.dirty ? mergeZones(now?.zones ?? [], this.seenZones, mine.zones ?? []) : null;
      let saved: BusinessSettings;
      if (now) {
        const changes = await ownChanges(this.seen, sent, settingsColumns(now), FIELDS);
        if (!changes) {
          return;
        }
        saved =
          closedDates || zones || Object.keys(changes).length > 0
            ? await this.settingsService.saveChanges({
                ...changes,
                ...(closedDates && { closed_dates: closedDates }),
                ...(zones && { shipping_zones: zones }),
              })
            : now;
      } else {
        saved = await this.settingsService.save({ ...mine, closedDates, zones });
      }
      this.bring(saved, sent);
      this.seen = settingsColumns(saved);
      this.showClosedDates(saved.closedDates ?? []);
      const zonesSaved = this.form.controls.zones.value === mine.zones;
      if (zonesSaved) {
        this.showZones(saved.zones ?? []);
      } else {
        this.seenZones = saved.zones ?? [];
      }
      const left = settingsColumns(this.formSettings());
      if (zonesSaved && COLUMNS.every((column) => sameValue(left[column], this.seen[column]))) {
        this.form.markAsPristine(); // si no, siguió escribiendo mientras se guardaba
      }
      this.success.set('Cambios guardados.');
    } catch (err) {
      console.error('No se pudo guardar la configuración', err);
      const message = err instanceof Error ? err.message : '';
      this.error.set(
        /column|schema cache/i.test(message)
          ? 'A la página le falta una actualización. Pídesela a quien te ayuda con ella.'
          : 'No se pudo guardar. Inténtalo de nuevo.',
      );
    } finally {
      this.saving.set(false);
      window.scrollTo({ top: 0, behavior: 'smooth' }); // el resultado se lee arriba
    }
  }

  /** Los ajustes como están en el formulario. */
  private formSettings(): BusinessSettings {
    const { contact, payments, shipping, frying, rules, closedDates, zones } = this.form.getRawValue();
    return { ...contact, ...payments, shipping, frying, rules, savesRules: this.canSetRules(), closedDates, zones };
  }

  private patchForm(settings: BusinessSettings | null): void {
    if (!settings) {
      return;
    }
    this.canCloseDays.set(settings.closedDates !== null);
    this.canSetRules.set(settings.savesRules);
    this.canSetZones.set(settings.zones !== null);
    this.form.patchValue({
      contact: { whatsappNumber: settings.whatsappNumber },
      payments: {
        nequi: settings.nequi,
        bancolombiaAccount: settings.bancolombiaAccount,
        bancolombiaHolder: settings.bancolombiaHolder,
      },
      shipping: settings.shipping,
      frying: settings.frying,
      rules: settings.rules,
    });
    this.seen = settingsColumns(settings);
    this.showClosedDates(settings.closedDates ?? []);
    this.showZones(settings.zones ?? []);
  }

  private showClosedDates(days: string[]): void {
    this.seenClosedDates = days;
    this.form.controls.closedDates.setValue(days);
  }

  private showZones(zones: DeliveryZone[]): void {
    this.seenZones = zones;
    this.form.controls.zones.setValue(zones);
  }
}
