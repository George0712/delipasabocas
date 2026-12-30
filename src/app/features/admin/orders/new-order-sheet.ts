import { ChangeDetectionStrategy, Component, computed, inject, output, signal, viewChild } from '@angular/core';

import { PaymentMethod } from '../../../core/models/order.model';
import { AdminOrdersStore } from '../../../core/services/admin-orders.store';
import { BusinessSettingsService } from '../../../core/services/business-settings.service';
import { MissingMigrationError, OrderRejectedError, OrderUnconfirmedError, PanelOrder } from '../../../core/services/order.service';
import { CopPipe } from '../../../shared/pipes/cop.pipe';
import { latestDeliveryIso } from '../../../shared/utils/delivery-dates';
import { colombianMobile } from '../../../shared/utils/phone';
import { admAsk, DISCARD_QUESTION } from '../shared/adm-ask';
import { AdmIcon } from '../shared/adm-icon';
import { AdmSheet } from '../shared/adm-sheet';
import { PAYMENT_LABELS, todayIso } from '../shared/order-view';
import { LinesEditor, OrderLines } from './order-lines';
import { OrderPlace, panelTimes, PlaceEditor, whenProblem } from './order-place';

type Field = 'name' | 'phone' | 'date' | 'time';

/**
 * Crea un pedido desde el panel, para lo que piden por WhatsApp o por teléfono.
 * Queda «Por verificar pago», como los de la tienda. Quien atiende decide el
 * día, la hora y el domicilio, aunque la tienda no los ofrezca.
 */
@Component({
  selector: 'app-new-order-sheet',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CopPipe, AdmIcon, AdmSheet, OrderLines, OrderPlace],
  template: `
    <adm-sheet labelledBy="new-order-title" [canClose]="canClose" (closed)="closed.emit()">
      <form novalidate (submit)="$event.preventDefault(); submit()">
        <div class="adm-sheet-bar">
          <button type="button" class="adm-round" aria-label="Cerrar" (click)="sheet()?.requestClose()"><adm-icon name="close" /></button>
          <h2 id="new-order-title" class="adm-sheet-title">Nuevo pedido</h2>
          <button type="submit" class="adm-btn adm-btn-primary" [disabled]="saving()">
            {{ saving() ? 'Creando…' : unsure() ? 'Reintentar' : 'Crear' }}
          </button>
          @if (error()) {
            <p class="adm-form-error" role="alert">{{ error() }}</p>
          }
        </div>

        <!-- Mientras no se sepa si quedó, se reenvía lo mismo: no se puede cambiar. -->
        <div [attr.inert]="saving() || unsure() ? '' : null" [class.opacity-50]="unsure()">
          <section aria-labelledby="new-order-customer">
            <h3 id="new-order-customer" class="adm-group-title">Cliente</h3>
            <div class="adm-group">
              <label class="adm-cell" [class.adm-cell-missing]="missing() === 'name'">
                <span class="adm-field-label">Nombre</span>
                <input type="text" class="adm-field" autocomplete="off" autocapitalize="words" enterkeyhint="next" maxlength="120" placeholder="Ana Pérez" [value]="name()" (input)="set(name, $any($event.target).value)" />
              </label>
              <label class="adm-cell" [class.adm-cell-missing]="missing() === 'phone'">
                <span class="adm-field-label">Celular</span>
                <input type="tel" class="adm-field" autocomplete="off" maxlength="24" placeholder="300 123 4567" [value]="phone()" (input)="set(phone, $any($event.target).value)" />
              </label>
            </div>
          </section>

          <app-order-lines class="adm-section" [editor]="edit" />

          <section class="adm-section" aria-labelledby="new-order-when">
            <h3 id="new-order-when" class="adm-group-title">Entrega</h3>
            <div class="adm-group">
              <label class="adm-cell" [class.adm-cell-missing]="missing() === 'date'">
                <span class="adm-field-label">Día</span>
                <input type="date" class="adm-field" [min]="today" [max]="lastDay" [value]="date()" (input)="set(date, $any($event.target).value)" />
              </label>
              <label class="adm-cell adm-cell-select" [class.adm-cell-missing]="missing() === 'time'">
                <span class="adm-field-label">Hora</span>
                <select (change)="set(time, $any($event.target).value)">
                  @for (slot of slots(); track slot.value) {
                    <option [value]="slot.value" [selected]="time() === slot.value">{{ slot.label }}</option>
                  }
                </select>
                <adm-icon name="updown" />
              </label>
            </div>
            @if (onClosedDay()) {
              <p class="adm-group-foot" role="status"><strong>Ese día está cerrado en Ajustes.</strong> Puedes usarlo igual si lo vas a entregar.</p>
            }
          </section>

          <app-order-place [editor]="place" />

          <section class="adm-section" role="group" aria-labelledby="new-order-pay">
            <h3 id="new-order-pay" class="adm-group-title">Paga por</h3>
            <div class="adm-group">
              @for (option of methods; track option) {
                <button type="button" class="adm-cell" [attr.aria-pressed]="method() === option" (click)="method.set(option)">
                  <span class="adm-cell-main">{{ labels[option] }}</span>
                  <span class="adm-check">@if (method() === option) {<adm-icon name="check" />}</span>
                </button>
              }
            </div>
          </section>

          <div class="adm-section">
            <label class="adm-group-title block" for="new-order-notes">Nota</label>
            <div class="adm-group">
              <div class="adm-cell">
                <textarea id="new-order-notes" rows="2" class="adm-field adm-field-wide" maxlength="500" placeholder="Opcional" [value]="notes()" (input)="set(notes, $any($event.target).value)"></textarea>
              </div>
            </div>
          </div>

          <section class="adm-section" aria-live="polite">
            <div class="adm-group">
              <p class="adm-cell"><span class="adm-cell-main">Productos</span><span class="adm-cell-value">{{ edit.productsTotal() | cop }}</span></p>
              @if (edit.fryCost() > 0) {
                <p class="adm-cell"><span class="adm-cell-main">Fritas</span><span class="adm-cell-value">{{ edit.fryCost() | cop }}</span></p>
              }
              <p class="adm-cell">
                <span class="adm-cell-main">Domicilio</span>
                <span class="adm-cell-value">{{ place.cost() === null ? 'Por escoger' : place.cost() ? (place.cost() | cop) : 'Gratis' }}</span>
              </p>
              <p class="adm-cell adm-cell-strong"><span class="adm-cell-main">Total</span><span class="adm-cell-value">{{ total() | cop }}</span></p>
            </div>
            <p class="adm-group-foot">Queda en «Verificar pago». Al crearlo puedes mandarle los datos de pago por WhatsApp.</p>
          </section>
        </div>
      </form>
    </adm-sheet>
  `,
})
export class NewOrderSheet {
  private readonly store = inject(AdminOrdersStore);
  private readonly settings = inject(BusinessSettingsService);
  protected readonly sheet = viewChild(AdmSheet);

  /** Quedó creado, con este número. */
  readonly created = output<string>();
  readonly closed = output<void>();

  readonly methods: PaymentMethod[] = ['nequi', 'bancolombia'];
  readonly labels = PAYMENT_LABELS;
  readonly today = todayIso();
  readonly lastDay = latestDeliveryIso();

  readonly name = signal('');
  readonly phone = signal('');
  readonly notes = signal('');
  readonly date = signal('');
  readonly time = signal('');
  readonly method = signal<PaymentMethod>('nequi');
  readonly saving = signal(false);
  /** Se perdió la respuesta: puede que sí haya quedado. */
  readonly unsure = signal(false);
  readonly error = signal<string | null>(null);
  readonly missing = signal<Field | null>(null);

  private readonly clean = (): void => {
    this.error.set(null);
    this.missing.set(null);
  };
  readonly edit = new LinesEditor(this.clean);
  readonly place = new PlaceEditor(this.clean);

  /** El mismo en cada intento: el servidor no lo crea dos veces. */
  private readonly requestId = crypto.randomUUID();
  private draft: PanelOrder | null = null;

  readonly slots = computed(() => panelTimes(this.settings.rules(), this.time(), 'Escoger'));
  readonly onClosedDay = computed(() => this.settings.closedDates().includes(this.date()));
  readonly total = computed(() => this.edit.subtotal() + (this.place.cost() ?? 0));
  private readonly started = computed(
    () => [this.name(), this.phone(), this.notes(), this.date(), this.time(), this.place.address()].some((text) => text.trim()) || !this.edit.isEmpty(),
  );

  readonly canClose = (): true | Promise<boolean> => {
    if (this.saving()) {
      return Promise.resolve(false);
    }
    if (this.unsure()) {
      return admAsk({
        title: '¿Cerrar sin saber si quedó?',
        text: 'Antes de crearlo otra vez, mira si ya está en la lista.',
        ok: 'Cerrar',
        cancel: 'Volver',
      });
    }
    return !this.started() || admAsk({ ...DISCARD_QUESTION, title: '¿Descartar el pedido?', text: 'Todavía no lo has creado.' });
  };

  set(field: { set(value: string): void }, value: string): void {
    field.set(value);
    this.clean();
  }

  dismiss(): void {
    this.sheet()?.dismiss();
  }

  /** Qué falta, en el orden en que se ve. */
  private problem(): [text: string, field: Field | null] | null {
    if (!this.name().trim()) {
      return ['Escribe el nombre del cliente.', 'name'];
    }
    if (!colombianMobile(this.phone())) {
      return ['Escribe un celular de 10 cifras que empiece por 3.', 'phone'];
    }
    if (this.edit.isEmpty()) {
      return ['Agrega al menos un producto.', null];
    }
    const when = whenProblem(this.date(), this.time(), this.today, this.lastDay);
    if (when) {
      return [when, this.date() && this.date() >= this.today && this.date() <= this.lastDay ? 'time' : 'date'];
    }
    const place = this.place.problem();
    return place ? [place, null] : null;
  }

  async submit(): Promise<void> {
    if (this.saving()) {
      return;
    }
    if (!this.unsure()) {
      const problem = this.problem();
      if (problem) {
        this.error.set(problem[0]);
        this.missing.set(problem[1]);
        return;
      }
      const { address, shipping, label } = this.place.value();
      this.draft = {
        ...this.edit.value(),
        name: this.name().trim(),
        phone: colombianMobile(this.phone())!,
        notes: this.notes().trim(),
        date: this.date(),
        time: this.time(),
        method: this.method(),
        total: this.total(),
        address,
        shipping,
        label,
      };
    }
    this.saving.set(true);
    this.error.set(null);
    try {
      const number = await this.store.createOrder(this.draft!, this.requestId);
      this.unsure.set(false);
      this.created.emit(number);
    } catch (err) {
      console.error('No se pudo crear el pedido', err);
      this.unsure.set(err instanceof OrderUnconfirmedError);
      this.error.set(this.explain(err));
    } finally {
      this.saving.set(false);
    }
  }

  private explain(err: unknown): string {
    if (err instanceof OrderUnconfirmedError) {
      return 'Se perdió la conexión y no sabemos si quedó creado. Toca «Reintentar»: no se crea dos veces.';
    }
    if (err instanceof MissingMigrationError) {
      return 'A la página le falta una actualización. Pídesela a quien te ayuda con ella.';
    }
    if (err instanceof OrderRejectedError) {
      if (err.reason === 'price_changed' || err.reason === 'product_unavailable') {
        void this.edit.refreshPrices();
        return 'Un precio cambió mientras tanto. Revisa el total y toca «Crear» otra vez.';
      }
      return err.detail ?? 'Revisa los datos del pedido.';
    }
    return 'No se pudo crear el pedido. Inténtalo de nuevo.';
  }
}
