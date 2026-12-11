import { DOCUMENT } from '@angular/common';
import { effect, inject, Injectable, Signal, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { filter, map } from 'rxjs';

import { Campaign, campaignPageVars, campaignTheme, CampaignThemeMeta } from '../models/campaign.model';

const BRAND_THEME_COLOR = '#f6f0e7';

/**
 * Mientras una campaña está vigente, la tienda entera adopta su
 * personalidad: paleta, fondo, barra del carrito y color del navegador.
 * En la previa («Próximamente») y en el panel se queda el estilo de marca.
 *
 * El catálogo le pasa sus campañas vigentes (follow) al crearse, así esto
 * solo se carga con las páginas de la tienda y no en el arranque.
 */
@Injectable({ providedIn: 'root' })
export class CampaignSkinService {
  private readonly document = inject(DOCUMENT);
  private readonly router = inject(Router);
  private readonly source = signal<Signal<Campaign[]> | null>(null);
  private applied: string[] = [];

  /** La ocasión que viste la tienda ahora (null: estilo de marca). */
  readonly theme = signal<CampaignThemeMeta | null>(null);

  private readonly url = toSignal(
    this.router.events.pipe(
      filter((e): e is NavigationEnd => e instanceof NavigationEnd),
      map((e) => e.urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );

  constructor() {
    effect(() => {
      const live = this.source()?.()[0] ?? null;
      const inAdmin = this.url().startsWith('/admin');
      this.apply(live && !inAdmin ? live.theme : null, !inAdmin);
    });
  }

  /** Sigue las campañas vigentes del catálogo. */
  follow(live: Signal<Campaign[]>): void {
    this.source.set(live);
  }

  /** setThemeColor: en el panel el color del navegador lo pone su propio tema (claro u oscuro). */
  private apply(themeId: Parameters<typeof campaignTheme>[0] | null, setThemeColor: boolean): void {
    const root = this.document.documentElement;
    for (const name of this.applied) {
      root.style.removeProperty(name);
    }
    this.applied = [];
    root.classList.toggle('app-campaign-live', themeId !== null);

    let themeColor = BRAND_THEME_COLOR;
    if (themeId) {
      const theme = campaignTheme(themeId);
      for (const [name, value] of Object.entries(campaignPageVars(theme))) {
        root.style.setProperty(name, value);
        this.applied.push(name);
      }
      root.dataset['campaign'] = theme.id;
      themeColor = theme.palette.bg;
      this.theme.set(theme);
    } else {
      delete root.dataset['campaign'];
      this.theme.set(null);
    }
    if (setThemeColor) {
      this.document.querySelector('meta[name="theme-color"]')?.setAttribute('content', themeColor);
    }
  }
}
