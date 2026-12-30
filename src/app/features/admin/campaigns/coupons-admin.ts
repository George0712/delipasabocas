import {
  ChangeDetectionStrategy,
  Component,
  inject,
  model,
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
import { admAsk, DISCARD_QUESTION } from '../shared/adm-ask';
import { AdmIcon } from '../shared/adm-icon';
import { AdmMoney } from '../shared/adm-money';
import { AdmSpinner } from '../shared/adm-refresh';
import { AdmSheet, focusSheetField } from '../shared/adm-sheet';
import { unsureSaveNotice } from '../shared/unsure-save';

/** Sin letras que se confunden al dictarlas (O/0, I/1). */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Cupones de domicilio gratis: se crean aquí y el cliente los escribe en Entrega. */
@Component({
  selector: 'adm-coupons',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, CopPipe, DateCoPipe, AdmIcon, AdmMoney, AdmSheet, AdmSpinner],
  template: `
    <div class="adm-section-head">
      <h2 class="adm-section-title">Cupones</h2>
      <button type="button" (click)="openCreate()" class="adm-link">Nuevo cupón</button>
    </div>

    @if (loading()) {
      <div class="adm-group adm-loading !py-9"><adm-spinner /></div>
    } @else if (loadFailed()) {
      <div class="adm-group">
        <div class="adm-empty">
          <adm-icon name="alert" />
          <p class="adm-empty-title">No se pudieron cargar los cupones</p>
          <p class="adm-empty-text">Revisa la conexión. Tus cupones siguen guardados.</p>
          <button type="button" class="adm-btn" (click)="load()">Reintentar</button>
        </div>
      </div>
    } @else if (coupons().length === 0) {
      <div class="adm-group">
        <div class="adm-empty">
          <adm-icon name="ticket" />
          <p class="adm-empty-title">Aún no tienes cupones</p>
          <p class="adm-empty-text">Crea uno para regalar el domicilio a tus clientes.</p>
        </div>
      </div>
    } @else {
      <div class="adm-group">
        @for (coupon of coupons(); track coupon.id) {
          <div class="adm-prod" style="--adm-indent: 16px">
            <button type="button" class="adm-prod-open" [attr.aria-label]="'Editar el cupón ' + coupon.code" (click)="openEdit(coupon)">
              <span class="adm-cell-main">
                <span class="adm-code">{{ coupon.code }}</span>
                <span class="adm-cell-sub">
                  <span class="adm-state" [class]="'adm-tone-' + statusTones[statusOf(coupon)]">{{ statusLabels[statusOf(coupon)] }}</span>
                  · {{ usesLabel(coupon) }}
                </span>
                @if (coupon.expiresOn || coupon.minSubtotal > 0) {
                  <span class="adm-cell-sub !text-[13px]">
                    @if (coupon.expiresOn) {Vence {{ coupon.expiresOn | dateCo }}}@if (coupon.expiresOn && coupon.minSubtotal > 0) { · }@if (coupon.minSubtotal > 0) {Pedido desde {{ coupon.minSubtotal | cop }}}
                  </span>
                }
                @if (coupon.description) {
                  <span class="adm-cell-sub !text-[13px]">{{ coupon.description }}</span>
                }
              </span>
            </button>
            <button type="button" class="adm-quick" [attr.aria-label]="copied() === coupon.id ? 'Copiado' : 'Copiar el código ' + coupon.code" (click)="copy(coupon)">
              <adm-icon [name]="copied() === coupon.id ? 'check' : 'copy'" />
            </button>
            <button
              type="button"
              role="switch"
              class="adm-switch"
              [attr.aria-checked]="coupon.active"
              [attr.aria-label]="'Cupón ' + coupon.code + ' activo'"
              (click)="toggle(coupon)"
            ></button>
          </div>
        }
      </div>
    }
    <p class="adm-group-foot">Quien escriba el código al pedir no paga domicilio.</p>

    @if (showForm()) {
      <adm-sheet labelledBy="coupon-form-title" [canClose]="canClose" (closed)="closeForm()">
        <form [formGroup]="form" (ngSubmit)="save()">
          <div class="adm-sheet-bar">
            <button type="button" class="adm-round" aria-label="Cancelar" (click)="sheet()?.requestClose()"><adm-icon name="close" /></button>
            <h2 id="coupon-form-title" class="adm-sheet-title">{{ editingId() ? 'Editar cupón' : 'Nuevo cupón' }}</h2>
            <button type="submit" class="adm-btn adm-btn-primary" [disabled]="saving()">{{ saving() ? 'Guardando…' : 'Guardar' }}</button>
            @if (error()) {
              <p class="adm-form-error" role="alert">{{ error() }}</p>
            }
          </div>

          <div class="adm-group">
            <div class="adm-cell" [class.adm-cell-missing]="wrong() === 'code'">
              <label class="adm-field-label" for="coupon-code">Código</label>
              <input
                #codeInput
                id="coupon-code"
                type="text"
                formControlName="code"
                (input)="normalizeCode(codeInput)"
                placeholder="DOMIGRATIS"
                maxlength="30"
                autocapitalize="characters"
                autocomplete="off"
                spellcheck="false"
                class="adm-field adm-code uppercase"
              />
            </div>
            <button type="button" class="adm-cell adm-cell-action" (click)="generateCode()">Generar uno seguro</button>
          </div>
          <p class="adm-group-foot">De {{ minLength }} a 30 letras, números o guiones, sin espacios.</p>

          <div class="adm-group adm-section">
            <label class="adm-cell">
              <span class="adm-field-label">Vence</span>
              <input type="date" formControlName="expiresOn" class="adm-field" />
            </label>
            <label class="adm-cell" [class.adm-cell-missing]="wrong() === 'maxUses'">
              <span class="adm-field-label">Usos máximos</span>
              <input type="number" inputmode="numeric" min="1" step="1" formControlName="maxUses" placeholder="Sin límite" class="adm-field" />
            </label>
            <label class="adm-cell">
              <span class="adm-field-label">Pedido mínimo</span>
              <input admMoney formControlName="minSubtotal" placeholder="Sin mínimo" class="adm-field" />
            </label>
          </div>
          <p class="adm-group-foot">
            Déjalos vacíos si no aplican. El pedido mínimo no cuenta el domicilio.
            @if (editingUsed() > 0) {
              Ya se usó en {{ editingUsed() }} {{ editingUsed() === 1 ? 'pedido' : 'pedidos' }}.
            }
          </p>

          <div class="adm-group adm-section">
            <label class="adm-cell">
              <span class="adm-field-label">Nota</span>
              <input type="text" formControlName="description" placeholder="Solo la ves tú" maxlength="120" class="adm-field" />
            </label>
            <label class="adm-cell">
              <span class="adm-cell-main">Activo</span>
              <input type="checkbox" role="switch" class="adm-switch" formControlName="active" />
            </label>
          </div>


          @if (editingId()) {
            <div class="adm-group adm-section">
              <button type="button" class="adm-cell adm-cell-center adm-cell-danger" [disabled]="saving()" (click)="removeEditing()">Eliminar cupón</button>
            </div>
          }
        </form>
      </adm-sheet>
    }
  `,
})
export class CouponsAdmin implements OnInit {
  private readonly couponService = inject(CouponService);
  private readonly fb = inject(FormBuilder);

  readonly statusTones: Record<CouponStatus, string> = {
    live: 'success',
    paused: 'warning',
    expired: 'muted',
    exhausted: 'muted',
  };
  readonly statusLabels = COUPON_STATUS_LABELS;

  readonly coupons = signal<Coupon[]>([]);
  readonly loading = signal(true);
  /** Falló la primera lectura: no se sabe si hay cupones. */
  readonly loadFailed = signal(false);
  private loadedOnce = false;
  readonly saving = signal(false);
  readonly showForm = signal(false);
  readonly editingId = signal<string | null>(null);
  readonly editingUsed = signal(0);
  /** El mismo en cada intento de guardar uno nuevo. */
  private newId = '';
  /** Se perdió la respuesta al guardar: puede que sí haya quedado. */
  private unsure = false;
  readonly error = signal<string | null>(null);
  /** Campo que hay que corregir para poder guardar. */
  readonly wrong = signal<'code' | 'maxUses' | null>(null);
  readonly minLength = COUPON_CODE_MIN_NEW;
  /** El de toda la página: lo muestra Campañas. */
  readonly notice = model<string | null>(null);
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
      this.coupons.set(await this.couponService.getAll());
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

  statusOf(coupon: Coupon): CouponStatus {
    return couponStatus(coupon);
  }

  usesLabel(coupon: Coupon): string {
    const used = coupon.usedCount;
    if (coupon.maxUses !== null) {
      return `Usado ${used} de ${coupon.maxUses}`;
    }
    return used === 0 ? 'Sin usar' : `Usado ${used} ${used === 1 ? 'vez' : 'veces'}`;
  }

  /** Lo que tenía la hoja al abrirla, para saber si hay algo sin guardar. */
  private opened = '';

  readonly canClose = (): true | Promise<boolean> =>
    this.saving() || JSON.stringify(this.form.getRawValue()) === this.opened || admAsk(DISCARD_QUESTION);

  /** Cuál de las hojas abiertas es esta: se puede cerrar mientras guarda y abrir otra. */
  private opening = 0;

  private showSheet(): void {
    this.opening++;
    // Uno viejo reaparecería al cerrar la hoja, como si fallara lo que se acaba de hacer en ella.
    this.notice.set(null);
    this.fail(null, null);
    this.opened = JSON.stringify(this.form.getRawValue());
    this.showForm.set(true);
  }

  /** Dice qué corregir y lleva a ese campo. */
  private fail(field: 'code' | 'maxUses' | null, message: string | null): void {
    this.error.set(message);
    this.wrong.set(field);
    if (field) {
      focusSheetField(field);
    }
  }

  openCreate(): void {
    this.editingId.set(null);
    this.editingUsed.set(0);
    this.newId = crypto.randomUUID();
    this.form.reset({ code: '', description: '', expiresOn: '', maxUses: null, minSubtotal: null, active: true });
    this.showSheet();
  }

  openEdit(coupon: Coupon): void {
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
    this.showSheet();
  }

  closeForm(): void {
    this.showForm.set(false);
    if (this.unsure) {
      this.unsure = false;
      void this.load(true);
    }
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
    if (this.saving()) {
      return;
    }
    const v = this.form.getRawValue();
    if (!v.code) {
      this.fail('code', 'Escribe el código o toca «Generar uno seguro».');
      return;
    }
    const editing = this.editingId();
    const current = editing ? this.coupons().find((c) => c.id === editing) : undefined;
    // Un código nuevo (o cambiado) debe ser difícil de adivinar; los que ya
    // existían con menos caracteres se pueden seguir editando.
    const short = v.code.length < COUPON_CODE_MIN_NEW && current?.code !== v.code;
    if (short || this.form.controls.code.invalid) {
      this.fail('code', `El código lleva de ${COUPON_CODE_MIN_NEW} a 30 letras, números o guiones.`);
      return;
    }
    if (this.form.controls.maxUses.invalid) {
      this.fail('maxUses', 'Los usos máximos deben ser 1 o más. Déjalo vacío si no tiene límite.');
      return;
    }
    if (current && v.maxUses !== null && v.maxUses < current.usedCount) {
      this.fail('maxUses', `Ya se usó ${current.usedCount} ${current.usedCount === 1 ? 'vez' : 'veces'}: los usos máximos no pueden ser menos.`);
      return;
    }

    const newId = this.newId;
    /** Un intento anterior de esta hoja pudo quedar. */
    const retry = this.unsure;
    const opening = this.opening;
    const stillOpen = () => this.showForm() && this.opening === opening && !this.sheet()?.closing;
    this.saving.set(true);
    this.fail(null, null);
    try {
      const saved = await this.couponService.save({
        id: editing,
        newId,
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
      this.unsure = false;
      if (stillOpen()) {
        const sheet = this.sheet();
        if (sheet) {
          sheet.dismiss();
        } else {
          this.closeForm();
        }
      }
    } catch (err) {
      console.error(err);
      const code = (err as { code?: string }).code;
      const known =
        code === '23505'
          ? 'Ya existe un cupón con ese código. Usa otro.'
          : code === '23514' && /coupon_code_too_short/.test((err as Error).message)
            ? `El código lleva de ${COUPON_CODE_MIN_NEW} a 30 letras, números o guiones.`
            : null;
      // Si se cerró la hoja mientras guardaba, el error no puede quedar escondido ni salir en otra.
      if (stillOpen()) {
        this.unsure ||= !known;
        this.error.set(known ?? 'No se pudo guardar el cupón. Revisa la conexión e inténtalo de nuevo.');
      } else {
        const name = current?.code ?? v.code;
        if (known) {
          this.notice.set(`No se guardaron los cambios de ${name}: ${known}`);
        } else {
          await unsureSaveNotice({
            name,
            isNew: !editing && !retry,
            reload: () => this.load(),
            listed: () => this.coupons().some((c) => c.id === newId),
            show: (text) => this.notice.set(text),
          });
        }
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

  async removeEditing(): Promise<void> {
    const coupon = this.coupons().find((c) => c.id === this.editingId());
    if (coupon && (await this.remove(coupon))) {
      this.sheet()?.dismiss();
    }
  }

  /** false: se arrepintió. */
  private async remove(coupon: Coupon): Promise<boolean> {
    const ok = await admAsk({
      title: `¿Eliminar el cupón ${coupon.code}?`,
      text: 'Los pedidos que ya lo usaron no cambian.',
      ok: 'Eliminar',
      danger: true,
    });
    if (!ok) {
      return false;
    }
    try {
      await this.couponService.remove(coupon.id);
      this.coupons.update((list) => list.filter((c) => c.id !== coupon.id));
    } catch (err) {
      console.error(err);
      this.notice.set('No se pudo eliminar el cupón.');
    }
    return true;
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
