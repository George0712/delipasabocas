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
  campaignSkinVars,
  campaignTheme,
  countdownTo,
  splitHeadline,
  startOfDayIso,
} from '../../core/models/campaign.model';
import { CampaignSection } from '../../core/services/catalog.service';
import { AppImg } from '../../shared/components/app-img/app-img';
import { CampaignArt, CampaignParticles } from '../../shared/components/campaign-art/campaign-art';
import { productPhotoUrl } from '../../shared/data/stock-photos';
import { CopPipe } from '../../shared/pipes/cop.pipe';

/** Cada cuánto se refresca la cuenta regresiva (los minutos bastan). */
const CLOCK_TICK_MS = 20_000;

/**
 * Portada de la campaña vigente: reemplaza la foto de inicio con la piel de
 * la ocasión (fondo profundo, ilustración, partículas), cuenta regresiva
 * hasta el cierre y el combo estrella.
 */
@Component({
  selector: 'app-campaign-hero',
  styleUrl: './campaign-hero.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AppImg, CampaignArt, CampaignParticles, CopPipe],
  template: `
    <section
      class="app-chero app-skin app-skin-frame app-grain"
      [style]="skin()"
      aria-labelledby="campaign-hero-title"
    >
      <app-campaign-particles [kind]="theme().particles" />

      <div class="app-chero-head">
        <p class="app-chero-kicker">{{ kicker() }}</p>
        <app-campaign-art class="app-chero-art" [ornament]="theme().ornament" [stroke]="1.6" />
      </div>

      <h1 id="campaign-hero-title" class="app-chero-title">
        @if (headline()[0]) {
          {{ headline()[0] }}
        }
        <em>{{ headline()[1] }}</em>
      </h1>
      @if (campaign().message) {
        <p class="app-chero-msg">{{ campaign().message }}</p>
      }

      <div class="app-chero-body">
        <div class="app-clock" role="timer" [attr.aria-label]="clockLabel()">
          <span class="app-clock-label" aria-hidden="true">Termina<br />en</span>
          <span class="app-clock-unit" aria-hidden="true">
            <b>{{ clock().days }}</b><small>{{ clock().days === 1 ? 'día' : 'días' }}</small>
          </span>
          <span class="app-clock-unit" aria-hidden="true">
            <b>{{ pad(clock().hours) }}</b><small>horas</small>
          </span>
          <span class="app-clock-unit" aria-hidden="true">
            <b>{{ pad(clock().minutes) }}</b><small>min</small>
          </span>
        </div>

        @if (star(); as product) {
          <div class="app-chero-star">
            <span class="app-chero-photo">
              <app-img [src]="photo()" [alt]="product.name" tone="dark" />
            </span>
            <span class="app-chero-star-text">
              <small>La estrella</small>
              <b>{{ product.name }}</b>
            </span>
            <span class="app-chero-star-price">{{ product.price | cop }}</span>
          </div>
        }

        <button type="button" class="app-chero-cta" (click)="explore.emit()">
          {{ section().products.length > 1 ? 'Ver la colección' : 'Ver el combo' }}
          <span class="app-cta-arrow" aria-hidden="true">
            <svg viewBox="0 0 24 24" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M6 13l6 6 6-6" /></svg>
          </span>
        </button>
      </div>
    </section>
  `,
})
export class CampaignHero {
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
    return product ? productPhotoUrl(product, 160, 160) : '';
  });

  /** «Edición Navidad 2026» (sin repetir el año si ya está en el nombre). */
  readonly kicker = computed(() => {
    const { name, startsOn } = this.campaign();
    return /\d{4}/.test(name) ? `Edición ${name}` : `Edición ${name} ${startsOn.slice(0, 4)}`;
  });

  /** La campaña cierra al terminar su último día. */
  readonly clock = computed(() =>
    countdownTo(startOfDayIso(addDaysIso(this.campaign().endsOn, 1)), this.now()),
  );

  readonly clockLabel = computed(() => {
    const { days, hours } = this.clock();
    return days > 0
      ? `Termina en ${days} ${days === 1 ? 'día' : 'días'} y ${hours} horas`
      : `Termina en ${hours} horas`;
  });

  constructor() {
    const timer = setInterval(() => this.now.set(new Date()), CLOCK_TICK_MS);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  pad(value: number): string {
    return String(value).padStart(2, '0');
  }
}
