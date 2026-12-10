import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  output,
  signal,
} from '@angular/core';

import { Product, productTypeLabel } from '../../../core/models/product.model';
import { campaignPhotoUrl, productPhotoUrl } from '../../data/stock-photos';
import { AppImg } from '../app-img/app-img';
import { CopPipe } from '../../pipes/cop.pipe';

export type ProductCardLayout = 'row' | 'featured';

@Component({
  selector: 'app-product-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CopPipe, AppImg],
  host: { class: 'block' },
  template: `
    <article
      class="app-product"
      [class.app-product-featured]="layout() === 'featured'"
      [class.app-product-selected]="quantity() > 0"
      [class.app-product-soon]="!!availableFrom()"
      [class.app-product-sealed]="!!seal()"
      [style.--app-accent-card]="accent()"
    >
      <div class="app-photo" [class.app-photo-loaded]="loaded()">
        <app-img [src]="photo()" [alt]="product().name" (loaded)="loaded.set(true)" />
        @if (layout() === 'featured') {
          <span class="app-photo-shade" [style.background]="tileGradient()" aria-hidden="true"></span>
          @if (seal()) {
            <span class="app-photo-seal">{{ seal() }}</span>
            <!-- Presentación de regalo: cinta en diagonal y moño en la esquina -->
            <svg class="app-photo-bow" viewBox="0 0 120 120" aria-hidden="true">
              <!-- Cinta en diagonal con ribete dorado -->
              <path class="app-bow-ribbon" d="M30 1 119 90 129 80 40-9z" />
              <path class="app-bow-trim" d="M30 1 119 90M40-9 129 80" />
              <!-- Puntas con corte en V -->
              <path class="app-bow-tail" d="M77 44 61 76l6-2 2 7 16-35z" />
              <path class="app-bow-tail" d="M83 44l15 33 2-7 6 2-17-30z" />
              <!-- Lazos con su pliegue interior -->
              <path class="app-bow-loop" d="M80 41C70 22 45 20 44 35c-1 12 22 11 36 6z" />
              <path class="app-bow-loop" d="M80 41c10-19 35-21 36-6 1 12-22 11-36 6z" />
              <path class="app-bow-fold" d="M80 41c-9-6-20-9-26-6M80 41c9-6 20-9 26-6" />
              <!-- Nudo -->
              <rect class="app-bow-loop" x="74.5" y="34.5" width="11" height="12" rx="4" />
            </svg>
          }
          @if (product().units) {
            <span class="app-photo-caption">
              <span class="app-photo-num">{{ product().units }}</span>
              <span class="app-photo-unit">{{ typeLabel() }}</span>
            </span>
          }
        }
      </div>

      <div class="app-product-body">
        <h3 class="app-product-name">{{ product().name }}</h3>
        @if (product().description) {
          <p class="app-product-desc">{{ product().description }}</p>
        }

        <div class="app-product-foot">
          <div class="leading-none">
            <p class="app-price">{{ product().price | cop }}</p>
            @if (hasReference()) {
              <p class="app-price-ref">{{ product().referencePrice | cop }}</p>
            }
          </div>

          @if (availableFrom(); as from) {
            <span class="app-soon-pill">
              <svg viewBox="0 0 24 24" class="h-3.5 w-3.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="5.5" width="16" height="14" rx="2.5" /><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" /></svg>
              {{ from }}
            </span>
          } @else if (quantity() === 0) {
            <button
              type="button"
              class="app-add-btn"
              (click)="add.emit()"
              [attr.aria-label]="'Agregar ' + product().name"
            >
              <svg viewBox="0 0 24 24" class="h-[17px] w-[17px]" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5.5v13M5.5 12h13" /></svg>
            </button>
          } @else {
            <div class="app-stepper">
              <button type="button" (click)="remove.emit()" [attr.aria-label]="'Quitar un ' + product().name">
                @if (quantity() === 1) {
                  <svg viewBox="0 0 24 24" class="h-[15px] w-[15px]" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 7h15M9.5 7V4.8h5V7M6.5 7l.8 11.6a1.6 1.6 0 0 0 1.6 1.4h6.2a1.6 1.6 0 0 0 1.6-1.4L17.5 7" /></svg>
                } @else {
                  <svg viewBox="0 0 24 24" class="h-[15px] w-[15px]" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 12h12" /></svg>
                }
              </button>
              <span class="app-stepper-value" aria-live="polite">
                @for (q of [quantity()]; track q) {
                  <span class="app-tick">{{ q }}</span>
                }
              </span>
              <button type="button" (click)="add.emit()" [disabled]="quantity() >= max()" [attr.aria-label]="'Agregar otro ' + product().name">
                <svg viewBox="0 0 24 24" class="h-[15px] w-[15px]" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 6v12M6 12h12" /></svg>
              </button>
            </div>
          }
        </div>
      </div>
    </article>
  `,
})
export class ProductCard {
  readonly product = input.required<Product>();
  readonly quantity = input(0);
  readonly max = input(99);
  readonly layout = input<ProductCardLayout>('row');
  /** Color de campaña; si no hay, usa el de marca. */
  readonly accent = input<string | null>(null);
  /** Degradado de campaña que tiñe la foto (opcional). */
  readonly tileGradient = input<string | null>(null);
  /**
   * Sello de la edición especial sobre la foto («Navidad»). Toma sus colores
   * de las variables --skin-* que ponga el contenedor.
   */
  readonly seal = input<string | null>(null);
  /**
   * Producto anunciado que aún no se vende: muestra este rótulo
   * («Desde el 9 dic») en lugar del botón de agregar.
   */
  readonly availableFrom = input<string | null>(null);

  readonly add = output<void>();
  readonly remove = output<void>();

  readonly loaded = signal(false);

  readonly photo = computed(() => {
    if (this.seal()) {
      return campaignPhotoUrl(this.product(), this.layout() === 'featured' ? 640 : 280);
    }
    return this.layout() === 'featured'
      ? productPhotoUrl(this.product(), 640, 480)
      : productPhotoUrl(this.product(), 280, 280);
  });
  readonly typeLabel = computed(() => {
    const label = productTypeLabel(this.product());
    return label === 'combo' || label === 'mixta' ? 'unidades' : label;
  });
  readonly hasReference = computed(() => {
    const ref = this.product().referencePrice;
    return ref !== null && ref > this.product().price;
  });
}
