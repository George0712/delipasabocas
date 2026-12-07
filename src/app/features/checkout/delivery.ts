import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  OnInit,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  FormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { debounceTime, distinctUntilChanged } from 'rxjs';

import { COUPON_CODE_PATTERN, normalizeCouponCode } from '../../core/models/coupon.model';
import { CatalogService } from '../../core/services/catalog.service';
import { CouponService, couponProblemMessage } from '../../core/services/coupon.service';
import { OrderStateService } from '../../core/services/order-state.service';
import { ShippingService } from '../../core/services/shipping.service';
import { productPhotoUrl } from '../../shared/data/stock-photos';
import { AppImg } from '../../shared/components/app-img/app-img';
import { CopPipe } from '../../shared/pipes/cop.pipe';
import { formatCop } from '../../shared/utils/format';
import { FlowHeader } from '../../shared/components/flow-header/flow-header';
import { DatePicker } from '../../shared/components/date-picker/date-picker';
import { TimePicker } from '../../shared/components/time-picker/time-picker';
import { WhatsappButton } from '../../shared/components/whatsapp-button/whatsapp-button';
import { whatsappDeliveryMessage } from '../../shared/utils/whatsapp-messages';
import { earliestDeliveryIso, isDeliveryDateAllowed } from '../../shared/utils/delivery-dates';

/** No se agendan pedidos para el mismo día (ver delivery-dates.ts). */
function deliveryDateValidator(control: AbstractControl<string>): ValidationErrors | null {
  return !control.value || isDeliveryDateAllowed(control.value) ? null : { tooSoon: true };
}

type DeliveryField = 'customerName' | 'customerPhone' | 'address' | 'deliveryDate' | 'deliveryTime';

const FIELD_ORDER: DeliveryField[] = ['customerName', 'customerPhone', 'address', 'deliveryDate', 'deliveryTime'];

@Component({
  selector: 'app-delivery',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    RouterLink,
    CopPipe,
    FlowHeader,
    DatePicker,
    TimePicker,
    WhatsappButton,
    AppImg,
  ],
  template: `
    <div class="app-shell app-page">
      <app-flow-header title="Entrega" [step]="2" />

      <form
        [formGroup]="form"
        (ngSubmit)="submit()"
        novalidate
        class="app-container px-4 pb-48 pt-5"
      >
        <!-- Resumen plegable del pedido -->
        <section class="app-order-summary" aria-label="Resumen del pedido">
          <button
            type="button"
            class="app-order-summary-head"
            (click)="summaryOpen.set(!summaryOpen())"
            [attr.aria-expanded]="summaryOpen()"
          >
            <span class="app-thumb-stack" aria-hidden="true">
              @for (thumb of thumbs(); track thumb.key) {
                @if (thumb.src) {
                  <app-img imgClass="app-thumb" [src]="thumb.src" />
                } @else {
                  <span class="app-thumb app-thumb-fry">
                    <svg viewBox="0 0 24 24" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 21c3.9 0 6.5-2.6 6.5-6.3 0-3.5-2.4-5.9-4-7.7-.3 1.9-1.2 3.1-2.5 3.6C12.3 7.4 10.7 4.7 8.2 2.8c0 3.5-2.7 6-2.7 11.9C5.5 18.4 8.1 21 12 21Z" /></svg>
                  </span>
                }
              }
            </span>
            <span class="min-w-0 flex-1 text-left">
              <span class="app-text block text-[14px] font-semibold">Tu pedido</span>
              <span class="app-text-muted block truncate text-[12px]">{{ itemsLabel() }}</span>
            </span>
            <span class="app-price !text-[1.05rem]">{{ orderState.subtotal() | cop }}</span>
            <svg viewBox="0 0 24 24" class="app-chevron app-text-muted h-4 w-4 shrink-0" [class.app-chevron-open]="summaryOpen()" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
          </button>

          <div class="app-collapse" [class.app-collapse-open]="summaryOpen()">
            <div class="app-collapse-inner">
              <ul class="app-order-lines">
                @for (item of orderState.items(); track item.productName) {
                  <li>
                    <span class="min-w-0">
                      @if (item.productId) {
                        <span class="app-text font-semibold tabular-nums">{{ item.quantity }} ×</span>
                      }
                      {{ item.productName }}
                    </span>
                    <span class="app-text shrink-0 tabular-nums">{{ item.subtotal | cop }}</span>
                  </li>
                }
              </ul>
              <a routerLink="/" class="app-text-link">
                <svg viewBox="0 0 24 24" class="h-3.5 w-3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h8M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></svg>
                Editar pedido
              </a>
            </div>
          </div>
        </section>

        <!-- Quién recibe -->
        <h2 class="app-form-title">¿Quién lo recibe?</h2>
        <div class="app-fieldset">
          <label class="app-field" [class.app-field-invalid]="showError('customerName')">
            <span class="app-field-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" class="h-[18px] w-[18px]" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8.5" r="3.8" /><path d="M4.5 20.5c1.2-3.8 4-5.7 7.5-5.7s6.3 1.9 7.5 5.7" /></svg>
            </span>
            <span class="app-field-main">
              <span class="app-field-label">Nombre completo</span>
              <input
                id="field-customerName"
                type="text"
                formControlName="customerName"
                placeholder="Ej: María López"
                autocomplete="name"
                autocapitalize="words"
                enterkeyhint="next"
                class="app-field-input"
              />
            </span>
          </label>

          <label class="app-field" [class.app-field-invalid]="showError('customerPhone')">
            <span class="app-field-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" class="h-[18px] w-[18px]" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M6.6 3.5h2.6l1.6 4.3-2 1.4a11 11 0 0 0 6 6l1.4-2 4.3 1.6v2.6a2.1 2.1 0 0 1-2.3 2.1A16.8 16.8 0 0 1 4.5 5.8a2.1 2.1 0 0 1 2.1-2.3Z" /></svg>
            </span>
            <span class="app-field-main">
              <span class="app-field-label">Celular con WhatsApp</span>
              <span class="flex items-baseline gap-1.5">
                <span class="app-text-muted text-base">+57</span>
                <input
                  id="field-customerPhone"
                  type="tel"
                  inputmode="tel"
                  formControlName="customerPhone"
                  placeholder="300 123 4567"
                  autocomplete="tel-national"
                  enterkeyhint="next"
                  class="app-field-input"
                />
              </span>
            </span>
          </label>
        </div>
        @if (showError('customerName') || showError('customerPhone')) {
          <p class="app-field-error">Escribe tu nombre y un celular para avisarte de tu pedido.</p>
        }

        <!-- Dónde -->
        <h2 class="app-form-title">¿A dónde lo llevamos?</h2>
        <div class="app-fieldset">
          <label class="app-field" [class.app-field-invalid]="showError('address')">
            <span class="app-field-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" class="h-[18px] w-[18px]" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-6.5-5.8-6.5-11a6.5 6.5 0 0 1 13 0c0 5.2-6.5 11-6.5 11Z" /><circle cx="12" cy="10" r="2.3" /></svg>
            </span>
            <span class="app-field-main">
              <span class="app-field-label">Dirección y barrio</span>
              <input
                id="field-address"
                type="text"
                formControlName="address"
                placeholder="Ej: Cra 10 #12-34, El Carmen, Malambo"
                autocomplete="street-address"
                enterkeyhint="next"
                class="app-field-input"
              />
            </span>
          </label>

          @if (hasAddress()) {
            <div class="app-field-note" aria-live="polite">
              <svg viewBox="0 0 24 24" class="h-[17px] w-[17px] shrink-0" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 16.5V7.8A1.8 1.8 0 0 1 4.8 6h8.4A1.8 1.8 0 0 1 15 7.8v8.7M15 10h3.2l2.8 3.4v3.1h-6" /><circle cx="7.5" cy="17.5" r="1.9" /><circle cx="17.5" cy="17.5" r="1.9" /></svg>
              @if (shippingLoading()) {
                <span class="app-text-muted flex-1">Calculando el domicilio…</span>
              } @else {
                <span class="min-w-0 flex-1 truncate">{{ shippingPlace() }}</span>
                @if (orderState.shippingDiscount() > 0) {
                  <s class="app-text-muted shrink-0 tabular-nums">{{ orderState.shippingCost() | cop }}</s>
                }
                <span class="shrink-0 font-semibold tabular-nums" [style.color]="orderState.shippingToPay() === 0 ? '#1f6b3a' : null">
                  {{ orderState.shippingToPay() === 0 ? 'Gratis' : (orderState.shippingToPay() | cop) }}
                </span>
              }
            </div>
          }

          <label class="app-field app-field-top">
            <span class="app-field-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" class="h-[18px] w-[18px]" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4.5h14v15H5zM8.5 9h7M8.5 12.5h7M8.5 16h4" /></svg>
            </span>
            <span class="app-field-main">
              <span class="app-field-label">Indicaciones <span class="font-normal normal-case tracking-normal">(opcional)</span></span>
              <textarea
                formControlName="notes"
                rows="2"
                placeholder="Punto de referencia, color de la casa…"
                class="app-field-input resize-none"
              ></textarea>
            </span>
          </label>
        </div>
        @if (showError('address')) {
          <p class="app-field-error">Escribe la dirección completa con el barrio.</p>
        }

        <!-- Cuándo -->
        <h2 class="app-form-title">¿Cuándo lo quieres?</h2>
        <div class="app-fieldset">
          <app-date-picker
            id="field-deliveryDate"
            label="Día de entrega"
            formControlName="deliveryDate"
            [minDate]="minDeliveryDate"
            hint="Preparamos tu pedido con un día de anticipación"
            [invalid]="showError('deliveryDate') || form.controls.deliveryDate.hasError('tooSoon')"
          />
          <app-time-picker id="field-deliveryTime" label="Hora aproximada" formControlName="deliveryTime" [minDate]="selectedDate()" [invalid]="showError('deliveryTime')" />
        </div>
        @if (form.controls.deliveryDate.hasError('tooSoon')) {
          <p class="app-field-error">Los pedidos se agendan a partir de mañana. Elige otro día.</p>
        } @else if (showError('deliveryDate') || showError('deliveryTime')) {
          <p class="app-field-error">Elige el día y la hora de entrega.</p>
        } @else {
          <p class="app-field-hint">Agendamos pedidos a partir de mañana.</p>
        }

        <!-- Cupón de domicilio gratis -->
        @if (orderState.coupon(); as coupon) {
          <div class="app-coupon app-coupon-applied" aria-live="polite">
            <span class="app-field-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" class="h-[18px] w-[18px]" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.2 4.2L19 7" /></svg>
            </span>
            <span class="min-w-0 flex-1">
              <span class="app-coupon-code">{{ coupon.code }}</span>
              <span class="app-coupon-sub">{{ couponNote() }}</span>
            </span>
            <button type="button" class="app-coupon-action" (click)="removeCoupon()">Quitar</button>
          </div>
        } @else if (couponOpen()) {
          <div class="app-coupon" [class.app-field-invalid]="couponError()">
            <span class="app-field-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" class="h-[18px] w-[18px]" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 9V6.5a1 1 0 0 1 1-1h15a1 1 0 0 1 1 1V9a3 3 0 0 0 0 6v2.5a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1V15a3 3 0 0 0 0-6Z" /><path d="M14.5 5.5v13" stroke-dasharray="2 2.2" /></svg>
            </span>
            <label class="app-field-main">
              <span class="app-field-label">Cupón de domicilio</span>
              <input
                #couponInput
                id="field-coupon"
                type="text"
                [value]="couponCode()"
                (input)="onCouponInput(couponInput.value)"
                (keydown.enter)="$event.preventDefault(); applyCoupon()"
                placeholder="Escribe tu código"
                autocomplete="off"
                autocapitalize="characters"
                spellcheck="false"
                enterkeyhint="done"
                maxlength="30"
                class="app-field-input uppercase"
              />
            </label>
            <button
              type="button"
              class="app-coupon-action app-coupon-apply"
              [disabled]="couponChecking() || couponCode().length < 3"
              (click)="applyCoupon()"
            >
              {{ couponChecking() ? 'Validando…' : 'Aplicar' }}
            </button>
          </div>
          @if (couponError()) {
            <p class="app-field-error">{{ couponError() }}</p>
          }
        } @else {
          <button type="button" class="app-coupon-toggle" (click)="openCoupon()">
            <svg viewBox="0 0 24 24" class="h-[18px] w-[18px] shrink-0" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 9V6.5a1 1 0 0 1 1-1h15a1 1 0 0 1 1 1V9a3 3 0 0 0 0 6v2.5a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1V15a3 3 0 0 0 0-6Z" /><path d="M14.5 5.5v13" stroke-dasharray="2 2.2" /></svg>
            <span class="flex-1 text-left">¿Tienes un cupón de domicilio gratis?</span>
            <svg viewBox="0 0 24 24" class="h-4 w-4 shrink-0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
          </button>
        }
      </form>

      <footer class="app-footer-bar">
        <div class="app-container relative">
          <app-whatsapp-button class="absolute bottom-full right-0 mb-6" variant="icon" [message]="whatsappMessage()" />
          <div class="flex items-center gap-4">
            <div class="min-w-0 flex-1 leading-tight">
              <p class="app-text-muted text-[12px]">Total a pagar</p>
              <p class="app-footer-total">
                @for (t of [orderState.total()]; track t) {
                  <span class="app-tick">{{ t | cop }}</span>
                }
              </p>
              <p class="app-text-muted truncate text-[11.5px]">{{ shippingNote() }}</p>
            </div>
            <button type="button" (click)="submit()" class="app-btn-primary shrink-0 !rounded-full !py-3.5 !pl-5 !pr-3.5">
              Ir a pagar
              <svg viewBox="0 0 24 24" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
            </button>
          </div>
        </div>
      </footer>
    </div>
  `,
})
export class Delivery implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly shippingService = inject(ShippingService);
  private readonly catalog = inject(CatalogService);
  private readonly coupons = inject(CouponService);
  private readonly injector = inject(Injector);
  protected readonly orderState = inject(OrderStateService);

  readonly selectedDate = signal('');
  readonly shippingLoading = signal(false);
  readonly summaryOpen = signal(false);
  readonly submitted = signal(false);
  private readonly addressValue = signal('');

  /** Primer día que se puede agendar (mañana). */
  readonly minDeliveryDate = earliestDeliveryIso();

  readonly couponOpen = signal(false);
  readonly couponCode = signal('');
  readonly couponChecking = signal(false);
  readonly couponError = signal<string | null>(null);

  readonly form = this.fb.nonNullable.group({
    customerName: ['', [Validators.required, Validators.minLength(3)]],
    customerPhone: ['', [Validators.required, Validators.minLength(7)]],
    address: ['', [Validators.required, Validators.minLength(5)]],
    deliveryDate: ['', [Validators.required, deliveryDateValidator]],
    deliveryTime: ['', Validators.required],
    notes: [''],
  });

  readonly hasAddress = computed(() => this.addressValue().trim().length >= 5);

  /** Miniaturas apiladas del pedido (máx. 3) con la foto de cada producto. */
  readonly thumbs = computed(() => {
    const products = new Map(this.catalog.products().map((p) => [p.id, p]));
    return this.orderState
      .items()
      .slice(0, 3)
      .map((item, i) => {
        const product = item.productId ? products.get(item.productId) : undefined;
        return {
          key: `${item.productId ?? 'fry'}-${i}`,
          src: product ? productPhotoUrl(product, 96, 96) : null,
        };
      });
  });

  readonly itemsLabel = computed(() => {
    const items = this.orderState.items().filter((i) => i.productId);
    const count = items.reduce((acc, i) => acc + i.quantity, 0);
    const fried = this.orderState.items().some((i) => !i.productId);
    const label = `${count} ${count === 1 ? 'producto' : 'productos'}`;
    return fried ? `${label} · fritos` : label;
  });

  /** Evita "Gratis en Malambo · Gratis": el valor ya va a la derecha. */
  readonly shippingPlace = computed(() =>
    this.orderState.shippingLabel().replace(/^Gratis en /, 'Domicilio en '),
  );

  readonly shippingNote = computed(() => {
    if (this.shippingLoading()) {
      return 'Calculando domicilio…';
    }
    if (!this.hasAddress()) {
      return 'Más domicilio según tu dirección';
    }
    if (this.orderState.shippingDiscount() > 0) {
      return 'Domicilio gratis con tu cupón';
    }
    const cost = this.orderState.shippingCost();
    return cost === 0 ? 'Domicilio gratis incluido' : 'Incluye el domicilio';
  });

  readonly couponNote = computed(() => {
    if (!this.hasAddress()) {
      return 'Domicilio gratis al escribir tu dirección';
    }
    const discount = this.orderState.shippingDiscount();
    if (discount > 0) {
      return `Domicilio gratis · ahorras ${formatCop(discount)}`;
    }
    return this.shippingLoading() ? 'Domicilio gratis' : 'Tu domicilio ya es gratis';
  });

  constructor() {
    this.form.controls.deliveryDate.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((date) => {
        this.selectedDate.set(date);
        this.form.controls.deliveryTime.updateValueAndValidity();
      });

    this.form.controls.address.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((address) => this.addressValue.set(address));

    this.form.controls.address.valueChanges
      .pipe(
        debounceTime(500),
        distinctUntilChanged(),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((address) => {
        void this.updateShipping(address);
      });
  }

  ngOnInit(): void {
    if (!this.orderState.hasItems()) {
      this.router.navigate(['/']);
      return;
    }
    void this.catalog.load();
    const existing = this.orderState.delivery();
    if (existing) {
      this.form.patchValue(existing);
      if (existing.deliveryDate && !isDeliveryDateAllowed(existing.deliveryDate)) {
        // La fecha guardada ya no sirve (es hoy o ya pasó): que elija otra.
        this.form.controls.deliveryDate.markAsTouched();
      }
      this.addressValue.set(existing.address);
      this.selectedDate.set(existing.deliveryDate);
      void this.updateShipping(existing.address);
    } else {
      this.orderState.setShipping(0, 'Ingresa la dirección');
    }
  }

  showError(field: DeliveryField): boolean {
    const control = this.form.controls[field];
    return control.invalid && (this.submitted() || (control.touched && control.dirty));
  }

  private async updateShipping(address: string): Promise<void> {
    const trimmed = address.trim();
    if (trimmed.length < 5) {
      this.orderState.setShipping(0, 'Ingresa la dirección');
      return;
    }

    this.shippingLoading.set(true);
    try {
      const quote = await this.shippingService.estimate(trimmed);
      this.orderState.setShipping(quote.cost, quote.label);
    } catch {
      this.orderState.setShipping(0, 'No se pudo estimar el domicilio');
    } finally {
      this.shippingLoading.set(false);
    }
  }

  openCoupon(): void {
    this.couponOpen.set(true);
    this.couponError.set(null);
    afterNextRender(
      () => this.host.nativeElement.querySelector<HTMLInputElement>('#field-coupon')?.focus(),
      { injector: this.injector },
    );
  }

  onCouponInput(value: string): void {
    this.couponCode.set(normalizeCouponCode(value));
    this.couponError.set(null);
  }

  async applyCoupon(): Promise<void> {
    const code = this.couponCode();
    if (this.couponChecking() || code.length < 3) {
      return;
    }
    if (!COUPON_CODE_PATTERN.test(code)) {
      this.couponError.set(couponProblemMessage('not_found', null));
      return;
    }
    this.couponChecking.set(true);
    this.couponError.set(null);
    try {
      const result = await this.coupons.check(code, this.orderState.subtotal());
      if (result.valid) {
        this.orderState.setCoupon({ code: result.code ?? code });
        this.couponOpen.set(false);
        navigator.vibrate?.(8);
      } else {
        this.couponError.set(couponProblemMessage(result.reason, result.minSubtotal));
      }
    } catch (err) {
      console.error('No se pudo validar el cupón', err);
      this.couponError.set('No pudimos validar el cupón. Revisa tu conexión e inténtalo de nuevo.');
    } finally {
      this.couponChecking.set(false);
    }
  }

  removeCoupon(): void {
    this.orderState.setCoupon(null);
    this.couponCode.set('');
    this.couponOpen.set(false);
  }

  submit(): void {
    this.submitted.set(true);
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.focusFirstInvalid();
      return;
    }
    this.orderState.setDelivery(this.form.getRawValue());
    this.router.navigate(['/pago']);
  }

  private focusFirstInvalid(): void {
    const first = FIELD_ORDER.find((f) => this.form.controls[f].invalid);
    if (!first) {
      return;
    }
    const el = this.host.nativeElement.querySelector<HTMLElement>(`#field-${first}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (el instanceof HTMLInputElement) {
      el.focus({ preventScroll: true });
    }
  }

  whatsappMessage(): string {
    return whatsappDeliveryMessage(this.form.controls.customerName.value);
  }
}
