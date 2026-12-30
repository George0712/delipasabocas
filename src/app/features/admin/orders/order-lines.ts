import { afterNextRender, ChangeDetectionStrategy, Component, computed, ElementRef, inject, Injector, input, signal } from '@angular/core';

import { calculateFryCost, fryBlocks } from '../../../core/models/frying.model';
import { inferUnits, Product, PRODUCT_CATEGORIES, ProductCategory } from '../../../core/models/product.model';
import { BusinessSettingsService } from '../../../core/services/business-settings.service';
import { PanelLine } from '../../../core/services/order.service';
import { ProductService } from '../../../core/services/product.service';
import { CopPipe } from '../../../shared/pipes/cop.pipe';
import { formatCop } from '../../../shared/utils/format';
import { AdmIcon } from '../shared/adm-icon';
import { OrderView } from '../shared/order-view';

/** Tope del servidor por producto: evita un cero de más. */
const MAX_QUANTITY = 200;
/** Con más productos que estos, la lista trae buscador. */
const SEARCH_FROM = 12;

export interface EditLine {
  key: string;
  /** La línea que ya tenía el pedido; sin él, es nueva. */
  itemId?: string;
  productId: string | null;
  name: string;
  units: number;
  category: ProductCategory;
  price: number;
  quantity: number;
}

const plain = (text: string): string => text.trim().toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
const fullName = (product: Product): string => [product.name, product.description?.trim()].filter(Boolean).join(' · ');

/** Lo que tenía el pedido, sin la línea de freír: esa se calcula. */
export function linesOf(view: OrderView): EditLine[] {
  return view.lines.map(({ item }, i) => ({
    key: item.id ?? `linea-${i}`,
    itemId: item.id,
    productId: item.productId,
    name: item.productName,
    units: item.units ?? inferUnits(item.productName, null),
    category: item.category ?? 'party',
    price: item.unitPrice,
    quantity: item.quantity,
  }));
}

/** Una línea nueva, al precio de hoy. */
export function lineOf(product: Product): EditLine {
  return {
    key: product.id,
    productId: product.id,
    name: `${product.category === 'breakfast' ? 'Desayuno · ' : ''}${fullName(product)}`,
    units: product.units,
    category: product.category,
    price: product.price,
    quantity: 1,
  };
}

export const partyUnits = (lines: readonly EditLine[]): number =>
  lines.reduce((acc, line) => acc + (line.category === 'party' ? line.units * line.quantity : 0), 0);

/**
 * Los productos de un pedido y si van fritos, con las mismas cuentas del
 * servidor: lo que ya estaba conserva su precio y lo nuevo va al de hoy. La
 * hoja lo crea y se lo pasa a `app-order-lines`.
 */
export class LinesEditor {
  private readonly productService = inject(ProductService);
  private readonly settings = inject(BusinessSettingsService);

  readonly products = signal<Product[]>([]);
  readonly loading = signal(false);
  readonly failed = signal(false);

  readonly lines = signal<EditLine[]>([]);
  readonly fried = signal(false);
  /** Lo que ya se cobró por freír y por cuántas unidades. */
  private charged: { units: number; cost: number } | null = null;
  private before = '';

  readonly partyUnits = computed(() => partyUnits(this.lines()));
  /** Lo que cuesta freír lo que hay, esté escogido o no. */
  readonly fryPrice = computed(() => {
    const units = this.partyUnits();
    return this.charged && fryBlocks(this.charged.units) === fryBlocks(units)
      ? this.charged.cost
      : calculateFryCost(units, this.settings.fryingConfig());
  });
  readonly friesAny = computed(() => this.fried() && this.partyUnits() > 0);
  readonly fryCost = computed(() => (this.friesAny() ? this.fryPrice() : 0));
  readonly productsTotal = computed(() => this.lines().reduce((acc, line) => acc + line.price * line.quantity, 0));
  readonly subtotal = computed(() => this.productsTotal() + this.fryCost());
  readonly isEmpty = computed(() => this.lines().every((line) => line.quantity === 0));
  readonly changed = computed(() => this.summary() !== this.before);
  /** Los que se pueden agregar: los que el pedido ya tiene se cambian en su línea. */
  readonly addable = computed(() => {
    const has = new Set(this.lines().map((line) => line.productId));
    return this.products().filter((product) => !has.has(product.id));
  });

  constructor(private readonly edited: () => void) {
    this.before = this.summary();
    void this.load();
  }

  start(view: OrderView): void {
    this.lines.set(linesOf(view));
    this.fried.set(view.fried);
    this.charged = view.fryLine ? { units: this.partyUnits(), cost: view.fryLine.subtotal } : null;
    this.before = this.summary();
  }

  async load(): Promise<boolean> {
    this.loading.set(true);
    this.failed.set(false);
    try {
      this.products.set(await this.productService.getAll());
      return true;
    } catch (err) {
      console.error('No se pudieron cargar los productos', err);
      this.failed.set(true);
      return false;
    } finally {
      this.loading.set(false);
    }
  }

  /** Un precio cambió mientras se armaba el pedido: lo nuevo pasa al de ahora. */
  async refreshPrices(): Promise<void> {
    const [loaded] = await Promise.all([this.load(), this.settings.refresh().catch(() => undefined)]);
    if (!loaded) {
      return;
    }
    const now = new Map(this.products().map((product) => [product.id, product]));
    this.lines.update((lines) =>
      lines.flatMap((line) => {
        if (line.itemId) {
          return [line];
        }
        const product = now.get(line.productId ?? '');
        return product ? [{ ...lineOf(product), quantity: line.quantity }] : [];
      }),
    );
  }

  add(product: Product): void {
    this.lines.update((lines) => [...lines, lineOf(product)]);
    this.edited();
  }

  /** Al llegar a 0, lo nuevo se va; lo que ya tenía el pedido queda como «Se quita», por si fue sin querer. */
  step(line: EditLine, by: 1 | -1): void {
    const quantity = Math.min(MAX_QUANTITY, Math.max(0, line.quantity + by));
    this.lines.update((lines) =>
      quantity === 0 && !line.itemId
        ? lines.filter((other) => other.key !== line.key)
        : lines.map((other) => (other.key === line.key ? { ...other, quantity } : other)),
    );
    this.edited();
  }

  fry(on: boolean): void {
    this.fried.set(on);
    this.edited();
  }

  value(): { lines: PanelLine[]; fried: boolean } {
    return {
      lines: this.lines()
        .filter((line) => line.quantity > 0)
        .map(({ itemId, productId, quantity }) => ({ itemId, productId, quantity })),
      fried: this.friesAny(),
    };
  }

  private summary(): string {
    return JSON.stringify([this.value(), this.friesAny()]);
  }
}

/** Los campos de `LinesEditor`: cantidades, lista para agregar y fritas. */
@Component({
  selector: 'app-order-lines',
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CopPipe, AdmIcon],
  template: `
    @let edit = editor();
    <section aria-labelledby="order-lines-title">
      <h3 id="order-lines-title" class="adm-group-title">Productos</h3>
      <div class="adm-group">
        @for (line of edit.lines(); track line.key) {
          <div class="adm-cell">
            <span class="adm-cell-main" [class.adm-line-out]="line.quantity === 0">
              <span class="adm-cell-title">{{ line.name }}</span>
              <span class="adm-cell-sub">{{ line.quantity === 0 ? 'Se quita del pedido' : each(line) }}</span>
            </span>
            <span class="adm-stepper" role="group" [attr.aria-label]="line.name">
              <button type="button" aria-label="Quitar uno" [disabled]="line.quantity === 0" (click)="edit.step(line, -1)"><adm-icon name="minus" /></button>
              <span aria-live="polite">{{ line.quantity }}</span>
              <button type="button" aria-label="Agregar uno" (click)="edit.step(line, 1)"><adm-icon name="plus" /></button>
            </span>
          </div>
        }
        <button type="button" class="adm-cell adm-cell-action" [attr.aria-expanded]="picking()" (click)="toggle()">
          {{ picking() ? 'Cerrar la lista' : edit.lines().length ? 'Agregar otro producto' : 'Agregar producto' }}
        </button>
      </div>
    </section>

    @if (picking()) {
      @if (edit.failed()) {
        <p class="adm-group-foot" role="alert">
          No se pudieron cargar los productos. <button type="button" class="adm-cell-action font-semibold" (click)="edit.load()">Reintentar</button>
        </p>
      } @else if (edit.loading() && edit.products().length === 0) {
        <p class="adm-group-foot" role="status">Cargando productos…</p>
      } @else {
        @if (edit.products().length > searchFrom) {
          <label class="adm-search adm-wide mt-4">
            <adm-icon name="search" />
            <input type="search" enterkeyhint="search" autocomplete="off" placeholder="Buscar producto" aria-label="Buscar producto" [value]="query()" (input)="query.set($any($event.target).value)" />
          </label>
        }
        @for (group of groups(); track group.label) {
          <section class="adm-section">
            <h4 class="adm-group-title">{{ group.label }}</h4>
            <div class="adm-group">
              @for (product of group.products; track product.id) {
                <button type="button" class="adm-cell" [attr.aria-label]="'Agregar ' + product.name + ', ' + (product.price | cop)" (click)="add(product)">
                  <span class="adm-cell-main">
                    <span class="adm-cell-title">{{ product.name }}</span>
                    @if (detail(product); as text) {
                      <span class="adm-cell-sub">{{ text }}</span>
                    }
                  </span>
                  <span class="adm-cell-value">{{ product.price | cop }}</span>
                </button>
              }
            </div>
          </section>
        } @empty {
          <p class="adm-group-foot" role="status">{{ query().trim() ? 'Ningún producto coincide.' : 'No hay más productos para agregar.' }}</p>
        }
      }
    }

    @if (edit.partyUnits() > 0) {
      <div class="adm-group adm-section">
        <label class="adm-cell">
          <span class="adm-cell-main">
            Entregar fritos
            <span class="adm-cell-sub">{{ edit.partyUnits() }} unidades de fiesta · {{ edit.fryPrice() | cop }}</span>
          </span>
          <input type="checkbox" role="switch" class="adm-switch" [checked]="edit.fried()" (change)="edit.fry($any($event.target).checked)" />
        </label>
      </div>
    }
  `,
})
export class OrderLines {
  readonly editor = input.required<LinesEditor>();

  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly searchFrom = SEARCH_FROM;
  readonly picking = signal(false);
  readonly query = signal('');

  readonly groups = computed(() => {
    const words = plain(this.query()).split(/\s+/);
    const found = this.editor()
      .addable()
      .filter((product) => words.every((word) => plain(fullName(product)).includes(word)));
    return PRODUCT_CATEGORIES.map(({ id, label }) => ({
      label,
      // Los que la tienda no ofrece van al final: quien atiende puede hacer una excepción.
      products: found.filter((p) => p.category === id).sort((a, b) => Number(b.available) - Number(a.available)),
    })).filter((group) => group.products.length > 0);
  });

  each(line: EditLine): string {
    return [line.units ? `${line.units} und` : '', `${formatCop(line.price)} c/u`].filter(Boolean).join(' · ');
  }

  detail(product: Product): string {
    return [product.description?.trim(), product.available ? '' : 'Oculto en la tienda'].filter(Boolean).join(' · ');
  }

  toggle(): void {
    this.picking.update((open) => !open);
    this.query.set('');
  }

  /** La lista se cierra para ver cómo quedó el pedido. */
  add(product: Product): void {
    this.editor().add(product);
    this.toggle();
    afterNextRender(() => this.host.nativeElement.querySelector('.adm-group')?.scrollIntoView({ block: 'nearest' }), { injector: this.injector });
  }
}
