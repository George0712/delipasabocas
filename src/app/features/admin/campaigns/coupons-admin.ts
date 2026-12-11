import {
  ChangeDetectionStrategy,
  Component,
  inject,
  OnInit,
  signal,
  viewChild,
} from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';

import {
  Coupon,
  COUPON_CODE_MIN_NEW,
  COUPON_CODE_PATTERN,
  COUPON_STATUS_LABELS,
  couponStatus,
  CouponStatus,
  normalizeCouponCode,
} from '../../../core/models/coupon.model';
import { CouponService } from '../../../core/services/coupon.service';
import { CopPipe } from '../../../shared/pipes/cop.pipe';
import { DateCoPipe } from '../../../shared/pipes/date-co.pipe';
import { AdmIcon } from '../shared/adm-icon';
import { AdmSheet } from '../shared/adm-sheet';

/** Sin letras que se confunden al dictarlas (O/0, I/1). */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Cupones de domicilio gratis: se crean aquí y el cliente los escribe en Entrega. */
@Component({
  selector: 'adm-coupons',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, CopPipe, DateCoPipe, AdmIcon, AdmSheet],
  template: `
    <div class="adm-section-head !items-center">
      <div>
        <h2 class="adm-section-title">Cupones de domicilio gratis</h2>
        <p class="adm-subheading">Comparte el código: quien lo escriba al pedir no paga domicilio.</p>
      </div>
      <button type="button" (click)="openCreate()" class="adm-btn-primary shrink-0">
        <adm-icon name="plus" />
        Nuevo
      </button>
    </div>

    @if (notice()) {
      <p class="adm-alert adm-alert-warning mb-4">{{ notice() }}</p>
    }

    @if (loading()) {
      <p class="adm-text-muted text-sm">Cargando...</p>
    } @else if (coupons().length === 0) {
      <div class="adm-card p-8 text-center">
        <adm-icon name="ticket" class="adm-text-muted mx-auto !h-8 !w-8" />
        <p class="adm-text mt-2 text-sm font-semibold">Aún no tienes cupones</p>
        <p class="adm-text-muted mt-1 text-xs">Crea uno para regalar el domicilio a tus clientes.</p>
      </div>
    } @else {
      <div class="adm-stagger grid grid-cols-1 gap-3 md:grid-cols-2">
        @for (coupon of coupons(); track coupon.id) {
          <div class="adm-card adm-coupon-card">
            <div class="flex items-start gap-3">
              <span class="adm-coupon-icon"><adm-icon name="ticket" /></span>
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-2">
                  <button type="button" class="adm-coupon-code" (click)="copy(coupon)" [attr.aria-label]="'Copiar el código ' + coupon.code">
                    {{ coupon.code }}
                  </button>
                  <span [class]="statusBadge(statusOf(coupon))">{{ statusLabels[statusOf(coupon)] }}</span>
                  @if (copied() === coupon.id) {
                    <span class="adm-text-muted text-xs">Copiado</span>
                  }
                </div>
                @if (coupon.description) {
                  <p class="adm-text-secondary mt-1 text-xs">{{ coupon.description }}</p>
                }
                <p class="adm-text-muted mt-1.5 text-xs leading-relaxed">
                  {{ usesLabel(coupon) }}
                  · {{ coupon.expiresOn ? 'vence ' + (coupon.expiresOn | dateCo) : 'no vence' }}
                  @if (coupon.minSubtotal > 0) {
                    · pedido desde {{ coupon.minSubtotal | cop }}
                  }
                </p>
              </div>
            </div>
            <div class="mt-3 flex items-center gap-2">
              <button type="button" (click)="openEdit(coupon)" class="adm-btn-ghost flex-1">Editar</button>
              <button
                type="button"
                (click)="toggle(coupon)"
                class="flex-1"
                [class.adm-btn-soft-warning]="coupon.active"
                [class.adm-btn-soft-success]="!coupon.active"
              >
                {{ coupon.active ? 'Pausar' : 'Activar' }}
              </button>
              <button type="button" (click)="remove(coupon)" class="adm-btn-danger" aria-label="Eliminar cupón">
                <adm-icon name="trash" />
              </button>
            </div>
          </div>
        }
      </div>
    }

    @if (showForm()) {
      <adm-sheet labelledBy="coupon-form-title" (closed)="closeForm()">
        <div class="p-6 pt-2 sm:pt-7">
          <h2 id="coupon-form-title" class="adm-sheet-title mb-4">
            {{ editingId() ? 'Editar cupón' : 'Nuevo cupón' }}
          </h2>

          <form [formGroup]="form" (ngSubmit)="save()" class="space-y-3">
            <label class="block">
              <span class="adm-label">Código</span>
              <div class="flex gap-2">
                <input
                  #codeInput
                  type="text"
                  formControlName="code"
                  (input)="normalizeCode(codeInput)"
                  placeholder="DOMIGRATIS"
                  maxlength="30"
                  autocapitalize="characters"
                  autocomplete="off"
                  spellcheck="false"
                  class="adm-input flex-1 font-semibold uppercase tracking-wider"
                />
                <button type="button" (click)="generateCode()" class="adm-btn-ghost shrink-0">Generar</button>
              </div>
              <span class="adm-text-muted mt-1 block text-[11px]">Letras, números, guion. Entre 3 y 30 caracteres, sin espacios.</span>
            </label>

            <label class="block">
              <span class="adm-label">Nota interna <span class="font-normal normal-case">(opcional)</span></span>
              <input type="text" formControlName="description" placeholder="Para clientes de Instagram" maxlength="120" class="adm-input" />
            </label>

            <div class="grid grid-cols-2 gap-3">
              <label class="block">
                <span class="adm-label">Vence <span class="font-normal normal-case">(opcional)</span></span>
                <input type="date" formControlName="expiresOn" class="adm-input" />
              </label>
              <label class="block">
                <span class="adm-label">Usos máximos</span>
                <input type="number" inputmode="numeric" min="1" step="1" formControlName="maxUses" placeholder="Sin límite" class="adm-input" />
              </label>
            </div>

            <label class="block">
              <span class="adm-label">Pedido mínimo <span class="font-normal normal-case">(sin domicilio)</span></span>
              <input type="number" inputmode="numeric" min="0" step="1000" formControlName="minSubtotal" placeholder="Sin mínimo" class="adm-input" />
            </label>

            <label class="adm-checkbox-row">
              <span class="adm-text-secondary text-sm font-medium">Activo (los clientes pueden usarlo)</span>
              <input type="checkbox" formControlName="active" />
            </label>

            @if (editingUsed() > 0) {
              <p class="adm-text-muted text-xs">Ya se usó en {{ editingUsed() }} {{ editingUsed() === 1 ? 'pedido' : 'pedidos' }}.</p>
            }

            @if (error()) {
              <p class="adm-alert adm-alert-error text-xs">{{ error() }}</p>
            }

            <div class="flex justify-end gap-2 pt-2">
              <button type="button" (click)="sheet()?.dismiss()" class="adm-btn-ghost">Cancelar</button>
              <button type="submit" [disabled]="saving()" class="adm-btn-primary disabled:opacity-40">
                {{ saving() ? 'Guardando...' : editingId() ? 'Guardar' : 'Crear cupón' }}
              </button>
            </div>
          </form>
        </div>
      </adm-sheet>
    }
  `,
})
export class CouponsAdmin implements OnInit {
  private readonly couponService = inject(CouponService);
  private readonly fb = inject(FormBuilder);

  readonly statusLabels = COUPON_STATUS_LABELS;

  readonly coupons = signal<Coupon[]>([]);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly showForm = signal(false);
  readonly editingId = signal<string | null>(null);
  readonly editingUsed = signal(0);
  readonly error = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly copied = signal<string | null>(null);
  protected readonly sheet = viewChild(AdmSheet);

  readonly form = this.fb.group({
    code: this.fb.nonNullable.control('', [Validators.required, Validators.pattern(COUPON_CODE_PATTERN)]),
    description: this.fb.nonNullable.control(''),
    expiresOn: this.fb.nonNullable.control(''),
    maxUses: this.fb.control<number | null>(null, [Validators.min(1)]),
    minSubtotal: this.fb.control<number | null>(null, [Validators.min(0)]),
    active: this.fb.nonNullable.control(true),
  });

  async ngOnInit(): Promise<void> {
    try {
      this.coupons.set(await this.couponService.getAll());
    } catch (err) {
      console.error(err);
      this.notice.set('No se pudieron cargar los cupones. Corre la migración 20261210_cupones_domicilio.sql en Supabase.');
    } finally {
      this.loading.set(false);
    }
  }

  statusOf(coupon: Coupon): CouponStatus {
    return couponStatus(coupon);
  }

  statusBadge(status: CouponStatus): string {
    const map: Record<CouponStatus, string> = {
      live: 'adm-badge adm-badge-success',
      paused: 'adm-badge adm-badge-warning',
      expired: 'adm-badge adm-badge-muted',
      exhausted: 'adm-badge adm-badge-muted',
    };
    return map[status];
  }

  usesLabel(coupon: Coupon): string {
    const used = coupon.usedCount;
    if (coupon.maxUses !== null) {
      return `Usado ${used} de ${coupon.maxUses}`;
    }
    return used === 0 ? 'Sin usar' : `Usado ${used} ${used === 1 ? 'vez' : 'veces'}`;
  }

  openCreate(): void {
    this.error.set(null);
    this.editingId.set(null);
    this.editingUsed.set(0);
    this.form.reset({ code: '', description: '', expiresOn: '', maxUses: null, minSubtotal: null, active: true });
    this.showForm.set(true);
  }

  openEdit(coupon: Coupon): void {
    this.error.set(null);
    this.editingId.set(coupon.id);
    this.editingUsed.set(coupon.usedCount);
    this.form.reset({
      code: coupon.code,
      description: coupon.description ?? '',
      expiresOn: coupon.expiresOn ?? '',
      maxUses: coupon.maxUses,
      minSubtotal: coupon.minSubtotal || null,
      active: coupon.active,
    });
    this.showForm.set(true);
  }

  closeForm(): void {
    this.showForm.set(false);
  }

  normalizeCode(input: HTMLInputElement): void {
    const clean = normalizeCouponCode(input.value).replace(/[^A-Z0-9_-]/g, '');
    if (clean !== input.value) {
      this.form.controls.code.setValue(clean);
    }
  }

  generateCode(): void {
    const bytes = crypto.getRandomValues(new Uint8Array(6));
    const suffix = Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
    this.form.controls.code.setValue(`DOMI-${suffix}`);
    this.form.controls.code.markAsDirty();
  }

  async save(): Promise<void> {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.error.set(
        this.form.controls.code.invalid
          ? 'Revisa el código: de 3 a 30 letras, números o guiones.'
          : 'Revisa los valores: los usos deben ser 1 o más y el mínimo no puede ser negativo.',
      );
      return;
    }
    const v = this.form.getRawValue();
    const editing = this.editingId();
    const current = editing ? this.coupons().find((c) => c.id === editing) : undefined;
    // Un código nuevo (o cambiado) debe ser difícil de adivinar; los que ya
    // existían con menos caracteres se pueden seguir editando.
    if ((!current || current.code !== v.code) && v.code.length < COUPON_CODE_MIN_NEW) {
      this.error.set(`El código debe tener al menos ${COUPON_CODE_MIN_NEW} caracteres. Usa "Generar" para uno seguro.`);
      return;
    }
    if (current && v.maxUses !== null && v.maxUses < current.usedCount) {
      this.error.set(`Ya se usó ${current.usedCount} veces: los usos máximos no pueden ser menos.`);
      return;
    }

    this.saving.set(true);
    this.error.set(null);
    try {
      const saved = await this.couponService.save({
        id: editing,
        code: v.code,
        description: v.description,
        active: v.active,
        expiresOn: v.expiresOn || null,
        maxUses: v.maxUses,
        minSubtotal: v.minSubtotal ?? 0,
      });
      this.coupons.update((list) =>
        list.some((c) => c.id === saved.id) ? list.map((c) => (c.id === saved.id ? saved : c)) : [saved, ...list],
      );
      const sheet = this.sheet();
      if (sheet) {
        sheet.dismiss();
      } else {
        this.closeForm();
      }
    } catch (err) {
      console.error(err);
      const code = (err as { code?: string }).code;
      this.error.set(
        code === '23505'
          ? 'Ya existe un cupón con ese código. Usa otro.'
          : code === '23514' && /coupon_code_too_short/.test((err as Error).message)
            ? `El código debe tener al menos ${COUPON_CODE_MIN_NEW} caracteres.`
            : 'No se pudo guardar el cupón. Verifica la conexión y la migración.',
      );
      // Si se cerró la hoja mientras guardaba, el error no puede quedar escondido en ella.
      if (!this.showForm()) {
        this.notice.set(`No se guardaron los cambios: ${this.error()}`);
      }
    } finally {
      this.saving.set(false);
    }
  }

  async toggle(coupon: Coupon): Promise<void> {
    try {
      const updated = await this.couponService.setActive(coupon.id, !coupon.active);
      this.coupons.update((list) => list.map((c) => (c.id === updated.id ? updated : c)));
    } catch (err) {
      console.error(err);
      this.notice.set('No se pudo cambiar el estado del cupón.');
    }
  }

  async remove(coupon: Coupon): Promise<void> {
    if (!confirm(`¿Eliminar el cupón ${coupon.code}? Los pedidos que ya lo usaron no cambian.`)) {
      return;
    }
    try {
      await this.couponService.remove(coupon.id);
      this.coupons.update((list) => list.filter((c) => c.id !== coupon.id));
    } catch (err) {
      console.error(err);
      this.notice.set('No se pudo eliminar el cupón.');
    }
  }

  async copy(coupon: Coupon): Promise<void> {
    try {
      await navigator.clipboard.writeText(coupon.code);
      this.copied.set(coupon.id);
      setTimeout(() => {
        if (this.copied() === coupon.id) {
          this.copied.set(null);
        }
      }, 1800);
    } catch {
      /* sin permiso de portapapeles: el código igual está a la vista */
    }
  }
}
