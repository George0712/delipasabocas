import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, input, signal } from '@angular/core';

import { ShippingQuote } from '../../../core/models/shipping.model';
import { AddressSearchService } from '../../../core/services/address-search.service';
import { BusinessSettingsService } from '../../../core/services/business-settings.service';
import { ShippingService } from '../../../core/services/shipping.service';
import { CopPipe } from '../../../shared/pipes/cop.pipe';
import { addressFromSuggestion, AddressSuggestion } from '../../../shared/utils/address-index';
import { sortZones, zoneLabel, zoneName } from '../../../shared/utils/delivery-zones';
import { DEFAULT_RULES, DeliveryRules, deliverySlots } from '../../../shared/utils/delivery-slots';
import { formatTime12 } from '../../../shared/utils/format';
import { pesosText, typedPesos } from '../../../shared/utils/pesos';
import { AdmIcon } from '../shared/adm-icon';

interface Rate {
  key: string;
  name: string;
  cost: number;
  label: string;
}

/** Tope del servidor (admin_set_order_delivery): evita un cero de más. */
const MAX_SHIPPING = 100_000;

/**
 * Horas para el panel: al menos de 7 a 8, aunque la tienda ofrezca menos (quien
 * atiende puede hacer una excepción), y la que ya tenga el pedido.
 */
export function panelTimes(rules: DeliveryRules, current: string, none: string): { value: string; label: string }[] {
  const all = deliverySlots({
    firstTime: rules.firstTime < DEFAULT_RULES.firstTime ? rules.firstTime : DEFAULT_RULES.firstTime,
    lastTime: rules.lastTime > DEFAULT_RULES.lastTime ? rules.lastTime : DEFAULT_RULES.lastTime,
  });
  const values = all.includes(current) ? all : [current, ...all].sort();
  return values.map((value) => ({ value, label: value ? formatTime12(value) : none }));
}

/** Por qué no sirven ese día y esa hora, o `null`. El calendario del iPhone deja escoger días fuera de los límites. */
export function whenProblem(date: string, time: string, today: string, lastDay: string): string | null {
  if (!date) {
    return 'Escoge el día de entrega.';
  }
  if (date < today) {
    return 'Ese día ya pasó: escoge otro.';
  }
  if (date > lastDay) {
    return 'Escoge un día dentro del próximo año.';
  }
  return time ? null : 'Escoge la hora de entrega.';
}

/**
 * La dirección de un pedido y el valor de su domicilio. El mapa propone un
 * valor, pero quien atiende decide: puede escoger otra tarifa o escribir una
 * distinta. La hoja lo crea y se lo pasa a `app-order-place`.
 */
export class PlaceEditor {
  private readonly shipping = inject(ShippingService);
  private readonly search = inject(AddressSearchService);
  private readonly settings = inject(BusinessSettingsService);

  readonly address = signal('');
  readonly cost = signal<number | null>(null);
  readonly custom = signal(false);
  readonly rateKey = signal<string | null>(null);
  readonly quoting = signal(false);
  readonly quote = signal<ShippingQuote | null>(null);
  readonly suggestions = signal<AddressSuggestion[]>([]);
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
      ...sortZones(this.settings.zones()).map((zone) => {
        const label = zoneLabel(zone);
        return { key: `own:${label}`, name: zoneName(zone), cost: zone.cost, label };
      }),
    ];
  });

  /** Cotización útil: el mapa reconoció la zona. */
  readonly located = computed(() => {
    const q = this.quote();
    return q && q.zone !== 'unknown' ? q : null;
  });

  /** `edited`: la persona cambió algo (se quita el error que se mostraba). */
  constructor(private readonly edited: () => void) {
    this.search.preload();
    inject(DestroyRef).onDestroy(() => {
      this.seq += 1;
      this.searchAbort?.abort();
      if (this.timer) {
        clearTimeout(this.timer);
      }
    });
  }

  /** Lo que ya tenía el pedido; con `null` el valor está por decidir y lo propone el mapa. */
  start(address: string, cost: number | null): void {
    this.address.set(address);
    this.cost.set(cost);
    // Si ya tiene valor, al abrir el mapa solo sugiere: no lo cambia.
    void this.runQuote(cost === null);
    if (cost !== null) {
      void this.markCurrentRate(cost);
    }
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

  onAddress(value: string): void {
    this.address.set(value);
    this.edited();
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
    this.edited();
  }

  chooseCustom(): void {
    this.touched = true;
    this.decided.set(true);
    this.custom.set(true);
    this.rateKey.set(null);
    this.cost.set(null);
    this.edited();
  }

  onCustom(input: HTMLInputElement): void {
    this.cost.set(typedPesos(input));
    this.edited();
  }

  useQuote(quote: ShippingQuote): void {
    const key = quote.zone === 'own' ? `own:${quote.label}` : quote.zone === 'malambo'
      ? quote.cost === this.settings.shippingConfig().localCost ? 'local' : 'malambo'
      : quote.zone === 'soledad' ? 'soledad' : 'far';
    this.custom.set(false);
    this.rateKey.set(key);
    this.cost.set(quote.cost);
    this.edited();
  }

  /** Qué falta para guardarlos, o `null`. */
  problem(): string | null {
    const cost = this.cost();
    if (this.address().trim().length < 5) {
      return 'Escribe la dirección.';
    }
    if (cost === null && !this.custom()) {
      return 'Escoge el valor del domicilio.';
    }
    return cost === null || !Number.isInteger(cost) || cost < 0 || cost > MAX_SHIPPING
      ? 'Escribe un valor de domicilio entre $ 0 y $ 100.000.'
      : null;
  }

  /** Lo que se guarda, cuando ya no hay ningún `problem`. */
  value(): { address: string; shipping: number; label: string } {
    const shipping = this.cost() ?? 0;
    return { address: this.address().trim(), shipping, label: this.labelFor(shipping) };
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
        ? this.shipping.estimateAt(this.place, this.place.city, address)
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

/** Los campos de `PlaceEditor`: dirección con sugerencias y valor del domicilio. */
@Component({
  selector: 'app-order-place',
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CopPipe, AdmIcon],
  template: `
    @let place = editor();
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
          [value]="place.address()"
          (input)="place.onAddress($any($event.target).value)"
        />
      </div>
      @for (item of place.suggestions(); track item.id) {
        <button type="button" class="adm-cell" [attr.aria-label]="'Usar ' + item.title + ', ' + item.subtitle" (click)="place.pick(item)">
          <span class="adm-cell-main">
            <span class="adm-cell-title">{{ item.title }}</span>
            <span class="adm-cell-sub">{{ item.subtitle }}</span>
          </span>
        </button>
      }
    </div>
    <p class="adm-group-foot" aria-live="polite">
      @if (!place.address().trim()) {
        Con la dirección, el mapa propone el valor.
      } @else if (place.quoting()) {
        Buscando la dirección en el mapa…
      } @else if (place.located(); as q) {
        Según el mapa: {{ q.label }}@if (q.cost > 0) { · {{ q.cost | cop }}}.
        @if (place.cost() !== q.cost) {
          <button type="button" class="adm-cell-action font-semibold" (click)="place.decided.set(true); place.useQuote(q)">Usar este valor</button>
        }
      } @else {
        El mapa no la ubicó. Escoge el valor tú.
      }
    </p>

    <section class="adm-section" role="group" aria-labelledby="delivery-rate-title">
      <h3 id="delivery-rate-title" class="adm-group-title">Valor del domicilio</h3>
      <div class="adm-group">
        @for (rate of place.rates(); track rate.key) {
          <button type="button" class="adm-cell" [attr.aria-pressed]="!place.custom() && place.rateKey() === rate.key" (click)="place.choose(rate)">
            <span class="adm-cell-main">{{ rate.name }}</span>
            <span class="adm-cell-value">{{ rate.cost > 0 ? (rate.cost | cop) : 'Gratis' }}</span>
            <span class="adm-check">@if (!place.custom() && place.rateKey() === rate.key) {<adm-icon name="check" />}</span>
          </button>
        }
        <button type="button" class="adm-cell" [attr.aria-pressed]="place.custom()" (click)="place.chooseCustom()">
          <span class="adm-cell-main">Otro valor</span>
          <span class="adm-check">@if (place.custom()) {<adm-icon name="check" />}</span>
        </button>
        @if (place.custom()) {
          <label class="adm-cell">
            <span class="adm-field-label">Valor</span>
            <input
              type="text"
              inputmode="numeric"
              autocomplete="off"
              class="adm-field"
              aria-label="Otro valor de domicilio"
              placeholder="$ 6.000"
              [value]="pesosText(place.cost())"
              (input)="place.onCustom($any($event.target))"
            />
          </label>
        }
      </div>
      <ng-content />
    </section>
  `,
})
export class OrderPlace {
  readonly editor = input.required<PlaceEditor>();
  protected readonly pesosText = pesosText;
}
