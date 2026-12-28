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
import { AdmIcon } from '../shared/adm-icon';
import { AdmSheet } from '../shared/adm-sheet';
import { OrderView } from '../shared/order-view';

interface Rate {
  key: string;
  name: string;
  cost: number;
  label: string;
}

/** Tope del servidor (admin_set_order_delivery): evita un cero de más. */
const MAX_SHIPPING = 100_000;

/**
 * Corrige la dirección de un pedido y el valor de su domicilio. El mapa
 * propone un valor, pero quien atiende decide: puede escoger otra tarifa o
 * escribir una distinta.
 */
@Component({
  selector: 'app-order-delivery-sheet',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CopPipe, AdmIcon, AdmSheet],
  template: `
    <adm-sheet labelledBy="delivery-edit-title" (closed)="closed.emit()">
      <form class="space-y-4 p-6 pt-2 sm:pt-7" (submit)="$event.preventDefault(); submit()">
        <div>
          <h2 id="delivery-edit-title" class="adm-sheet-title">Dirección y domicilio</h2>
          <p class="adm-text-muted mt-1 text-xs">#{{ view().number }} · {{ view().order.customerName }}</p>
        </div>

        <div class="relative">
          <label class="adm-label" for="delivery-edit-address">Dirección con barrio y municipio</label>
          <input
            id="delivery-edit-address"
            type="text"
            class="adm-input"
            autocomplete="off"
            enterkeyhint="done"
            maxlength="240"
            placeholder="Cra 10 #12-34, El Carmen, Malambo"
            [value]="address()"
            (input)="onAddress($any($event.target).value)"
          />
          @if (suggestions().length > 0) {
            <ul class="adm-select-menu" aria-label="Direcciones sugeridas">
              @for (item of suggestions(); track item.id) {
                <li>
                  <button type="button" class="adm-select-option" (click)="pick(item)">
                    <span class="min-w-0">
                      <span class="block font-semibold">{{ item.title }}</span>
                      <span class="adm-text-muted block text-xs">{{ item.subtitle }}</span>
                    </span>
                  </button>
                </li>
              }
            </ul>
          }
        </div>

        <div class="adm-quote" aria-live="polite">
          <adm-icon name="map" />
          @if (quoting()) {
            <span>Buscando la dirección en el mapa…</span>
          } @else if (located(); as q) {
            <span class="min-w-0 flex-1">
              Según el mapa: {{ q.label }}@if (q.cost > 0) { · <strong>{{ q.cost | cop }}</strong> }
            </span>
            @if (cost() !== q.cost) {
              <button type="button" class="adm-link shrink-0" (click)="useQuote(q)">Usar</button>
            }
          } @else {
            <span>El mapa no la ubicó. Escoge el valor tú.</span>
          }
        </div>

        <fieldset>
          <legend class="adm-label">Valor del domicilio</legend>
          <div class="adm-rates">
            @for (rate of rates(); track rate.key) {
              <button
                type="button"
                class="adm-rate"
                [class.adm-rate-on]="!custom() && rateKey() === rate.key"
                [attr.aria-pressed]="!custom() && rateKey() === rate.key"
                (click)="choose(rate)"
              >
                <span>{{ rate.name }}</span>
                <strong>{{ rate.cost > 0 ? (rate.cost | cop) : 'Gratis' }}</strong>
              </button>
            }
            <button
              type="button"
              class="adm-rate"
              [class.adm-rate-on]="custom()"
              [attr.aria-pressed]="custom()"
              (click)="chooseCustom()"
            >
              <span>Otro valor</span>
              <strong>Escribirlo</strong>
            </button>
          </div>
          @if (custom()) {
            <input
              type="number"
              inputmode="numeric"
              min="0"
              step="500"
              class="adm-input mt-2"
              aria-label="Otro valor de domicilio"
              placeholder="Ej: 6000"
              [value]="cost() ?? ''"
              (input)="onCustom($any($event.target).value)"
            />
          }
        </fieldset>

        <div class="adm-surface-inset space-y-1 p-4 text-sm">
          <p class="adm-text-secondary flex justify-between gap-3">
            <span>Total anterior</span><span class="tabular-nums">{{ view().order.total | cop }}</span>
          </p>
          <p class="adm-text flex justify-between gap-3 font-semibold">
            <span>Total nuevo</span><span class="tabular-nums">{{ newTotal() | cop }}</span>
          </p>
          @if (view().order.couponCode) {
            <p class="adm-text-muted pt-1 text-xs">Usó un cupón de domicilio gratis: el cliente no lo paga.</p>
          } @else if (difference() !== 0) {
            <p class="adm-text-muted pt-1 text-xs">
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
        </div>

        @if (error()) {
          <p class="adm-alert adm-alert-error text-sm" role="alert">{{ error() }}</p>
        }

        <div class="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" class="adm-btn-ghost" (click)="dismiss()">Volver</button>
          <button type="submit" class="adm-btn-primary" [disabled]="saving() || !changed()">
            {{ saving() ? 'Guardando…' : 'Guardar' }}
          </button>
        </div>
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
    return order.subtotal + (order.couponCode ? 0 : (this.cost() ?? 0));
  });
  readonly difference = computed(() => this.newTotal() - this.view().order.total);
  readonly newBalance = computed(() => (this.view().order.balanceDue ?? 0) + this.difference());

  readonly changed = computed(() => {
    const order = this.view().order;
    return (
      this.address().trim() !== order.address.trim() ||
      this.cost() !== this.currentShipping() ||
      // Confirmar que el valor estaba bien también quita el «por verificar».
      this.view().shippingToConfirm
    );
  });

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
    this.custom.set(false);
    this.rateKey.set(rate.key);
    this.cost.set(rate.cost);
    this.error.set(null);
  }

  chooseCustom(): void {
    this.touched = true;
    this.custom.set(true);
    this.rateKey.set(null);
    this.cost.set(null);
    this.error.set(null);
  }

  onCustom(value: string): void {
    this.cost.set(value.trim() === '' ? null : Number(value));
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
    this.save.emit({ address, shipping: cost, label: this.labelFor(cost) });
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
