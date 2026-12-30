import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  OnInit,
  signal,
  viewChild,
} from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';

import { Campaign, todayIso } from '../../../core/models/campaign.model';
import {
  isCombo,
  Product,
  PRODUCT_CATEGORY_LABELS,
  ProductCategory,
  ProductKind,
} from '../../../core/models/product.model';
import { CampaignService } from '../../../core/services/campaign.service';
import { ProductService } from '../../../core/services/product.service';
import {
  ProductImageError,
  ProductImageService,
} from '../../../core/services/product-image.service';
import { CopPipe } from '../../../shared/pipes/cop.pipe';
import { formatCop } from '../../../shared/utils/format';
import { priceDoubt } from '../../../shared/utils/pesos';
import { AppImg } from '../../../shared/components/app-img/app-img';
import { productPhotoUrl } from '../../../shared/data/stock-photos';
import { admAsk, DISCARD_QUESTION } from '../shared/adm-ask';
import { AdmBar } from '../shared/adm-bar';
import { AdmIcon } from '../shared/adm-icon';
import { AdmMoney } from '../shared/adm-money';
import { AdmRefresh, AdmSpinner } from '../shared/adm-refresh';
import { AdmSheet, focusSheetField } from '../shared/adm-sheet';
import { FieldText, ownChanges } from '../shared/own-changes';
import { unsureSaveNotice } from '../shared/unsure-save';
import { ProductOrderSheet } from './product-order-sheet';
import { storeGroups } from './store-groups';

type Filter = 'all' | ProductCategory | 'combo' | 'campaign';

/** Lo que se cambia en la hoja. Sin `stock`: la tienda no lo usa y al editar se conserva lo que haya guardado. */
type ProductFields = Omit<Product, 'id' | 'stock' | 'deleted' | 'sortOrder' | 'createdAt' | 'updatedAt'>;

/** En el orden en que salen en la hoja. */
const REQUIRED_FIELDS = ['name', 'trayCount', 'price', 'units'] as const;
type RequiredField = (typeof REQUIRED_FIELDS)[number];

/** El buscador aparece con más productos que estos. */
const SEARCH_FROM = 12;

/** Sin mayúsculas ni tildes. */
function plainText(text: string): string {
  return text.trim().toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
}

/** Ya no está en la base: lo eliminaron mientras se editaba. */
class ProductGoneError extends Error {}

@Component({
  selector: 'app-products-admin',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, CopPipe, AdmBar, AdmIcon, AdmMoney, AdmSpinner, AppImg, AdmSheet, ProductOrderSheet],
  template: `
    <adm-bar heading="Productos">
      <button type="button" class="adm-round" aria-label="Nuevo producto" (click)="openCreate()"><adm-icon name="plus" /></button>
    </adm-bar>

    @if (canSearch()) {
      <label class="adm-search adm-wide">
        <adm-icon name="search" />
        <input
          type="search"
          enterkeyhint="search"
          autocomplete="off"
          placeholder="Nombre o descripción"
          aria-label="Buscar productos"
          [value]="query()"
          (input)="query.set($any($event.target).value)"
        />
      </label>
    }

    <!-- La búsqueda mira todos los productos: mientras se busca no hay un filtro elegido. -->
    @if (!searching()) {
      <div class="adm-filters adm-wide" role="tablist" aria-label="Filtrar productos">
        @for (f of filters; track f.value) {
          <button
            type="button"
            role="tab"
            (click)="filter.set(f.value)"
            class="adm-filter"
            [class.adm-filter-on]="filter() === f.value"
            [attr.aria-selected]="filter() === f.value"
          >
            {{ f.label }}
            @if (!loading() && !loadFailed()) {
              <span class="adm-filter-count">{{ countFor(f.value) }}</span>
            }
          </button>
        }
      </div>
    }

    @if (loading()) {
      <div class="adm-loading"><adm-spinner /></div>
    } @else if (loadFailed()) {
      <div class="adm-empty">
        <adm-icon name="products" />
        <p class="adm-empty-title">No se pudieron cargar los productos</p>
        <p class="adm-empty-text">Revisa la conexión. Tus productos siguen guardados.</p>
        <button type="button" (click)="retry()" class="adm-btn">Reintentar</button>
      </div>
    } @else if (filtered().length === 0) {
      <div class="adm-empty">
        @if (searching()) {
          <adm-icon name="search" />
          <p class="adm-empty-title">Ningún producto con «{{ query().trim() }}»</p>
          <button type="button" (click)="query.set('')" class="adm-btn">Limpiar búsqueda</button>
        } @else {
          <adm-icon name="products" />
          <p class="adm-empty-title">No hay productos aquí</p>
          <p class="adm-empty-text">Crea uno nuevo o cambia de filtro.</p>
          <button type="button" (click)="openCreate()" class="adm-btn">Nuevo producto</button>
        }
      </div>
    } @else {
      @if (canOrder() && !searching()) {
        <div class="mt-4 flex justify-end px-1">
          <button type="button" class="adm-link" (click)="openOrder()">Ordenar</button>
        </div>
      }
      <div class="adm-group adm-prods" [class]="canOrder() && !searching() ? 'mt-3' : 'mt-5'">
        @for (product of filtered(); track product.id) {
          <article class="adm-prod" [class.adm-prod-off]="!product.available || campaignEnded(product.campaignId)">
            <button type="button" class="adm-prod-open" [attr.aria-label]="'Editar ' + fullName(product)" (click)="openEdit(product)">
              <app-img imgClass="adm-prod-thumb" [src]="photo(product)" alt="" />
              <span class="adm-cell-main">
                <span class="adm-cell-title font-semibold">{{ product.name }}</span>
                @if (product.description) {
                  <span class="adm-cell-sub adm-ellipsis">{{ product.description }}</span>
                }
                <span class="adm-cell-sub">
                  {{ product.price | cop }} · {{ product.units }} und
                </span>
                <span class="adm-cell-sub !text-[13px]">
                  {{ categoryLabels[product.category] }}@if (isCombo(product)) { · Combo de {{ product.trayCount }} {{ product.trayCount === 1 ? 'bandeja' : 'bandejas' }}}@if (campaignName(product.campaignId); as name) { · {{ name }}}
                </span>
                @if (campaignEnded(product.campaignId)) {
                  <span class="adm-cell-sub adm-state adm-tone-warning !text-[13px]">No se vende: la campaña terminó</span>
                }
              </span>
            </button>
            <button
              type="button"
              role="switch"
              class="adm-switch"
              [attr.aria-checked]="product.available"
              [attr.aria-label]="fullName(product) + ', visible en la tienda'"
              [disabled]="togglingId() === product.id"
              (click)="toggleAvailability(product)"
            ></button>
          </article>
        }
      </div>
      <p class="adm-group-foot">
        @if (hiddenCount() > 0 && filter() === 'all' && !searching()) {
          {{ hiddenCount() }} {{ hiddenCount() === 1 ? 'producto oculto' : 'productos ocultos' }}: tus clientes no los ven hasta que los actives.
        } @else {
          Apaga un producto para ocultarlo de la tienda sin borrarlo.
        }
      </p>
    }

    <!-- Flota: con la lista desplazada, arriba no se vería. Con la hoja abierta la taparía. -->
    @if (notice() && !showForm() && !ordering()) {
      <div class="adm-toast adm-float-bottom" role="status">
        <p class="adm-toast-text"><strong>{{ notice() }}</strong></p>
        <button type="button" class="adm-toast-close" aria-label="Cerrar aviso" (click)="notice.set(null)"><adm-icon name="close" /></button>
      </div>
    }

    @if (ordering()) {
      <app-product-order-sheet [products]="products()" [campaigns]="campaigns()" (saved)="reload()" (closed)="ordering.set(false)" />
    }

    @if (showForm()) {
      <adm-sheet #sheet labelledBy="product-form-title" [canClose]="canClose" (closed)="closeForm()">
        <form [formGroup]="form" (ngSubmit)="save()">
          <div class="adm-sheet-bar">
            <button type="button" class="adm-round" aria-label="Cancelar" (click)="sheet.requestClose()"><adm-icon name="close" /></button>
            <h2 id="product-form-title" class="adm-sheet-title">{{ editingId() ? 'Editar producto' : 'Nuevo producto' }}</h2>
            <button type="submit" class="adm-btn adm-btn-primary" [disabled]="saving()">{{ saving() ? 'Guardando…' : 'Guardar' }}</button>
            @if (problem(); as text) {
              <p class="adm-form-error" role="alert">{{ text }}</p>
            }
          </div>

          <div class="adm-photo">
            <div class="adm-photo-preview">
              @if (photoPreview(); as src) {
                <img [src]="src" alt="Foto del producto" [class.hidden]="previewBroken()" (error)="onPreviewError()" />
                @if (previewBroken()) {
                  <adm-icon name="camera" />
                }
              } @else {
                <adm-icon name="camera" />
              }
            </div>
            <div class="flex gap-2">
              <label class="adm-btn">
                {{ uploading() ? 'Subiendo foto…' : photoPreview() ? 'Cambiar foto' : 'Subir foto' }}
                <input type="file" accept="image/jpeg,image/png,image/webp,image/*" class="sr-only" (change)="onPhotoSelected($event)" />
              </label>
              @if (photoPreview()) {
                <button type="button" class="adm-btn" (click)="removePhoto()">Quitar</button>
              }
            </div>
            @if (photoError()) {
              <p class="adm-form-error !mt-0 text-center" role="alert">{{ photoError() }}</p>
            } @else if (!photoPreview()) {
              <p class="adm-empty-text text-center !text-[13px]">Sin foto, la tienda muestra una imagen de referencia.</p>
            }
          </div>

          <div class="adm-group">
            <label class="adm-cell" [class.adm-cell-missing]="isMissing('name')">
              <span class="adm-field-label">Nombre</span>
              <input type="text" formControlName="name" placeholder="Bandeja 25" class="adm-field" />
            </label>
            <label class="adm-cell">
              <span class="adm-field-label">Descripción</span>
              <input type="text" formControlName="description" placeholder="Empanadas de pollo" class="adm-field" />
            </label>
          </div>

          <div class="adm-group adm-section">
            <label class="adm-cell adm-cell-select">
              <span class="adm-field-label">Línea</span>
              <select formControlName="category">
                @for (option of categoryOptions; track option.value) {
                  <option [value]="option.value">{{ option.label }}</option>
                }
              </select>
              <adm-icon name="updown" />
            </label>
            <label class="adm-cell adm-cell-select">
              <span class="adm-field-label">Tipo</span>
              <select formControlName="kind">
                @for (option of kindOptions; track option.value) {
                  <option [value]="option.value">{{ option.label }}</option>
                }
              </select>
              <adm-icon name="updown" />
            </label>
            @if (form.controls.kind.value === 'combo') {
              <label class="adm-cell" [class.adm-cell-missing]="isMissing('trayCount')">
              <span class="adm-field-label">Bandejas que incluye</span>
              <input type="number" inputmode="numeric" formControlName="trayCount" min="1" class="adm-field" />
            </label>
            }
          </div>
          <p class="adm-group-foot">
            {{ form.controls.category.value === 'breakfast'
              ? 'Desayunos: picadas congeladas de tamaño grande.'
              : 'Fiestas: pasabocas congelados o fritos (las fritas se cobran según las unidades).' }}
          </p>

          <div class="adm-group adm-section">
            <label class="adm-cell" [class.adm-cell-missing]="isMissing('price')">
              <span class="adm-field-label">Precio</span>
              <input admMoney formControlName="price" placeholder="$ 25.000" class="adm-field" />
            </label>
            @if (form.controls.kind.value === 'combo') {
              <label class="adm-cell">
              <span class="adm-field-label">Precio sin combo</span>
              <input admMoney formControlName="referencePrice" placeholder="Opcional" class="adm-field" />
            </label>
            }
            <label class="adm-cell" [class.adm-cell-missing]="isMissing('units')">
              <span class="adm-field-label">Unidades</span>
              <input type="number" inputmode="numeric" formControlName="units" min="1" placeholder="25" class="adm-field" />
            </label>
          </div>
          @if (form.controls.kind.value === 'combo') {
            <p class="adm-group-foot">El precio sin combo se muestra tachado para que se vea el ahorro.</p>
          }

          <div class="adm-group adm-section">
            <label class="adm-cell adm-cell-select">
              <span class="adm-field-label">Campaña</span>
              <select formControlName="campaignId">
                @for (option of campaignOptions(); track option.value) {
                  <option [value]="option.value">{{ option.label }}</option>
                }
              </select>
              <adm-icon name="updown" />
            </label>
            <label class="adm-cell">
              <span class="adm-cell-main">Visible en la tienda</span>
              <input type="checkbox" role="switch" class="adm-switch" formControlName="available" />
            </label>
          </div>
          @if (campaignEnded(form.controls.campaignId.value)) {
            <p class="adm-form-error">No se vende: la campaña terminó. Elige otra, o «Sin campaña» para venderlo siempre.</p>
          } @else {
            <p class="adm-group-foot">Con campaña, solo se vende mientras esté vigente y aparece en su sección especial.</p>
          }


          @if (editingId()) {
            <div class="adm-group adm-section">
              <button type="button" class="adm-cell adm-cell-center adm-cell-danger" [disabled]="saving()" (click)="removeEditing()">Eliminar producto</button>
            </div>
          }
        </form>
      </adm-sheet>
    }
  `,
})
export class ProductsAdmin implements OnInit {
  private readonly productService = inject(ProductService);
  private readonly images = inject(ProductImageService);
  private readonly campaignService = inject(CampaignService);
  private readonly fb = inject(FormBuilder);

  readonly isCombo = isCombo;
  readonly categoryLabels = PRODUCT_CATEGORY_LABELS;
  readonly filters: { value: Filter; label: string }[] = [
    { value: 'all', label: 'Todos' },
    { value: 'party', label: 'Fiestas' },
    { value: 'breakfast', label: 'Desayunos' },
    { value: 'combo', label: 'Combos' },
    { value: 'campaign', label: 'Campañas' },
  ];

  readonly categoryOptions = [
    { value: 'party', label: 'Fiestas' },
    { value: 'breakfast', label: 'Desayunos' },
  ];

  readonly campaigns = signal<Campaign[]>([]);
  readonly campaignOptions = computed(() => [
    { value: '', label: 'Sin campaña' },
    ...this.campaigns().map((c) => ({ value: c.id, label: `${c.emoji} ${c.name}${this.campaignEnded(c.id) ? ' (terminada)' : ''}` })),
  ]);

  readonly kindOptions = [
    { value: 'tray', label: 'Bandeja' },
    { value: 'combo', label: 'Combo (evento)' },
  ];

  readonly products = signal<Product[]>([]);
  readonly loading = signal(true);
  /** Falló la carga: no se muestra "No hay productos" (invitaría a duplicarlos). */
  readonly loadFailed = signal(false);
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);
  /** Ya tocó «Guardar»: se señala lo que falta. */
  private readonly tried = signal(false);
  readonly notice = signal<string | null>(null);
  readonly showForm = signal(false);
  private readonly sheet = viewChild(AdmSheet);
  readonly editingId = signal<string | null>(null);
  readonly filter = signal<Filter>('all');
  readonly togglingId = signal<string | null>(null);

  /** El producto como estaba al abrir la hoja: lo distinto es lo que cambió esta persona. */
  private seen: ProductFields | null = null;
  /** Id del producto nuevo: el mismo en cada intento de guardarlo. */
  private newId = '';
  /** Se perdió la respuesta al guardar: puede que sí haya quedado. */
  private unsure = false;
  /** Foto que quedará al guardar si no se elige una nueva (la guardada o ninguna). */
  private readonly keptPhoto = signal<string | null>(null);
  private readonly photoFile = signal<File | null>(null);
  /** Foto ya subida en un intento que no terminó: no se sube otra vez. */
  private uploaded: { file: File; url: string } | null = null;
  private readonly filePreview = signal<string | null>(null);
  readonly photoError = signal<string | null>(null);
  readonly uploading = signal(false);
  readonly previewBroken = signal(false);
  readonly photoPreview = computed(() => this.filePreview() ?? this.keptPhoto());
  readonly hiddenCount = computed(() => this.products().filter((p) => !p.available).length);

  readonly query = signal('');
  /** Con pocos productos la lista ya se ve entera. */
  readonly canSearch = computed(() => this.products().length > SEARCH_FROM);
  readonly searching = computed(() => this.canSearch() && this.query().trim() !== '');

  readonly filtered = computed(() => {
    if (!this.searching()) {
      return this.applyFilter(this.filter(), this.products());
    }
    const words = plainText(this.query()).split(/\s+/);
    return this.products().filter((p) => {
      const text = plainText(this.fullName(p));
      return words.every((word) => text.includes(word));
    });
  });

  readonly ordering = signal(false);
  /** Sin la migración 20270104 no hay dónde guardar el orden: no se ofrece. */
  readonly canOrder = computed(
    () =>
      this.products().some((p) => p.sortOrder !== undefined) &&
      storeGroups(this.products(), this.campaigns()).some((group) => group.products.length > 1),
  );

  private applyFilter(f: Filter, all: Product[]): Product[] {
    switch (f) {
      case 'all':
        return all;
      case 'combo':
        return all.filter((p) => p.kind === 'combo');
      case 'campaign':
        return all.filter((p) => !!p.campaignId);
      default:
        return all.filter((p) => p.category === f);
    }
  }

  readonly form = this.fb.group({
    kind: this.fb.nonNullable.control<ProductKind>('tray'),
    category: this.fb.nonNullable.control<ProductCategory>('party'),
    units: this.fb.nonNullable.control(25, [Validators.required, Validators.min(1)]),
    campaignId: this.fb.nonNullable.control(''),
    name: this.fb.nonNullable.control('', [Validators.required, Validators.pattern(/\S/)]),
    description: this.fb.nonNullable.control(''),
    // Desde $1: el servidor cobra este precio tal cual (un producto a $0 saldría gratis).
    price: this.fb.control<number | null>(null, [Validators.required, Validators.min(1)]),
    referencePrice: this.fb.control<number | null>(null),
    trayCount: this.fb.nonNullable.control(1, [Validators.required, Validators.min(1)]),
    available: this.fb.nonNullable.control(true),
  });

  constructor() {
    inject(AdmRefresh).register(() => this.load(true), inject(DestroyRef));
  }

  async ngOnInit(): Promise<void> {
    await this.load();
  }

  /** En silencio mantiene la lista actual a la vista (y si algo falla, también). false: no se pudo leer. */
  private async load(silent = false, keepNotice = false): Promise<boolean> {
    if (!silent) {
      this.loading.set(true);
    }
    void this.campaignService
      .getAll()
      .then((list) => this.campaigns.set(list))
      .catch(() => this.campaigns.set([]));
    try {
      this.products.set(await this.productService.getAll());
      this.loadFailed.set(false);
      if (!keepNotice) {
        this.notice.set(null);
      }
      return true;
    } catch (err) {
      console.error('No se pudieron cargar los productos', err);
      if (silent && !this.loadFailed()) {
        this.notice.update((now) => (keepNotice && now) || 'No se pudo actualizar. Revisa la conexión e inténtalo de nuevo.');
      } else {
        this.loadFailed.set(true);
      }
      return false;
    } finally {
      this.loading.set(false);
    }
  }

  isMissing(field: RequiredField): boolean {
    return this.tried() && this.missing().includes(field);
  }

  private missing(): RequiredField[] {
    return REQUIRED_FIELDS.filter(
      (field) => this.form.controls[field].invalid && (field !== 'trayCount' || this.form.controls.kind.value === 'combo'),
    );
  }

  problem(): string | null {
    const missing = this.tried() ? this.missing().map((field) => this.fieldTexts[field].label) : [];
    if (missing.length > 0) {
      return `Completa ${new Intl.ListFormat('es').format(missing)}.`;
    }
    return this.tried() && this.photoError() ? 'Cambia la foto o quítala para poder guardar.' : this.error();
  }

  /** Lo que tenía la hoja al abrirla, para saber si hay algo sin guardar. */
  private opened = '';

  readonly canClose = (): true | Promise<boolean> =>
    this.saving() || this.sheetState() === this.opened || admAsk(DISCARD_QUESTION);

  private sheetState(): string {
    return JSON.stringify([this.form.getRawValue(), this.keptPhoto(), this.filePreview()]);
  }

  /** Cuál de las hojas abiertas es esta: se puede cerrar mientras guarda y abrir otra. */
  private opening = 0;

  private showSheet(): void {
    this.opening++;
    // Uno viejo reaparecería al cerrar la hoja, como si fallara lo que se acaba de hacer en ella.
    this.notice.set(null);
    this.tried.set(false);
    this.opened = this.sheetState();
    this.showForm.set(true);
  }

  retry(): void {
    void this.load();
  }

  openOrder(): void {
    this.notice.set(null);
    this.ordering.set(true);
  }

  reload(): void {
    void this.load(true);
  }

  openCreate(): void {
    this.error.set(null);
    this.editingId.set(null);
    this.seen = null;
    this.newId = crypto.randomUUID();
    this.resetPhoto(null);
    this.form.reset({
      kind: 'tray',
      category: this.filter() === 'breakfast' ? 'breakfast' : 'party',
      units: 25,
      campaignId: '',
      name: '',
      description: '',
      price: null,
      referencePrice: null,
      trayCount: 1,
      available: true,
    });
    this.showSheet();
  }

  openEdit(product: Product): void {
    this.error.set(null);
    this.editingId.set(product.id);
    this.resetPhoto(product.imageUrl);
    const value = this.formValue(product);
    this.form.reset(value);
    this.seen = this.fieldsOf(value, product.imageUrl);
    this.showSheet();
  }

  private formValue(product: Product): ReturnType<typeof this.form.getRawValue> {
    return {
      kind: product.kind,
      category: product.category,
      units: product.units || 1,
      campaignId: product.campaignId ?? '',
      name: product.name,
      description: product.description ?? '',
      price: product.price,
      referencePrice: product.referencePrice,
      trayCount: product.trayCount,
      available: product.available,
    };
  }

  /** Lo que se guarda con esos valores en la hoja. */
  private fieldsOf(v: ReturnType<typeof this.form.getRawValue>, imageUrl: string | null): ProductFields {
    return {
      name: v.name.trim(),
      description: v.description.trim(),
      price: Number(v.price),
      imageUrl,
      available: v.available,
      kind: v.kind,
      category: v.category,
      units: Number(v.units),
      campaignId: v.campaignId || null,
      referencePrice: v.kind === 'combo' ? v.referencePrice : null,
      trayCount: v.kind === 'tray' ? 1 : v.trayCount,
    };
  }

  /** Cómo se nombra cada dato si otra persona también lo cambió. */
  private readonly fieldTexts: Record<keyof ProductFields, FieldText> = {
    name: { label: 'el nombre' },
    description: { label: 'la descripción' },
    price: { label: 'el precio', show: (value) => formatCop(Number(value)) },
    imageUrl: { label: 'la foto', show: () => 'una foto' },
    available: { label: 'si se ve en la tienda', show: (value) => (value ? 'visible' : 'oculto') },
    kind: { label: 'el tipo', show: (value) => this.kindOptions.find((o) => o.value === value)?.label ?? '' },
    category: { label: 'la línea', show: (value) => PRODUCT_CATEGORY_LABELS[value as ProductCategory] },
    units: { label: 'las unidades' },
    campaignId: { label: 'la campaña', show: (value) => this.campaignName(value as string) ?? '' },
    referencePrice: { label: 'el precio sin combo', show: (value) => formatCop(Number(value)) },
    trayCount: { label: 'las bandejas que incluye' },
  };

  /** Cierra la hoja con su animación (closeForm llega en su evento closed). */
  private closeSheet(): void {
    const sheet = this.sheet();
    if (sheet) {
      sheet.dismiss();
    } else {
      this.closeForm();
    }
  }

  closeForm(): void {
    this.showForm.set(false);
    this.resetPhoto(null);
    if (this.unsure) {
      this.unsure = false;
      void this.load(true, true);
    }
  }

  onPhotoSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) {
      return;
    }
    if (!file.type.startsWith('image/')) {
      this.photoError.set('Ese archivo no es una imagen. Usa una foto JPG, PNG o WebP.');
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      this.photoError.set('La foto pesa más de 25 MB. Elige una más liviana.');
      return;
    }
    this.photoError.set(null);
    this.setFilePreview(URL.createObjectURL(file));
    this.photoFile.set(file);
  }

  onPreviewError(): void {
    this.previewBroken.set(true);
    if (this.photoFile()) {
      this.photoError.set('No se pudo leer esa foto (¿formato HEIC?). Usa una foto JPG, PNG o WebP.');
    }
  }

  removePhoto(): void {
    this.previewBroken.set(false);
    this.photoError.set(null);
    this.photoFile.set(null);
    this.setFilePreview(null);
    this.keptPhoto.set(null);
  }

  private resetPhoto(url: string | null): void {
    this.keptPhoto.set(url);
    this.photoFile.set(null);
    this.photoError.set(null);
    this.setFilePreview(null);
  }

  private setFilePreview(url: string | null): void {
    this.previewBroken.set(false);
    const previous = this.filePreview();
    if (previous) {
      URL.revokeObjectURL(previous);
    }
    this.filePreview.set(url);
  }

  async save(): Promise<void> {
    if (this.saving()) {
      return;
    }
    this.tried.set(true);
    const [missing] = this.missing();
    if (missing || this.photoError()) {
      if (missing) {
        focusSheetField(missing);
      }
      return;
    }
    const price = Number(this.form.controls.price.value);
    const oddPrice = priceDoubt(price, this.seen?.price ?? null);
    if (oddPrice && !(await admAsk({ title: `¿Vender en ${formatCop(price)}?`, text: `${oddPrice} Revisa que el precio esté bien.`, ok: 'Sí, guardar' }))) {
      return;
    }
    this.saving.set(true);
    this.error.set(null);
    /** Un intento anterior de esta hoja pudo quedar. */
    const retry = this.unsure;
    /** Sin mandar nada, ni ahora ni antes, un fallo es seguro: no se guardó. */
    let sent = retry;

    // Se toma todo antes de subir la foto: si la hoja se cierra y se abre
    // otro producto durante la subida, se guarda el producto correcto.
    const opening = this.opening;
    const stillOpen = () => this.showForm() && this.opening === opening && !this.sheet()?.closing;
    const id = this.editingId();
    const newId = this.newId;
    const seen = this.seen;
    const v = this.form.getRawValue();
    const name = seen?.name ?? v.name;
    const doubt = () =>
      unsureSaveNotice({
        name,
        isNew: !id && !retry,
        reload: () => this.load(true),
        listed: () => this.products().some((p) => p.id === newId),
        show: (text) => this.notice.set(text),
      });
    let imageUrl = this.keptPhoto();
    let uploaded: string | null = null;
    const file = this.photoFile();
    if (file && this.uploaded?.file === file) {
      imageUrl = uploaded = this.uploaded.url;
    } else if (file) {
      this.uploading.set(true);
      try {
        imageUrl = uploaded = await this.images.upload(file);
        this.uploaded = { file, url: uploaded };
      } catch (err) {
        console.error(err);
        const open = stillOpen();
        if (retry && !open) {
          await doubt();
        } else {
          this.showFailure(err instanceof ProductImageError ? err.message : 'No se pudo subir la foto.', open, name);
        }
        this.saving.set(false);
        return;
      } finally {
        this.uploading.set(false);
      }
    }

    const mine = this.fieldsOf(v, imageUrl);

    try {
      if (id && seen) {
        // Solo lo que se cambió, y sobre lo de ahora: otra persona pudo cambiar algo mientras tanto.
        const list = await this.productService.getAll();
        const now = list.find((p) => p.id === id);
        if (!now) {
          throw new ProductGoneError();
        }
        const changes = await ownChanges(seen, mine, this.fieldsOf(this.formValue(now), now.imageUrl), this.fieldTexts);
        if (!changes) {
          return;
        }
        sent = true;
        const updated = Object.keys(changes).length > 0 ? await this.productService.update(id, changes) : now;
        this.products.set(list.map((p) => (p.id === id ? updated : p)));
        for (const url of new Set([seen.imageUrl, now.imageUrl, uploaded])) {
          if (url !== updated.imageUrl) {
            void this.images.remove(url);
          }
        }
      } else {
        sent = true;
        const created = await this.productService.create({ ...mine, id: newId, deleted: false, stock: null });
        this.products.update((list) => [...list.filter((p) => p.id !== newId), created]);
      }
      this.unsure = false;
      if (stillOpen()) {
        this.closeSheet();
      }
    } catch (err) {
      // La foto subida no se borra: si se perdió la respuesta, el producto ya la usa.
      const message = err instanceof Error ? err.message : '';
      console.error(err);
      const known =
        err instanceof ProductGoneError
          ? 'Otra persona eliminó este producto. Ciérralo y revisa la lista.'
          : /column|schema cache/i.test(message)
            ? 'A la página le falta una actualización. Pídesela a quien te ayuda con ella.'
            : sent
              ? null
              : 'No se pudo guardar. Revisa la conexión e inténtalo de nuevo.';
      if (known) {
        this.showFailure(known, stillOpen(), name);
      } else if (stillOpen()) {
        this.unsure = true;
        this.error.set('No se pudo guardar. Revisa la conexión e inténtalo de nuevo.');
      } else {
        await doubt();
      }
    } finally {
      this.saving.set(false);
    }
  }

  /** En su hoja o, si ya se cerró, en la lista: no puede salir en la de otro producto. */
  private showFailure(text: string, open: boolean, name: string): void {
    if (open) {
      this.error.set(text);
    } else {
      this.notice.set(`No se guardaron los cambios de "${name}": ${text}`);
    }
  }

  photo(product: Product): string {
    return productPhotoUrl(product, 200, 200);
  }

  /** Dos productos se pueden llamar igual: los distingue la descripción. */
  fullName(product: Product): string {
    return [product.name, product.description].filter(Boolean).join(', ');
  }

  countFor(filter: Filter): number {
    return this.applyFilter(filter, this.products()).length;
  }

  campaignName(id: string | null): string | null {
    if (!id) {
      return null;
    }
    return this.campaigns().find((c) => c.id === id)?.name ?? 'Campaña';
  }

  /** Pausada o no, después de su último día la tienda ya no vende sus combos. */
  campaignEnded(id: string | null): boolean {
    const campaign = this.campaigns().find((c) => c.id === id);
    return !!campaign && campaign.endsOn < todayIso();
  }

  async toggleAvailability(product: Product): Promise<void> {
    this.togglingId.set(product.id);
    this.notice.set(null);
    try {
      const updated = await this.productService.update(product.id, {
        available: !product.available,
      });
      this.products.update((list) =>
        list.map((p) => (p.id === product.id ? updated : p)),
      );
    } catch (err) {
      console.error('No se pudo cambiar la disponibilidad', err);
      this.notice.set(`No se pudo cambiar "${product.name}". Revisa la conexión e inténtalo de nuevo.`);
    } finally {
      this.togglingId.set(null);
    }
  }

  async removeEditing(): Promise<void> {
    const product = this.products().find((p) => p.id === this.editingId());
    if (product && (await this.remove(product))) {
      this.closeSheet();
    }
  }

  /** false: se arrepintió. */
  private async remove(product: Product): Promise<boolean> {
    this.notice.set(null);
    const ok = await admAsk({
      title: `¿Eliminar «${product.name}»?`,
      text: `${[product.description, `${product.units} unidades`, formatCop(product.price)].filter(Boolean).join(' · ')}. Deja de verse en la tienda. Los pedidos que ya lo tienen no cambian.`,
      ok: 'Eliminar',
      danger: true,
    });
    if (!ok) {
      return false;
    }
    try {
      const deleted = await this.productService.softDelete(product.id);
      if (deleted) {
        this.products.update((list) => list.filter((p) => p.id !== product.id));
      } else {
        this.notice.set(
          `"${product.name}" tiene pedidos activos y no se puede eliminar. Puedes ocultarlo para que no aparezca a los clientes.`,
        );
      }
    } catch (err) {
      this.notice.set('No se pudo eliminar el producto.');
      console.error(err);
    }
    return true;
  }
}
