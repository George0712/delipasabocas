import {
  ChangeDetectionStrategy,
  Component,
  computed,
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
  CAMPAIGN_STATUS_LABELS,
  CAMPAIGN_THEMES,
  campaignStatus,
  CampaignStatus,
  campaignTheme,
  CampaignTheme,
  campaignsOverlap,
  clampTeaserDays,
  DEFAULT_TEASER_DAYS,
  findActiveOverlap,
  teaserStartsOn,
  todayIso,
} from '../../../core/models/campaign.model';
import { Product } from '../../../core/models/product.model';
import { CampaignOverlapError, CampaignService } from '../../../core/services/campaign.service';
import { formatDateCo } from '../../../shared/utils/format';
import { ProductService } from '../../../core/services/product.service';
import { DateCoPipe } from '../../../shared/pipes/date-co.pipe';
import { AdmSheet } from '../shared/adm-sheet';
import { CouponsAdmin } from './coupons-admin';

/** Plantillas rápidas para fechas especiales en Colombia. */
const PRESETS: { name: string; headline: string; message: string; emoji: string; theme: CampaignTheme }[] = [
  { name: 'Día de la Madre', headline: 'Consiente a mamá', message: 'Combos especiales para celebrarla en familia. ¡Pide con tiempo!', emoji: '💐', theme: 'rose' },
  { name: 'Día del Padre', headline: 'Celebra a papá', message: 'Picadas para compartir con él. Cupos limitados.', emoji: '👔', theme: 'ocean' },
  { name: 'Amor y Amistad', headline: 'Comparte con los que quieres', message: 'Combos para tu amigo secreto y reuniones.', emoji: '💝', theme: 'violet' },
  { name: 'Halloween', headline: 'Pasabocas de miedo', message: 'Para la fiesta de disfraces de los niños y los grandes.', emoji: '🎃', theme: 'gold' },
  { name: 'Navidad', headline: 'Tu mesa navideña, lista', message: 'Novenas, cenas y reuniones: combos de temporada.', emoji: '🎄', theme: 'emerald' },
  { name: 'Fin de año', headline: 'Despide el año con sabor', message: 'Reserva tus combos para la noche más larga del año.', emoji: '🎆', theme: 'wine' },
];

@Component({
  selector: 'app-campaigns-admin',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, RouterLink, DateCoPipe, AdmSheet, CouponsAdmin],
  template: `
    <div class="adm-pagehead">
      <div>
        <h1 class="adm-heading">Campañas</h1>
        <p class="adm-subheading">Fechas especiales con banner y combos propios (una a la vez), y cupones de domicilio gratis.</p>
      </div>
      <button type="button" (click)="openCreate()" class="adm-btn-primary shrink-0">
        <svg viewBox="0 0 24 24" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2.5">
          <path d="M12 5v14M5 12h14" stroke-linecap="round" />
        </svg>
        Nueva
      </button>
    </div>

    <section class="adm-surface-inset mb-5 px-4 py-3.5" aria-labelledby="campaigns-guide-title">
      <p id="campaigns-guide-title" class="adm-text text-sm font-semibold">¿Cómo funciona?</p>
      <ol class="adm-steps">
        <li>
          <span class="adm-step-num" aria-hidden="true">1</span>
          <span>Crea la campaña con sus fechas. Solo puede haber una activa a la vez: sus fechas no pueden cruzarse con las de otra.</span>
        </li>
        <li>
          <span class="adm-step-num" aria-hidden="true">2</span>
          <span>
            En <a routerLink="/admin/productos" class="adm-text-primary font-semibold underline">Productos</a>
            crea los combos y asígnales la campaña.
          </span>
        </li>
        <li>
          <span class="adm-step-num" aria-hidden="true">3</span>
          <span>Unos días antes se anuncia como «Próximamente»: tus clientes ven los combos y sus precios, pero aún no pueden pedirlos.</span>
        </li>
        <li>
          <span class="adm-step-num" aria-hidden="true">4</span>
          <span>Mientras esté vigente, verán el banner y la sección especial. Al terminar, esos combos se ocultan solos.</span>
        </li>
      </ol>
    </section>

    @if (notice()) {
      <p class="adm-alert adm-alert-warning mb-4">{{ notice() }}</p>
    }

    @if (loading()) {
      <p class="adm-text-muted text-sm">Cargando...</p>
    } @else if (campaigns().length === 0) {
      <div class="adm-card p-8 text-center">
        <p class="text-3xl">🎁</p>
        <p class="adm-text mt-2 text-sm font-semibold">Aún no tienes campañas</p>
        <p class="adm-text-muted mt-1 text-xs">Crea una para el Día de la Madre, Navidad o cualquier fecha especial.</p>
      </div>
    } @else {
      <div class="adm-stagger grid grid-cols-1 gap-4 md:grid-cols-2">
        @for (campaign of campaigns(); track campaign.id) {
          <div class="adm-card overflow-hidden">
            <div class="relative px-5 py-4 text-white" [style.background]="themeOf(campaign).gradient">
              <span class="absolute right-4 top-3 text-4xl opacity-90">{{ campaign.emoji }}</span>
              <p class="text-[11px] font-semibold uppercase tracking-widest text-white/75">{{ campaign.name }}</p>
              <p class="mt-0.5 pr-12 text-lg font-extrabold leading-tight">{{ campaign.headline }}</p>
              @if (campaign.message) {
                <p class="mt-1 line-clamp-2 pr-12 text-xs text-white/85">{{ campaign.message }}</p>
              }
            </div>
            <div class="space-y-3 p-4">
              <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span class="adm-text-secondary">
                  {{ campaign.startsOn | dateCo }} → {{ campaign.endsOn | dateCo }}
                </span>
                <span class="adm-badge" [class]="statusBadge(statusOf(campaign))">
                  {{ statusLabels[statusOf(campaign)] }}
                </span>
              </div>
              @if (announceLine(campaign); as line) {
                <p class="adm-text-secondary text-xs">{{ line }}</p>
              }
              <p class="adm-text-muted text-xs">
                {{ productCount(campaign.id) }}
                {{ productCount(campaign.id) === 1 ? 'combo asignado' : 'combos asignados' }}
                @if (productCount(campaign.id) === 0) {
                  · <a routerLink="/admin/productos" class="adm-text-primary font-semibold">asignar combos</a>
                }
              </p>
              <div class="flex items-center gap-2">
                <button type="button" (click)="openEdit(campaign)" class="adm-btn-ghost flex-1">Editar</button>
                <button
                  type="button"
                  (click)="toggle(campaign)"
                  class="flex-1"
                  [class.adm-btn-soft-warning]="campaign.active"
                  [class.adm-btn-soft-success]="!campaign.active"
                >
                  {{ campaign.active ? 'Pausar' : 'Activar' }}
                </button>
                <button type="button" (click)="remove(campaign)" class="adm-btn-danger" aria-label="Eliminar">
                  <svg viewBox="0 0 24 24" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" stroke-linecap="round" stroke-linejoin="round" /></svg>
                </button>
              </div>
            </div>
          </div>
        }
      </div>
    }

    <adm-coupons class="mt-4 block" />

    @if (showForm()) {
      <adm-sheet #sheet labelledBy="campaign-form-title" (closed)="closeForm()">
          <div class="p-6 pt-2 sm:pt-7">
            <h2 id="campaign-form-title" class="adm-sheet-title mb-4">
              {{ editingId() ? 'Editar campaña' : 'Nueva campaña' }}
            </h2>

            @if (!editingId()) {
              <p class="adm-label">Plantillas rápidas</p>
              <div class="mb-4 flex flex-wrap gap-2">
                @for (preset of presets; track preset.name) {
                  <button type="button" (click)="applyPreset(preset)" class="adm-chip text-xs">
                    {{ preset.emoji }} {{ preset.name }}
                  </button>
                }
              </div>
            }

            <!-- Vista previa del banner -->
            <div class="relative mb-4 overflow-hidden rounded-2xl px-5 py-4 text-white" [style.background]="previewTheme().gradient">
              <span class="absolute right-4 top-3 text-4xl">{{ preview().emoji || '🎁' }}</span>
              <p class="text-[11px] font-semibold uppercase tracking-widest text-white/75">{{ preview().name || 'Nombre de la campaña' }}</p>
              <p class="mt-0.5 pr-12 text-lg font-extrabold leading-tight">{{ preview().headline || 'Titular del banner' }}</p>
              <p class="mt-1 pr-12 text-xs text-white/85">{{ preview().message || 'Mensaje que invita a comprar.' }}</p>
            </div>

            <form [formGroup]="form" (ngSubmit)="save()" class="space-y-3">
              <div class="grid grid-cols-[1fr_5rem] gap-3">
                <label class="block">
                  <span class="adm-label">Nombre interno</span>
                  <input type="text" formControlName="name" placeholder="Día de la Madre" class="adm-input" />
                </label>
                <label class="block">
                  <span class="adm-label">Emoji</span>
                  <input type="text" formControlName="emoji" maxlength="4" class="adm-input text-center text-lg" />
                </label>
              </div>

              <label class="block">
                <span class="adm-label">Titular del banner</span>
                <input type="text" formControlName="headline" placeholder="Consiente a mamá" class="adm-input" />
              </label>

              <label class="block">
                <span class="adm-label">Mensaje</span>
                <textarea formControlName="message" rows="2" placeholder="Combos especiales para celebrarla. ¡Pide con tiempo!" class="adm-input"></textarea>
              </label>

              <div>
                <span class="adm-label">Color</span>
                <div class="flex flex-wrap gap-2">
                  @for (theme of themes; track theme.id) {
                    <button
                      type="button"
                      (click)="form.controls.theme.setValue(theme.id)"
                      [attr.aria-label]="theme.label"
                      [title]="theme.label"
                      class="h-9 w-9 rounded-full transition"
                      [style.background]="theme.gradient"
                      [style.box-shadow]="form.controls.theme.value === theme.id ? '0 0 0 3px var(--adm-surface), 0 0 0 5px ' + theme.accent : 'none'"
                    ></button>
                  }
                </div>
              </div>

              <div class="grid grid-cols-2 gap-3">
                <label class="block">
                  <span class="adm-label">Desde</span>
                  <input type="date" formControlName="startsOn" class="adm-input" />
                </label>
                <label class="block">
                  <span class="adm-label">Hasta</span>
                  <input type="date" formControlName="endsOn" class="adm-input" />
                </label>
              </div>

              @if (overlap(); as other) {
                <p class="adm-alert adm-alert-warning text-xs" role="alert">
                  Se cruza con «{{ other.name }}» ({{ other.startsOn | dateCo }} → {{ other.endsOn | dateCo }}).
                  Solo puede haber una campaña activa a la vez: cambia las fechas o pausa una de las dos.
                </p>
              }

              <div>
                <span class="adm-label" id="teaser-days-label">Anunciar antes como «Próximamente»</span>
                <div class="flex flex-wrap gap-2" role="radiogroup" aria-labelledby="teaser-days-label">
                  @for (option of teaserOptions(); track option.days) {
                    <button
                      type="button"
                      role="radio"
                      class="adm-chip text-xs"
                      [class.adm-chip-active]="form.controls.teaserDays.value === option.days"
                      [attr.aria-checked]="form.controls.teaserDays.value === option.days"
                      (click)="form.controls.teaserDays.setValue(option.days)"
                    >
                      {{ option.label }}
                    </button>
                  }
                </div>
                <p class="adm-text-muted mt-1.5 text-xs">{{ teaserHint() }}</p>
              </div>

              <label class="adm-checkbox-row">
                <span class="adm-text-secondary text-sm font-medium">Activa (se muestra en las fechas indicadas)</span>
                <input type="checkbox" formControlName="active" />
              </label>

              @if (error()) {
                <p class="adm-alert adm-alert-error text-xs">{{ error() }}</p>
              }

              <div class="flex justify-end gap-2 pt-2">
                <button type="button" (click)="sheet.dismiss()" class="adm-btn-ghost">Cancelar</button>
                <button type="submit" [disabled]="form.invalid || saving() || !!overlap()" class="adm-btn-primary disabled:opacity-40">
                  {{ saving() ? 'Guardando...' : editingId() ? 'Guardar' : 'Crear campaña' }}
                </button>
              </div>
            </form>
          </div>
      </adm-sheet>
    }
  `,
})
export class CampaignsAdmin implements OnInit {
  private readonly campaignService = inject(CampaignService);
  private readonly productService = inject(ProductService);
  private readonly fb = inject(FormBuilder);

  readonly themes = CAMPAIGN_THEMES;
  readonly presets = PRESETS;
  readonly statusLabels = CAMPAIGN_STATUS_LABELS;

  readonly campaigns = signal<Campaign[]>([]);
  readonly products = signal<Product[]>([]);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly showForm = signal(false);
  private readonly sheet = viewChild(AdmSheet);
  readonly editingId = signal<string | null>(null);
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

  async ngOnInit(): Promise<void> {
    try {
      const [campaigns, products] = await Promise.all([
        this.campaignService.getAll(),
        this.productService.getAll().catch(() => [] as Product[]),
      ]);
      this.campaigns.set(campaigns);
      this.products.set(products);
    } catch (err) {
      console.error(err);
      this.notice.set(
        'No se pudieron cargar las campañas. Si es la primera vez, aplica la migración de supabase/migrations en Supabase.',
      );
    } finally {
      this.loading.set(false);
    }
  }

  themeOf(campaign: Campaign) {
    return campaignTheme(campaign.theme);
  }

  statusOf(campaign: Campaign): CampaignStatus {
    return campaignStatus(campaign);
  }

  statusBadge(status: CampaignStatus): string {
    const map: Record<CampaignStatus, string> = {
      live: 'adm-badge adm-badge-success',
      announced: 'adm-badge adm-badge-accent',
      scheduled: 'adm-badge adm-badge-info',
      ended: 'adm-badge adm-badge-muted',
      paused: 'adm-badge adm-badge-warning',
    };
    return map[status];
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
    this.showForm.set(true);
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
    this.showForm.set(true);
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

    this.saving.set(true);
    this.error.set(null);
    try {
      const saved = await this.campaignService.save({ ...v, id: this.editingId() });
      this.campaigns.update((list) => {
        const exists = list.some((c) => c.id === saved.id);
        return exists ? list.map((c) => (c.id === saved.id ? saved : c)) : [saved, ...list];
      });
      this.closeSheet();
    } catch (err) {
      console.error(err);
      this.error.set(
        err instanceof CampaignOverlapError
          ? 'Se cruza con otra campaña activa. Solo puede haber una a la vez: cambia las fechas o pausa la otra.'
          : 'No se pudo guardar la campaña. Verifica la conexión y la migración.',
      );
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

  async remove(campaign: Campaign): Promise<void> {
    const ok = confirm(
      `¿Eliminar la campaña "${campaign.name}"? Sus combos quedarán como productos normales (puedes ocultarlos).`,
    );
    if (!ok) {
      return;
    }
    try {
      await this.campaignService.remove(campaign.id);
      this.campaigns.update((list) => list.filter((c) => c.id !== campaign.id));
    } catch (err) {
      console.error(err);
      this.notice.set('No se pudo eliminar la campaña.');
    }
  }
}
