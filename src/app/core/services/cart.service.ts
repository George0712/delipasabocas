import { computed, inject, Injectable } from '@angular/core';

import { environment } from '../../../environments/environment';
import { calculateFryCost, canFry } from '../models/frying.model';
import { OrderItem } from '../models/order.model';
import { Product } from '../models/product.model';
import { BusinessSettingsService } from './business-settings.service';
import { CatalogService } from './catalog.service';
import { OrderStateService } from './order-state.service';
import { LastOrder } from '../../shared/utils/order-draft';

export interface CartLine {
  product: Product;
  quantity: number;
  subtotal: number;
}

/**
 * Reglas de negocio del carrito: subtotales por categoría, unidades y el
 * cobro de picadas fritas (solo fiestas, en cualquier cantidad, valor
 * completo por cada 100 und o fracción).
 */
@Injectable({ providedIn: 'root' })
export class CartService {
  private readonly catalog = inject(CatalogService);
  private readonly orderState = inject(OrderStateService);
  private readonly settings = inject(BusinessSettingsService);

  readonly maxPerProduct = environment.business.maxPerProduct;
  readonly frying = this.settings.fryingConfig;

  readonly lines = computed<CartLine[]>(() => {
    const cart = this.orderState.cart();
    return this.catalog
      .products()
      .filter((p) => (cart[p.id] ?? 0) > 0)
      .map((product) => {
        const quantity = cart[product.id];
        return { product, quantity, subtotal: quantity * product.price };
      });
  });

  readonly itemCount = computed(() =>
    this.lines().reduce((acc, line) => acc + line.quantity, 0),
  );

  readonly productsSubtotal = computed(() =>
    this.lines().reduce((acc, line) => acc + line.subtotal, 0),
  );

  readonly partyUnits = computed(() =>
    this.lines()
      .filter((line) => line.product.category === 'party')
      .reduce((acc, line) => acc + line.quantity * line.product.units, 0),
  );

  readonly breakfastUnits = computed(() =>
    this.lines()
      .filter((line) => line.product.category === 'breakfast')
      .reduce((acc, line) => acc + line.quantity * line.product.units, 0),
  );

  readonly canFry = computed(() => canFry(this.partyUnits()));

  /** Lo que costaría freír lo seleccionado (aunque aún no esté activado). */
  readonly potentialFryCost = computed(() =>
    calculateFryCost(this.partyUnits(), this.frying()),
  );

  /** Fritas activas: el cliente las pidió y hay pasabocas de fiesta. */
  readonly fried = computed(() => this.orderState.fried() && this.canFry());

  readonly fryCost = computed(() => (this.fried() ? this.potentialFryCost() : 0));

  readonly total = computed(() => this.productsSubtotal() + this.fryCost());

  quantityOf(productId: string): number {
    return this.orderState.quantityOf(productId);
  }

  increment(product: Product): void {
    const next = Math.min(this.maxPerProduct, this.quantityOf(product.id) + 1);
    this.orderState.setQuantity(product.id, next, product.name);
  }

  decrement(product: Product): void {
    this.orderState.setQuantity(product.id, Math.max(0, this.quantityOf(product.id) - 1));
  }

  setFried(fried: boolean): void {
    this.orderState.setFried(fried);
  }

  /**
   * Quita lo que dejó de venderse, para avisarlo: si no, desaparecería en
   * silencio y se confirmaría un pedido incompleto. Sin el menú completo no
   * se puede saber y no se toca nada.
   */
  dropUnavailable(): void {
    const onSale = new Set(this.catalog.products().map((p) => p.id));
    if (onSale.size === 0 || this.catalog.isIncomplete()) {
      return;
    }
    const gone = Object.keys(this.orderState.cart()).filter((id) => !onSale.has(id));
    if (gone.length > 0) {
      this.orderState.removeUnavailable(gone);
    }
  }

  /**
   * Pone lo de un pedido anterior, a los precios de hoy; lo que ya no se vende
   * queda anotado para avisar. `false` si no se pudo traer el menú o de aquello
   * ya no se vende nada: el carrito se queda como estaba.
   */
  async repeat(last: LastOrder): Promise<boolean> {
    await this.catalog.load();
    if (this.catalog.isIncomplete() || !this.catalog.products().some((p) => last.cart[p.id])) {
      return false;
    }
    this.orderState.replaceSelection(last);
    this.dropUnavailable();
    return true;
  }

  /** Convierte la selección en items del pedido y los guarda en el estado. */
  commit(): boolean {
    this.dropUnavailable();
    const items: OrderItem[] = this.lines().map(({ product, quantity, subtotal }) => ({
      productId: product.id,
      productName: this.itemName(product),
      quantity,
      unitPrice: product.price,
      subtotal,
      units: product.units || null,
      category: product.category,
    }));

    if (!items.length) {
      // Lo único que había se agotó: que no quede en el pedido.
      this.orderState.setItems([]);
      return false;
    }

    if (this.fryCost() > 0) {
      items.push({
        productId: null,
        productName: `Picadas fritas (${this.partyUnits()} und)`,
        quantity: 1,
        unitPrice: this.fryCost(),
        subtotal: this.fryCost(),
        units: null,
        category: 'party',
      });
    }

    this.orderState.setItems(items);
    return true;
  }

  private itemName(product: Product): string {
    const prefix = product.category === 'breakfast' ? 'Desayuno · ' : '';
    const description = product.description?.trim();
    return `${prefix}${product.name}${description ? ` · ${description}` : ''}`;
  }
}
