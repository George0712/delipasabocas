import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';

import { CampaignOrnament, CampaignTheme } from '../../../core/models/campaign.model';
import { CampaignSkinService } from '../../../core/services/campaign-skin.service';
import { CatalogService } from '../../../core/services/catalog.service';

type Charm = 'bulb' | 'sparkle' | 'heart' | 'flower' | 'star';

/** Qué cuelga de la guirnalda en cada ocasión. */
const CHARM: Record<CampaignOrnament, Charm> = {
  pino: 'bulb',
  destellos: 'sparkle',
  corazones: 'heart',
  flor: 'flower',
  corbata: 'star',
  luna: 'bulb',
};

/** Colores que se alternan; pensados para verse sobre crema y sobre fondo oscuro. */
const COLORS: Partial<Record<CampaignTheme, string[]>> = {
  navidad: ['#d2414f', '#e3bc6a', '#2f8a5f', '#e8744a'],
  'fin-de-ano': ['#e3c06f', '#b9c2d0', '#e3c06f', '#5a78b8'],
  amor: ['#d6335e', '#f28fa8', '#c8264f', '#e9a39a'],
  madre: ['#c25b8c', '#e7b979', '#e58fb0', '#9a5189'],
  padre: ['#2f6596', '#dda577', '#6f98c4', '#b8743f'],
  halloween: ['#f07a1a', '#8f6fe0', '#f5a142', '#6d4fc7'],
};

const UNIT = 120;
const UNITS = 18;
/** Los adornos cuelgan del cable (una curva) en estos puntos de cada tramo. */
const SPOTS = [20, 60, 100];
const sag = (x: number) => {
  const t = x / UNIT;
  return 3 + 34 * t * (1 - t);
};

/**
 * Guirnalda de la ocasión vigente (luces en Navidad, destellos en Año nuevo,
 * corazones, flores o estrellas): se cuelga del borde de cabeceras y hojas.
 * Sin campaña vigente, o con una de solo color, no dibuja nada.
 */
@Component({
  selector: 'app-campaign-garland',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    'aria-hidden': 'true',
    '[class.app-garland-on]': 'charms().length > 0',
    '[class.app-garland-dark]': "tone() === 'dark'",
  },
  template: `
    @if (charms().length) {
      <div class="app-garland-row">
        @for (unit of units; track unit) {
          <svg [attr.viewBox]="'0 0 ' + unitWidth + ' 36'" preserveAspectRatio="xMidYMin meet" class="app-garland-unit">
            <path class="app-garland-wire" d="M0 3Q60 20 120 3" />
            @for (c of charms(); track c.x) {
              <g [attr.transform]="'translate(' + c.x + ' ' + c.y + ') scale(1.3)'" [style.color]="color(unit, $index)" [style.animation-delay.s]="delay(unit, $index)" class="app-garland-charm">
                @switch (kind()) {
                  @case ('bulb') {
                    <rect x="-1.6" y="-0.5" width="3.2" height="3.2" rx="0.6" class="app-garland-cap" />
                    <ellipse cx="0" cy="7.6" rx="3.3" ry="4.6" />
                  }
                  @case ('sparkle') {
                    <path d="M0-1v3" class="app-garland-thread" />
                    <path d="M0 2.5 1.4 6.6 5.5 8 1.4 9.4 0 13.5-1.4 9.4-5.5 8-1.4 6.6Z" />
                  }
                  @case ('heart') {
                    <path d="M0-1v3" class="app-garland-thread" />
                    <path d="M0 12C-6.5 8-5.5 2.6-2.8 2.6-1.3 2.6 0 3.8 0 5 0 3.8 1.3 2.6 2.8 2.6 5.5 2.6 6.5 8 0 12Z" />
                  }
                  @case ('flower') {
                    <path d="M0-1v3" class="app-garland-thread" />
                    <circle cx="0" cy="4.6" r="2" /><circle cx="2.6" cy="6.5" r="2" /><circle cx="1.6" cy="9.5" r="2" />
                    <circle cx="-1.6" cy="9.5" r="2" /><circle cx="-2.6" cy="6.5" r="2" />
                    <circle cx="0" cy="7.2" r="1.3" class="app-garland-core" />
                  }
                  @default {
                    <path d="M0-1v3" class="app-garland-thread" />
                    <path d="M0 2.3 1.6 5.8 5.4 6.2 2.5 8.7 3.3 12.4 0 10.5-3.3 12.4-2.5 8.7-5.4 6.2-1.6 5.8Z" />
                  }
                }
              </g>
            }
          </svg>
        }
      </div>
    }
  `,
  styles: `
    :host {
      display: block;
      --h: 2.6rem;
      height: calc(var(--h) * 1.25);
      overflow: hidden;
      pointer-events: none;
    }
    :host(:not(.app-garland-on)) {
      display: none;
    }
    .app-garland-row {
      display: flex;
      width: max-content;
    }
    .app-garland-unit {
      height: var(--h);
      width: calc(var(--h) * 3.333);
      flex-shrink: 0;
      overflow: visible;
    }
    .app-garland-wire,
    .app-garland-thread {
      fill: none;
      stroke: color-mix(in srgb, var(--app-text, #22160f) 38%, transparent);
      stroke-width: 0.9;
    }
    :host(.app-garland-dark) .app-garland-wire,
    :host(.app-garland-dark) .app-garland-thread {
      stroke: color-mix(in srgb, var(--skin-foil, #e8c07a) 55%, transparent);
    }
    .app-garland-charm {
      fill: currentColor;
      animation: app-garland-glow 2.6s ease-in-out infinite;
    }
    :host(.app-garland-dark) .app-garland-charm {
      filter: drop-shadow(0 0 3px currentColor);
    }
    .app-garland-cap {
      fill: color-mix(in srgb, var(--app-text, #22160f) 55%, #b8963e);
    }
    .app-garland-core {
      fill: #fff4d6;
    }
    @keyframes app-garland-glow {
      50% {
        opacity: 0.55;
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .app-garland-charm {
        animation: none;
      }
    }
  `,
})
export class CampaignGarland {
  /** "light" sobre crema (cabeceras, hojas); "dark" sobre el fondo profundo, con brillo. */
  readonly tone = input<'light' | 'dark'>('light');

  private readonly skin = inject(CampaignSkinService);

  readonly unitWidth = UNIT;
  readonly units = Array.from({ length: UNITS }, (_, i) => i);

  readonly kind = computed<Charm | null>(() => {
    const theme = this.skin.theme();
    return theme?.occasion ? CHARM[theme.ornament] : null;
  });

  readonly charms = computed(() => (this.kind() ? SPOTS.map((x) => ({ x, y: sag(x) })) : []));

  private readonly palette = computed(() => {
    const theme = this.skin.theme();
    return (theme && COLORS[theme.id]) ?? [theme?.ribbon.fill ?? '#a51f33', theme?.foil ?? '#e3bc6a'];
  });

  constructor() {
    // Quien entra directo (rastreo, por ejemplo) también ve la tienda de la ocasión.
    void inject(CatalogService).load();
  }

  color(unit: number, i: number): string {
    const colors = this.palette();
    return colors[(unit * SPOTS.length + i) % colors.length];
  }

  delay(unit: number, i: number): number {
    return -(((unit * SPOTS.length + i) * 0.7) % 2.6);
  }
}
