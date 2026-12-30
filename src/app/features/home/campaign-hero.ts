import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  input,
  output,
  signal,
} from '@angular/core';

import {
  addDaysIso,
  campaignOrders,
  campaignSkinVars,
  campaignTheme,
  countdownTo,
  splitHeadline,
  startOfDayIso,
} from '../../core/models/campaign.model';
import { BusinessSettingsService } from '../../core/services/business-settings.service';
import { CampaignSection } from '../../core/services/catalog.service';
import { AppImg } from '../../shared/components/app-img/app-img';
import { CampaignArt, CampaignParticles } from '../../shared/components/campaign-art/campaign-art';
import { CampaignSeal } from '../../shared/components/campaign-art/campaign-seal';
import { campaignPhotoUrl } from '../../shared/data/stock-photos';
import { CopPipe } from '../../shared/pipes/cop.pipe';

/** Cada cuánto se refresca la cuenta regresiva (los minutos bastan). */
const CLOCK_TICK_MS = 20_000;

/**
 * Portada de la campaña vigente: reemplaza la foto de inicio con la piel de
 * la ocasión: cabecera editorial, titular, el combo estrella en un arco con
 * el sello de temporada encima, y la cuenta regresiva para que el pedido alcance a llegar.
 */
@Component({
  selector: 'app-campaign-hero',
  styleUrl: './campaign-hero.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AppImg, CampaignArt, CampaignParticles, CampaignSeal, CopPipe],
  template: `
    <section
      class="app-chero app-skin app-skin-frame app-grain"
      [style]="skin()"
      aria-labelledby="campaign-hero-title"
    >
      <app-campaign-particles [kind]="theme().particles" />

      <p class="app-chero-mast">
        <span>Edición {{ occasion() }}</span><i aria-hidden="true"></i><span>{{ year() }}</span>
      </p>

      <h1 id="campaign-hero-title" class="app-chero-title">
        @if (headline()[0]) {
          {{ headline()[0] }}
        }
        <em>{{ headline()[1] }}</em>
      </h1>
      <!-- El mensaje invita a pedir para la fecha: se retira cuando ya no alcanza a llegar. -->
      @if (campaign().message && orders().open) {
        <p class="app-chero-msg">{{ campaign().message }}</p>
      }

      <div class="app-chero-stage" [class.app-chero-stage-solo]="!star()">
        <!-- Columna izquierda: la ilustración arriba y el sello con el precio abajo -->
        <div class="app-chero-side">
          <app-campaign-art class="app-chero-art" [ornament]="theme().ornament" [stroke]="1.6" [lively]="true" />
          @if (star(); as product) {
            <app-campaign-seal class="app-chero-seal" [text]="'Solo por temporada ✦ ' + occasion() + ' ' + year()">
              <small>El combo</small>
              <b>{{ product.price | cop }}</b>
            </app-campaign-seal>
          }
        </div>
        @if (star(); as product) {
          <figure class="app-chero-fig">
            <div class="app-chero-window">
              <div class="app-chero-arch">
                <app-img [src]="photo()" [alt]="product.name" tone="dark" [priority]="true" />
              </div>
              @if (lights().length) {
                <!-- Guirnalda de luces colgada sobre el arco (Navidad) -->
                <svg class="app-chero-lights" viewBox="0 0 100 125" preserveAspectRatio="none" aria-hidden="true">
                  <path class="app-chero-wire" [attr.d]="wire()" />
                  @for (light of lights(); track $index) {
                    <circle
                      [class]="light.warm ? 'app-chero-bulb app-chero-bulb-warm' : 'app-chero-bulb'"
                      [attr.cx]="light.x"
                      [attr.cy]="light.y"
                      r="2.3"
                      [style.animation-delay]="light.delay"
                    />
                  }
                </svg>
              }
            </div>
            <figcaption>
              <small>La estrella</small>
              <b>{{ product.name }}</b>
            </figcaption>
          </figure>
        }
      </div>

      <div class="app-chero-foot">
        @if (orders().open) {
          <div class="app-clock" role="timer" [attr.aria-label]="clockLabel()">
            <span class="app-clock-label" aria-hidden="true">{{ orders().label }}</span>
            <span class="app-clock-digits" aria-hidden="true">
              <b>{{ clock().days }}</b><small>{{ clock().days === 1 ? 'día' : 'días' }}</small>
              <i></i><b>{{ pad(clock().hours) }}</b><small>h</small>
              <i></i><b>{{ pad(clock().minutes) }}</b><small>min</small>
            </span>
          </div>
        } @else {
          <p class="app-clock app-clock-label">{{ orders().label }}</p>
        }

        <button type="button" class="app-chero-cta app-foil-cta" (click)="explore.emit()">
          Comprar ahora
          <span class="app-cta-arrow" aria-hidden="true">
            <svg viewBox="0 0 24 24" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M6 13l6 6 6-6" /></svg>
          </span>
        </button>
      </div>
    </section>
  `,
})
export class CampaignHero {
  private readonly settings = inject(BusinessSettingsService);
  readonly section = input.required<CampaignSection>();
  readonly explore = output<void>();

  private readonly now = signal(new Date());

  readonly campaign = computed(() => this.section().campaign);
  readonly theme = computed(() => campaignTheme(this.campaign().theme));
  readonly skin = computed(() => campaignSkinVars(this.theme()));
  readonly headline = computed(() => splitHeadline(this.campaign().headline));
  readonly star = computed(() => this.section().products[0] ?? null);
  readonly photo = computed(() => {
    const product = this.star();
    return product ? campaignPhotoUrl(product, 600) : '';
  });

  /**
   * Bombillos de la guirnalda sobre el arco, solo con el pino de Navidad.
   * Van sobre un arco algo más amplio que la foto (radio 56 en un dibujo
   * de 100 × 125, centro en 50,50), alternando rojo y dorado.
   */
  readonly lights = computed(() => {
    if (this.theme().ornament !== 'pino') {
      return [];
    }
    const count = 13;
    return Array.from({ length: count }, (_, i) => {
      const angle = Math.PI * (1.06 - (1.12 * i) / (count - 1));
      return {
        x: +(50 + 56 * Math.cos(angle)).toFixed(1),
        y: +(50 - 56 * Math.sin(angle)).toFixed(1),
        warm: i % 2 === 1,
        delay: `${-((i * 0.37) % 2.4).toFixed(2)}s`,
      };
    });
  });

  /** El cable cuelga un poco entre bombillo y bombillo. */
  readonly wire = computed(() => {
    const bulbs = this.lights();
    return bulbs
      .map((b, i) => {
        if (i === 0) {
          return `M${b.x} ${b.y}`;
        }
        const prev = bulbs[i - 1];
        const midX = ((prev.x + b.x) / 2).toFixed(1);
        const midY = ((prev.y + b.y) / 2 + 3.2).toFixed(1);
        return `Q${midX} ${midY} ${b.x} ${b.y}`;
      })
      .join('');
  });

  /** Año de la edición: el del nombre si lo trae («Navidad 2026»), si no el de inicio. */
  readonly year = computed(() => {
    const { name, startsOn } = this.campaign();
    return name.match(/\d{4}/)?.[0] ?? startsOn.slice(0, 4);
  });
  /** El nombre sin el año, para no repetirlo junto a él. */
  readonly occasion = computed(
    () => this.campaign().name.replace(this.year(), '').replace(/\s{2,}/g, ' ').trim() || this.campaign().name,
  );

  /** Hasta cuándo un pedido alcanza a llegar dentro de la campaña. */
  readonly orders = computed(() => campaignOrders(this.campaign(), this.settings.closedDates(), this.now(), this.settings.rules().leadDays));
  /** Corre hasta que termina el último día para pedir. */
  readonly clock = computed(() =>
    countdownTo(startOfDayIso(addDaysIso(this.orders().lastOrderDay, 1)), this.now()),
  );

  readonly clockLabel = computed(() => {
    const { days, hours, minutes } = this.clock();
    const unit = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
    const rest =
      days > 0
        ? `${unit(days, 'día', 'días')} y ${unit(hours, 'hora', 'horas')}`
        : hours > 0
          ? `${unit(hours, 'hora', 'horas')} y ${unit(minutes, 'minuto', 'minutos')}`
          : unit(minutes, 'minuto', 'minutos');
    return `${this.orders().label}. Tiempo para pedir: ${rest}`;
  });

  constructor() {
    const timer = setInterval(() => this.now.set(new Date()), CLOCK_TICK_MS);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  pad(value: number): string {
    return String(value).padStart(2, '0');
  }
}
