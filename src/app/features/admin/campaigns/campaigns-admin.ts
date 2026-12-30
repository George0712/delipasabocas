import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  OnInit,
  signal,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';

import {
  addDaysIso,
  Campaign,
  CAMPAIGN_COLORS,
  CAMPAIGN_OCCASIONS,
  CAMPAIGN_STATUS_LABELS,
  campaignSkinVars,
  campaignStatus,
  CampaignStatus,
  campaignTheme,
  CampaignTheme,
  campaignsOverlap,
  clampTeaserDays,
  DEFAULT_TEASER_DAYS,
  findActiveOverlap,
  splitHeadline,
  teaserStartsOn,
  todayIso,
} from '../../../core/models/campaign.model';
import { Product } from '../../../core/models/product.model';
import { CampaignOverlapError, CampaignService } from '../../../core/services/campaign.service';
import { formatDateCo } from '../../../shared/utils/format';
import { ProductService } from '../../../core/services/product.service';
import { DateCoPipe } from '../../../shared/pipes/date-co.pipe';
import { admAsk } from '../shared/adm-ask';
import { AdmBar } from '../shared/adm-bar';
import { AdmIcon } from '../shared/adm-icon';
import { AdmRefresh, AdmSpinner } from '../shared/adm-refresh';
import { AdmSheet } from '../shared/adm-sheet';
import { unsureSaveNotice } from '../shared/unsure-save';
import { CampaignArt, CampaignParticles } from '../../../shared/components/campaign-art/campaign-art';
import { CouponsAdmin } from './coupons-admin';

/** Plantillas rápidas para fechas especiales en Colombia. */
const PRESETS: { name: string; headline: string; message: string; emoji: string; theme: CampaignTheme }[] = [
  { name: 'Navidad', headline: 'Tu mesa navideña, lista', message: 'Novenas, cenas y reuniones: combos de temporada.', emoji: '🎄', theme: 'navidad' },
  { name: 'Fin de año', headline: 'Despide el año con sabor', message: 'Reserva tus combos para la noche más larga del año.', emoji: '🎆', theme: 'fin-de-ano' },
  { name: 'Amor y Amistad', headline: 'Comparte con los que quieres', message: 'Combos para tu amigo secreto y reuniones.', emoji: '💝', theme: 'amor' },
  { name: 'Día de la Madre', headline: 'Consiente a mamá', message: 'Combos especiales para celebrarla en familia. ¡Pide con tiempo!', emoji: '💐', theme: 'madre' },
  { name: 'Día del Padre', headline: 'Celebra a papá', message: 'Picadas para compartir con él. Cupos limitados.', emoji: '👔', theme: 'padre' },
  { name: 'Halloween', headline: 'Pasabocas de miedo', message: 'Para la fiesta de disfraces de los niños y los grandes.', emoji: '🎃', theme: 'halloween' },
];

@Component({
  selector: 'app-campaigns-admin',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, RouterLink, DateCoPipe, AdmBar, AdmIcon, AdmSheet, AdmSpinner, CouponsAdmin, CampaignArt, CampaignParticles],
  template: `
    <adm-bar heading="Campañas">
      <button type="button" class="adm-round" aria-label="Nueva campaña" (click)="openCreate()"><adm-icon name="plus" /></button>
    </adm-bar>

    <details class="adm-group adm-guide adm-wide mt-5">
      <summary class="adm-cell adm-press">
        <span class="adm-glyph adm-tone-indigo"><adm-icon name="help" /></span>
        <span class="adm-cell-main">Cómo funcionan</span>
        <adm-icon name="chevron" class="adm-chevron" />
      </summary>
      <ol>
        <li>Crea la campaña con sus fechas. Solo puede haber una activa a la vez.</li>
        <li>En <a routerLink="/admin/productos" class="adm-cell-action">Productos</a>, crea los combos y asígnales la campaña.</li>
        <li>Unos días antes se anuncia como «Próximamente»: tus clientes ven los combos y sus precios, pero aún no pueden pedirlos.</li>
        <li>Mientras está vigente, la tienda toma sus colores. Al terminar, esos combos se ocultan solos.</li>
      </ol>
    </details>

    @if (loading()) {
      <div class="adm-loading"><adm-spinner /></div>
    } @else if (loadFailed()) {
      <div class="adm-empty">
        <adm-icon name="alert" />
        <p class="adm-empty-title">No se pudieron cargar las campañas</p>
        <p class="adm-empty-text">Revisa la conexión. Tus campañas siguen guardadas.</p>
        <button type="button" class="adm-btn" (click)="load()">Reintentar</button>
      </div>
    } @else if (campaigns().length === 0) {
      <div class="adm-empty">
        <adm-icon name="campaigns" />
        <p class="adm-empty-title">Aún no tienes campañas</p>
        <p class="adm-empty-text">Crea una para el Día de la Madre, Navidad o cualquier fecha especial.</p>
        <button type="button" class="adm-btn" (click)="openCreate()">Nueva campaña</button>
      </div>
    } @else {
      <div class="adm-campaigns adm-rise mt-5">
        @for (campaign of campaigns(); track campaign.id) {
          <article class="adm-group">
            <button type="button" class="adm-campaign-cover app-skin app-grain" [style]="skinOf(campaign.theme)" [attr.aria-label]="'Editar ' + campaign.name" (click)="openEdit(campaign)">
              <app-campaign-art class="absolute right-3 top-2.5 h-16 w-16" [ornament]="themeOf(campaign).ornament" [stroke]="1.2" />
              <span class="block text-[13px] font-semibold text-[var(--skin-foil)]">{{ campaign.name }}</span>
              <span class="mt-0.5 block pr-16 text-[20px] font-bold leading-tight">{{ campaign.headline }}</span>
              @if (campaign.message) {
                <span class="mt-1 line-clamp-2 pr-16 text-[15px] leading-snug text-white/80">{{ campaign.message }}</span>
              }
            </button>
            <div class="adm-cell">
              <span class="adm-cell-main">
                <span class="adm-state" [class]="'adm-tone-' + statusTones[statusOf(campaign)]">{{ statusLabels[statusOf(campaign)] }}</span>
                <span class="adm-cell-sub">{{ campaign.startsOn | dateCo }} a {{ campaign.endsOn | dateCo }}</span>
                @if (announceLine(campaign); as line) {
                  <span class="adm-cell-sub">{{ line }}</span>
                }
              </span>
              <button
                type="button"
                role="switch"
                class="adm-switch"
                [attr.aria-checked]="campaign.active"
                [attr.aria-label]="campaign.name + ' activa'"
                (click)="toggle(campaign)"
              ></button>
            </div>
            <a routerLink="/admin/productos" class="adm-cell">
              <span class="adm-cell-main">Combos asignados</span>
              <span class="adm-cell-value">{{ productCount(campaign.id) || 'Ninguno' }}</span>
              <adm-icon name="chevron" class="adm-chevron" />
            </a>
          </article>
        }
      </div>
    }

    <adm-coupons #coupons class="adm-section block" [(notice)]="notice" />

    <!-- Flota: con la página desplazada, arriba no se vería. Con la hoja abierta la taparía. -->
    @if (notice() && !showForm() && !coupons.showForm()) {
      <div class="adm-toast adm-float-bottom" role="status">
        <p class="adm-toast-text"><strong>{{ notice() }}</strong></p>
        <button type="button" class="adm-toast-close" aria-label="Cerrar aviso" (click)="notice.set(null)"><adm-icon name="close" /></button>
      </div>
    }

    @if (showForm()) {
      <adm-sheet #sheet labelledBy="campaign-form-title" (closed)="closeForm()">
        <form [formGroup]="form" (ngSubmit)="save()">
          <div class="adm-sheet-bar">
            <button type="button" class="adm-round" aria-label="Cancelar" (click)="sheet.dismiss()"><adm-icon name="close" /></button>
            <h2 id="campaign-form-title" class="adm-sheet-title">{{ editingId() ? 'Editar campaña' : 'Nueva campaña' }}</h2>
            <button type="submit" class="adm-btn adm-btn-primary" [disabled]="form.invalid || saving() || !!overlap()">{{ saving() ? 'Guardando…' : 'Guardar' }}</button>
            @if (error()) {
              <p class="adm-form-error" role="alert">{{ error() }}</p>
            }
          </div>

          <!-- Vista previa de la portada en la tienda -->
          <div class="app-skin app-skin-frame app-grain rounded-[2rem] px-5 pb-5 pt-4" [style]="skinOf(previewTheme().id)">
            <app-campaign-particles [kind]="previewTheme().particles" [count]="10" />
            <app-campaign-art class="absolute right-3 top-3 h-20 w-20" [ornament]="previewTheme().ornament" [stroke]="1.3" />
            <p class="text-[10.5px] font-bold uppercase tracking-[0.2em] text-[var(--skin-foil)]">
              Edición {{ preview().name || 'Nombre de la campaña' }}
            </p>
            <p class="mt-2 pr-20 [font-family:var(--app-font-display)] text-[1.6rem] font-semibold leading-none tracking-tight">
              {{ previewHeadline()[0] }} <em class="font-normal text-[var(--skin-foil)]">{{ previewHeadline()[1] }}</em>
            </p>
            <p class="mt-2 pr-6 text-xs text-white/80">{{ preview().message || 'Mensaje que invita a comprar.' }}</p>
          </div>
          <p class="adm-group-foot">
            {{ previewTheme().occasion ? previewTheme().mood + '. La tienda entera toma estos colores mientras esté vigente.' : 'La tienda toma este color, sin los adornos de una ocasión.' }}
          </p>

          @if (!editingId()) {
            <div class="adm-filters" aria-label="Plantillas">
              @for (preset of presets; track preset.name) {
                <button type="button" (click)="applyPreset(preset)" class="adm-filter">{{ preset.emoji }} {{ preset.name }}</button>
              }
            </div>
          }

          <div class="adm-group adm-section">
            <label class="adm-cell">
              <span class="adm-field-label">Nombre</span>
              <input type="text" formControlName="name" placeholder="Día de la Madre" class="adm-field" />
            </label>
            <label class="adm-cell">
              <span class="adm-field-label">Emoji</span>
              <input type="text" formControlName="emoji" maxlength="4" class="adm-field" />
            </label>
            <label class="adm-cell">
              <span class="adm-field-label">Titular</span>
              <input type="text" formControlName="headline" placeholder="Consiente a mamá" class="adm-field" />
            </label>
            <label class="adm-cell">
              <span class="sr-only">Mensaje</span>
              <textarea formControlName="message" rows="2" placeholder="Mensaje: combos especiales para celebrarla" class="adm-field adm-field-wide"></textarea>
            </label>
          </div>

          <section class="adm-section" role="radiogroup" aria-labelledby="campaign-theme-label">
            <h3 id="campaign-theme-label" class="adm-group-title">Tema</h3>
            <div class="grid grid-cols-3 gap-2.5">
              @for (theme of occasions; track theme.id) {
                <button
                  type="button"
                  role="radio"
                  [attr.aria-checked]="form.controls.theme.value === theme.id"
                  (click)="form.controls.theme.setValue(theme.id)"
                  class="app-skin flex flex-col items-start rounded-[18px] p-3 text-left transition active:scale-95"
                  [style]="skinOf(theme.id)"
                  [style.box-shadow]="form.controls.theme.value === theme.id ? '0 0 0 2px var(--adm-bg), 0 0 0 4px var(--adm-tint)' : 'none'"
                >
                  <app-campaign-art class="h-10 w-10" [ornament]="theme.ornament" [stroke]="1.1" />
                  <span class="mt-1.5 text-[13px] font-semibold leading-tight">{{ theme.label }}</span>
                </button>
              }
            </div>
            <div class="mt-4 flex flex-wrap gap-3 px-1">
              @for (theme of colors; track theme.id) {
                <button
                  type="button"
                  role="radio"
                  [attr.aria-checked]="form.controls.theme.value === theme.id"
                  (click)="form.controls.theme.setValue(theme.id)"
                  [attr.aria-label]="theme.label"
                  [title]="theme.label"
                  class="h-9 w-9 rounded-full transition active:scale-90"
                  [style.background]="theme.gradient"
                  [style.box-shadow]="form.controls.theme.value === theme.id ? '0 0 0 2px var(--adm-bg), 0 0 0 4px var(--adm-tint)' : 'none'"
                ></button>
              }
            </div>
          </section>

          <div class="adm-group adm-section">
            <label class="adm-cell">
              <span class="adm-field-label">Desde</span>
              <input type="date" formControlName="startsOn" class="adm-field" />
            </label>
            <label class="adm-cell">
              <span class="adm-field-label">Hasta</span>
              <input type="date" formControlName="endsOn" class="adm-field" />
            </label>
            <label class="adm-cell adm-cell-select">
              <span class="adm-field-label">Anunciar antes</span>
              <select [value]="form.controls.teaserDays.value" (change)="form.controls.teaserDays.setValue(+$any($event.target).value)">
                @for (option of teaserOptions(); track option.days) {
                  <option [value]="option.days" [selected]="form.controls.teaserDays.value === option.days">{{ option.label }}</option>
                }
              </select>
              <adm-icon name="updown" />
            </label>
          </div>
          @if (overlap(); as other) {
            <p class="adm-form-error" role="alert">
              Se cruza con «{{ other.name }}» ({{ other.startsOn | dateCo }} a {{ other.endsOn | dateCo }}).
              Cambia las fechas o pausa una de las dos.
            </p>
          } @else {
            <p class="adm-group-foot">{{ teaserHint() }}</p>
          }

          <div class="adm-group adm-section">
            <label class="adm-cell">
              <span class="adm-cell-main">Activa</span>
              <input type="checkbox" role="switch" class="adm-switch" formControlName="active" />
            </label>
          </div>
          <p class="adm-group-foot">Se muestra solo en las fechas indicadas.</p>


          @if (editingId()) {
            <div class="adm-group adm-section">
              <button type="button" class="adm-cell adm-cell-center adm-cell-danger" [disabled]="saving()" (click)="removeEditing()">Eliminar campaña</button>
            </div>
          }
        </form>
      </adm-sheet>
    }
  `,
})
export class CampaignsAdmin implements OnInit {
  private readonly campaignService = inject(CampaignService);
  private readonly productService = inject(ProductService);
  private readonly fb = inject(FormBuilder);

  readonly occasions = CAMPAIGN_OCCASIONS;
  readonly colors = CAMPAIGN_COLORS;
  readonly presets = PRESETS;
  readonly statusTones: Record<CampaignStatus, string> = {
    live: 'success',
    announced: 'accent',
    scheduled: 'info',
    ended: 'muted',
    paused: 'warning',
  };
  readonly statusLabels = CAMPAIGN_STATUS_LABELS;

  readonly campaigns = signal<Campaign[]>([]);
  readonly products = signal<Product[]>([]);
  readonly loading = signal(true);
  /** Falló la primera lectura: no se sabe si hay campañas. */
  readonly loadFailed = signal(false);
  private loadedOnce = false;
  readonly saving = signal(false);
  readonly showForm = signal(false);
  private readonly sheet = viewChild(AdmSheet);
  readonly editingId = signal<string | null>(null);
  /** El mismo en cada intento de guardar una nueva. */
  private newId = '';
  /** Se perdió la respuesta al guardar: puede que sí haya quedado. */
  private unsure = false;
  readonly error = signal<string | null>(null);
  readonly notice = signal<string | null>(null);

  readonly form = this.fb.nonNullable.group({
    name: ['', Validators.required],
    headline: ['', Validators.required],
    message: [''],
    emoji: ['🎁'],
    theme: this.fb.nonNullable.control<CampaignTheme>('wine'),
    startsOn: ['', Validators.required],
    endsOn: ['', Validators.required],
    active: [true],
    teaserDays: [DEFAULT_TEASER_DAYS],
  });

  readonly preview = toSignal(this.form.valueChanges, { initialValue: this.form.getRawValue() });
  readonly previewTheme = computed(() => campaignTheme(this.preview().theme ?? 'wine'));
  readonly previewHeadline = computed(() => splitHeadline(this.preview().headline || 'Titular de la portada'));

  /** Otra campaña activa que se cruza con las fechas del formulario. */
  readonly overlap = computed<Campaign | null>(() => {
    const v = this.preview();
    if (!v.startsOn || !v.endsOn || v.endsOn < v.startsOn) {
      return null;
    }
    return findActiveOverlap(
      { id: this.editingId(), startsOn: v.startsOn, endsOn: v.endsOn, active: !!v.active },
      this.campaigns(),
    );
  });

  readonly teaserOptions = computed(() => {
    const current = clampTeaserDays(this.preview().teaserDays ?? DEFAULT_TEASER_DAYS);
    const days = [...new Set([0, 3, DEFAULT_TEASER_DAYS, 14, current])].sort((a, b) => a - b);
    return days.map((d) => ({ days: d, label: d === 0 ? 'Sin aviso' : d === 1 ? '1 día' : `${d} días` }));
  });

  readonly teaserHint = computed(() => {
    const v = this.preview();
    const days = clampTeaserDays(v.teaserDays ?? DEFAULT_TEASER_DAYS);
    if (days === 0 || !v.startsOn) {
      return 'Aparece de sorpresa el día que empieza.';
    }
    const from = addDaysIso(v.startsOn, -days);
    return `Tus clientes la verán desde el ${formatDateCo(from)} con sus combos y precios, sin poder pedirlos hasta el ${formatDateCo(v.startsOn)}.`;
  });

  private readonly couponList = viewChild.required(CouponsAdmin);

  constructor() {
    inject(AdmRefresh).register(() => Promise.all([this.load(), this.couponList().load()]), inject(DestroyRef));
  }

  ngOnInit(): void {
    void this.load();
  }

  /** false: no se pudo leer la lista. */
  async load(keepNotice = false): Promise<boolean> {
    this.loading.set(!this.loadedOnce);
    // Al empezar: Campañas y Cupones comparten aviso, y el éxito de una no borra el fallo de la otra.
    if (!keepNotice) {
      this.notice.set(null);
    }
    try {
      const [campaigns, products] = await Promise.all([
        this.campaignService.getAll(),
        this.productService.getAll().catch(() => [] as Product[]),
      ]);
      this.campaigns.set(campaigns);
      this.products.set(products);
      this.loadedOnce = true;
      this.loadFailed.set(false);
      return true;
    } catch (err) {
      console.error(err);
      if (this.loadedOnce) {
        this.notice.update((now) => (keepNotice && now) || 'No se pudo actualizar. Revisa la conexión e inténtalo de nuevo.');
      } else {
        this.loadFailed.set(true);
      }
      return false;
    } finally {
      this.loading.set(false);
    }
  }

  skinOf(theme: CampaignTheme): Record<string, string> {
    return campaignSkinVars(campaignTheme(theme));
  }

  themeOf(campaign: Campaign) {
    return campaignTheme(campaign.theme);
  }

  statusOf(campaign: Campaign): CampaignStatus {
    return campaignStatus(campaign);
  }

  productCount(campaignId: string): number {
    return this.products().filter((p) => p.campaignId === campaignId).length;
  }

  /** Qué ve el cliente antes de que empiece (solo programadas o anunciadas). */
  announceLine(campaign: Campaign): string | null {
    const status = this.statusOf(campaign);
    if (status !== 'scheduled' && status !== 'announced') {
      return null;
    }
    const from = teaserStartsOn(campaign);
    if (!from) {
      return 'Sin aviso previo: aparece el día que empieza.';
    }
    return status === 'announced'
      ? 'Tus clientes ya la ven como «Próximamente».'
      : `Se anuncia como «Próximamente» desde el ${formatDateCo(from)}.`;
  }

  /** Cuál de las hojas abiertas es esta: se puede cerrar mientras guarda y abrir otra. */
  private opening = 0;

  private showSheet(): void {
    this.opening++;
    // Uno viejo reaparecería al cerrar la hoja, como si fallara lo que se acaba de hacer en ella.
    this.notice.set(null);
    this.showForm.set(true);
  }

  openCreate(): void {
    // Propone dos semanas que no se crucen con las campañas activas.
    let startsOn = todayIso();
    let endsOn = addDaysIso(startsOn, 14);
    const byStart = [...this.campaigns()].sort((a, b) => a.startsOn.localeCompare(b.startsOn));
    for (const other of byStart) {
      if (other.active && campaignsOverlap(other, { startsOn, endsOn })) {
        startsOn = addDaysIso(other.endsOn, 1);
        endsOn = addDaysIso(startsOn, 14);
      }
    }
    this.error.set(null);
    this.editingId.set(null);
    this.newId = crypto.randomUUID();
    this.form.reset({
      name: '',
      headline: '',
      message: '',
      emoji: '🎁',
      theme: 'wine',
      startsOn,
      endsOn,
      active: true,
      teaserDays: DEFAULT_TEASER_DAYS,
    });
    this.showSheet();
  }

  openEdit(campaign: Campaign): void {
    this.error.set(null);
    this.editingId.set(campaign.id);
    this.form.reset({
      name: campaign.name,
      headline: campaign.headline,
      message: campaign.message ?? '',
      emoji: campaign.emoji,
      theme: campaign.theme,
      startsOn: campaign.startsOn,
      endsOn: campaign.endsOn,
      active: campaign.active,
      teaserDays: campaign.teaserDays,
    });
    this.showSheet();
  }

  applyPreset(preset: (typeof PRESETS)[number]): void {
    this.form.patchValue(preset);
  }

  /** Cierra la hoja con su animación (closeForm llega en su evento closed). */
  private closeSheet(): void {
    const sheet = this.sheet();
    if (sheet) {
      sheet.dismiss();
    } else {
      this.closeForm();
    }
  }

  closeForm(): void {
    this.showForm.set(false);
    if (this.unsure) {
      this.unsure = false;
      void this.load(true);
    }
  }

  async save(): Promise<void> {
    if (this.form.invalid) {
      return;
    }
    const v = this.form.getRawValue();
    if (v.endsOn < v.startsOn) {
      this.error.set('La fecha final debe ser igual o posterior a la inicial.');
      return;
    }
    if (this.overlap()) {
      return;
    }

    const opening = this.opening;
    const stillOpen = () => this.showForm() && this.opening === opening && !this.sheet()?.closing;
    const id = this.editingId();
    const newId = this.newId;
    /** Un intento anterior de esta hoja pudo quedar. */
    const retry = this.unsure;
    const name = this.campaigns().find((c) => c.id === id)?.name ?? v.name;
    this.saving.set(true);
    this.error.set(null);
    try {
      const saved = await this.campaignService.save({ ...v, id, newId });
      this.campaigns.update((list) => {
        const exists = list.some((c) => c.id === saved.id);
        return exists ? list.map((c) => (c.id === saved.id ? saved : c)) : [saved, ...list];
      });
      this.unsure = false;
      if (stillOpen()) {
        this.closeSheet();
      }
    } catch (err) {
      console.error(err);
      const known =
        err instanceof CampaignOverlapError
          ? 'Se cruza con otra campaña activa. Solo puede haber una a la vez: cambia las fechas o pausa la otra.'
          : null;
      // Si se cerró la hoja mientras guardaba, el error no puede quedar escondido ni salir en otra.
      if (stillOpen()) {
        this.unsure ||= !known;
        this.error.set(known ?? 'No se pudo guardar la campaña. Revisa la conexión e inténtalo de nuevo.');
      } else {
        if (known) {
          this.notice.set(`No se guardaron los cambios de «${name}»: ${known}`);
        } else {
          await unsureSaveNotice({
            name,
            isNew: !id && !retry,
            reload: () => this.load(),
            listed: () => this.campaigns().some((c) => c.id === newId),
            show: (text) => this.notice.set(text),
          });
        }
      }
    } finally {
      this.saving.set(false);
    }
  }

  async toggle(campaign: Campaign): Promise<void> {
    if (!campaign.active) {
      const other = findActiveOverlap({ ...campaign, active: true }, this.campaigns());
      if (other) {
        this.notice.set(
          `No se puede activar «${campaign.name}»: se cruza con «${other.name}», que está activa. Pausa esa o cambia las fechas.`,
        );
        return;
      }
    }
    this.notice.set(null);
    try {
      const updated = await this.campaignService.setActive(campaign.id, !campaign.active);
      this.campaigns.update((list) => list.map((c) => (c.id === updated.id ? updated : c)));
    } catch (err) {
      console.error(err);
      this.notice.set(
        err instanceof CampaignOverlapError
          ? `No se puede activar «${campaign.name}»: se cruza con otra campaña activa.`
          : 'No se pudo cambiar el estado de la campaña.',
      );
    }
  }

  async removeEditing(): Promise<void> {
    const campaign = this.campaigns().find((c) => c.id === this.editingId());
    if (campaign && (await this.remove(campaign))) {
      this.closeSheet();
    }
  }

  /** false: se arrepintió. */
  private async remove(campaign: Campaign): Promise<boolean> {
    // Vigente, anunciada o programada: los clientes la ven o la verán.
    const status = this.statusOf(campaign);
    if (status !== 'paused' && status !== 'ended') {
      this.notice.set(`«${campaign.name}» está activa: páusala primero y luego podrás eliminarla.`);
      return true;
    }
    const ok = await admAsk({
      title: `¿Eliminar «${campaign.name}»?`,
      text: 'Sus combos se ocultan de la tienda, pero siguen en Productos.',
      ok: 'Eliminar',
      danger: true,
    });
    if (!ok) {
      return false;
    }
    this.notice.set(null);
    try {
      await this.campaignService.remove(campaign.id);
      this.campaigns.update((list) => list.filter((c) => c.id !== campaign.id));
      // El servidor ocultó sus combos: se recargan para verlos ya sin campaña.
      void this.productService
        .getAll()
        .then((list) => this.products.set(list))
        .catch(() => undefined);
    } catch (err) {
      console.error(err);
      this.notice.set(
        /campaign_active/.test(err instanceof Error ? err.message : '')
          ? `«${campaign.name}» está activa: páusala primero y luego podrás eliminarla.`
          : 'No se pudo eliminar la campaña.',
      );
    }
    return true;
  }
}
