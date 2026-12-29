import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/**
 * Sello circular de lámina dorada con un texto que gira por el borde
 * («SOLO POR TEMPORADA ✦ NAVIDAD 2026 ✦»). El centro muestra lo que se
 * proyecte (un precio, unos días). Toma sus colores de --skin-foil y
 * --skin-deep del contenedor.
 */
@Component({
  selector: 'app-campaign-seal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg class="app-seal-ring" viewBox="0 0 120 120" aria-hidden="true">
      @for (glyph of glyphs(); track $index) {
        <text x="60" y="16" text-anchor="middle" [attr.transform]="glyph.turn">{{ glyph.char }}</text>
      }
    </svg>
    <span class="app-seal-core"><ng-content /></span>
  `,
  styles: `
    :host {
      position: relative;
      display: grid;
      height: 6.4rem;
      width: 6.4rem;
      place-items: center;
      border-radius: 9999px;
      background: radial-gradient(
        circle at 32% 26%,
        color-mix(in srgb, var(--skin-foil) 45%, #fff) 0%,
        var(--skin-foil) 48%,
        color-mix(in srgb, var(--skin-foil) 72%, #000) 100%
      );
      color: var(--skin-deep);
      box-shadow:
        0 16px 30px -12px rgba(0, 0, 0, 0.7),
        inset 0 0 0 1px rgba(255, 255, 255, 0.4);
    }

    /* Filete interior que separa el texto del centro */
    :host::before {
      content: '';
      position: absolute;
      inset: var(--seal-inset, 22%);
      border-radius: 9999px;
      border: 1px solid color-mix(in srgb, var(--skin-deep) 30%, transparent);
    }

    .app-seal-ring {
      position: absolute;
      inset: 0;
      height: 100%;
      width: 100%;
      animation: app-seal-spin 40s linear infinite;
    }

    text {
      /* En unidades del dibujo (120 de lado): un sello más chico pide más. */
      font-size: var(--seal-text, 8.4px);
      font-weight: 700;
      fill: currentColor;
    }

    .app-seal-core {
      position: relative;
      display: flex;
      flex-direction: column;
      align-items: center;
      line-height: 1;
      text-align: center;
    }

    @keyframes app-seal-spin {
      to {
        transform: rotate(1turn);
      }
    }

    @media (prefers-reduced-motion: reduce) {
      .app-seal-ring {
        animation: none;
      }
    }
  `,
})
export class CampaignSeal {
  /** Texto del borde; se escribe en mayúsculas y se cierra con ✦. */
  readonly text = input.required<string>();

  /**
   * Cada letra va girada a la misma distancia alrededor del círculo: el
   * texto llena el borde exacto en cualquier navegador (textPath con
   * textLength no lo respeta igual en Safari).
   */
  readonly glyphs = computed(() => {
    const chars = [...`${this.text().toLocaleUpperCase('es-CO')} ✦ `];
    const step = 360 / chars.length;
    return chars.map((char, i) => ({ char, turn: `rotate(${(i * step).toFixed(2)} 60 60)` }));
  });
}
