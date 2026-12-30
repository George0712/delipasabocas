import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  Injector,
  linkedSignal,
  OnInit,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  FormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { Router, RouterLink, Scroll } from '@angular/router';
import { debounceTime, delay, distinctUntilChanged, filter, take } from 'rxjs';

import { PaymentMethod } from '../../core/models/order.model';
import { COUPON_CODE_PATTERN, normalizeCouponCode } from '../../core/models/coupon.model';
import { AddressSearchService } from '../../core/services/address-search.service';
import { CatalogService } from '../../core/services/catalog.service';
import { BusinessSettingsService } from '../../core/services/business-settings.service';
import { CouponService, couponProblemMessage } from '../../core/services/coupon.service';
import { DeliveryInfo, DeliveryPlace, OrderStateService } from '../../core/services/order-state.service';
import { ShippingService } from '../../core/services/shipping.service';
import { productPhotoUrl } from '../../shared/data/stock-photos';
import { AppImg } from '../../shared/components/app-img/app-img';
import { CopPipe } from '../../shared/pipes/cop.pipe';
import { addressFromSuggestion, AddressSuggestion, matchesPlace, missingHouseNumber, namesPlaceOutside } from '../../shared/utils/address-index';
import { reportError } from '../../shared/utils/error-report';
import { formatCop, formatFriendlyDate } from '../../shared/utils/format';
import { CartNotice } from '../../shared/components/cart-notice/cart-notice';
import { FlowHeader } from '../../shared/components/flow-header/flow-header';
import { DatePicker } from '../../shared/components/date-picker/date-picker';
import { TimePicker } from '../../shared/components/time-picker/time-picker';
import { WhatsappButton } from '../../shared/components/whatsapp-button/whatsapp-button';
import { colombianMobile } from '../../shared/utils/phone';
import { whatsappDeliveryMessage, whatsappPaymentSupportMessage } from '../../shared/utils/whatsapp-messages';
import { earliestDeliveryIso, firstOpenDeliveryIso, isDeliveryDateAllowed, latestDeliveryIso } from '../../shared/utils/delivery-dates';
import { deliverySlots, isDeliveryTimeAllowed } from '../../shared/utils/delivery-slots';
import { OrderSubmission, isDateProblem } from './order-submission';

/** Dirección armada desde una calle sugerida sin el número de la casa ("Calle 12 # , ..."). */
function houseNumberValidator(control: AbstractControl<string>): ValidationErrors | null {
  return missingHouseNumber(control.value ?? '') ? { missingNumber: true } : null;
}

/** Con un número incompleto no se le puede avisar de su pedido. */
function mobileValidator(control: AbstractControl<string>): ValidationErrors | null {
  return !control.value || colombianMobile(control.value) ? null : { notMobile: true };
}

interface Amounts {
  subtotal: number;
  shipping: string;
  total: number;
  note: string;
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
    CartNotice,
  ],
  providers: [OrderSubmission],
  template: `
    <div class="app-shell app-page">
      <app-flow-header title="Entrega y pago" [step]="2" />

      <form [formGroup]="form" novalidate class="app-container px-4 pb-4 pt-5">
      <fieldset class="app-lock" [disabled]="submission.submitting()">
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
              <span class="app-text-muted block truncate text-[12px] max-[374px]:whitespace-normal">{{ itemsLabel() }}</span>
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
                maxlength="120"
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
                  maxlength="30"
                  enterkeyhint="next"
                  class="app-field-input"
                />
              </span>
            </span>
          </label>
        </div>
        @if (showError('customerPhone') && form.controls.customerPhone.hasError('notMobile')) {
          <p class="app-field-error">Revisa el celular: son 10 números y empieza por 3.</p>
        } @else if (showError('customerName') || showError('customerPhone')) {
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
                #addressInput
                id="field-address"
                type="text"
                formControlName="address"
                placeholder="Ej: Cra 10 #12-34, El Carmen, Malambo"
                autocomplete="street-address"
                maxlength="300"
                enterkeyhint="next"
                role="combobox"
                aria-autocomplete="list"
                aria-controls="address-suggestions"
                [attr.aria-describedby]="showAddressNote() ? 'address-note' : null"
                [attr.aria-invalid]="showError('address')"
                [attr.aria-expanded]="suggestionsOpen()"
                [attr.aria-activedescendant]="activeSuggestion() >= 0 ? 'address-option-' + activeSuggestion() : null"
                (focus)="addressFocused.set(true)"
                (blur)="addressFocused.set(false)"
                (keydown)="onAddressKeydown($event)"
                class="app-field-input scroll-mt-32"
              />
            </span>
          </label>

          <!-- Pegado al campo: con el teclado abierto o la pantalla baja, el motivo se ve igual. -->
          @if (showAddressNote()) {
            <div id="address-note" class="app-field-note" aria-live="polite">
              @if (addressProblem(); as problem) {
                <span class="min-w-0 flex-1" [style.color]="submitted() ? '#b42318' : null">{{ problem }}</span>
              } @else {
                <svg viewBox="0 0 24 24" class="h-[17px] w-[17px] shrink-0" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 16.5V7.8A1.8 1.8 0 0 1 4.8 6h8.4A1.8 1.8 0 0 1 15 7.8v8.7M15 10h3.2l2.8 3.4v3.1h-6" /><circle cx="7.5" cy="17.5" r="1.9" /><circle cx="17.5" cy="17.5" r="1.9" /></svg>
                @if (shippingLoading()) {
                  <span class="app-text-muted flex-1">Calculando el domicilio…</span>
                } @else {
                  <span class="min-w-0 flex-1 truncate">{{ addressTip() ?? shippingPlace() }}</span>
                  @if (orderState.shippingDiscount() > 0) {
                    <s class="app-text-muted shrink-0 tabular-nums">{{ orderState.shippingCost() | cop }}</s>
                  }
                  <span class="shrink-0 font-semibold tabular-nums" [style.color]="orderState.shippingToPay() === 0 ? '#1f6b3a' : null">
                    {{ orderState.shippingToPay() === 0 ? 'Gratis' : (orderState.shippingToPay() | cop) }}
                  </span>
                }
              }
            </div>
          }

          @if (suggestionsOpen()) {
            <ul
              id="address-suggestions"
              class="app-suggest"
              role="listbox"
              aria-label="Direcciones sugeridas"
              (pointerdown)="$event.preventDefault()"
            >
              @for (suggestion of suggestions(); track suggestion.id; let i = $index) {
                <li
                  role="option"
                  class="app-suggest-item"
                  [id]="'address-option-' + i"
                  [class.app-suggest-active]="i === activeSuggestion()"
                  [attr.aria-selected]="i === activeSuggestion()"
                  (click)="selectSuggestion(suggestion)"
                >
                  <svg viewBox="0 0 24 24" class="app-suggest-icon" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    @if (suggestion.kind === 'street') {
                      <path d="M8 3 5 21M16 3l3 18M12 4v2.5M12 10.5v3M12 17.5V20" />
                    } @else {
                      <path d="M12 21s-6.5-5.8-6.5-11a6.5 6.5 0 0 1 13 0c0 5.2-6.5 11-6.5 11Z" /><circle cx="12" cy="10" r="2.3" />
                    }
                  </svg>
                  <span class="min-w-0 flex-1">
                    <span class="app-suggest-title">{{ suggestion.title }}</span>
                    @if (suggestion.subtitle) {
                      <span class="app-suggest-sub">{{ suggestion.subtitle }}</span>
                    }
                  </span>
                </li>
              }
              <li class="app-suggest-credit" aria-hidden="true">Sugerencias con datos de © OpenStreetMap</li>
            </ul>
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
                maxlength="1000"
                placeholder="Punto de referencia, color de la casa…"
                class="app-field-input resize-none"
              ></textarea>
            </span>
          </label>
        </div>

        <!-- Cuándo -->
        <h2 class="app-form-title">¿Cuándo lo quieres?</h2>
        <div class="app-fieldset">
          <app-date-picker
            id="field-deliveryDate"
            label="Día de entrega"
            formControlName="deliveryDate"
            [minDate]="minDeliveryDate()"
            [closedDates]="closedDates()"
            [hint]="leadHint()"
            [invalid]="showError('deliveryDate') || form.controls.deliveryDate.hasError('tooSoon') || form.controls.deliveryDate.hasError('closed')"
            (picked)="timePicker.value() || timePicker.toggle()"
          />
          <app-time-picker #timePicker id="field-deliveryTime" label="Hora aproximada" formControlName="deliveryTime" [slots]="slots()" [minDate]="selectedDate()" [invalid]="showError('deliveryTime') || form.controls.deliveryTime.hasError('outOfHours')" />
        </div>
        @if (form.controls.deliveryDate.hasError('tooSoon')) {
          <p class="app-field-error" role="alert">Los pedidos se agendan a partir {{ firstDayLabel() }}. Elige otro día.</p>
        } @else if (form.controls.deliveryDate.hasError('closed')) {
          <p class="app-field-error" role="alert">Ese día no hacemos entregas. Elige otro día.</p>
        } @else if (form.controls.deliveryDate.hasError('tooFar')) {
          <p class="app-field-error">Agendamos pedidos hasta con un año de anticipación. Elige otro día.</p>
        } @else if (form.controls.deliveryTime.hasError('outOfHours')) {
          <p class="app-field-error" role="alert">A esa hora no hacemos entregas. Elige otra.</p>
        } @else if (showError('deliveryDate') || showError('deliveryTime')) {
          <p class="app-field-error">Elige el día y la hora de entrega.</p>
        } @else {
          <p class="app-field-hint">Agendamos pedidos a partir {{ firstDayLabel() }}.</p>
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

        <!-- Pago: se elige aquí; los datos para pagar llegan al confirmar -->
        <h2 id="payment-title" class="app-form-title">¿Cómo vas a pagar?</h2>
        <div #paymentBlock class="grid grid-cols-2 gap-3" role="group" aria-labelledby="payment-title">
          @for (method of methods; track method.id) {
            <button type="button" (click)="orderState.setPaymentMethod(method.id)" class="app-chip" [class.app-chip-active]="orderState.paymentMethod() === method.id" [attr.aria-pressed]="orderState.paymentMethod() === method.id">
              {{ method.label }}
            </button>
          }
        </div>
        <p class="app-field-hint">
          Pagas después de confirmar: te damos los datos de {{ orderState.paymentMethod() === 'nequi' ? 'Nequi' : 'Bancolombia' }} y nos envías el comprobante por WhatsApp.
        </p>

        <dl class="app-fieldset app-breakdown">
          <div><dt>Tu pedido</dt><dd>{{ amounts().subtotal | cop }}</dd></div>
          <div><dt>Domicilio</dt><dd>{{ amounts().shipping }}</dd></div>
          @if (orderState.coupon(); as coupon) {
            @if (orderState.shippingDiscount() > 0 && !shippingLoading()) {
              <div class="app-breakdown-off">
                <dt class="min-w-0 truncate">Domicilio gratis · {{ coupon.code }}</dt>
                <dd>−{{ orderState.shippingDiscount() | cop }}</dd>
              </div>
            }
          }
        </dl>
      </fieldset>

        <!-- Ayuda discreta: en este paso lo importante es terminar el pedido -->
        <div class="mt-4 flex justify-center">
          <app-whatsapp-button variant="link" label="¿Dudas? Escríbenos" [message]="whatsappMessage()" />
        </div>
      </form>

      <footer class="app-footer-bar">
        <div class="app-container flex flex-col gap-2.5">
          <app-cart-notice class="-mb-2.5 block" />
          @if (submission.error(); as message) {
            <p class="app-checkout-error" role="alert">{{ message }}</p>
          }
          <div class="flex items-center justify-between gap-4 leading-tight">
            <div class="min-w-0">
              <p class="app-text text-[14px] font-semibold">Total a pagar</p>
              <p class="app-text-muted text-[12px]">{{ amounts().note }}</p>
            </div>
            <p class="app-footer-total" [class.opacity-40]="shippingLoading()">
              @for (t of [amounts().total]; track t) {
                <span class="app-tick">{{ t | cop }}</span>
              }
            </p>
          </div>
          @if (orderState.hasItems() || submission.submitting()) {
            <button
              type="button"
              (click)="submit()"
              [disabled]="submission.submitting() || (paymentSeen() && calculating())"
              [attr.aria-busy]="submission.submitting()"
              class="app-btn-primary w-full"
            >
              {{ submitLabel() }}
            </button>
          } @else {
            <a routerLink="/" class="app-btn-primary w-full">Volver al menú</a>
          }
          @if (submission.error()) {
            <app-whatsapp-button class="-my-1.5 self-center" variant="link" label="Escríbenos por WhatsApp" [message]="supportMessage()" />
          }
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
  private readonly settingsService = inject(BusinessSettingsService);
  private readonly catalog = inject(CatalogService);
  private readonly coupons = inject(CouponService);
  private readonly addressSearch = inject(AddressSearchService);
  private readonly injector = inject(Injector);
  protected readonly orderState = inject(OrderStateService);

  protected readonly submission = inject(OrderSubmission);

  readonly methods: { id: PaymentMethod; label: string }[] = [
    { id: 'nequi', label: 'Nequi' },
    { id: 'bancolombia', label: 'Bancolombia' },
  ];

  readonly selectedDate = signal('');
  readonly shippingLoading = this.submission.shippingPending;
  /** Solo la cotización más reciente puede cambiar el domicilio. */
  private quoteSeq = 0;
  readonly summaryOpen = signal(false);
  readonly submitted = signal(false);
  /** Ya vio cómo va a pagar: hasta entonces el botón lleva allá y no confirma. */
  readonly paymentSeen = signal(this.orderState.hasOpenAttempt() || this.orderState.sending !== null);
  private readonly paymentBlock = viewChild<ElementRef<HTMLElement>>('paymentBlock');
  private paymentTimer?: ReturnType<typeof setTimeout>;
  /** Una ráfaga de toques en «Continuar» no confirma: el botón acaba de cambiar bajo el dedo. */
  private confirmFrom = 0;
  private readonly addressValue = signal('');

  readonly closedDates = this.settingsService.closedDates;
  private readonly rules = this.settingsService.rules;
  readonly slots = computed(() => deliverySlots(this.rules()));
  readonly leadHint = computed(() => {
    const days = this.rules().leadDays;
    return `Preparamos tu pedido con ${days === 1 ? 'un día' : `${days} días`} de anticipación`;
  });
  /** Cambia si pasa la medianoche con esta pantalla abierta. */
  private readonly now = signal(new Date());
  /** Primer día que se puede agendar, con la anticipación del negocio y sin los días cerrados. */
  readonly minDeliveryDate = computed(() => firstOpenDeliveryIso(this.closedDates(), this.now(), this.rules().leadDays));
  /** «de mañana» · «del sábado 2 de enero». */
  readonly firstDayLabel = computed(() => {
    const day = this.minDeliveryDate();
    // Contado desde una fecha vieja, para que no diga «mañana» ni «hoy».
    return day === earliestDeliveryIso(this.now()) ? 'de mañana' : `del ${formatFriendlyDate(day, new Date(0)).toLowerCase()}`;
  });

  /** Sugerencias de dirección mientras se escribe. */
  readonly suggestions = signal<AddressSuggestion[]>([]);
  readonly activeSuggestion = signal(-1);
  readonly addressFocused = signal(false);
  private readonly suggestionsDismissed = signal(false);
  /** Calle o lugar elegido: el domicilio se cotiza con sus coordenadas. */
  private readonly selectedPlace = signal<DeliveryPlace | null>(null);
  private searchAbort: AbortController | null = null;

  readonly suggestionsOpen = computed(
    () => this.addressFocused() && !this.suggestionsDismissed() && this.suggestions().length > 0,
  );

  readonly couponOpen = signal(false);
  readonly couponCode = signal('');
  readonly couponChecking = signal(false);
  readonly couponError = signal<string | null>(null);

  readonly form = this.fb.nonNullable.group({
    customerName: ['', [Validators.required, Validators.minLength(3), Validators.maxLength(120)]],
    customerPhone: ['', [Validators.required, mobileValidator]],
    address: ['', [Validators.required, Validators.minLength(5), Validators.maxLength(300), houseNumberValidator, (control: AbstractControl<string>) => this.onlyPlaceValidator(control)]],
    deliveryDate: ['', [
      Validators.required,
      (control: AbstractControl<string>) => this.dateValidator(control),
      (control: AbstractControl<string>) => (this.closedDates().includes(control.value) ? { closed: true } : null),
    ]],
    deliveryTime: ['', [
      Validators.required,
      (control: AbstractControl<string>) =>
        !control.value || isDeliveryTimeAllowed(control.value, this.rules()) ? null : { outOfHours: true },
    ]],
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
    if (this.orderState.shippingUnknown()) {
      const cost = this.orderState.shippingCost();
      return cost > 0 ? `Incluye ${formatCop(cost)} de domicilio, por confirmar` : 'Domicilio por confirmar';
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

  readonly shippingValue = computed(() => {
    if (this.shippingLoading()) {
      return 'Calculando…';
    }
    if (!this.hasAddress()) {
      return 'Según tu dirección';
    }
    const cost = this.orderState.shippingCost();
    if (this.orderState.shippingUnknown()) {
      return cost > 0 ? `${formatCop(cost)} · por confirmar` : 'Por confirmar';
    }
    return cost > 0 ? formatCop(cost) : 'Gratis';
  });

  /** Lo que se cobra. Ya confirmado el pedido se vacía: se deja el valor mientras abre la confirmación. */
  readonly amounts = linkedSignal<Amounts, Amounts>({
    source: () => ({
      subtotal: this.orderState.subtotal(),
      shipping: this.shippingValue(),
      total: this.orderState.total(),
      note: this.shippingNote(),
    }),
    computation: (now, previous) =>
      previous && this.submission.submitting() && !this.orderState.hasItems() ? previous.value : now,
  });

  /** El total todavía puede cambiar. */
  readonly calculating = computed(() => this.shippingLoading() || this.couponChecking());

  readonly submitLabel = computed(() => {
    if (this.submission.submitting()) {
      return 'Enviando…';
    }
    if (!this.paymentSeen()) {
      return 'Continuar';
    }
    return this.calculating() ? 'Calculando el total…' : 'Confirmar pedido';
  });

  constructor() {
    // Con la lista ya se reconocen los barrios: se revisa lo que hubiera escrito.
    void this.addressSearch.preload().then(() => this.form.controls.address.updateValueAndValidity({ emitEvent: false }));
    // En una vereda la referencia también puede ir en Indicaciones.
    this.form.controls.notes.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.form.controls.address.updateValueAndValidity({ emitEvent: false }));
    // Los días cerrados y el horario llegan con los ajustes, a veces después de esta pantalla.
    effect(() => {
      this.closedDates();
      this.rules();
      untracked(() => {
        this.form.controls.deliveryDate.updateValueAndValidity({ emitEvent: false });
        this.form.controls.deliveryTime.updateValueAndValidity({ emitEvent: false });
      });
    });

    this.form.controls.deliveryDate.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((date) => {
        this.selectedDate.set(date);
        this.form.controls.deliveryTime.updateValueAndValidity();
      });

    this.form.controls.address.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((address) => {
        this.addressValue.set(address);
        this.suggestionsDismissed.set(false);
        const place = this.selectedPlace();
        if (place && !matchesPlace(address, place)) {
          this.selectedPlace.set(null);
        }
      });

    this.form.controls.address.valueChanges
      .pipe(debounceTime(250), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe((address) => void this.searchAddress(address));

    // Volver al menú o cerrar la página a medias no borra lo escrito.
    this.form.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.orderState.setDeliveryDraft(this.info());
        // Cambió algo: el aviso del intento anterior ya no va. Sin respuesta, sí.
        if (!this.orderState.hasOpenAttempt()) {
          this.submission.error.set(null);
        }
      });

    // Se da por visto un momento después: un doble toque en «Continuar» no confirma.
    effect((onCleanup) => {
      const block = this.paymentBlock()?.nativeElement;
      if (!block || this.paymentSeen()) {
        return;
      }
      if (typeof IntersectionObserver === 'undefined') {
        this.paymentSeen.set(true);
        return;
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      const observer = new IntersectionObserver(
        ([entry]) => {
          clearTimeout(timer);
          if (entry.isIntersecting) {
            timer = setTimeout(() => this.seePayment(), 500);
          }
        },
        // Lo que tapa la barra del total no se ve.
        { rootMargin: '0px 0px -130px 0px', threshold: 0.9 },
      );
      observer.observe(block);
      onCleanup(() => {
        clearTimeout(timer);
        observer.disconnect();
      });
    });

    this.destroyRef.onDestroy(() => {
      this.searchAbort?.abort();
      clearTimeout(this.paymentTimer);
      // Un cálculo que llegue tarde no pisa el de la pantalla que se abra después.
      this.quoteSeq++;
    });

    this.form.controls.address.valueChanges
      .pipe(
        debounceTime(500),
        distinctUntilChanged(),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((address) => {
        if (address.trim() !== this.orderState.shippingAddress() && !this.submission.submitting()) {
          void this.updateShipping(address);
        }
      });
  }

  ngOnInit(): void {
    if (!this.orderState.hasItems()) {
      this.router.navigate(['/']);
      return;
    }
    void this.catalog.load();
    const existing = this.orderState.deliveryDraft() ?? this.orderState.delivery();
    if (existing) {
      this.selectedPlace.set(existing.place ?? null);
      this.form.patchValue(existing);
      if (existing.deliveryDate && !isDeliveryDateAllowed(existing.deliveryDate, new Date(), this.rules().leadDays)) {
        // La fecha guardada ya no sirve (es hoy o ya pasó): que elija otra.
        this.form.controls.deliveryDate.markAsTouched();
      }
      if (this.form.controls.deliveryDate.hasError('closed') && !this.orderState.hasOpenAttempt()) {
        // Cerraron ese día mientras no estaba: el aviso queda a la vista,
        // después de que la ruta suba la página al inicio.
        this.router.events
          .pipe(filter((event) => event instanceof Scroll), take(1), delay(0), takeUntilDestroyed(this.destroyRef))
          .subscribe(() => this.showField('deliveryDate'));
      }
      this.addressValue.set(existing.address);
      this.selectedDate.set(existing.deliveryDate);
      // Con un envío sin respuesta se deja el valor que llevaba: así se repite tal cual.
      const sent = this.orderState.hasOpenAttempt() || this.orderState.sending !== null;
      if (!sent || this.orderState.shippingAddress() !== existing.address.trim()) {
        void this.updateShipping(existing.address);
      }
    } else {
      this.orderState.setShipping({ cost: 0, label: 'Ingresa la dirección' });
    }
    void this.revalidateCoupon();
    void this.submission.resume().then(() => this.showDateProblem());
  }

  /**
   * Al volver a esta pantalla el carrito pudo cambiar (por ejemplo, quedar
   * por debajo del pedido mínimo del cupón): se revisa de nuevo en silencio.
   */
  private async revalidateCoupon(): Promise<void> {
    const applied = this.orderState.coupon();
    // Con un envío sin respuesta el cupón puede salir usado por ese mismo pedido.
    const sent = () => this.orderState.hasOpenAttempt() || this.orderState.sending !== null;
    if (!applied || sent()) {
      return;
    }
    try {
      const result = await this.coupons.check(
        applied.code,
        this.orderState.subtotal(),
        this.form.controls.customerPhone.value,
      );
      if (!result.valid && !sent() && this.orderState.coupon()?.code === applied.code) {
        this.orderState.setCoupon(null);
        this.couponCode.set(applied.code);
        this.couponOpen.set(true);
        this.couponError.set(couponProblemMessage(result.reason, result.minSubtotal));
      }
    } catch {
      // Sin conexión: el servidor lo valida igual al crear el pedido.
    }
  }

  /**
   * «Malambo» o «El Concorde, Malambo» no dicen a qué casa llevar el pedido.
   * Fuera de Malambo la lista mezcla barrios con edificios: allí solo se avisa (ver addressTip).
   */
  private onlyPlaceValidator(control: AbstractControl<string>): ValidationErrors | null {
    const text = control.value ?? '';
    if (!this.addressSearch.onlyNamesPlace(text) || namesPlaceOutside(text)) {
      return null;
    }
    if (!this.addressSearch.namesVereda(text)) {
      return { onlyPlace: true };
    }
    return control.parent?.get('notes')?.value?.trim() ? null : { onlyVereda: true };
  }

  /** Bajo la dirección siempre va una sola línea: lo que falta o el valor del domicilio. Mientras se elige una sugerencia no estorba. */
  showAddressNote(): boolean {
    return this.submitted() || (this.addressValue().trim() !== '' && !this.suggestionsOpen());
  }

  /** Lo que conviene agregar, sin impedir seguir. */
  addressTip(): string | null {
    const text = this.addressValue();
    return namesPlaceOutside(text) && this.addressSearch.onlyNamesPlace(text) ? 'Agrega calle y número' : null;
  }

  addressProblem(): string | null {
    const { address } = this.form.controls;
    if (address.valid || address.disabled) {
      return null;
    }
    return address.hasError('missingNumber')
      ? 'Falta el número de la casa tras el #.'
      : address.hasError('onlyPlace')
        ? 'Falta calle y número, o manzana y casa.'
        : address.hasError('onlyVereda')
          ? 'Falta la finca o una referencia.'
          : 'Escribe la dirección completa y el barrio.';
  }

  showError(field: DeliveryField): boolean {
    const control = this.form.controls[field];
    return control.invalid && (this.submitted() || (control.touched && control.dirty));
  }

  private async updateShipping(address: string): Promise<void> {
    const seq = ++this.quoteSeq;
    const trimmed = address.trim();
    if (trimmed.length < 5) {
      this.orderState.setShipping({ cost: 0, label: 'Ingresa la dirección' }, trimmed);
      return;
    }

    const place = this.selectedPlace();
    const exact = place && matchesPlace(trimmed, place) ? place : null;
    this.orderState.startShippingQuote();
    try {
      // Al recargar aquí las tarifas del negocio pueden no haber llegado.
      await this.settingsService.ready;
      const quote = exact
        ? this.shippingService.estimateAt(exact, exact.city || undefined)
        : await this.shippingService.estimate(trimmed);
      // Una respuesta lenta de una dirección anterior no pisa la actual.
      if (seq === this.quoteSeq) {
        this.orderState.setShipping(quote, trimmed);
      }
    } catch {
      if (seq === this.quoteSeq) {
        this.orderState.setShippingUnknown(trimmed);
      }
    }
  }

  private async searchAddress(text: string): Promise<void> {
    this.searchAbort?.abort();
    // Con una calle ya elegida, escribir el número no vuelve a sugerir.
    if (!this.addressFocused() || this.selectedPlace()) {
      this.suggestions.set([]);
      return;
    }
    const controller = new AbortController();
    this.searchAbort = controller;
    try {
      const results = await this.addressSearch.search(text);
      if (!controller.signal.aborted) {
        this.suggestions.set(results);
        this.activeSuggestion.set(-1);
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        // Sin sugerencias se puede escribir la dirección igual.
        console.warn('No se pudieron cargar sugerencias de dirección', err);
        this.suggestions.set([]);
      }
    }
  }

  onAddressKeydown(event: KeyboardEvent): void {
    if (!this.suggestionsOpen()) {
      return;
    }
    const count = this.suggestions().length;
    const active = this.activeSuggestion();
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      this.activeSuggestion.set((active + 1) % count);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      this.activeSuggestion.set(active <= 0 ? count - 1 : active - 1);
    } else if (event.key === 'Enter' && active >= 0) {
      event.preventDefault();
      this.selectSuggestion(this.suggestions()[active]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      this.suggestionsDismissed.set(true);
    }
  }

  selectSuggestion(suggestion: AddressSuggestion): void {
    const control = this.form.controls.address;
    const { value, caret } = addressFromSuggestion(suggestion, control.value);
    this.searchAbort?.abort();
    this.selectedPlace.set({
      title: suggestion.title,
      area: suggestion.subtitle,
      city: suggestion.city,
      lat: suggestion.lat,
      lng: suggestion.lng,
    });
    this.suggestions.set([]);
    this.activeSuggestion.set(-1);
    control.setValue(value);
    control.markAsDirty();
    // El domicilio se cotiza ya con las coordenadas elegidas.
    void this.updateShipping(value);
    navigator.vibrate?.(6);
    afterNextRender(
      () => {
        const input = this.host.nativeElement.querySelector<HTMLInputElement>('#field-address');
        input?.focus();
        input?.setSelectionRange(caret, caret);
      },
      { injector: this.injector },
    );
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
      const result = await this.coupons.check(code, this.orderState.subtotal(), this.form.controls.customerPhone.value);
      if (result.valid) {
        this.orderState.setCoupon({ code: result.code ?? code });
        this.couponOpen.set(false);
        navigator.vibrate?.(8);
      } else {
        this.couponError.set(couponProblemMessage(result.reason, result.minSubtotal));
      }
    } catch (err) {
      console.error('No se pudo validar el cupón', err);
      reportError('coupon', err);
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
    if (this.submission.submitting()) {
      return;
    }
    this.submitted.set(true);
    if (this.form.invalid && !this.submission.isResend()) {
      this.form.markAllAsTouched();
      this.focusFirstInvalid();
      return;
    }
    if (!this.paymentSeen()) {
      this.goToPayment();
      return;
    }
    // El total que se confirma es siempre el que se está viendo.
    if (!this.calculating() && Date.now() >= this.confirmFrom) {
      void this.submission.placeOrder().then(() => this.showDateProblem());
    }
  }

  /**
   * Con la pantalla muy baja o la letra grande el pago nunca llega a caber sobre la barra del total, y esperar a verlo
   * entero dejaría el botón en «Continuar» para siempre: haber llegado hasta él también vale.
   */
  private goToPayment(): void {
    this.paymentBlock()?.nativeElement.scrollIntoView({ block: 'center', behavior: 'smooth' });
    clearTimeout(this.paymentTimer);
    this.paymentTimer = setTimeout(() => this.seePayment(), 900);
  }

  private seePayment(): void {
    if (!this.paymentSeen()) {
      this.paymentSeen.set(true);
      this.confirmFrom = Date.now() + 500;
    }
  }

  /** El pedido no salió por el día o la hora (cerraron, cambió el horario o pasó la medianoche): se muestra dónde cambiarlo. */
  private showDateProblem(): void {
    if (!this.submission.error() || this.orderState.hasOpenAttempt()) {
      return;
    }
    this.now.set(new Date());
    for (const field of ['deliveryDate', 'deliveryTime'] as const) {
      const control = this.form.controls[field];
      control.updateValueAndValidity({ emitEvent: false });
      if (control.invalid) {
        if (isDateProblem(this.submission.error())) {
          this.submission.error.set(null);
        }
        this.showField(field);
        return;
      }
    }
  }

  /** Ni antes de lo que el negocio alcanza a preparar ni a más de un año (ver delivery-dates.ts). */
  private dateValidator(control: AbstractControl<string>): ValidationErrors | null {
    if (control.value && control.value > latestDeliveryIso()) {
      return { tooFar: true };
    }
    return !control.value || isDeliveryDateAllowed(control.value, new Date(), this.rules().leadDays) ? null : { tooSoon: true };
  }

  private info(): DeliveryInfo {
    return { ...this.form.getRawValue(), place: this.selectedPlace() };
  }

  private focusFirstInvalid(): void {
    const first = FIELD_ORDER.find((f) => this.form.controls[f].invalid);
    if (!first) {
      return;
    }
    const el = this.showField(first);
    if (el instanceof HTMLInputElement) {
      el.focus({ preventScroll: true });
    }
  }

  private showField(field: DeliveryField): HTMLElement | null {
    const el = this.host.nativeElement.querySelector<HTMLElement>(`#field-${field}`);
    // La dirección queda arriba, con su aviso debajo: ahí no lo tapan ni el teclado ni la barra del total.
    el?.scrollIntoView({ behavior: 'smooth', block: field === 'address' ? 'start' : 'center' });
    return el;
  }

  whatsappMessage(): string {
    return whatsappDeliveryMessage(this.form.controls.customerName.value);
  }

  supportMessage(): string {
    return whatsappPaymentSupportMessage(this.form.controls.customerName.value, this.orderState.total());
  }
}
