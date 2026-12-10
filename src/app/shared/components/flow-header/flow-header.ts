import {
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
} from '@angular/core';
import { Location } from '@angular/common';

import { CampaignGarland } from '../campaign-art/campaign-garland';

const FLOW_STEPS = ['Pedido', 'Entrega', 'Pago'];

@Component({
  selector: 'app-flow-header',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CampaignGarland],
  template: `
    <header class="app-flow-header">
      <div class="app-container px-4">
        <div class="flex h-14 items-center gap-3">
          @if (showBack()) {
            <button type="button" (click)="goBack()" aria-label="Volver" class="app-icon-btn !h-10 !w-10">
              <svg viewBox="0 0 24 24" class="h-[18px] w-[18px]" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7" /></svg>
            </button>
          }
          <div class="min-w-0 flex-1 text-center">
            <h1 class="app-flow-title">{{ title() }}</h1>
          </div>
          @if (showBack()) {
            <span class="w-10 shrink-0" aria-hidden="true"></span>
          }
        </div>

        @if (step()) {
          <ol class="app-steps" [attr.aria-label]="'Paso ' + step() + ' de ' + steps.length">
            @for (label of steps; track label; let i = $index) {
              <li
                class="app-step"
                [class.app-step-done]="i + 1 < step()!"
                [class.app-step-current]="i + 1 === step()"
                [attr.aria-current]="i + 1 === step() ? 'step' : null"
              >
                <span class="app-step-bar"><i></i></span>
                <span class="app-step-label">{{ label }}</span>
              </li>
            }
          </ol>
        }
      </div>
      <!-- Con una ocasión vigente, su guirnalda cuelga del borde de la cabecera -->
      <app-campaign-garland class="app-flow-garland" />
    </header>
  `,
})
export class FlowHeader {
  readonly title = input.required<string>();
  readonly showBack = input<boolean>(true);
  /** Paso actual del flujo de compra (1 = pedido, 2 = entrega, 3 = pago). */
  readonly step = input<number | null>(null);

  readonly steps = FLOW_STEPS;

  private readonly location = inject(Location);

  goBack(): void {
    this.location.back();
  }
}
