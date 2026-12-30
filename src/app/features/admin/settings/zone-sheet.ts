import { ChangeDetectionStrategy, Component, computed, input, OnInit, output, signal, viewChild } from '@angular/core';

import { DeliveryZone } from '../../../core/models/shipping.model';
import { knownTown, KNOWN_TOWNS } from '../../../core/services/shipping.service';
import { MAX_ZONE_COST, sameZone, zoneKey, zoneName } from '../../../shared/utils/delivery-zones';
import { pesosText, typedPesos } from '../../../shared/utils/pesos';
import { admAsk, DISCARD_QUESTION } from '../shared/adm-ask';
import { AdmIcon } from '../shared/adm-icon';
import { AdmSheet } from '../shared/adm-sheet';

type Kind = 'barrio' | 'municipio';
const KINDS: { value: Kind; label: string }[] = [
  { value: 'barrio', label: 'Barrio' },
  { value: 'municipio', label: 'Municipio' },
];

/** La zona como se guarda, o qué le falta. `others`: las demás de la lista. */
export function checkZone(
  draft: { kind: Kind; name: string; town: string; cost: number | null },
  others: readonly DeliveryZone[],
): DeliveryZone | string {
  let name = draft.name.trim().replace(/\s+/g, ' ').replace(/^barrio /i, '');
  if (name.includes(',')) {
    return 'Escribe solo el nombre, sin comas.';
  }
  if (zoneKey(name).length < 3) {
    return `Escribe el nombre completo del ${draft.kind}.`;
  }
  const known = knownTown(name);
  if (draft.kind === 'barrio' && known) {
    return `${known} es un municipio: escoge «Municipio».`;
  }
  if (draft.kind === 'municipio') {
    if (known === 'Malambo' || known === 'Soledad') {
      return `${known} ya tiene su tarifa en la pantalla anterior.`;
    }
    name = known ?? name;
  }
  if (draft.cost === null) {
    return 'Escribe el valor del domicilio. Si es gratis, pon 0.';
  }
  if (draft.cost > MAX_ZONE_COST) {
    return 'El domicilio puede costar hasta $ 100.000.';
  }
  const zone = { name, town: draft.kind === 'barrio' ? draft.town : '', cost: draft.cost };
  return others.some((other) => sameZone(other, zone)) ? `${zoneName(zone)} ya está en la lista.` : zone;
}

/** Añade o cambia una zona de domicilio. Queda en la pantalla de Ajustes hasta que se guarde allí. */
@Component({
  selector: 'app-zone-sheet',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AdmIcon, AdmSheet],
  template: `
    <adm-sheet labelledBy="zone-title" [canClose]="canClose" (closed)="closed.emit()">
      <form novalidate (submit)="$event.preventDefault(); submit()">
        <div class="adm-sheet-bar">
          <button type="button" class="adm-round" aria-label="Cancelar" (click)="sheet()?.requestClose()"><adm-icon name="close" /></button>
          <h2 id="zone-title" class="adm-sheet-title">{{ zone() ? 'Cambiar zona' : 'Nueva zona' }}</h2>
          <button type="submit" class="adm-btn adm-btn-primary">Listo</button>
          @if (error()) {
            <p class="adm-form-error" role="alert">{{ error() }}</p>
          }
        </div>

        <div class="adm-segmented adm-section" role="radiogroup" aria-label="Tipo de zona" [style.--adm-parts]="2" [style.--adm-part]="kind() === 'barrio' ? 0 : 1">
          @for (option of kinds; track option.value) {
            <button type="button" role="radio" [attr.aria-checked]="kind() === option.value" (click)="set(kind, option.value)">{{ option.label }}</button>
          }
        </div>

        <div class="adm-group adm-section">
          <label class="adm-cell">
            <span class="adm-field-label">Nombre</span>
            <input
              type="text"
              class="adm-field"
              maxlength="60"
              autocomplete="off"
              autocapitalize="words"
              enterkeyhint="done"
              [placeholder]="kind() === 'barrio' ? 'El Concorde' : 'Baranoa'"
              [value]="name()"
              (input)="set(name, $any($event.target).value)"
            />
          </label>
          @if (kind() === 'barrio') {
            <label class="adm-cell adm-cell-select">
              <span class="adm-field-label">Municipio</span>
              <select (change)="set(town, $any($event.target).value)">
                @for (option of towns(); track option) { <option [value]="option" [selected]="option === town()">{{ option }}</option> }
              </select>
              <adm-icon name="updown" />
            </label>
          }
          <label class="adm-cell">
            <span class="adm-field-label">Domicilio</span>
            <input
              type="text"
              inputmode="numeric"
              autocomplete="off"
              class="adm-field"
              placeholder="$ 6.000"
              [value]="pesosText(cost())"
              (input)="set(cost, typedPesos($any($event.target)))"
            />
          </label>
        </div>
        <p class="adm-group-foot">{{ hint() }}</p>

        @if (zone()) {
          <div class="adm-group adm-section">
            <button type="button" class="adm-cell adm-cell-center adm-cell-danger" (click)="remove.emit(); sheet()?.dismiss()">Quitar zona</button>
          </div>
        }
      </form>
    </adm-sheet>
  `,
})
export class ZoneSheet implements OnInit {
  /** La que se cambia; `null` para una nueva. */
  readonly zone = input<DeliveryZone | null>(null);
  readonly others = input<readonly DeliveryZone[]>([]);
  readonly save = output<DeliveryZone>();
  readonly remove = output<void>();
  readonly closed = output<void>();
  protected readonly sheet = viewChild(AdmSheet);

  protected readonly kinds = KINDS;
  protected readonly pesosText = pesosText;
  protected readonly typedPesos = typedPesos;

  readonly kind = signal<Kind>('barrio');
  readonly name = signal('');
  readonly town = signal('Malambo');
  readonly cost = signal<number | null>(null);
  readonly error = signal<string | null>(null);

  /** Los de siempre y los municipios que el negocio ya añadió. */
  protected readonly towns = computed(() => [
    ...new Set([...KNOWN_TOWNS, ...this.others().filter((zone) => !zone.town).map((zone) => zone.name), this.zone()?.town || 'Malambo']),
  ]);
  protected readonly hint = computed(() =>
    this.kind() === 'barrio'
      ? 'Se cobra cuando la dirección dice ese barrio, aunque quede en el centro.'
      : 'Se cobra cuando la dirección dice ese municipio, en vez de «Barranquilla y otros».',
  );

  private opened = '';
  readonly canClose = (): true | Promise<boolean> => this.draftText() === this.opened || admAsk(DISCARD_QUESTION);

  ngOnInit(): void {
    const zone = this.zone();
    if (zone) {
      this.kind.set(zone.town ? 'barrio' : 'municipio');
      this.name.set(zone.name);
      this.town.set(zone.town || 'Malambo');
      this.cost.set(zone.cost);
    }
    this.opened = this.draftText();
  }

  private draftText(): string {
    return JSON.stringify([this.kind(), this.name(), this.town(), this.cost()]);
  }

  protected set<T>(field: { set(value: T): void }, value: T): void {
    field.set(value);
    this.error.set(null);
  }

  submit(): void {
    const zone = checkZone({ kind: this.kind(), name: this.name(), town: this.town(), cost: this.cost() }, this.others());
    if (typeof zone === 'string') {
      this.error.set(zone);
      return;
    }
    this.save.emit(zone);
    this.sheet()?.dismiss();
  }
}
