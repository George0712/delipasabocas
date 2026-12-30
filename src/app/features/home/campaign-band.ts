import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';

import {
  Campaign,
  campaignOrders,
  campaignSkinVars,
  campaignTheme,
  daysUntilStart,
} from '../../core/models/campaign.model';
import { BusinessSettingsService } from '../../core/services/business-settings.service';
import { CampaignArt, CampaignParticles } from '../../shared/components/campaign-art/campaign-art';
import { formatShortDate } from '../../shared/utils/format';

/**
 * Banda de la campaña: aparece bajo la barra superior cuando la portada
 * sale de la vista, para no perder de vista el evento. Vigente: hasta cuándo pedir. En la previa:
 * cuándo empieza. Al tocarla lleva a su sección.
 */
@Component({
  selector: 'app-campaign-band',
  styleUrl: './campaign-band.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CampaignArt, CampaignParticles],
  template: `
    <button
      type="button"
      class="app-cband app-skin app-grain"
      [class.app-cband-soon]="mode() === 'soon'"
      [style]="skin()"
      [attr.aria-label]="label()"
      (click)="go.emit()"
    >
      <app-campaign-particles [kind]="theme().particles" [count]="7" />
      <app-campaign-art class="app-cband-art" [ornament]="theme().ornament" [stroke]="1.2" [lively]="true" />
      <span class="app-cband-text" aria-hidden="true">
        <span class="app-cband-title">{{ campaign().name }}</span>
        <span class="app-cband-sub">
          @if (mode() === 'live') {
            <i class="app-cband-dot"></i>{{ status() }}
          } @else {
            <span class="app-cband-tag">Pronto</span>{{ status() }}
          }
        </span>
      </span>
      <span class="app-cband-go" aria-hidden="true">
        {{ mode() === 'live' ? 'Ver combos' : 'Ver' }}
        <svg viewBox="0 0 24 24" class="h-3.5 w-3.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 5 7 7-7 7" /></svg>
      </span>
    </button>
  `,
})
export class CampaignBand {
  private readonly settings = inject(BusinessSettingsService);
  readonly campaign = input.required<Campaign>();
  readonly mode = input<'live' | 'soon'>('live');
  readonly go = output<void>();

  readonly theme = computed(() => campaignTheme(this.campaign().theme));
  readonly skin = computed(() => campaignSkinVars(this.theme()));

  readonly status = computed(() => {
    const campaign = this.campaign();
    if (this.mode() === 'soon') {
      const days = Math.max(1, daysUntilStart(campaign));
      return `${days === 1 ? 'Mañana' : `En ${days} días`} · ${formatShortDate(campaign.startsOn)}`;
    }
    return campaignOrders(campaign, this.settings.closedDates(), new Date(), this.settings.rules().leadDays).label;
  });

  readonly label = computed(
    () =>
      this.mode() === 'live'
        ? `${this.campaign().name}: ${this.status()}. Ver combos`
        : `${this.campaign().name}, próximamente: ${this.status()}. Ver qué viene`,
  );
}
