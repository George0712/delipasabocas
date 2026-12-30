import {
  ChangeDetectionStrategy,
  Component,
  afterNextRender,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  Injector,
  OnInit,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { Router, RouterLink } from '@angular/router';

import {
  Campaign,
  campaignOrders,
  campaignSkinVars,
  campaignTheme,
  CampaignThemeMeta,
  daysUntilStart,
  splitHeadline,
} from '../../core/models/campaign.model';
import {
  isCombo,
  Product,
  PRODUCT_CATEGORIES,
  ProductCategoryMeta,
  shortDescription,
} from '../../core/models/product.model';
import { BusinessSettingsService } from '../../core/services/business-settings.service';
import { CartService } from '../../core/services/cart.service';
import { CatalogService } from '../../core/services/catalog.service';
import { OrderService } from '../../core/services/order.service';
import { OrderStateService } from '../../core/services/order-state.service';
import { CartNotice } from '../../shared/components/cart-notice/cart-notice';
import { ProductCard } from '../../shared/components/product-card/product-card';
import { WhatsappButton } from '../../shared/components/whatsapp-button/whatsapp-button';
import { OWN_PHOTOS, productPhotoUrl } from '../../shared/data/stock-photos';
import { AppImg } from '../../shared/components/app-img/app-img';
import { DialogFocus } from '../../shared/directives/dialog-focus';
import { CopPipe } from '../../shared/pipes/cop.pipe';
import { CampaignArt, CampaignParticles } from '../../shared/components/campaign-art/campaign-art';
import { CampaignGarland } from '../../shared/components/campaign-art/campaign-garland';
import { CampaignSeal } from '../../shared/components/campaign-art/campaign-seal';
import { CampaignBand } from './campaign-band';
import { CampaignHero } from './campaign-hero';
import { earliestDeliveryIso, firstOpenDeliveryIso, isDeliveryDatePast } from '../../shared/utils/delivery-dates';
import { formatCop, formatFriendlyDate, formatShortDate } from '../../shared/utils/format';
import { forgetPendingPayment, PendingPayment, pendingToRemind } from '../../shared/utils/pending-payments';
import { whatsappHomeMessage, whatsappTeaserMessage } from '../../shared/utils/whatsapp-messages';
import { environment } from '../../../environments/environment';

const SHEET_CLOSE_THRESHOLD = 110;
/** Parte de la portada que debe verse para que la banda siga retirada. */
const HERO_VISIBLE_RATIO = 0.2;

@Component({
  selector: 'app-home',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./home.css', './order-sheet.css', './home-bits.css'],
  imports: [
    DialogFocus,
    CopPipe,
    NgTemplateOutlet,
    RouterLink,
    CartNotice,
    ProductCard,
    WhatsappButton,
    AppImg,
    CampaignArt,
    CampaignParticles,
    CampaignSeal,
    CampaignGarland,
    CampaignBand,
    CampaignHero,
  ],
  host: { '(window:scroll)': 'onScroll()', '(document:keydown.escape)': 'closeSheet()' },
  template: `
    <div class="app-shell app-page" [class.app-has-band]="band() !== null">
      <!-- Barra superior -->
      <header class="app-topbar app-topbar-fixed" [class.app-topbar-scrolled]="scrolled()">
        <div class="app-container app-topbar-inner px-4">
          <a routerLink="/" class="app-brand" aria-label="DelisAna, inicio">
            <span class="app-brand-name font-brand">DelisAna</span>
            <span class="app-brand-place">
              <svg viewBox="0 0 24 24" class="h-3 w-3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-6.5-5.8-6.5-11a6.5 6.5 0 0 1 13 0c0 5.2-6.5 11-6.5 11Z" /><circle cx="12" cy="10" r="2.3" /></svg>
              <span class="whitespace-nowrap">Malambo<span class="max-[359px]:hidden"> y alrededores</span></span>
            </span>
          </a>
          <!-- En la barra y no flotando: abajo tapaba los «+» de los productos. -->
          <app-whatsapp-button class="ml-auto mr-2 shrink-0" variant="bar" [message]="whatsappMessage()" />
          <a routerLink="/seguimiento" class="app-topbar-action" aria-label="Rastrear un pedido con su número">
            <svg viewBox="0 0 24 24" class="h-[18px] w-[18px]" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="18" r="2.2" /><path d="M8.2 18H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h4" stroke-dasharray="2.2 2.6" /><path d="M18 9.5s-3-2.7-3-5a3 3 0 0 1 6 0c0 2.3-3 5-3 5Z" /><circle cx="18" cy="4.6" r=".9" fill="currentColor" stroke="none" /></svg>
            <span class="whitespace-nowrap">Rastrear<span class="max-[389px]:hidden"> pedido</span></span>
          </a>
        </div>

        <!--
          Banda de la campaña: la barra se despliega para mostrarla cuando la
          portada sale de la vista, y se recoge al volver a ella (la portada
          ya muestra el evento).
        -->
        @if (band(); as b) {
          <div class="app-cband-dock" [class.app-cband-on]="bandShown()" [inert]="!bandShown()">
            <div class="app-cband-fold">
              <div class="app-container px-4">
                <app-campaign-band [campaign]="b.campaign" [mode]="b.mode" (go)="scrollTo(b.target)" />
              </div>
            </div>
          </div>
        }
      </header>

      <main class="app-container app-under-bar px-4 pb-40">
        <app-cart-notice class="block" />
        @if (unpaid(); as pending) {
          <a routerLink="/confirmacion" [queryParams]="{ pedido: pending.orderNumber }" class="app-track-link !mb-3 !mt-2">
            <span class="app-track-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 3.5h11v17l-2.75-1.8L12 20.5l-2.75-1.8-2.75 1.8v-17ZM9.5 8.5h5M9.5 12h5" /></svg>
            </span>
            <span class="min-w-0 flex-1">
              <span class="app-text block text-[14px] font-semibold">{{ pending.receiptSent ? '¿Ya enviaste el comprobante?' : 'Tienes un pedido por pagar' }}</span>
              <span class="app-text-muted block text-[12.5px]">#{{ pending.orderNumber }} · {{ pending.total | cop }}</span>
            </span>
            <svg viewBox="0 0 24 24" class="app-text-muted h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 5 7 7-7 7" /></svg>
          </a>
        }

        <!-- Banners de campaña o hero fotográfico -->
        @if (sections()[0]; as live) {
          <app-campaign-hero
            #heroEl
            class="mt-1.5 block"
            [section]="live"
            (explore)="scrollTo('campana-' + live.campaign.id)"
          />
        } @else {
          <section #heroEl class="app-hero mt-1.5" aria-labelledby="hero-title">
            <app-img
              [imgClass]="heroLoaded() ? 'app-hero-img app-hero-img-loaded' : 'app-hero-img'"
              src="/images/hero-picada-600.webp"
              srcset="/images/hero-picada-600.webp 600w, /images/hero-picada-900.webp 900w, /images/hero-picada.webp 1200w"
              sizes="(min-width: 40rem) 40rem, 75vw"
              alt="Picada de empanadas, deditos de queso, bolitas de carne y ojitos de buey de DelisAna"
              tone="dark"
              [priority]="true"
              (loaded)="heroLoaded.set(true)"
            />
            <div class="app-hero-shade" aria-hidden="true"></div>
            <div class="app-hero-content">
              <p class="app-hero-kicker">Hecho en casa · Malambo</p>
              <h1 id="hero-title" class="app-hero-title">Pasabocas que se <em>roban</em> la fiesta</h1>
              <p class="app-hero-lead">
                Empanadas y deditos doraditos y bien rellenos. Tú eliges, nosotros lo llevamos.
              </p>
              <button type="button" class="app-hero-cta mt-6" (click)="scrollTo('fiestas')">
                Ver el menú
                <span class="app-cta-arrow" aria-hidden="true">
                  <svg viewBox="0 0 24 24" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M6 13l6 6 6-6" /></svg>
                </span>
              </button>
            </div>
          </section>
        }

        <!-- Lo que el cliente necesita saber antes de elegir -->
        <div class="app-marquee" role="region" aria-label="Cómo funcionan los pedidos">
          <ul class="sr-only">
            @for (promise of promises(); track promise) {
              <li>{{ promise }}</li>
            }
          </ul>
          <div class="app-marquee-track" aria-hidden="true">
            @for (copy of [0, 1]; track copy) {
              <span class="app-marquee-group">
                @for (promise of promises(); track promise) {
                  <span>{{ promise }}</span><i>✦</i>
                }
              </span>
            }
          </div>
        </div>

        <!-- Entradas a cada línea -->
        <nav class="app-doors" aria-label="Líneas de producto">
          <button type="button" class="app-door" (click)="scrollTo('fiestas')">
            <app-img [src]="partyPhoto" tone="dark" />
            <span class="app-door-shade" aria-hidden="true"></span>
            <span class="app-door-label">
              <span class="app-door-title">Fiestas</span>
              <span class="app-door-sub">{{ party.tagline }}</span>
            </span>
            <span class="app-door-arrow" aria-hidden="true">
              <svg viewBox="0 0 24 24" class="h-3.5 w-3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17 17 7M9 7h8v8" /></svg>
            </span>
          </button>
          <button type="button" class="app-door app-door-frost" (click)="scrollTo('desayunos')">
            <app-img [src]="breakfastPhoto" tone="dark" />
            <span class="app-door-shade" aria-hidden="true"></span>
            <span class="app-door-label">
              <span class="app-door-title">Desayunos</span>
              <span class="app-door-sub">{{ breakfast.tagline }}</span>
            </span>
            <span class="app-door-arrow" aria-hidden="true">
              <svg viewBox="0 0 24 24" class="h-3.5 w-3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17 17 7M9 7h8v8" /></svg>
            </span>
          </button>
        </nav>

        <!-- Secciones especiales de campaña -->
        @for (section of sections(); track section.campaign.id) {
          <section [id]="'campana-' + section.campaign.id" class="app-line scroll-mt-20">
            <header class="app-line-head">
              <span class="app-line-badge app-skin" [style]="skinOf(section.campaign)" aria-hidden="true">
                <app-campaign-art [ornament]="themeOf(section.campaign).ornament" [stroke]="1.2" />
              </span>
              <div class="min-w-0">
                <p class="app-eyebrow" [style.color]="themeOf(section.campaign).accent">{{ ordersLabel(section.campaign) }}</p>
                <h2 class="app-line-title">{{ section.campaign.name }}</h2>
              </div>
            </header>
            <div class="app-carousel app-stagger">
              @for (product of section.products; track product.id) {
                <app-product-card
                  layout="featured"
                  [product]="product"
                  [quantity]="cart.quantityOf(product.id)"
                  [max]="cart.maxPerProduct()"
                  [accent]="themeOf(section.campaign).accent"
                  [tileGradient]="themeOf(section.campaign).gradient"
                  [seal]="section.campaign.name"
                  [style]="skinOf(section.campaign)"
                  (add)="add(product)"
                  (remove)="cart.decrement(product)"
                />
              }
            </div>
          </section>
        }

        @if (!catalog.loaded()) {
          <div class="mt-8 space-y-3">
            @for (i of [1, 2, 3]; track i) {
              <div class="app-skeleton h-[7.5rem]"></div>
            }
          </div>
        } @else if (catalog.failed()) {
          <div id="fiestas" class="app-card mt-8 scroll-mt-20 px-5 py-8 text-center" role="status">
            <p class="app-section-title">No pudimos cargar el menú</p>
            <p class="app-text-muted mx-auto mt-1 max-w-[17rem] text-[13px]">Revisa tu conexión e inténtalo de nuevo. Si sigue igual, escríbenos y te tomamos el pedido.</p>
            <button type="button" class="app-btn-primary mx-auto mt-4 !w-auto !rounded-full px-6" (click)="retryMenu()">Reintentar</button>
            <app-whatsapp-button class="mt-3 block" label="Escribir por WhatsApp" variant="link" [message]="whatsappMessage()" />
          </div>
        } @else {
          <!-- Línea: fiestas -->
          <section id="fiestas" class="app-line scroll-mt-20" aria-labelledby="line-party">
            <header class="app-line-head">
              <span class="app-line-index">01</span>
              <div class="min-w-0">
                <p class="app-eyebrow">{{ party.tagline }}</p>
                <h2 id="line-party" class="app-line-title">Para tus <em>fiestas</em></h2>
                <p class="app-line-lead">{{ party.description }}</p>
              </div>
            </header>

            @if (partyCombos().length === 0 && partyTrays().length === 0) {
              <ng-container *ngTemplateOutlet="soon" />
            }

            @if (partyCombos().length > 0) {
              <h3 class="app-subsection">Combos</h3>
              <div class="app-carousel app-stagger mb-4">
                @for (product of partyCombos(); track product.id) {
                  <app-product-card
                    layout="featured"
                    [product]="product"
                    [quantity]="cart.quantityOf(product.id)"
                    [max]="cart.maxPerProduct()"
                    (add)="add(product)"
                    (remove)="cart.decrement(product)"
                  />
                }
              </div>
            }

            @if (partyTrays().length > 0) {
              <h3 class="app-subsection">Bandejas</h3>
              <div class="app-stagger space-y-3">
                @for (product of partyTrays(); track product.id) {
                  <app-product-card
                    [product]="product"
                    [quantity]="cart.quantityOf(product.id)"
                    [max]="cart.maxPerProduct()"
                    (add)="add(product)"
                    (remove)="cart.decrement(product)"
                  />
                }
              </div>
            }
          </section>

          <!-- Línea: desayunos -->
          <section id="desayunos" class="app-line scroll-mt-20" aria-labelledby="line-breakfast">
            <header class="app-line-head">
              <span class="app-line-index">02</span>
              <div class="min-w-0">
                <p class="app-eyebrow">{{ breakfast.tagline }}</p>
                <h2 id="line-breakfast" class="app-line-title">Para tus <em>desayunos</em></h2>
                <p class="app-line-lead">{{ breakfast.description }}</p>
              </div>
            </header>

            @if (breakfastProducts().length === 0) {
              <ng-container *ngTemplateOutlet="soon" />
            } @else {
              <div class="app-stagger space-y-3">
                @for (product of breakfastProducts(); track product.id) {
                  <app-product-card
                    [product]="product"
                    [quantity]="cart.quantityOf(product.id)"
                    [max]="cart.maxPerProduct()"
                    (add)="add(product)"
                    (remove)="cart.decrement(product)"
                  />
                }
              </div>

              <aside class="app-tip">
                <svg viewBox="0 0 24 24" class="mt-0.5 h-[18px] w-[18px] shrink-0 text-[var(--app-accent)]" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.5c3.3 2.6 5.5 5.6 5.5 9a5.5 5.5 0 0 1-11 0c0-1.8.7-3.4 1.8-4.7.4 1.3 1.3 2.2 2.3 2.6-.3-2.6.3-4.8 1.4-6.9Z" /></svg>
                <p>
                  <span class="app-text font-semibold">Del congelador a la sartén.</span>
                  Fríelas sin descongelar en aceite caliente, de 4 a 6 minutos. Quedan como recién hechas.
                </p>
              </aside>
            }
          </section>
        }

        <!-- El aviso de la próxima campaña va siempre después del catálogo, haya
             o no una vigente: primero lo que se puede pedir hoy. -->
        @if (upcoming(); as next) {
          <ng-container *ngTemplateOutlet="teaser; context: { $implicit: next }" />
        }

        <!-- Aviso «Próximamente»: combos visibles, todavía sin vender -->
        <ng-template #teaser let-next>
          <section
            class="app-teaser scroll-mt-20"
            [id]="'proximamente-' + next.campaign.id"
            [attr.aria-labelledby]="'teaser-title-' + next.campaign.id"
          >
            <article class="app-teaser-card app-skin app-skin-frame app-grain" [style]="skinOf(next.campaign)">
              <app-campaign-particles [kind]="themeOf(next.campaign).particles" [count]="12" />
              <div class="app-teaser-top">
                <div>
                  <p class="app-teaser-tag"><i aria-hidden="true"></i>Próximamente</p>
                  <p class="app-teaser-kicker">{{ next.campaign.name }}</p>
                </div>
                <app-campaign-art class="app-teaser-art" [ornament]="themeOf(next.campaign).ornament" [stroke]="1.4" [lively]="true" />
              </div>
              <h2 [id]="'teaser-title-' + next.campaign.id" class="app-teaser-title">
                {{ headlineOf(next.campaign)[0] }} <em>{{ headlineOf(next.campaign)[1] }}</em>
              </h2>
              @if (next.campaign.message) {
                <p class="app-teaser-msg">{{ next.campaign.message }}</p>
              }
              <div class="app-teaser-when">
                <app-campaign-seal class="app-teaser-seal" aria-hidden="true" [text]="'Muy pronto ✦ ' + next.campaign.name">
                  <b>{{ daysToStart(next.campaign) }}</b>
                  <small>{{ daysToStart(next.campaign) === 1 ? 'día' : 'días' }}</small>
                </app-campaign-seal>
                <p>
                  <span class="block font-semibold text-[#fff8ec]">{{ startsLabel(next.campaign) }}</span>
                  <span class="block">Desde ese día puedes pedir sus combos.</span>
                </p>
              </div>
            </article>

            <div class="app-carousel app-stagger mt-4">
              @for (product of next.products; track product.id) {
                <app-product-card
                  layout="featured"
                  [product]="product"
                  [accent]="themeOf(next.campaign).accent"
                  [tileGradient]="themeOf(next.campaign).gradient"
                  [seal]="next.campaign.name"
                  [style]="skinOf(next.campaign)"
                  [availableFrom]="'Desde el ' + shortDate(next.campaign.startsOn)"
                />
              }
            </div>

            <div class="app-teaser-notify">
              <p class="app-text-muted text-[13px] leading-snug">
                <span class="app-text block font-semibold">¿Te avisamos el primer día?</span>
                Escríbenos y te contamos apenas se puedan pedir.
              </p>
              <app-whatsapp-button
                class="shrink-0"
                label="Avísame"
                variant="soft"
                [message]="teaserMessage(next.campaign)"
              />
            </div>
          </section>
        </ng-template>

        <ng-template #soon>
          <div class="app-card px-5 py-8 text-center">
            <p class="app-section-title">Muy pronto</p>
            <p class="app-text-muted mx-auto mt-1 max-w-[16rem] text-[13px]">Estamos preparando esta línea. Escríbenos y te contamos qué hay disponible.</p>
            <app-whatsapp-button class="mt-4 inline-block" label="Preguntar por WhatsApp" variant="soft" [message]="whatsappMessage()" />
          </div>
        </ng-template>

        <a routerLink="/seguimiento" class="app-track-link">
          <span class="app-track-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 16.5V7.8A1.8 1.8 0 0 1 4.8 6h8.4A1.8 1.8 0 0 1 15 7.8v8.7M15 10h3.2l2.8 3.4v3.1h-6" /><circle cx="7.5" cy="17.5" r="1.9" /><circle cx="17.5" cy="17.5" r="1.9" /></svg>
          </span>
          <span class="min-w-0 flex-1">
            <span class="app-text block text-[14px] font-semibold">¿Ya hiciste un pedido?</span>
            <span class="app-text-muted block text-[12.5px]">Síguelo en tiempo real con tu número</span>
          </span>
          <svg viewBox="0 0 24 24" class="app-text-muted h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 5 7 7-7 7" /></svg>
        </a>

        <a [href]="instagramUrl" target="_blank" rel="noopener" class="app-track-link app-follow-link">
          <span class="app-track-icon app-follow-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="3.5" width="17" height="17" rx="5" /><circle cx="12" cy="12" r="4" /><circle cx="17.3" cy="6.7" r="0.9" fill="currentColor" stroke="none" /></svg>
          </span>
          <span class="min-w-0 flex-1">
            <span class="app-text block text-[14px] font-semibold">Síguenos en Instagram</span>
            <span class="app-text-muted block text-[12.5px]">Combos de temporada, novedades y promos</span>
          </span>
          <svg viewBox="0 0 24 24" class="app-text-muted h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17 17 7M9 7h8v8" /></svg>
        </a>
      </main>

      <!-- Región siempre presente: así el lector de pantalla anuncia el cambio -->
      <p class="sr-only" aria-live="polite">{{ clearedSelection() && !hasItems() ? 'Vaciaste tu pedido' : '' }}</p>
      @if (clearedSelection() && !hasItems()) {
        <div class="app-undo">
          <span aria-hidden="true">Vaciaste tu pedido</span>
          <button #undoBtn type="button" aria-label="Deshacer: recuperar tu pedido" (click)="undoClear()">Deshacer</button>
        </div>
      }

      <!-- Barra de carrito: abre el resumen del pedido -->
      <footer class="app-cart-bar" [class.app-cart-bar-visible]="hasItems()" [attr.aria-hidden]="!hasItems()">
        <div class="app-container">
          <button type="button" class="app-cart-pill app-grain" (click)="openSheet()" [attr.tabindex]="hasItems() ? 0 : -1">
            <!-- El número de productos se entiende de un vistazo; la bolsa pequeña parecía una papelera -->
            <span class="app-cart-icon app-cart-count" aria-hidden="true">
              @for (n of [cart.itemCount()]; track n) {
                <span class="app-tick">{{ n }}</span>
              }
            </span>
            <span class="min-w-0 flex-1 text-left leading-tight">
              <span class="block text-[14.5px] font-semibold">Ver tu pedido</span>
              <span class="block truncate text-[12px] text-[#fbeee2]/60">{{ cartSummary() }}</span>
            </span>
            <span class="app-cart-total">
              @for (t of [cart.total()]; track t) {
                <span class="app-tick">{{ t | cop }}</span>
              }
            </span>
            <span class="app-cart-arrow" aria-hidden="true">
              <svg viewBox="0 0 24 24" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 5 7 7-7 7" /></svg>
            </span>
          </button>
        </div>
      </footer>

      <!-- Hoja inferior: resumen editable del pedido -->
      <div class="app-sheet-overlay" [class.app-sheet-overlay-open]="sheetOpen()" (click)="closeSheet()" aria-hidden="true"></div>
      <section
        class="app-sheet"
        [appDialogFocus]="sheetOpen()"
        [class.app-sheet-open]="sheetOpen()"
        [class.app-sheet-dragging]="dragOffset() > 0"
        [style.transform]="dragOffset() > 0 ? 'translateY(' + dragOffset() + 'px)' : null"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sheet-title"
        [attr.aria-hidden]="!sheetOpen()"
      >
        <app-campaign-garland class="app-sheet-garland" />
        <div
          class="app-sheet-grab"
          (pointerdown)="onDragStart($event)"
          (pointermove)="onDragMove($event)"
          (pointerup)="onDragEnd()"
          (pointercancel)="onDragEnd()"
        >
          <div class="app-sheet-handle"></div>
          <div class="app-sheet-head">
            <div>
              <h2 id="sheet-title" class="app-section-title">Tu pedido</h2>
              <p class="app-sheet-sub">{{ sheetSummary() }}</p>
            </div>
            <button type="button" class="app-sheet-clear" (click)="clear()">
              <svg viewBox="0 0 24 24" class="h-3.5 w-3.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 7h15M9.5 7V5h5v2M6.5 7l.9 12a1.5 1.5 0 0 0 1.5 1.4h6.2a1.5 1.5 0 0 0 1.5-1.4l.9-12" /></svg>
              Vaciar
            </button>
          </div>
        </div>

        <div class="app-sheet-body">
          <app-cart-notice class="block" />
          <ul>
            @for (line of cart.lines(); track line.product.id) {
              <li class="app-line-item">
                <app-img imgClass="app-line-thumb" [src]="thumb(line.product)" [alt]="line.product.name" />
                <div class="app-line-info">
                  <p class="app-line-name">{{ line.product.name }}</p>
                  <!-- El precio por unidad solo aporta cuando hay más de una: con una, repite el total -->
                  <p class="app-line-meta">
                    {{ detailOf(line.product) }}@if (line.quantity > 1) { · {{ line.product.price | cop }} c/u }
                  </p>
                  <div class="app-qty" role="group" [attr.aria-label]="'Cantidad de ' + line.product.name">
                    <button type="button" (click)="cart.decrement(line.product)" [attr.aria-label]="line.quantity === 1 ? 'Quitar ' + line.product.name : 'Quitar un ' + line.product.name">
                      @if (line.quantity === 1) {
                        <svg viewBox="0 0 24 24" class="h-3.5 w-3.5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 7h15M9.5 7V5h5v2M6.5 7l.9 12a1.5 1.5 0 0 0 1.5 1.4h6.2a1.5 1.5 0 0 0 1.5-1.4l.9-12" /></svg>
                      } @else {
                        <svg viewBox="0 0 24 24" class="h-3.5 w-3.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 12h12" /></svg>
                      }
                    </button>
                    <span class="app-qty-value">{{ line.quantity }}</span>
                    <button type="button" class="app-qty-add" (click)="add(line.product)" [disabled]="line.quantity >= cart.maxPerProduct()" [attr.aria-label]="'Agregar otro ' + line.product.name">
                      <svg viewBox="0 0 24 24" class="h-3.5 w-3.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 6v12M6 12h12" /></svg>
                    </button>
                  </div>
                </div>
                <p class="app-line-total">{{ line.subtotal | cop }}</p>
              </li>
            }
          </ul>

          <!-- Preparación: se decide aquí, dentro del pedido -->
          @if (cart.partyUnits() > 0) {
            <section class="app-prep" aria-labelledby="prep-title">
              <p class="app-prep-title" id="prep-title">¿Cómo quieres tus {{ cart.partyUnits() }} pasabocas de fiesta?</p>
              <div class="app-prep-options" role="radiogroup" aria-labelledby="prep-title" (keydown)="onPrepKey($event)">
                <button type="button" role="radio" class="app-prep-option" [attr.aria-checked]="!cart.fried()" [tabIndex]="cart.fried() ? -1 : 0" (click)="cart.setFried(false)">
                  <span class="app-prep-dot" aria-hidden="true"></span>
                  <b>Congelados</b>
                  <small>Para freír en casa</small>
                  <em>Incluido</em>
                </button>
                <button type="button" role="radio" class="app-prep-option" [attr.aria-checked]="cart.fried()" [tabIndex]="cart.fried() ? 0 : -1" (click)="cart.setFried(true)">
                  <span class="app-prep-dot" aria-hidden="true"></span>
                  <b>Fritos</b>
                  <small>Listos para servir</small>
                  <em>+{{ cart.potentialFryCost() | cop }}</em>
                </button>
              </div>
            </section>
          }

          <dl class="app-totals">
            <div><dt>Productos</dt><dd>{{ cart.productsSubtotal() | cop }}</dd></div>
            @if (cart.fryCost() > 0) {
              <div><dt>Fritos</dt><dd>{{ cart.fryCost() | cop }}</dd></div>
            }
            <div>
              <dt>Domicilio en el centro de Malambo</dt>
              <dd [class.app-totals-free]="localShippingShort() === 'gratis'">{{ localShippingShort() === 'gratis' ? 'Gratis' : localShippingShort() }}</dd>
            </div>
          </dl>
          <p class="app-sheet-note">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5M12 8h.01" /></svg>
            <span>Entregamos desde {{ firstDay() }}. Fuera del centro de Malambo el domicilio se calcula según tu dirección.</span>
          </p>
        </div>

        <div class="app-sheet-footer">
          <button type="button" class="app-btn-primary w-full !justify-between" (click)="continue()">
            <span>Continuar con la entrega</span>
            <span class="tabular-nums">{{ cart.total() | cop }}</span>
          </button>
        </div>
      </section>
    </div>
  `,
})
export class Home implements OnInit {
  protected readonly instagramUrl = environment.instagramUrl;
  private readonly router = inject(Router);
  private readonly orderState = inject(OrderStateService);
  protected readonly catalog = inject(CatalogService);
  protected readonly cart = inject(CartService);

  private readonly orderService = inject(OrderService);
  /** Pedido de este celular que falta por pagar. */
  readonly unpaid = signal<PendingPayment | null>(null);

  readonly party = this.categoryMeta('party');
  readonly breakfast = this.categoryMeta('breakfast');
  readonly sections = this.catalog.campaignSections;
  readonly upcoming = this.catalog.upcoming;

  /** La banda sigue a la campaña vigente; si no hay, a la que se anuncia. */
  readonly band = computed<{ campaign: Campaign; mode: 'live' | 'soon'; target: string } | null>(() => {
    const live = this.sections()[0];
    if (live) {
      return { campaign: live.campaign, mode: 'live', target: 'campana-' + live.campaign.id };
    }
    const next = this.upcoming();
    return next ? { campaign: next.campaign, mode: 'soon', target: 'proximamente-' + next.campaign.id } : null;
  });

  /** La portada (de campaña o la foto de siempre) que tapa la banda mientras se ve. */
  private readonly heroEl = viewChild('heroEl', { read: ElementRef });
  private readonly heroInView = signal(true);
  readonly bandShown = computed(() => this.band() !== null && !this.heroInView());

  readonly partyPhoto = OWN_PHOTOS.picadaFrita;
  readonly breakfastPhoto = OWN_PHOTOS.deditosCrudos.small;

  readonly scrolled = signal(false);
  readonly heroLoaded = signal(false);
  readonly sheetOpen = signal(false);
  readonly dragOffset = signal(0);
  private dragStartY: number | null = null;

  readonly hasItems = computed(() => this.cart.itemCount() > 0);

  private readonly partyProducts = computed(() => this.catalog.ofCategory('party'));
  readonly partyCombos = computed(() => this.partyProducts().filter((p) => isCombo(p)));
  readonly partyTrays = computed(() => this.partyProducts().filter((p) => !isCombo(p)));
  readonly breakfastProducts = computed(() => this.catalog.ofCategory('breakfast'));

  private readonly settings = inject(BusinessSettingsService);
  readonly shipping = this.settings.shippingConfig;
  /** "gratis" o "$ 3.500": el domicilio dentro de Malambo. */
  readonly localShippingShort = computed(() => {
    const cost = Math.max(0, this.shipping().localCost);
    return cost > 0 ? formatCop(cost) : 'gratis';
  });

  /** «mañana», o «el 2 ene» si mañana no se entrega. */
  readonly firstDay = computed(() => {
    const day = firstOpenDeliveryIso(this.settings.closedDates(), new Date(), this.settings.rules().leadDays);
    return day === earliestDeliveryIso() ? 'mañana' : `el ${formatShortDate(day)}`;
  });

  /** Lo que el cliente necesita saber antes de elegir, en la banda deslizante. */
  readonly promises = computed(() => [
    `Domicilio ${this.localShippingShort()} en el centro de Malambo`,
    `Pide hoy, recibe ${this.firstDay()}`,
    'Congelados o fritos, listos para servir',
    'Paga por Nequi o Bancolombia',
  ]);

  /** Lo que se vació, para poder deshacerlo unos segundos. */
  readonly clearedSelection = signal<{ cart: Record<string, number>; fried: boolean } | null>(null);
  private undoTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly undoBtn = viewChild<ElementRef<HTMLButtonElement>>('undoBtn');
  private readonly injector = inject(Injector);

  /** "3 productos · 62 pasabocas" bajo el título de la hoja. */
  readonly sheetSummary = computed(() => {
    const count = this.cart.itemCount();
    const units = this.cart.partyUnits() + this.cart.breakfastUnits();
    const items = `${count} ${count === 1 ? 'producto' : 'productos'}`;
    return units > 0 ? `${items} · ${units} pasabocas` : items;
  });

  readonly cartSummary = computed(() => {
    const count = this.cart.itemCount();
    const units = this.cart.partyUnits() + this.cart.breakfastUnits();
    // El número de productos ya va en el círculo: aquí, cuántos pasabocas son.
    return units > 0 ? `${units} pasabocas` : `${count} ${count === 1 ? 'producto' : 'productos'}`;
  });

  readonly whatsappMessage = computed(() =>
    whatsappHomeMessage(this.cart.itemCount(), this.cart.total()),
  );

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      if (this.undoTimer) {
        clearTimeout(this.undoTimer);
      }
    });

    // Llegó el menú o los ajustes: lo guardado en el carrito pudo dejar de venderse o pasar el máximo.
    effect(() => {
      this.catalog.products();
      this.settings.rules();
      if (!this.orderState.sending) {
        untracked(() => {
          this.cart.dropUnavailable();
          this.cart.trimToMax();
        });
      }
    });

    // Si el carrito queda vacío con la hoja abierta, se cierra sola.
    effect(() => {
      if (!this.hasItems() && this.sheetOpen()) {
        this.closeSheet();
      }
    });

    // La banda aparece cuando a la portada le queda menos de una quinta parte
    // a la vista bajo la barra, y se retira al volver a ella.
    effect((onCleanup) => {
      const hero = this.heroEl()?.nativeElement as Element | undefined;
      if (!hero) {
        return;
      }
      if (typeof IntersectionObserver === 'undefined') {
        this.heroInView.set(false);
        return;
      }
      const observer = new IntersectionObserver(
        ([entry]) => this.heroInView.set(entry.intersectionRatio >= HERO_VISIBLE_RATIO),
        { rootMargin: '-64px 0px 0px 0px', threshold: [0, HERO_VISIBLE_RATIO, 0.5, 1] },
      );
      observer.observe(hero);
      onCleanup(() => observer.disconnect());
    });
  }

  ngOnInit(): void {
    void this.catalog.load();
    void this.checkUnpaid();
  }

  /** Se consulta antes de mostrarlo: pudo pagarse o cancelarse mientras tanto. */
  private async checkUnpaid(): Promise<void> {
    const pending = pendingToRemind();
    if (!pending) {
      return;
    }
    try {
      const order = await this.orderService.getStatusByNumber(pending.orderNumber);
      if (order?.status === 'pending_payment') {
        // La fecha pudo cambiarla el negocio: si ya pasó, no se le pide pagar.
        this.unpaid.set(isDeliveryDatePast(order.deliveryDate) ? null : pending);
      } else {
        forgetPendingPayment(pending.orderNumber);
      }
    } catch {
      /* Sin conexión: no se muestra. */
    }
  }

  retryMenu(): void {
    void this.catalog.load();
  }

  onScroll(): void {
    const scrolled = window.scrollY > 8;
    if (scrolled !== this.scrolled()) {
      this.scrolled.set(scrolled);
    }
  }

  add(product: Product): void {
    this.cart.increment(product);
    // Pequeña respuesta háptica en Android (se ignora donde no existe).
    navigator.vibrate?.(8);
  }

  thumb(product: Product): string {
    return productPhotoUrl(product, 120, 120);
  }

  /** Lo que trae; sin descripción, si es de desayuno o de fiesta. */
  detailOf(product: Product): string {
    return shortDescription(product) || (product.category === 'breakfast' ? 'Desayuno' : 'Fiesta');
  }

  private categoryMeta(id: ProductCategoryMeta['id']): ProductCategoryMeta {
    return PRODUCT_CATEGORIES.find((c) => c.id === id) ?? PRODUCT_CATEGORIES[0];
  }

  themeOf(campaign: Campaign): CampaignThemeMeta {
    return campaignTheme(campaign.theme);
  }

  skinOf(campaign: Campaign): Record<string, string> {
    return campaignSkinVars(this.themeOf(campaign));
  }

  headlineOf(campaign: Campaign): [string, string] {
    return splitHeadline(campaign.headline);
  }

  ordersLabel(campaign: Campaign): string {
    return campaignOrders(campaign, this.settings.closedDates(), new Date(), this.settings.rules().leadDays).label;
  }

  daysToStart(campaign: Campaign): number {
    return Math.max(1, daysUntilStart(campaign));
  }

  /** "Empieza el martes 9 de diciembre" · "Empieza mañana, martes 9 dic". */
  startsLabel(campaign: Campaign): string {
    const friendly = formatFriendlyDate(campaign.startsOn);
    const lower = friendly.charAt(0).toLowerCase() + friendly.slice(1);
    return friendly.startsWith('Mañana') ? `Empieza ${lower}` : `Empieza el ${lower}`;
  }

  shortDate(iso: string): string {
    return formatShortDate(iso);
  }

  teaserMessage(campaign: Campaign): string {
    return whatsappTeaserMessage(campaign.name, `desde el ${formatShortDate(campaign.startsOn)}`);
  }

  scrollTo(id: string): void {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  openSheet(): void {
    if (this.hasItems()) {
      this.sheetOpen.set(true);
    }
  }

  closeSheet(): void {
    this.sheetOpen.set(false);
    this.dragOffset.set(0);
  }

  clear(): void {
    this.clearedSelection.set({ cart: this.orderState.cart(), fried: this.orderState.fried() });
    this.orderState.clearSelection();
    this.closeSheet();
    if (this.undoTimer) {
      clearTimeout(this.undoTimer);
    }
    this.undoTimer = setTimeout(() => this.clearedSelection.set(null), 6000);
    // La hoja se cerró con el foco dentro: pasa a «Deshacer» para quien usa teclado o lector.
    afterNextRender(() => this.undoBtn()?.nativeElement.focus(), { injector: this.injector });
  }

  undoClear(): void {
    const cleared = this.clearedSelection();
    if (!cleared) {
      return;
    }
    for (const [productId, quantity] of Object.entries(cleared.cart)) {
      this.orderState.setQuantity(productId, quantity);
    }
    this.orderState.setFried(cleared.fried);
    this.clearedSelection.set(null);
    if (this.undoTimer) {
      clearTimeout(this.undoTimer);
      this.undoTimer = null;
    }
  }

  /** Flechas entre «Congelados» y «Fritos», como en un grupo de opciones nativo. */
  onPrepKey(event: KeyboardEvent): void {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
      return;
    }
    event.preventDefault();
    const fried = !this.cart.fried();
    this.cart.setFried(fried);
    const options = (event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[role=radio]');
    options[fried ? 1 : 0]?.focus();
  }

  onDragStart(event: PointerEvent): void {
    if ((event.target as HTMLElement).closest('button')) {
      return;
    }
    this.dragStartY = event.clientY;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  onDragMove(event: PointerEvent): void {
    if (this.dragStartY !== null) {
      this.dragOffset.set(Math.max(0, event.clientY - this.dragStartY));
    }
  }

  onDragEnd(): void {
    if (this.dragStartY === null) {
      return;
    }
    this.dragStartY = null;
    if (this.dragOffset() > SHEET_CLOSE_THRESHOLD) {
      this.closeSheet();
    } else {
      this.dragOffset.set(0);
    }
  }

  continue(): void {
    if (this.cart.commit()) {
      this.sheetOpen.set(false);
      this.router.navigate(['/entrega']);
    }
  }
}
