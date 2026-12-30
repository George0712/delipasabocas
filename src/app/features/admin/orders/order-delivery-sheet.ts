import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  input,
  OnInit,
  output,
  signal,
  viewChild,
} from '@angular/core';

import { ShippingQuote } from '../../../core/models/shipping.model';
import { DeliveryChange } from '../../../core/services/order.service';
import { AddressSearchService } from '../../../core/services/address-search.service';
import { BusinessSettingsService } from '../../../core/services/business-settings.service';
import { ShippingService } from '../../../core/services/shipping.service';
import { CopPipe } from '../../../shared/pipes/cop.pipe';
import { addressFromSuggestion, AddressSuggestion } from '../../../shared/utils/address-index';
import { latestDeliveryIso } from '../../../shared/utils/delivery-dates';
import { DEFAULT_RULES, deliverySlots } from '../../../shared/utils/delivery-slots';
import { formatTime12 } from '../../../shared/utils/format';
import { pesosText, typedPesos } from '../../../shared/utils/pesos';
import { AdmIcon } from '../shared/adm-icon';
import { AdmSheet } from '../shared/adm-sheet';
import { deliveryPhrase, endSentence, OrderView, todayIso } from '../shared/order-view';

interface Rate {
  key: string;
  name: string;
  cost: number;
  label: string;
}

/** Tope del servidor (admin_set_order_delivery): evita un cero de más. */
const MAX_SHIPPING = 100_000;

/**
 * Cambia el día, la hora, la dirección de un pedido y el valor de su
 * domicilio. El mapa propone un valor, pero quien atiende decide: puede
 * escoger otra tarifa o escribir una distinta.
 */
@Component({
  selector: 'app-order-delivery-sheet',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CopPipe, AdmIcon, AdmSheet],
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

        <div class="adm-section">
          <label class="adm-group-title block" for="delivery-edit-address">Dirección con barrio y municipio</label>
        </div>
        <div class="adm-group">
          <div class="adm-cell">
            <input
              id="delivery-edit-address"
              type="text"
              class="adm-field adm-field-wide"
              autocomplete="off"
              enterkeyhint="done"
              maxlength="240"
              placeholder="Cra 10 #12-34, El Carmen, Malambo"
              [value]="address()"
              (input)="onAddress($any($event.target).value)"
            />
          </div>
          @for (item of suggestions(); track item.id) {
            <button type="button" class="adm-cell" [attr.aria-label]="'Usar ' + item.title + ', ' + item.subtitle" (click)="pick(item)">
              <span class="adm-cell-main">
                <span class="adm-cell-title">{{ item.title }}</span>
                <span class="adm-cell-sub">{{ item.subtitle }}</span>
              </span>
            </button>
          }
        </div>
        <p class="adm-group-foot" aria-live="polite">
          @if (quoting()) {
            Buscando la dirección en el mapa…
          } @else if (located(); as q) {
            Según el mapa: {{ q.label }}@if (q.cost > 0) { · {{ q.cost | cop }}}.
            @if (cost() !== q.cost) {
              <button type="button" class="adm-cell-action font-semibold" (click)="decided.set(true); useQuote(q)">Usar este valor</button>
            }
          } @else {
            El mapa no la ubicó. Escoge el valor tú.
          }
        </p>

        <section class="adm-section" role="group" aria-labelledby="delivery-rate-title">
          <h3 id="delivery-rate-title" class="adm-group-title">Valor del domicilio</h3>
          <div class="adm-group">
            @for (rate of rates(); track rate.key) {
              <button type="button" class="adm-cell" [attr.aria-pressed]="!custom() && rateKey() === rate.key" (click)="choose(rate)">
                <span class="adm-cell-main">{{ rate.name }}</span>
                <span class="adm-cell-value">{{ rate.cost > 0 ? (rate.cost | cop) : 'Gratis' }}</span>
                <span class="adm-check">@if (!custom() && rateKey() === rate.key) {<adm-icon name="check" />}</span>
              </button>
            }
            <button type="button" class="adm-cell" [attr.aria-pressed]="custom()" (click)="chooseCustom()">
              <span class="adm-cell-main">Otro valor</span>
              <span class="adm-check">@if (custom()) {<adm-icon name="check" />}</span>
            </button>
            @if (custom()) {
              <label class="adm-cell">
                <span class="adm-field-label">Valor</span>
                <input
                  type="text"
                  inputmode="numeric"
                  autocomplete="off"
                  class="adm-field"
                  aria-label="Otro valor de domicilio"
                  placeholder="$ 6.000"
                  [value]="pesosText(cost())"
                  (input)="onCustom($any($event.target))"
                />
              </label>
            }
          </div>
          @if (view().shippingToConfirm && changed() && !savesPlace()) {
            <p class="adm-group-foot">Solo cambia la fecha: el domicilio sigue por verificar.</p>
          }
        </section>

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
            <p class="adm-group-foot">
              @if (!view().paid) {
                Aún no has confirmado su pago. Si ya te transfirió {{ view().order.total | cop }}, cierra, confirma
                primero el pago y luego corrige el domicilio: así solo queda pendiente la diferencia.
              } @else if (newBalance() > 0) {
                Ya pagó el pedido: quedará «Falta cobrar {{ newBalance() | cop }}» hasta que lo recibas.
              } @else if (newBalance() < 0) {
                Ya pagó el pedido: quedará «Por devolver {{ -newBalance() | cop }}».
              } @else {
                Queda a paz y salvo.
              }
            </p>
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

  private readonly shipping = inject(ShippingService);
  private readonly search = inject(AddressSearchService);
  private readonly settings = inject(BusinessSettingsService);
  private readonly sheet = viewChild.required(AdmSheet);

  readonly address = signal('');
  readonly cost = signal<number | null>(0);
  readonly custom = signal(false);
  readonly rateKey = signal<string | null>(null);
  readonly quoting = signal(false);
  readonly quote = signal<ShippingQuote | null>(null);
  readonly suggestions = signal<AddressSuggestion[]>([]);
  readonly error = signal<string | null>(null);

  readonly date = signal('');
  readonly time = signal('');
  readonly today = todayIso();
  readonly lastDay = latestDeliveryIso();

  /** La tienda no ofrece ese día; quien atiende decide si hace una excepción. */
  readonly onClosedDay = computed(() => this.settings.closedDates().includes(this.date()));

  /** Al menos de 7 a 8, aunque la tienda ofrezca menos (quien atiende puede hacer una excepción), y la hora que ya tenga. */
  readonly slots = computed(() => {
    const current = this.currentTime();
    const { firstTime, lastTime } = this.settings.rules();
    const all = deliverySlots({
      firstTime: firstTime < DEFAULT_RULES.firstTime ? firstTime : DEFAULT_RULES.firstTime,
      lastTime: lastTime > DEFAULT_RULES.lastTime ? lastTime : DEFAULT_RULES.lastTime,
    });
    const values = all.includes(current) ? all : [current, ...all].sort();
    return values.map((value) => ({ value, label: value ? formatTime12(value) : 'Sin hora' }));
  });

  /** Quien atiende escogió el valor del domicilio (no lo puso solo el mapa). */
  readonly decided = signal(false);
  /** Quien atiende ya escogió un valor: el mapa solo sugiere. */
  private touched = false;
  private place: AddressSuggestion | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private searchAbort: AbortController | null = null;
  private seq = 0;

  readonly rates = computed<Rate[]>(() => {
    const c = this.settings.shippingConfig();
    return [
      { key: 'local', name: 'Centro de Malambo', cost: c.localCost, label: c.localCost > 0 ? 'Domicilio en Malambo' : 'Gratis en Malambo' },
      { key: 'malambo', name: 'Resto de Malambo', cost: c.malamboCost, label: 'Domicilio en Malambo' },
      { key: 'soledad', name: 'Soledad', cost: c.soledadCost, label: 'Domicilio a Soledad' },
      { key: 'far', name: 'Barranquilla y otros', cost: c.farCost, label: 'Domicilio fuera de Malambo' },
    ];
  });

  /** Cotización útil: el mapa reconoció la zona. */
  readonly located = computed(() => {
    const q = this.quote();
    return q && q.zone !== 'unknown' ? q : null;
  });

  readonly newTotal = computed(() => {
    const order = this.view().order;
    const shipping = this.savesPlace() ? (this.cost() ?? 0) : this.currentShipping();
    return order.subtotal + (order.couponCode ? 0 : shipping);
  });
  readonly difference = computed(() => this.newTotal() - this.view().order.total);
  readonly newBalance = computed(() => (this.view().order.balanceDue ?? 0) + this.difference());

  protected readonly endSentence = endSentence;
  protected readonly pesosText = pesosText;
  readonly whenChanged = computed(() => this.date() !== this.view().dateIso || this.time() !== this.currentTime());
  readonly newWhen = computed(() => deliveryPhrase(this.date(), this.time() ? formatTime12(this.time()) : ''));

  private readonly addressChanged = computed(() => this.address().trim() !== this.view().order.address.trim());
  private readonly placeChanged = computed(
    () =>
      this.addressChanged() ||
      this.cost() !== this.currentShipping() ||
      // Confirmar que el valor estaba bien también quita el «por verificar».
      this.view().shippingToConfirm,
  );
  /** Quien solo cambia la fecha no confirma sin querer el domicilio que propuso el mapa. */
  readonly savesPlace = computed(
    () => this.placeChanged() && (this.addressChanged() || this.decided() || !this.whenChanged()),
  );
  readonly changed = computed(() => this.whenChanged() || this.placeChanged());

  constructor() {
    this.search.preload();
    inject(DestroyRef).onDestroy(() => {
      this.seq += 1;
      this.searchAbort?.abort();
      if (this.timer) {
        clearTimeout(this.timer);
      }
    });
  }

  ngOnInit(): void {
    const current = this.currentShipping();
    this.address.set(this.view().order.address);
    this.date.set(this.view().dateIso);
    this.time.set(this.currentTime());
    if (this.view().shippingToConfirm && (current === 0 || this.view().order.shippingReview)) {
      // Por verificar: nada marcado, para no guardar sin querer un valor que no es.
      this.cost.set(null);
      void this.runQuote(true);
      return;
    }
    this.cost.set(current);
    // Al abrir, el mapa solo sugiere: no cambia lo que ya tenía el pedido.
    void this.runQuote(false);
    void this.markCurrentRate(current);
  }

  /** Marca la tarifa que ya tenía el pedido, con los valores de Ajustes. */
  private async markCurrentRate(current: number): Promise<void> {
    await this.settings.ready;
    if (this.custom()) {
      return;
    }
    const chosen = this.rateKey();
    if (chosen) {
      // La escogió antes de que cargaran los ajustes: vale el valor de ahora.
      this.cost.set(this.rates().find((r) => r.key === chosen)?.cost ?? current);
      return;
    }
    const rate = this.rates().find((r) => r.cost === current);
    this.rateKey.set(rate?.key ?? null);
    this.custom.set(!rate);
  }

  private currentTime(): string {
    return this.view().order.deliveryTime?.slice(0, 5) ?? '';
  }

  /** Valor del domicilio antes del cupón. */
  private currentShipping(): number {
    const order = this.view().order;
    return order.shippingCost + (order.shippingDiscount ?? 0);
  }

  onAddress(value: string): void {
    this.address.set(value);
    this.error.set(null);
    if (this.place && !value.toLowerCase().startsWith(this.place.title.toLowerCase())) {
      this.place = null;
    }
    this.seq += 1;
    this.quoting.set(true);
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(() => {
      void this.suggest(value);
      void this.runQuote(true);
    }, 500);
  }

  pick(item: AddressSuggestion): void {
    this.searchAbort?.abort();
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.place = item;
    this.suggestions.set([]);
    this.address.set(addressFromSuggestion(item, this.address()).value);
    void this.runQuote(true);
  }

  choose(rate: Rate): void {
    this.touched = true;
    this.decided.set(true);
    this.custom.set(false);
    this.rateKey.set(rate.key);
    this.cost.set(rate.cost);
    this.error.set(null);
  }

  chooseCustom(): void {
    this.touched = true;
    this.decided.set(true);
    this.custom.set(true);
    this.rateKey.set(null);
    this.cost.set(null);
    this.error.set(null);
  }

  onCustom(input: HTMLInputElement): void {
    this.cost.set(typedPesos(input));
    this.error.set(null);
  }

  useQuote(quote: ShippingQuote): void {
    const key = quote.zone === 'malambo'
      ? quote.cost === this.settings.shippingConfig().localCost ? 'local' : 'malambo'
      : quote.zone === 'soledad' ? 'soledad' : 'far';
    this.custom.set(false);
    this.rateKey.set(key);
    this.cost.set(quote.cost);
    this.error.set(null);
  }

  dismiss(): void {
    this.sheet().dismiss();
  }

  submit(): void {
    if (this.saving() || !this.changed()) {
      return;
    }
    const when = this.whenChanged() ? { date: this.date(), time: this.time() } : null;
    const wrong = when && this.whenProblem(when);
    if (wrong) {
      this.error.set(wrong);
      return;
    }
    if (!this.savesPlace()) {
      this.save.emit({ when, place: null });
      return;
    }
    const address = this.address().trim();
    const cost = this.cost();
    if (address.length < 5) {
      this.error.set('Escribe la dirección.');
      return;
    }
    if (cost === null && !this.custom()) {
      this.error.set('Escoge el valor del domicilio.');
      return;
    }
    if (cost === null || !Number.isInteger(cost) || cost < 0 || cost > MAX_SHIPPING) {
      this.error.set('Escribe un valor de domicilio entre $ 0 y $ 100.000.');
      return;
    }
    this.save.emit({ when, place: { address, shipping: cost, label: this.labelFor(cost) } });
  }

  /** El calendario del iPhone deja escoger días fuera de los límites. */
  private whenProblem({ date, time }: { date: string; time: string }): string | null {
    if (!date) {
      return 'Escoge el día de entrega.';
    }
    if (date < this.today) {
      return 'Ese día ya pasó: escoge otro.';
    }
    if (date > this.lastDay) {
      return 'Escoge un día dentro del próximo año.';
    }
    return time ? null : 'Escoge la hora de entrega.';
  }

  private labelFor(cost: number): string {
    // El nombre del mapa es más preciso («Domicilio a Galapa») si coincide el valor.
    const located = this.located();
    if (located && located.cost === cost && !this.quoting()) {
      return located.label;
    }
    return this.rates().find((r) => r.key === this.rateKey())?.label ?? 'Domicilio verificado';
  }

  private async runQuote(apply: boolean): Promise<void> {
    const seq = ++this.seq;
    const address = this.address().trim();
    this.quoting.set(true);
    let quote: ShippingQuote | null = null;
    // Con las tarifas de Ajustes, no con las de respaldo.
    await this.settings.ready;
    try {
      quote = this.place
        ? this.shipping.estimateAt(this.place, this.place.city || undefined)
        : await this.shipping.estimate(address);
    } catch {
      quote = null;
    }
    if (seq !== this.seq) {
      return;
    }
    this.quote.set(quote);
    this.quoting.set(false);
    const located = this.located();
    if (apply && !this.touched && located) {
      this.useQuote(located);
    }
  }

  private async suggest(text: string): Promise<void> {
    this.searchAbort?.abort();
    if (this.place) {
      this.suggestions.set([]);
      return;
    }
    const controller = new AbortController();
    this.searchAbort = controller;
    try {
      const found = await this.search.search(text);
      if (!controller.signal.aborted) {
        this.suggestions.set(found.slice(0, 4));
      }
    } catch {
      if (!controller.signal.aborted) {
        this.suggestions.set([]);
      }
    }
  }
}
