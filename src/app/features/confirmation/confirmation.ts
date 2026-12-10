import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  OnInit,
  signal,
} from '@angular/core';
import { Router } from '@angular/router';

import { environment } from '../../../environments/environment';
import { BusinessSettingsService } from '../../core/services/business-settings.service';
import { OrderStateService } from '../../core/services/order-state.service';
import { CampaignSkinService } from '../../core/services/campaign-skin.service';
import { CampaignGarland } from '../../shared/components/campaign-art/campaign-garland';
import { CampaignParticles } from '../../shared/components/campaign-art/campaign-art';
import { CopyField } from '../../shared/components/copy-field/copy-field';
import { CopPipe } from '../../shared/pipes/cop.pipe';
import { WhatsappButton } from '../../shared/components/whatsapp-button/whatsapp-button';
import { formatFriendlyDate, formatTime12 } from '../../shared/utils/format';
import { whatsappConfirmationReceiptMessage } from '../../shared/utils/whatsapp-messages';
import { launchConfetti } from '../../shared/utils/confetti';
import { rememberOrder } from '../../shared/utils/recent-orders';

@Component({
  selector: 'app-confirmation',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CampaignGarland, CampaignParticles, CopPipe, CopyField, WhatsappButton],
  styleUrl: './confirmation.css',
  template: `
    <main class="app-shell app-page app-done">
      <!-- Cabecera de celebración, con los colores de la tienda -->
      <header class="app-done-hero app-grain">
        <!-- En temporada: guirnalda y nieve, corazones o chispas de la ocasión -->
        <app-campaign-garland tone="dark" class="app-done-garland" />
        <app-campaign-particles [kind]="skin.theme()?.particles ?? null" [count]="14" />
        <div class="app-done-mark animate-success-pop" aria-hidden="true">
          <svg viewBox="0 0 52 52"><circle cx="26" cy="26" r="24" /><path d="m15 27 7 7 15-16" /></svg>
        </div>
        <p class="app-done-eyebrow animate-fade-up">Pedido recibido</p>
        <h1 class="app-done-title animate-fade-up">
          @if (firstName(); as name) {
            ¡Gracias, <em>{{ name }}</em>!
          } @else {
            ¡Gracias por tu <em>pedido</em>!
          }
        </h1>
        <p class="app-done-lead animate-fade-up">Lo preparamos apenas confirmemos tu pago. Te escribimos por WhatsApp.</p>
      </header>

      <div class="app-container px-4 pb-12">
        <!-- Tiquete del pedido -->
        <section class="app-done-ticket animate-fade-up" aria-label="Resumen del pedido">
          <app-copy-field label="Número de pedido" [value]="order()?.orderNumber ?? ''" [display]="'#' + (order()?.orderNumber ?? '')" />
          <div class="app-done-cut" aria-hidden="true"></div>
          <dl class="app-done-facts">
            <div>
              <dt>Entrega</dt>
              <dd>{{ when() }}</dd>
              <dd class="app-done-sub">Hacia las {{ time() }}</dd>
            </div>
            <div>
              <dt>Total</dt>
              <dd>{{ order()?.total | cop }}</dd>
              <dd class="app-done-sub"><span class="app-done-chip">Pago por verificar</span></dd>
            </div>
          </dl>
        </section>

        <!-- Lo que sigue -->
        <h2 class="app-done-h2">Lo que sigue</h2>
        <ol class="app-done-steps">
          <li>
            <p class="app-done-step">Paga {{ order()?.total | cop }} por {{ method() }}</p>
            <p class="app-done-note">Si ya pagaste, sigue al paso 2.</p>
            <div class="app-done-pay">
              @if (order()?.paymentMethod === 'bancolombia') {
                <app-copy-field label="Cuenta de ahorros Bancolombia" [value]="digits(account().bancolombia)" [display]="account().bancolombia" />
              } @else {
                <app-copy-field label="Número Nequi" [value]="digits(account().nequi)" />
              }
              <app-copy-field label="Valor a pagar" [value]="'' + (order()?.total ?? 0)" [display]="(order()?.total | cop) ?? ''" />
            </div>
          </li>
          <li>
            <p class="app-done-step">Envíanos el comprobante</p>
            <p class="app-done-note">Así verificamos tu pago más rápido.</p>
            <app-whatsapp-button class="mt-3 block" label="Enviar comprobante por WhatsApp" [fullWidth]="true" [message]="receiptMessage()" />
          </li>
          <li>
            <p class="app-done-step">Lo preparamos y te lo llevamos</p>
            <!-- La hora ya termina en «p. m.»: el seguimiento va aparte para no doblar el punto -->
            <p class="app-done-note">{{ when() }}, hacia las {{ time() }}</p>
            <p class="app-done-note">Puedes seguirlo en tiempo real.</p>
          </li>
        </ol>

        <div class="mt-8 space-y-3">
          <button type="button" (click)="track()" class="app-btn-primary w-full">Rastrear mi pedido</button>
          <button type="button" (click)="newOrder()" class="app-btn-ghost w-full">Hacer otro pedido</button>
        </div>
      </div>
    </main>
  `,
})
export class Confirmation implements OnInit {
  protected readonly skin = inject(CampaignSkinService);
  private readonly router = inject(Router);
  private readonly orderState = inject(OrderStateService);
  private readonly settings = inject(BusinessSettingsService);

  readonly order = this.orderState.confirmedOrder;
  readonly account = signal({
    nequi: environment.business.nequi,
    bancolombia: environment.business.bancolombiaAccount,
  });

  readonly firstName = computed(() => this.order()?.customerName?.trim().split(/\s+/)[0] ?? '');
  readonly method = computed(() => (this.order()?.paymentMethod === 'bancolombia' ? 'Bancolombia' : 'Nequi'));
  /** "Mañana, viernes 11 dic". */
  readonly when = computed(() => formatFriendlyDate(this.order()?.deliveryDate));
  readonly time = computed(() => formatTime12(this.order()?.deliveryTime ?? ''));

  readonly receiptMessage = computed(() => {
    const o = this.order();
    if (!o?.orderNumber) {
      return '';
    }
    return whatsappConfirmationReceiptMessage(o.orderNumber);
  });

  constructor() {
    afterNextRender(() => {
      if (this.order()) {
        launchConfetti();
      }
    });
  }

  ngOnInit(): void {
    const number = this.order()?.orderNumber;
    if (!number) {
      this.router.navigate(['/']);
      return;
    }
    rememberOrder(number);
    void this.settings
      .get()
      .then((s) => this.account.set({ nequi: s.nequi, bancolombia: s.bancolombiaAccount }))
      .catch(() => undefined);
  }

  digits(value: string): string {
    return value.replace(/\D/g, '');
  }

  track(): void {
    const number = this.order()?.orderNumber;
    if (number) {
      this.router.navigate(['/seguimiento', number]);
    }
  }

  newOrder(): void {
    this.orderState.reset();
    this.router.navigate(['/']);
  }
}
