import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import { CampaignOrnament, CampaignParticleKind } from '../../../core/models/campaign.model';

/**
 * Ilustración de línea de la ocasión (pino, corazones, flor...). Toma sus
 * colores de las variables --skin-foil y --skin-berry del contenedor.
 * El trazo no escala: se ve igual de fino como ícono o como portada.
 */
@Component({
  selector: 'app-campaign-art',
  styleUrl: './campaign-art.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'app-art', 'aria-hidden': 'true', '[class.app-art-lively]': 'lively()' },
  template: `
    <svg viewBox="0 0 160 160" fill="none" stroke-linecap="round" stroke-linejoin="round" [attr.stroke-width]="stroke()">
      @switch (ornament()) {
        @case ('pino') {
          <path class="app-art-foil" d="M80 12l4.6 9.7 10.6 1.1-8 7.2 2.3 10.5L80 35.3l-9.5 5.2 2.3-10.5-8-7.2 10.6-1.1z" />
          <path class="app-art-foil" d="M80 47 57 79h12l-22 31h15l-26 32h88l-26-32h15l-22-31h12z" />
          <path class="app-art-foil" d="M73 142v11h14v-11" />
          <path class="app-art-soft" d="M62 93c12 7 26 7 38-2M53 124c19 9 39 9 56-1" stroke-dasharray="2 4" />
          <circle class="app-art-berry" cx="66" cy="99" r="3.4" />
          <circle class="app-art-berry" cx="97" cy="91" r="3.4" />
          <circle class="app-art-berry" cx="60" cy="129" r="3.4" />
          <circle class="app-art-berry" cx="89" cy="131" r="3.4" />
          <circle class="app-art-berry" cx="111" cy="126" r="3.4" />
          <circle class="app-art-berry" cx="80" cy="70" r="3.4" />
        }
        @case ('corazones') {
          <path class="app-art-foil" d="M66 130S24 104 24 74a20 20 0 0 1 42-7 20 20 0 0 1 42 7c0 30-42 56-42 56z" />
          <path class="app-art-berry-line" d="M104 108s30-20 30-43a15 15 0 0 0-30-5" />
          <path class="app-art-soft" d="M44 76c2-8 9-12 16-11" />
          <path class="app-art-foil" d="M120 26v14M113 33h14M34 30v10M29 35h10M136 120v8M132 124h8" />
        }
        @case ('flor') {
          <circle class="app-art-foil" cx="80" cy="58" r="9" />
          <path class="app-art-foil" d="M80 49c-8-20 8-28 0-28s8 8 0 28M89 58c20-8 28 8 28 0s-8 8-28 0M80 67c8 20-8 28 0 28s-8-8 0-28M71 58c-20 8-28-8-28 0s8-8 28 0" />
          <path class="app-art-berry-line" d="M86 52c12-12 22-6 18-2s-6 2-18 2M74 64c-12 12-22 6-18 2s6-2 18-2" />
          <path class="app-art-foil" d="M80 95v52M80 122c-14-2-22-14-22-25 11 0 19 8 22 19M80 134c14-2 22-14 22-25-11 0-19 8-22 19" />
        }
        @case ('corbata') {
          <path class="app-art-foil" d="M48 30l32 18 32-18M48 30l-6 22 24 8M112 30l6 22-24 8" />
          <path class="app-art-foil" d="M71 50h18l-3 14h-12zM74 64l-10 62 16 22 16-22-10-62" />
          <path class="app-art-soft" d="M70 88l18-10M68 104l22-12M66 120l26-14" />
          <circle class="app-art-berry" cx="80" cy="58" r="2.6" />
        }
        @case ('luna') {
          <path class="app-art-foil" d="M106 22a44 44 0 1 0 26 68 38 38 0 0 1-26-68z" />
          <path class="app-art-berry-line" d="M30 122c8-8 16-8 21 0 3-6 8-9 13-8-3 4-3 8 0 12 5-1 10 1 13 8 5-8 13-8 21 0-8 0-13 5-15 10-5-5-13-5-18 0-5-5-13-5-18 0-3-5-8-10-17-10z" />
          <path class="app-art-foil" d="M30 36v8M26 40h8M136 128v8M132 132h8M48 74v6M45 77h6" />
        }
        @default {
          <path class="app-art-foil" d="M80 26v26M80 108v26M26 80h26M108 80h26M42 42l18 18M100 100l18 18M118 42l-18 18M60 100l-18 18" />
          <circle class="app-art-berry" cx="80" cy="80" r="4" />
          <path class="app-art-soft" d="M80 62v-4M80 102v-4M62 80h-4M102 80h-4" />
          <path class="app-art-foil" d="M128 24v10M123 29h10M30 128v10M25 133h10M134 136v6M131 139h6" />
        }
      }
    </svg>
  `,
})
export class CampaignArt {
  readonly ornament = input<CampaignOrnament>('destellos');
  /** Grosor del trazo en px de pantalla. */
  readonly stroke = input(1.5);
  /** Las luces (bolitas, corazón, centro) titilan: para la portada y la banda. */
  readonly lively = input(false);
}

interface Particle {
  left: number;
  top: number;
  size: number;
  delay: number;
  duration: number;
  drift: number;
}

/** Posiciones fijas (no aleatorias): la portada se ve igual cada vez. */
const SEEDS: Particle[] = [
  [4, 3, 0, 11, 14], [12, 2, 4.2, 13, -10], [19, 4, 1.6, 10, 12], [27, 2, 6.4, 14, -8],
  [33, 3, 2.8, 12, 16], [41, 5, 8.1, 15, -12], [48, 2, 0.9, 11, 10], [55, 3, 5.3, 13, -14],
  [62, 4, 3.4, 12, 8], [69, 2, 7.2, 10, -10], [76, 3, 1.2, 14, 12], [83, 5, 4.8, 13, -8],
  [89, 2, 2.1, 11, 14], [95, 3, 6.9, 12, -12], [8, 4, 9.4, 15, 10], [37, 2, 10.2, 13, -16],
  [58, 3, 11.1, 12, 12], [80, 2, 9.8, 14, -10],
].map(([left, size, delay, duration, drift]) => ({
  left,
  // Altura fija para las que titilan en su sitio (estrellas, chispas).
  top: (left * 7 + size * 13) % 86 + 6,
  size,
  delay,
  duration,
  drift,
}));

/** Nieve, corazones, pétalos o chispas muy sutiles sobre la portada. */
@Component({
  selector: 'app-campaign-particles',
  styleUrl: './campaign-particles.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'app-particles', 'aria-hidden': 'true', '[attr.data-kind]': 'kind()' },
  template: `
    @for (p of particles(); track $index) {
      <i
        class="app-particle"
        [style.left.%]="p.left"
        [style.--top]="p.top + '%'"
        [style.width.px]="p.size * scale()"
        [style.height.px]="p.size * scale()"
        [style.animation-delay.s]="-p.delay"
        [style.animation-duration.s]="p.duration"
        [style.--drift]="p.drift + 'px'"
      ></i>
    }
  `,
})
export class CampaignParticles {
  readonly kind = input<CampaignParticleKind | null>(null);
  /** Cuántas partículas (la banda usa pocas). */
  readonly count = input(SEEDS.length);

  readonly particles = computed(() => (this.kind() ? SEEDS.slice(0, this.count()) : []));
  readonly scale = computed(() => (this.kind() === 'corazones' || this.kind() === 'petalos' ? 2.4 : 1));
}
