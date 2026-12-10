import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  OnInit,
} from '@angular/core';
import { Router } from '@angular/router';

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
import { environment } from '../../../environments/environment';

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
              <dd class="app-done-sub">Hacia {{ at() }}</dd>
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
                <app-copy-field label="Cuenta de ahorros Bancolombia" [value]="digits(account())" [display]="account()" />
              } @else {
                <app-copy-field label="Número Nequi" [value]="digits(account())" />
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
            <p class="app-done-note">{{ when() }}, hacia {{ at() }}</p>
            <p class="app-done-note">Puedes seguirlo en tiempo real.</p>
          </li>
        </ol>

        <div class="mt-8 space-y-3">
          <button type="button" (click)="track()" class="app-btn-primary w-full">Rastrear mi pedido</button>
          <button type="button" (click)="newOrder()" class="app-btn-ghost w-full">Hacer otro pedido</button>
        </div>

        <a [href]="instagramUrl" target="_blank" rel="noopener" class="app-done-follow">
          <svg viewBox="0 0 24 24" class="h-[18px] w-[18px]" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="5" /><circle cx="12" cy="12" r="4" /><circle cx="17.3" cy="6.7" r="0.9" fill="currentColor" stroke="none" /></svg>
          <span>Síguenos en Instagram para ver combos y novedades</span>
        </a>
      </div>
    </main>
  `,
})
export class Confirmation implements OnInit {
  protected readonly instagramUrl = environment.instagramUrl;
  protected readonly skin = inject(CampaignSkinService);
  private readonly router = inject(Router);
  private readonly orderState = inject(OrderStateService);

  readonly order = this.orderState.confirmedOrder;
  /** La misma cuenta que el cliente vio al pagar. */
  readonly account = computed(() => this.order()?.paymentAccount ?? '');

  readonly firstName = computed(() => this.order()?.customerName?.trim().split(/\s+/)[0] ?? '');
  readonly method = computed(() => (this.order()?.paymentMethod === 'bancolombia' ? 'Bancolombia' : 'Nequi'));
  /** «Mañana, viernes 11 dic» sin dejar «dic» sola en otra línea. */
  readonly when = computed(() => {
    const text = formatFriendlyDate(this.order()?.deliveryDate);
    const cut = text.indexOf(', ');
    const glue = (s: string) => s.replaceAll(' ', '\u00a0');
    return cut < 0 ? text.replace(/\d.*$/, glue) : text.slice(0, cut + 2) + glue(text.slice(cut + 2));
  });
  readonly time = computed(() => formatTime12(this.order()?.deliveryTime ?? ''));
  /** «las 10:00 a. m.», pero «la 1:00 p. m.». */
  readonly at = computed(() => (this.time().startsWith('1:') ? 'la ' : 'las ') + this.time());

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
