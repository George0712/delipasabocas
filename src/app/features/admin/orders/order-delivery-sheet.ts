import { ChangeDetectionStrategy, Component, computed, inject, input, OnInit, output, signal, viewChild } from '@angular/core';

import { DeliveryChange } from '../../../core/services/order.service';
import { BusinessSettingsService } from '../../../core/services/business-settings.service';
import { CopPipe } from '../../../shared/pipes/cop.pipe';
import { latestDeliveryIso } from '../../../shared/utils/delivery-dates';
import { formatTime12 } from '../../../shared/utils/format';
import { AdmIcon } from '../shared/adm-icon';
import { AdmSheet } from '../shared/adm-sheet';
import { deliveryPhrase, endSentence, OrderView, paymentNote, todayIso } from '../shared/order-view';
import { OrderPlace, panelTimes, PlaceEditor, whenProblem } from './order-place';

/**
 * Cambia el día, la hora, la dirección de un pedido y el valor de su
 * domicilio.
 */
@Component({
  selector: 'app-order-delivery-sheet',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CopPipe, AdmIcon, AdmSheet, OrderPlace],
  template: `
    <adm-sheet labelledBy="delivery-edit-title" (closed)="closed.emit()">
      <form novalidate (submit)="$event.preventDefault(); submit()">
        <div class="adm-sheet-bar">
          <button type="button" class="adm-round" aria-label="Volver" (click)="dismiss()"><adm-icon name="close" /></button>
          <h2 id="delivery-edit-title" class="adm-sheet-title">Entrega</h2>
          <button type="submit" class="adm-btn adm-btn-primary" [disabled]="saving() || !changed()">
            {{ saving() ? 'Guardando…' : 'Guardar' }}
          </button>
            @if (error()) {
              <p class="adm-form-error" role="alert">{{ error() }}</p>
            }
        </div>

        <section role="group" aria-labelledby="delivery-when-title">
          <h3 id="delivery-when-title" class="adm-group-title">Fecha y hora</h3>
          <div class="adm-group">
            <label class="adm-cell">
              <span class="adm-field-label">Día</span>
              <input
                type="date"
                class="adm-field"
                [min]="today"
                [max]="lastDay"
                [value]="date()"
                (input)="date.set($any($event.target).value); error.set(null)"
              />
            </label>
            <label class="adm-cell adm-cell-select">
              <span class="adm-field-label">Hora</span>
              <select (change)="time.set($any($event.target).value); error.set(null)">
                @for (slot of slots(); track slot.value) {
                  <option [value]="slot.value" [selected]="time() === slot.value">{{ slot.label }}</option>
                }
              </select>
              <adm-icon name="updown" />
            </label>
          </div>
          @if (whenChanged() && date()) {
            <p class="adm-group-foot" aria-live="polite">Queda para {{ endSentence(newWhen()) }}<br />Antes: {{ endSentence(view().delivery || 'sin fecha') }}</p>
          }
          @if (whenChanged() && onClosedDay()) {
            <p class="adm-group-foot" role="status"><strong>Ese día está cerrado en Ajustes.</strong> Puedes moverlo igual si lo vas a entregar.</p>
          }
        </section>

        <app-order-place [editor]="place">
          @if (view().shippingToConfirm && changed() && !savesPlace()) {
            <p class="adm-group-foot">Solo cambia la fecha: el domicilio sigue por verificar.</p>
          }
        </app-order-place>

        <section class="adm-section">
          <div class="adm-group">
            <p class="adm-cell">
              <span class="adm-cell-main">Total anterior</span><span class="adm-cell-value">{{ view().order.total | cop }}</span>
            </p>
            <p class="adm-cell adm-cell-strong">
              <span class="adm-cell-main">Total nuevo</span><span class="adm-cell-value">{{ newTotal() | cop }}</span>
            </p>
          </div>
          @if (view().order.couponCode) {
            <p class="adm-group-foot">Usó un cupón de domicilio gratis: el cliente no lo paga.</p>
          } @else if (difference() !== 0) {
            <p class="adm-group-foot">{{ paymentNote(view(), difference(), 'corrige el domicilio') }}</p>
          }
        </section>
      </form>
    </adm-sheet>
  `,
})
export class OrderDeliverySheet implements OnInit {
  readonly view = input.required<OrderView>();
  readonly saving = input(false);
  readonly save = output<DeliveryChange>();
  readonly closed = output<void>();

  private readonly settings = inject(BusinessSettingsService);
  private readonly sheet = viewChild.required(AdmSheet);

  readonly error = signal<string | null>(null);
  readonly place = new PlaceEditor(() => this.error.set(null));

  readonly date = signal('');
  readonly time = signal('');
  readonly today = todayIso();
  readonly lastDay = latestDeliveryIso();

  /** La tienda no ofrece ese día; quien atiende decide si hace una excepción. */
  readonly onClosedDay = computed(() => this.settings.closedDates().includes(this.date()));

  readonly slots = computed(() => panelTimes(this.settings.rules(), this.currentTime(), 'Sin hora'));

  readonly newTotal = computed(() => {
    const order = this.view().order;
    const shipping = this.savesPlace() ? (this.place.cost() ?? 0) : this.currentShipping();
    return order.subtotal + (order.couponCode ? 0 : shipping);
  });
  readonly difference = computed(() => this.newTotal() - this.view().order.total);

  protected readonly paymentNote = paymentNote;
  protected readonly endSentence = endSentence;
  readonly whenChanged = computed(() => this.date() !== this.view().dateIso || this.time() !== this.currentTime());
  readonly newWhen = computed(() => deliveryPhrase(this.date(), this.time() ? formatTime12(this.time()) : ''));

  private readonly addressChanged = computed(() => this.place.address().trim() !== this.view().order.address.trim());
  private readonly placeChanged = computed(
    () =>
      this.addressChanged() ||
      this.place.cost() !== this.currentShipping() ||
      // Confirmar que el valor estaba bien también quita el «por verificar».
      this.view().shippingToConfirm,
  );
  /** Quien solo cambia la fecha no confirma sin querer el domicilio que propuso el mapa. */
  readonly savesPlace = computed(
    () => this.placeChanged() && (this.addressChanged() || this.place.decided() || !this.whenChanged()),
  );
  readonly changed = computed(() => this.whenChanged() || this.placeChanged());

  ngOnInit(): void {
    const { order, shippingToConfirm, dateIso } = this.view();
    const current = this.currentShipping();
    this.date.set(dateIso);
    this.time.set(this.currentTime());
    // Por verificar: nada marcado, para no guardar sin querer un valor que no es.
    this.place.start(order.address, shippingToConfirm && (current === 0 || order.shippingReview) ? null : current);
  }

  private currentTime(): string {
    return this.view().order.deliveryTime?.slice(0, 5) ?? '';
  }

  /** Valor del domicilio antes del cupón. */
  private currentShipping(): number {
    const order = this.view().order;
    return order.shippingCost + (order.shippingDiscount ?? 0);
  }

  dismiss(): void {
    this.sheet().dismiss();
  }

  submit(): void {
    if (this.saving() || !this.changed()) {
      return;
    }
    const when = this.whenChanged() ? { date: this.date(), time: this.time() } : null;
    const wrong = when && whenProblem(when.date, when.time, this.today, this.lastDay);
    if (wrong) {
      this.error.set(wrong);
      return;
    }
    if (!this.savesPlace()) {
      this.save.emit({ when, place: null });
      return;
    }
    const problem = this.place.problem();
    if (problem) {
      this.error.set(problem);
      return;
    }
    this.save.emit({ when, place: this.place.value() });
  }
}
