import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  OnInit,
  signal,
  viewChild,
} from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';

import { Campaign } from '../../../core/models/campaign.model';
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
import { CustomSelect } from '../../../shared/components/custom-select/custom-select';
import { CopPipe } from '../../../shared/pipes/cop.pipe';
import { AppImg } from '../../../shared/components/app-img/app-img';
import { productPhotoUrl } from '../../../shared/data/stock-photos';
import { AdmIcon } from '../shared/adm-icon';
import { AdmSheet } from '../shared/adm-sheet';

type Filter = 'all' | ProductCategory | 'combo' | 'campaign';

@Component({
  selector: 'app-products-admin',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, CopPipe, CustomSelect, AdmIcon, AppImg, AdmSheet],
  template: `
    <header class="adm-pagehead">
      <div>
        <h1 class="adm-heading">Productos</h1>
        <p class="adm-subheading">Lo que ven tus clientes en la tienda. Apaga un producto para ocultarlo sin borrarlo.</p>
      </div>
      <button type="button" (click)="openCreate()" class="adm-btn-primary shrink-0">
        <adm-icon name="plus" />
        Nuevo
      </button>
    </header>

    <div class="adm-scroller mb-4" role="tablist" aria-label="Filtrar productos">
      @for (f of filters; track f.value) {
        <button
          type="button"
          role="tab"
          (click)="filter.set(f.value)"
          class="adm-chip"
          [class.adm-chip-active]="filter() === f.value"
          [attr.aria-selected]="filter() === f.value"
        >
          {{ f.label }}
          <span class="adm-chip-count">{{ countFor(f.value) }}</span>
        </button>
      }
    </div>

    @if (notice()) {
      <p class="adm-alert adm-alert-warning mb-4">{{ notice() }}</p>
    }

    @if (loading()) {
      <div class="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        @for (i of [1, 2, 3]; track i) {
          <div class="adm-card adm-prod">
            <div class="adm-skeleton h-[4.75rem] w-[4.75rem] shrink-0 rounded-[0.95rem]"></div>
            <div class="flex-1 space-y-2 pt-1"><div class="adm-skeleton h-4 w-32"></div><div class="adm-skeleton h-3 w-24"></div><div class="adm-skeleton h-5 w-20"></div></div>
          </div>
        }
      </div>
    } @else if (loadFailed()) {
      <div class="adm-card adm-empty">
        <span class="adm-empty-icon"><adm-icon name="products" /></span>
        <p class="adm-empty-title">No se pudieron cargar los productos</p>
        <p class="adm-empty-text">Revisa la conexión. Tus productos siguen guardados.</p>
        <button type="button" (click)="retry()" class="adm-btn-primary mt-4">Reintentar</button>
      </div>
    } @else if (filtered().length === 0) {
      <div class="adm-card adm-empty">
        <span class="adm-empty-icon"><adm-icon name="products" /></span>
        <p class="adm-empty-title">No hay productos aquí</p>
        <p class="adm-empty-text">Crea uno nuevo o cambia de filtro.</p>
        <button type="button" (click)="openCreate()" class="adm-btn-primary mt-4"><adm-icon name="plus" /> Nuevo producto</button>
      </div>
    } @else {
      @if (hiddenCount() > 0 && filter() === 'all') {
        <p class="adm-text-muted mb-3 text-xs">
          {{ hiddenCount() }} {{ hiddenCount() === 1 ? 'producto oculto' : 'productos ocultos' }}: tus clientes no los ven hasta que los actives.
        </p>
      }
      <div class="adm-stagger grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        @for (product of filtered(); track product.id) {
          <article class="adm-card adm-prod" [class.adm-prod-off]="!product.available">
            <app-img imgClass="adm-prod-thumb" [src]="photo(product)" [alt]="product.name" />
            <div class="flex min-w-0 flex-1 flex-col">
              <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                  <p class="adm-prod-name truncate">{{ product.name }}</p>
                  @if (product.description) {
                    <p class="adm-prod-desc">{{ product.description }}</p>
                  }
                </div>
                <button
                  type="button"
                  role="switch"
                  class="adm-switch mt-0.5"
                  [attr.aria-checked]="product.available"
                  [attr.aria-label]="(product.available ? 'Ocultar ' : 'Mostrar ') + product.name + ' en la tienda'"
                  [title]="product.available ? 'Visible en la tienda' : 'Oculto'"
                  [disabled]="togglingId() === product.id"
                  (click)="toggleAvailability(product)"
                ></button>
              </div>
              <div class="mt-1.5 flex flex-wrap items-center gap-1.5">
                <span class="adm-badge" [class.adm-badge-warning]="product.category === 'breakfast'" [class.adm-badge-accent]="product.category === 'party'">
                  {{ categoryLabels[product.category] }}
                </span>
                @if (isCombo(product)) {
                  <span class="adm-badge adm-badge-violet">Combo · {{ product.trayCount }} {{ product.trayCount === 1 ? 'bandeja' : 'bandejas' }}</span>
                }
                @if (campaignName(product.campaignId); as name) {
                  <span class="adm-badge adm-badge-danger">{{ name }}</span>
                }
                @if (!product.available) {
                  <span class="adm-badge adm-badge-muted">Oculto</span>
                }
              </div>
              <div class="mt-auto flex items-end justify-between gap-2 pt-2">
                <p>
                  <span class="adm-prod-price">{{ product.price | cop }}</span>
                  <span class="adm-text-muted ml-1 text-xs">· {{ product.units }} und</span>
                  @if (product.referencePrice && product.referencePrice > product.price) {
                    <span class="adm-text-muted ml-1 text-xs line-through">{{ product.referencePrice | cop }}</span>
                  }
                </p>
                <div class="flex shrink-0 gap-1">
                  <button type="button" (click)="openEdit(product)" class="adm-icon-btn" [attr.aria-label]="'Editar ' + product.name" title="Editar">
                    <adm-icon name="edit" />
                  </button>
                  <button type="button" (click)="remove(product)" class="adm-icon-btn adm-icon-btn-danger" [attr.aria-label]="'Eliminar ' + product.name" title="Eliminar">
                    <adm-icon name="trash" />
                  </button>
                </div>
              </div>
            </div>
          </article>
        }
      </div>
    }

    @if (showForm()) {
      <adm-sheet #sheet labelledBy="product-form-title" (closed)="closeForm()">
          <div class="p-6 pt-2 sm:pt-7">
        <h2 id="product-form-title" class="adm-sheet-title mb-4">
          {{ editingId() ? 'Editar producto' : 'Nuevo producto' }}
        </h2>
        <form [formGroup]="form" (ngSubmit)="save()" class="space-y-3">
          <div class="adm-photo-field">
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
            <div class="min-w-0 flex-1">
              <span class="adm-label">Foto</span>
              <p class="adm-text-muted text-[11px] leading-snug">
                Horizontal o cuadrada, con el producto centrado y buena luz.
                @if (!photoPreview()) {
                  Sin foto, la tienda muestra una imagen de referencia.
                }
              </p>
              <div class="mt-2 flex flex-wrap gap-2">
                <label class="adm-btn-ghost adm-photo-pick cursor-pointer">
                  <adm-icon name="camera" />
                  {{ photoPreview() ? 'Cambiar' : 'Subir foto' }}
                  <input type="file" accept="image/jpeg,image/png,image/webp,image/*" class="sr-only" (change)="onPhotoSelected($event)" />
                </label>
                @if (photoPreview()) {
                  <button type="button" class="adm-btn-ghost" (click)="removePhoto()">Quitar</button>
                }
              </div>
            </div>
          </div>
          @if (photoError()) {
            <p class="adm-alert adm-alert-error -mt-1 text-xs">{{ photoError() }}</p>
          }

          <div class="grid grid-cols-2 gap-3">
            <label class="block">
              <span class="adm-label">Línea</span>
              <app-custom-select
                formControlName="category"
                placeholder="Selecciona"
                [options]="categoryOptions"
              />
            </label>
            <label class="block">
              <span class="adm-label">Tipo</span>
              <app-custom-select
                formControlName="kind"
                placeholder="Selecciona el tipo"
                [options]="kindOptions"
              />
            </label>
          </div>
          <p class="adm-text-muted -mt-1 text-[11px]">
            {{ form.controls.category.value === 'breakfast'
              ? 'Desayunos: picadas congeladas de tamaño grande.'
              : 'Fiestas: pasabocas congelados o fritos (las fritas se cobran según las unidades).' }}
          </p>

          <label class="block">
            <span class="adm-label">Nombre</span>
            <input type="text" formControlName="name" placeholder="Bandeja 25" class="adm-input" />
          </label>

          <label class="block">
            <span class="adm-label">Descripción</span>
            <input type="text" formControlName="description" placeholder="Empanadas de pollo" class="adm-input" />
          </label>

          <div class="grid grid-cols-2 gap-3">
            <label class="block">
              <span class="adm-label">Precio</span>
              <input type="number" inputmode="numeric" min="1" formControlName="price" placeholder="25000" class="adm-input" />
              @if (form.controls.price.touched && form.controls.price.invalid) {
                <span class="adm-text-muted mt-1 block text-xs">Escribe el precio (desde $1).</span>
              }
            </label>
            <label class="block">
              <span class="adm-label">Unidades</span>
              <input type="number" formControlName="units" min="1" placeholder="25" class="adm-input" />
            </label>
          </div>

          @if (form.controls.kind.value === 'combo') {
            <label class="block">
              <span class="adm-label">Bandejas que incluye</span>
              <input type="number" formControlName="trayCount" min="1" class="adm-input" />
            </label>
          }

          @if (form.controls.kind.value === 'combo') {
            <label class="block">
              <span class="adm-label">
                Precio de referencia
                <span class="adm-text-muted opacity-60">(para mostrar ahorro)</span>
              </span>
              <input type="number" formControlName="referencePrice" placeholder="63000" class="adm-input" />
            </label>
          }

          <label class="block">
            <span class="adm-label">
              Campaña <span class="adm-text-muted opacity-60">(fecha especial)</span>
            </span>
            <app-custom-select
              formControlName="campaignId"
              placeholder="Sin campaña"
              [options]="campaignOptions()"
            />
            <span class="adm-text-muted mt-1 block text-[11px]">
              Con campaña, el producto solo se vende mientras la campaña esté vigente y aparece en su sección especial.
            </span>
          </label>

          <label class="block">
            <span class="adm-label">
              Stock <span class="adm-text-muted opacity-60">(opcional)</span>
            </span>
            <input type="number" formControlName="stock" placeholder="Sin límite" class="adm-input" />
          </label>

          <label class="adm-checkbox-row">
            <span class="adm-text-secondary text-sm font-medium">Disponible para clientes</span>
            <input type="checkbox" formControlName="available" />
          </label>

          @if (error()) {
            <p class="adm-alert adm-alert-error text-xs">{{ error() }}</p>
          }

          <div class="flex justify-end gap-2 pt-2">
            <button type="button" (click)="sheet.dismiss()" class="adm-btn-ghost">Cancelar</button>
            <button type="submit" [disabled]="form.invalid || saving() || !!photoError()" class="adm-btn-primary disabled:opacity-40">
              {{ savingLabel() }}
            </button>
          </div>
        </form>
          </div>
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
    ...this.campaigns().map((c) => ({ value: c.id, label: `${c.emoji} ${c.name}` })),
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
  readonly notice = signal<string | null>(null);
  readonly showForm = signal(false);
  private readonly sheet = viewChild(AdmSheet);
  readonly editingId = signal<string | null>(null);
  readonly filter = signal<Filter>('all');
  readonly togglingId = signal<string | null>(null);

  /** Foto guardada del producto en edición (o null). */
  private originalPhoto: string | null = null;
  /** Foto que quedará al guardar si no se elige una nueva (la guardada o ninguna). */
  private readonly keptPhoto = signal<string | null>(null);
  private readonly photoFile = signal<File | null>(null);
  private readonly filePreview = signal<string | null>(null);
  readonly photoError = signal<string | null>(null);
  readonly uploading = signal(false);
  readonly previewBroken = signal(false);
  readonly photoPreview = computed(() => this.filePreview() ?? this.keptPhoto());
  readonly savingLabel = computed(() => {
    if (this.uploading()) {
      return 'Subiendo foto...';
    }
    if (this.saving()) {
      return 'Guardando...';
    }
    return this.editingId() ? 'Guardar' : 'Agregar';
  });

  readonly hiddenCount = computed(() => this.products().filter((p) => !p.available).length);

  readonly filtered = computed(() => this.applyFilter(this.filter(), this.products()));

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
    name: this.fb.nonNullable.control('', Validators.required),
    description: this.fb.nonNullable.control(''),
    // Desde $1: el servidor cobra este precio tal cual (un producto a $0 saldría gratis).
    price: this.fb.control<number | null>(null, [Validators.required, Validators.min(1)]),
    referencePrice: this.fb.control<number | null>(null),
    trayCount: this.fb.nonNullable.control(1, [Validators.required, Validators.min(1)]),
    stock: this.fb.control<number | null>(null),
    available: this.fb.nonNullable.control(true),
  });

  async ngOnInit(): Promise<void> {
    await this.load();
  }

  private async load(): Promise<void> {
    this.loading.set(true);
    void this.campaignService
      .getAll()
      .then((list) => this.campaigns.set(list))
      .catch(() => this.campaigns.set([]));
    try {
      this.products.set(await this.productService.getAll());
      this.loadFailed.set(false);
    } catch (err) {
      console.error('No se pudieron cargar los productos', err);
      this.loadFailed.set(true);
    } finally {
      this.loading.set(false);
    }
  }

  retry(): void {
    void this.load();
  }

  openCreate(): void {
    this.error.set(null);
    this.editingId.set(null);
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
      stock: null,
      available: true,
    });
    this.showForm.set(true);
  }

  openEdit(product: Product): void {
    this.error.set(null);
    this.editingId.set(product.id);
    this.resetPhoto(product.imageUrl);
    this.form.reset({
      kind: product.kind,
      category: product.category,
      units: product.units || 1,
      campaignId: product.campaignId ?? '',
      name: product.name,
      description: product.description ?? '',
      price: product.price,
      referencePrice: product.referencePrice,
      trayCount: product.trayCount,
      stock: product.stock,
      available: product.available,
    });
    this.showForm.set(true);
  }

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
    this.originalPhoto = url;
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
    if (this.form.invalid || this.photoError()) {
      return;
    }
    this.saving.set(true);
    this.error.set(null);

    // Se toma todo antes de subir la foto: si la hoja se cierra y se abre
    // otro producto durante la subida, se guarda el producto correcto.
    const id = this.editingId();
    const originalPhoto = this.originalPhoto;
    const v = this.form.getRawValue();
    let imageUrl = this.keptPhoto();
    let uploaded: string | null = null;
    const file = this.photoFile();
    if (file) {
      this.uploading.set(true);
      try {
        uploaded = await this.images.upload(file);
        imageUrl = uploaded;
      } catch (err) {
        this.error.set(err instanceof ProductImageError ? err.message : 'No se pudo subir la foto.');
        console.error(err);
        this.saving.set(false);
        return;
      } finally {
        this.uploading.set(false);
      }
    }

    const stock =
      v.stock === null || (v.stock as unknown as string) === '' ? null : Number(v.stock);
    const referencePrice =
      v.kind === 'combo' && v.referencePrice !== null && v.referencePrice !== ('' as unknown as number)
        ? Number(v.referencePrice)
        : null;

    const payload: Omit<Product, 'id'> = {
      name: v.name,
      description: v.description,
      price: Number(v.price),
      stock,
      imageUrl,
      available: v.available,
      deleted: false,
      kind: v.kind,
      category: v.category,
      units: Number(v.units),
      campaignId: v.campaignId || null,
      referencePrice,
      trayCount: v.kind === 'tray' ? 1 : v.trayCount,
    };

    try {
      if (id) {
        const updated = await this.productService.update(id, payload);
        this.products.update((list) => list.map((p) => (p.id === id ? updated : p)));
      } else {
        const created = await this.productService.create(payload);
        this.products.update((list) => [...list, created]);
      }
      if (originalPhoto && originalPhoto !== imageUrl) {
        void this.images.remove(originalPhoto);
      }
      if (this.editingId() === id) {
        this.closeSheet();
      }
    } catch (err) {
      if (uploaded) {
        void this.images.remove(uploaded);
      }
      const message = err instanceof Error ? err.message : '';
      this.error.set(
        /column|schema cache/i.test(message)
          ? 'Falta aplicar la migración de base de datos (supabase/migrations) en Supabase.'
          : 'No se pudo guardar. Verifica la conexión con Supabase.',
      );
      console.error(err);
      // Si se cerró la hoja mientras guardaba, el error no puede quedar escondido en ella.
      if (!this.showForm()) {
        this.notice.set(`No se guardaron los cambios: ${this.error()}`);
      }
    } finally {
      this.saving.set(false);
    }
  }

  photo(product: Product): string {
    return productPhotoUrl(product, 200, 200);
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

  async remove(product: Product): Promise<void> {
    this.notice.set(null);
    const ok = confirm(`¿Eliminar "${product.name}"?`);
    if (!ok) {
      return;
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
  }
}
