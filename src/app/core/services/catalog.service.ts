import { computed, inject, Injectable, signal } from '@angular/core';

import { Campaign, campaignStatus, isAnnounced, todayIso } from '../models/campaign.model';
import { Product, ProductCategory } from '../models/product.model';
import { CampaignService } from './campaign.service';
import { CampaignSkinService } from './campaign-skin.service';
import { ProductService } from './product.service';
import { reportError } from '../../shared/utils/error-report';

export interface CampaignSection {
  campaign: Campaign;
  products: Product[];
}

/** Al volver a la tienda después de este rato se trae el menú de nuevo. */
const STALE_MS = 10 * 60 * 1000;

/**
 * Catálogo público en memoria. Se carga una sola vez por sesión para que
 * volver al catálogo desde otros pasos sea instantáneo. La pestaña puede
 * quedar abierta días: al volver a ella se actualiza sin que se note.
 *
 * Los productos ligados a una campaña solo se venden mientras la campaña
 * esté vigente y se muestran en su sección especial, no en la regular.
 * Durante los días de aviso de la siguiente campaña sus combos se
 * muestran como «Próximamente», sin poder agregarse al pedido.
 */
@Injectable({ providedIn: 'root' })
export class CatalogService {
  private readonly productService = inject(ProductService);
  private readonly campaignService = inject(CampaignService);
  private loadPromise: Promise<void> | null = null;

  private readonly _products = signal<Product[]>([]);
  /** Campaña vigente y las que empiezan pronto (vienen ordenadas por inicio). */
  private readonly _campaigns = signal<Campaign[]>([]);
  private readonly _loaded = signal(false);
  /** Fecha con la que se cargó el catálogo (la vigencia se evalúa con ella). */
  private readonly _today = signal(todayIso());

  readonly loaded = this._loaded.asReadonly();
  /** No se pudo traer el menú: no es lo mismo que no tener productos. */
  private readonly _failed = signal(false);
  readonly failed = this._failed.asReadonly();
  /** Falta algo por traer (el menú o las campañas): se reintenta solo. */
  private incomplete = false;
  private fetchedAt = 0;

  /** Campañas vigentes hoy (con la regla de una a la vez, como mucho una). */
  readonly liveCampaigns = computed(() =>
    this._campaigns().filter((c) => campaignStatus(c, this._today()) === 'live'),
  );

  /** Productos que el cliente puede comprar hoy. */
  readonly products = computed(() => {
    const live = new Set(this.liveCampaigns().map((c) => c.id));
    return this._products().filter((p) => !p.campaignId || live.has(p.campaignId));
  });

  /** Campañas vigentes con al menos un combo para vender. */
  readonly campaignSections = computed<CampaignSection[]>(() =>
    this.liveCampaigns()
      .map((campaign) => this.sectionOf(campaign))
      .filter((section) => section.products.length > 0),
  );

  /**
   * La próxima campaña que ya se anuncia, con sus combos (todavía no se
   * venden). Sin combos no se anuncia: el día que empiece no habría nada
   * que mostrar y el aviso solo decepcionaría.
   */
  readonly upcoming = computed<CampaignSection | null>(() => {
    const today = this._today();
    return (
      this._campaigns()
        .filter((c) => isAnnounced(c, today))
        .map((campaign) => this.sectionOf(campaign))
        .find((section) => section.products.length > 0) ?? null
    );
  });

  constructor() {
    // Con campaña vigente, toda la tienda toma su personalidad.
    inject(CampaignSkinService).follow(this.liveCampaigns);
    // Se abrió la tienda sin señal: al volver, se carga sola.
    const retry = () => {
      if (document.visibilityState !== 'visible' || !this.loadPromise) {
        return;
      }
      if (this.incomplete) {
        void this.load();
      } else if (Date.now() - this.fetchedAt > STALE_MS) {
        this.loadPromise = this.fetch(true);
      }
    };
    window.addEventListener('online', retry);
    document.addEventListener('visibilitychange', retry);
  }

  /** Carga una vez por sesión; si la vez anterior falló, vuelve a intentarlo. */
  load(): Promise<void> {
    if (this.incomplete) {
      this.incomplete = false;
      if (this._failed()) {
        this._loaded.set(false);
      }
      this.loadPromise = this.fetch(true);
    }
    this.loadPromise ??= this.fetch();
    return this.loadPromise;
  }

  /** Falta el menú o las campañas: no se puede saber qué dejó de venderse. */
  isIncomplete(): boolean {
    return this.incomplete;
  }

  /** Trae de nuevo productos y campañas (precios o disponibilidad cambiaron). */
  reload(): Promise<void> {
    this.loadPromise = this.fetch();
    return this.loadPromise;
  }

  /** Productos regulares (sin campaña) de una categoría. */
  ofCategory(category: ProductCategory): Product[] {
    return this.products().filter((p) => p.category === category && !p.campaignId);
  }

  private sectionOf(campaign: Campaign): CampaignSection {
    return {
      campaign,
      products: this._products().filter((p) => p.campaignId === campaign.id),
    };
  }

  /** `keep`: si el menú ya estaba y ahora falla, se deja el que había. */
  private async fetch(keep = false): Promise<void> {
    this.fetchedAt = Date.now();
    const [products, campaigns] = await Promise.all([
      this.productService.getAvailable().catch((err) => this.unavailable('el menú', err)),
      this.campaignService.getForStorefront().catch((err) => this.unavailable('las campañas', err)),
    ]);
    // Sin productos se muestra "Muy pronto" por línea: nunca un catálogo de ejemplo.
    this._products.set(products ?? (keep ? this._products() : []));
    // Sin las campañas, sus combos desaparecerían del pedido que se está armando.
    this._campaigns.set(campaigns ?? this._campaigns());
    this._failed.set(products === null && this._products().length === 0);
    this.incomplete = products === null || campaigns === null;
    this._today.set(todayIso());
    this._loaded.set(true);
  }

  private unavailable(what: string, err: unknown): null {
    console.error(`No se pudo cargar ${what}`, err);
    reportError('menu', err);
    return null;
  }
}
