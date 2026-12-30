import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  Injector,
  signal,
  untracked,
  viewChild,
  WritableSignal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';

import { Order, OrderStatus, ORDER_STATUS_LABELS } from '../../../core/models/order.model';
import { AdminOrdersStore } from '../../../core/services/admin-orders.store';
import { BusinessSettingsService } from '../../../core/services/business-settings.service';
import { DeliveryChange, ItemsChange, MissingMigrationError, OrderChangedError, OrderRejectedError } from '../../../core/services/order.service';
import { StatusSlider } from '../../../shared/components/status-slider/status-slider';
import { CopPipe } from '../../../shared/pipes/cop.pipe';
import { formatCop, formatFriendlyDate, formatShortDate } from '../../../shared/utils/format';
import { AdmBar } from '../shared/adm-bar';
import { AdmIcon } from '../shared/adm-icon';
import { AdmRefresh, AdmSpinner } from '../shared/adm-refresh';
import { AdmSheet } from '../shared/adm-sheet';
import {
  customerMessage,
  dayGroupLabel,
  deliveryChangeMessage,
  endSentence,
  isDueOn,
  itemsChangeMessage,
  itemsLine,
  nationalPhone,
  OrderView,
  rescheduleMessage,
  shortDay,
  STATUS_TONES,
  todayIso,
  toOrderView,
  whatsappLink,
} from '../shared/order-view';
import { KitchenMoveSheet } from './kitchen-move-sheet';
import { NewOrderSheet } from './new-order-sheet';
import { OrderCustomer } from './order-customer';
import { OrderDeliverySheet } from './order-delivery-sheet';
import { OrderItemsSheet } from './order-items-sheet';
import { groupByStage, historyOf, matchingOrders, OrderGroup, searchText, TabDef, TabKey, TABS } from './order-stages';

const HISTORY_PAGE = 24;

interface Toast {
  id: number;
  title: string;
  text: string;
  whatsappHref: string | null;
  error?: boolean;
  /** Botón «Deshacer». */
  undo?: () => void;
}

/** Qué decir cuando un pago no quedó confirmado desde aquí, o no se sabe. */
function unconfirmedPayment(outcome: 'changed' | 'failed' | 'unknown', number: string): Pick<Toast, 'title' | 'text'> {
  switch (outcome) {
    case 'changed':
      return { title: `El pedido #${number} ya había cambiado`, text: 'Ya cargamos su estado actual.' };
    case 'failed':
      return { title: 'El pago no quedó confirmado', text: 'Revisa la conexión e inténtalo de nuevo.' };
    case 'unknown':
      return {
        title: 'No sabemos si el pago quedó confirmado',
        text: 'Se perdió la conexión. Cuando vuelva, si sigue aquí, desliza otra vez: no se confirma dos veces.',
      };
  }
}

/**
 * Pedidos por etapa del flujo: verificar pago → preparar → cocina →
 * en camino → entregado. La tarjeta trae lo esencial y el siguiente paso,
 * que se confirma deslizando; al tocarla se abre el pedido completo.
 * Después de cada paso se puede avisar al cliente.
 */
@Component({
  selector: 'app-orders',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CopPipe, StatusSlider, AdmBar, AdmIcon, AdmSheet, AdmSpinner, KitchenMoveSheet, NewOrderSheet, OrderCustomer, OrderDeliverySheet, OrderItemsSheet],
  template: `
    <adm-bar heading="Pedidos">
      <button type="button" class="adm-round" aria-label="Nuevo pedido" (click)="dismissToast(); creating.set(true)"><adm-icon name="plus" /></button>
    </adm-bar>

    <label class="adm-search adm-wide">
      <adm-icon name="search" />
      <input
        id="buscar-pedidos"
        type="search"
        enterkeyhint="search"
        autocomplete="off"
        placeholder="Nombre, número o valor"
        [value]="query()"
        (input)="setQuery($any($event.target).value)"
        aria-label="Buscar pedidos"
      />
    </label>

    <!-- La búsqueda mira todas las pestañas: mientras se busca no hay una elegida. -->
    @if (day(); as iso) {
      <div class="adm-filters">
        <button type="button" class="adm-filter adm-filter-on !h-11" [attr.aria-label]="'Quitar ' + dayLabel(iso)" (click)="showAll()">
          {{ dayLabel(iso) }} <adm-icon name="close" class="!h-4 !w-4" />
        </button>
      </div>
    } @else if (!searching()) {
      <div class="adm-filters" role="tablist" aria-label="Etapas del pedido">
        @for (tab of tabs; track tab.key) {
          <button
            type="button"
            role="tab"
            class="adm-filter"
            [class.adm-filter-on]="activeTab() === tab.key"
            [class.adm-filter-alert]="tab.alert && tabCount(tab) > 0"
            [attr.aria-selected]="activeTab() === tab.key"
            (click)="setTab(tab.key)"
          >
            {{ tab.label }}
            @if (tab.key !== 'historial' && store.loaded()) {
              <span class="adm-filter-count">{{ tabCount(tab) }}</span>
            }
          </button>
        }
      </div>
    }

    @if (!store.loaded() && store.loading()) {
      <div class="adm-loading"><adm-spinner /></div>
    } @else if (store.failed() && !store.loaded()) {
      <div class="adm-empty">
        <adm-icon name="alert" />
        <p class="adm-empty-title">No se pudieron cargar los pedidos</p>
        <p class="adm-empty-text">Revisa la conexión a internet e inténtalo de nuevo.</p>
        <button type="button" class="adm-btn" (click)="store.load()">Reintentar</button>
      </div>
    } @else if (groups().length === 0) {
      <div class="adm-empty">
        <adm-icon [name]="searching() ? 'search' : 'check'" />
        <p class="adm-empty-title">{{ emptyTitle() }}</p>
        <p class="adm-empty-text">{{ emptyText() }}</p>
        @if (searching()) {
          <button type="button" class="adm-btn" (click)="setQuery('')">Limpiar búsqueda</button>
        } @else if (day()) {
          <button type="button" class="adm-btn" (click)="showAll()">Ver todos los pedidos</button>
        }
      </div>
    } @else {
      @for (group of groups(); track group.key) {
        <section [class]="group.label ? 'adm-section' : 'mt-5'">
          @if (group.label) {
            <div class="adm-section-head">
              <h2 class="adm-section-title" [class.adm-cell-danger]="group.late">{{ group.label }}</h2>
              <span class="adm-section-count">{{ group.total ?? group.views.length }}</span>
            </div>
          }
          @if (group.day; as iso) {
            <div class="adm-group mb-3">
              <button type="button" class="adm-cell adm-cell-icon" (click)="moving.set(iso)">
                <span class="adm-glyph adm-tone-accent"><adm-icon name="flame" /></span>
                <span class="adm-cell-main font-semibold">Pasar los {{ group.views.length }} a cocina</span>
                <adm-icon name="chevron" class="adm-chevron" />
              </button>
            </div>
          }
          <div class="adm-orders adm-rise">
            @for (view of group.views; track view.order.id) {
              <article class="adm-group adm-oc" [attr.id]="'pedido-' + view.number">
                <button type="button" class="adm-oc-open adm-press" [attr.aria-label]="'Ver el pedido de ' + view.order.customerName" (click)="openId.set(view.order.id ?? null)">
                  <span class="adm-oc-row">
                    <span class="adm-oc-name" [class.adm-ellipsis]="!verifying()">{{ view.order.customerName }}</span>
                    @if (verifying()) {
                      <span class="adm-oc-amount">{{ view.order.total | cop }}</span>
                    } @else if (view.active || searching()) {
                      <span class="adm-oc-time" [class.adm-when-late]="view.urgency === 'late'">{{ timeLine(view) }}</span>
                    }
                    <adm-icon name="chevron" class="adm-chevron" />
                  </span>
                  @if (verifying()) {
                    <!-- Lo que se compara con el comprobante; el resto está al abrir el pedido. -->
                    <span class="adm-oc-line first-letter:uppercase">{{ view.paymentLabel }} · #{{ view.number }}</span>
                    <span class="adm-oc-line">
                      @if (!view.active) {
                        <!-- Otro teléfono lo cerró mientras se confirmaba aquí: sale un momento, hasta el aviso. -->
                        <span class="adm-state align-top" [class]="'adm-tone-' + tones[view.order.status]">{{ statusLabels[view.order.status] }}</span>
                      } @else if (view.paid) {
                        <span class="adm-state align-top adm-tone-success">Pago confirmado</span>
                      } @else {
                        Pedido hecho {{ view.received }}
                      }
                    </span>
                  } @else {
                    <span class="adm-oc-line">
                      <span class="adm-state" [class]="'adm-tone-' + tones[view.order.status]">{{ statusLabels[view.order.status] }}</span>
                      · #{{ view.number }}
                    </span>
                    @if (view.prepSummary) {
                      <span class="mt-1.5 text-[15px] leading-snug">{{ view.prepSummary }}</span>
                    }
                    <span class="adm-oc-line">{{ itemsLine(view) }}</span>
                    @if (view.order.notes) {
                      <span class="adm-oc-line adm-oc-note">«{{ view.order.notes }}»</span>
                    }
                  }
                  @if (view.active && view.shippingToConfirm || view.balance !== 0 || view.refund > 0) {
                    <span class="adm-oc-tags">
                      @if (view.active && view.shippingToConfirm) {
                        <span class="adm-tag adm-tone-warning"><adm-icon name="map" /> Verificar domicilio</span>
                      }
                      @if (view.refund > 0) {
                        <span class="adm-tag adm-tone-danger"><adm-icon name="wallet" /> Por devolver {{ view.amountPaid | cop }}</span>
                      } @else if (view.balance > 0) {
                        <span class="adm-tag adm-tone-warning"><adm-icon name="wallet" /> Falta cobrar {{ view.balance | cop }}</span>
                      } @else if (view.balance < 0) {
                        <span class="adm-tag adm-tone-danger"><adm-icon name="wallet" /> Por devolver {{ -view.balance | cop }}</span>
                      }
                    </span>
                  }
                </button>
                @if (!verifying()) {
                  <div class="adm-oc-pay">
                    <p class="adm-oc-total">
                      {{ view.order.total | cop }}
                      <small>{{ paymentLine(view) }}</small>
                    </p>
                    <a class="adm-quick" [href]="view.telHref" [attr.aria-label]="'Llamar a ' + view.firstName"><adm-icon name="phone" /></a>
                    <a class="adm-quick" [href]="view.whatsappHref" target="_blank" rel="noopener" [attr.aria-label]="'Escribir a ' + view.firstName + ' por WhatsApp'">
                      <adm-icon name="whatsapp" />
                    </a>
                  </div>
                } @else if (!view.paid) {
                  <a class="adm-quick adm-oc-ask" [href]="view.whatsappHref" target="_blank" rel="noopener" [attr.aria-label]="'Escribir a ' + view.firstName + ' por WhatsApp'">
                    <adm-icon name="whatsapp" />
                  </a>
                }
                @if (justConfirmed(view); as before) {
                  <!-- Ocupa lo mismo que el deslizador: la lista no se mueve. -->
                  <div class="adm-oc-slide adm-oc-done">
                    <button type="button" class="adm-btn" [disabled]="isBusy(view)" (click)="undoStatus(before, 'payment_validated')">Deshacer</button>
                    <a class="adm-btn" [href]="view.whatsappHref" target="_blank" rel="noopener"><adm-icon name="whatsapp" /> Avisar al cliente</a>
                  </div>
                } @else if (view.active || verifying()) {
                  <app-status-slider class="adm-oc-slide" [status]="verifying() ? 'pending_payment' : view.order.status" [disabled]="isBusy(view)" (advance)="advance(view, $event)" />
                }
              </article>
            }
          </div>
        </section>
      }
    }

    <span class="sr-only" aria-live="polite">{{ confirmedNotice() }}</span>

    @if (hiddenHistory() > 0) {
      <div class="mt-5 flex justify-center">
        <button type="button" class="adm-btn" (click)="historyLimit.set(historyLimit() + historyPage)">
          Ver {{ hiddenHistory() > historyPage ? historyPage : hiddenHistory() }} más
        </button>
      </div>
    } @else if ((searching() || !day() && activeTab() === 'historial') && store.hasMoreHistory()) {
      <div class="mt-5 flex justify-center">
        <button type="button" class="adm-btn" [disabled]="loadingMore()" (click)="loadMoreHistory()">
          {{ loadingMore() ? 'Cargando…' : searching() ? 'Buscar en pedidos anteriores' : 'Ver pedidos anteriores' }}
        </button>
      </div>
    }

    <!-- Va antes que el pedido: si se abre uno desde una notificación, debe quedar encima. -->
    @if (moving(); as iso) {
      <app-kitchen-move-sheet [day]="iso" (undone)="showKitchenUndone($event)" (closed)="moving.set(null)" />
    }

    @if (opened(); as view) {
      <adm-sheet #detail labelledBy="order-title" (closed)="onClosed(openId)">
        <div class="adm-sheet-bar">
          <button type="button" class="adm-round" aria-label="Cerrar" (click)="detail.dismiss()"><adm-icon name="close" /></button>
          <span class="adm-sheet-title">#{{ view.number }}</span>
          <span></span>
        </div>

        <header class="adm-detail-head">
          <h2 id="order-title">{{ view.order.customerName }}</h2>
          <p>
            <span class="adm-state" [class]="'adm-tone-' + tones[view.order.status]">{{ statusLabels[view.order.status] }}</span>
            · {{ view.phoneDisplay }}
          </p>
        </header>

        <div class="adm-contact">
          <a [href]="view.telHref"><adm-icon name="phone" /> Llamar</a>
          <a [href]="view.whatsappHref" target="_blank" rel="noopener"><adm-icon name="whatsapp" /> WhatsApp</a>
          <a [href]="view.mapHref" target="_blank" rel="noopener"><adm-icon name="map" /> Mapa</a>
        </div>

        <app-order-customer [orderId]="view.order.id ?? ''" [phone]="view.order.customerPhone" (open)="openNumber($event)" />

        <section class="adm-section">
          <h3 class="adm-group-title">Entrega</h3>
          <div class="adm-group">
            <p class="adm-cell">
              <span class="adm-cell-main" [class.adm-when-late]="view.urgency === 'late'">{{ view.delivery || 'Sin fecha de entrega' }}</span>
              @if (view.urgency === 'late') {
                <span class="adm-tag adm-tone-danger">Atrasado</span>
              }
            </p>
            <div class="adm-cell">
              <span class="adm-cell-main">
                <span class="adm-cell-title">{{ view.order.address }}</span>
                @if (view.order.shippingLabel) {
                  <span class="adm-cell-sub">{{ view.order.shippingLabel }}</span>
                }
              </span>
            </div>
            @if (view.active) {
              <button type="button" class="adm-cell adm-cell-action" (click)="switchTo(editing, view)">
                <span class="adm-cell-main">{{ view.shippingToConfirm ? 'Verificar domicilio o cambiar fecha' : 'Cambiar fecha, dirección o domicilio' }}</span>
                @if (view.shippingToConfirm) {
                  <adm-icon name="alert" class="text-[var(--adm-orange)]" />
                }
              </button>
            }
          </div>
          @if (view.active && view.order.shippingReview) {
            <p class="adm-group-foot">Lo que se cobró de domicilio no cuadra con la dirección.</p>
          }
        </section>

        <section class="adm-section">
          <h3 class="adm-group-title">Productos</h3>
          <div class="adm-group">
            @for (line of view.lines; track $index) {
              <p class="adm-cell">
                <span class="adm-qty">{{ line.item.quantity }}×</span>
                <span class="adm-cell-main">
                  <span class="adm-cell-title">{{ line.item.productName }}</span>
                  @if (line.totalUnits) {
                    <span class="adm-cell-sub">{{ line.totalUnits }} unidades</span>
                  }
                </span>
                <span class="adm-cell-value">{{ line.item.subtotal | cop }}</span>
              </p>
            } @empty {
              <p class="adm-cell adm-cell-sub">Sin detalle de productos.</p>
            }
            @if (view.active && view.order.balanceProducts !== undefined) {
              <button type="button" class="adm-cell adm-cell-action" (click)="dismissToast(); switchTo(changing, view)">Cambiar productos</button>
            }
          </div>
          @if (view.prepSummary) {
            <p class="adm-group-foot">
              Para preparar: {{ view.prepSummary }}.@if (view.hasBreakfast) { Los desayunos van congelados, tamaño grande.}
            </p>
          }
        </section>

        @if (view.order.notes) {
          <section class="adm-section">
            <h3 class="adm-group-title">Nota del cliente</h3>
            <div class="adm-group"><p class="adm-cell whitespace-pre-line">{{ view.order.notes }}</p></div>
          </section>
        }

        <section class="adm-section">
          <h3 class="adm-group-title">Pago</h3>
          <div class="adm-group">
            <p class="adm-cell">
              <span class="adm-cell-main">Productos</span>
              <span class="adm-cell-value">{{ view.productsSubtotal | cop }}</span>
            </p>
            @if (view.fryLine) {
              <p class="adm-cell">
                <span class="adm-cell-main">Fritas</span>
                <span class="adm-cell-value">{{ view.fryLine.subtotal | cop }}</span>
              </p>
            }
            <p class="adm-cell">
              <span class="adm-cell-main">
                Domicilio
                @if (view.order.couponCode) {
                  <span class="adm-cell-sub">
                    Cupón {{ view.order.couponCode }}@if (view.order.shippingDiscount) {: {{ view.order.shippingDiscount | cop }} menos}
                  </span>
                }
              </span>
              <span class="adm-cell-value">{{ view.order.shippingCost > 0 ? (view.order.shippingCost | cop) : view.shippingToConfirm ? 'Por confirmar' : 'Gratis' }}</span>
            </p>
            <p class="adm-cell adm-cell-strong">
              <span class="adm-cell-main">Total</span>
              <span class="adm-cell-value">{{ view.order.total | cop }}</span>
            </p>
            @if (view.order.status !== 'cancelled' || view.paid) {
              <p class="adm-cell">
                <span class="adm-cell-main capitalize">{{ view.paymentLabel }}</span>
                <span class="adm-state" [class]="view.order.status === 'cancelled' ? 'adm-tone-danger' : view.paid ? 'adm-tone-success' : 'adm-tone-warning'">
                  {{ view.order.status === 'cancelled' ? 'Por devolver ' + (view.refund | cop) : view.paid ? 'Verificado' : 'Por verificar' }}
                </span>
              </p>
            }
            @if (view.balance !== 0) {
              <div class="adm-cell">
                <span class="adm-cell-main">
                  {{ view.balance > 0 ? 'Falta cobrar' : view.refund > 0 ? (view.balanceOfProducts ? 'Diferencia por devolver' : 'Domicilio por devolver') : 'Por devolver' }}
                  <strong class="adm-cell-sub !font-semibold !text-[var(--adm-orange-ink)]">{{ (view.balance > 0 ? view.balance : -view.balance) | cop }}</strong>
                </span>
                <button type="button" class="adm-btn" (click)="switchTo(settling, view)">
                  {{ view.balance > 0 ? 'Ya lo recibí' : 'Ya lo devolví' }}
                </button>
              </div>
            }
            @if (view.order.receiptUrl) {
              <a class="adm-cell adm-cell-action" [href]="view.order.receiptUrl" target="_blank" rel="noopener">Ver comprobante</a>
            }
          </div>
          <p class="adm-group-foot">Recibido {{ view.received }}</p>
        </section>

        @if (view.active) {
          <div class="adm-group adm-section">
            <button type="button" class="adm-cell adm-cell-center adm-cell-danger" (click)="switchTo(cancelling, view)">Cancelar pedido</button>
          </div>
          <div class="adm-detail-foot">
            <app-status-slider [status]="view.order.status" [disabled]="isBusy(view)" (advance)="advance(view, $event); detail.dismiss()" />
          </div>
        }
      </adm-sheet>
    }

    @if (cancelling(); as view) {
      <adm-sheet #cancelSheet labelledBy="cancel-title" (closed)="onClosed(cancelling)">
        <div class="adm-ask">
          <h2 id="cancel-title">¿Cancelar el pedido de {{ view.order.customerName }}?</h2>
          <p>
            #{{ view.number }} · {{ view.order.total | cop }}. Sale de la lista y no se puede reactivar.
            Después podrás avisarle por WhatsApp.
          </p>
          @if (view.paid) {
            <p class="adm-cell-danger">Ya confirmaste su pago: recuerda devolverle {{ view.amountPaid | cop }}.</p>
          }
          <div class="adm-ask-actions">
            <button
              type="button"
              class="adm-btn adm-btn-large adm-btn-danger"
              [disabled]="isBusy(view)"
              (click)="confirmCancel(view); cancelSheet.dismiss()"
            >
              Cancelar pedido
            </button>
            <button type="button" class="adm-btn adm-btn-large" (click)="cancelSheet.dismiss()">Volver</button>
          </div>
        </div>
      </adm-sheet>
    }

    @if (editing(); as view) {
      <app-order-delivery-sheet
        [view]="view"
        [saving]="isBusy(view)"
        (save)="saveDelivery(view, $event)"
        (closed)="onClosed(editing)"
      />
    }

    @if (changing(); as view) {
      <app-order-items-sheet
        [view]="view"
        [saving]="isBusy(view)"
        (save)="saveItems(view, $event)"
        (closed)="onClosed(changing)"
      />
    }

    @if (creating()) {
      <app-new-order-sheet (created)="onCreated($event)" (closed)="onClosed(creating)" />
    }

    @if (settling(); as view) {
      <adm-sheet #settleSheet labelledBy="settle-title" (closed)="onClosed(settling)">
        <div class="adm-ask">
          <h2 id="settle-title">
            ¿{{ view.balance > 0 ? 'Recibiste' : 'Devolviste' }} {{ (view.balance > 0 ? view.balance : -view.balance) | cop }}?
          </h2>
          <p>{{ view.balanceOfProducts ? 'Diferencia' : 'Domicilio' }} del pedido #{{ view.number }} de {{ view.order.customerName }}. {{ view.refund > 0 ? 'El pago del pedido (' + (view.refund | cop) + ') se devuelve aparte.' : 'Quedará sin saldo pendiente.' }}</p>
          <div class="adm-ask-actions">
            <button
              type="button"
              class="adm-btn adm-btn-large adm-btn-primary"
              [disabled]="isBusy(view)"
              (click)="settle(view); settleSheet.dismiss()"
            >
              {{ view.balance > 0 ? 'Sí, ya lo recibí' : 'Sí, ya lo devolví' }}
            </button>
            <button type="button" class="adm-btn adm-btn-large" (click)="settleSheet.dismiss()">Volver</button>
          </div>
        </div>
      </adm-sheet>
    }

    @if (toast(); as t) {
      <div class="adm-toast adm-float-bottom" [class.adm-toast-undo]="t.undo" role="status" aria-live="polite">
        <p class="adm-toast-text">
          <strong>{{ t.title }}</strong>
          {{ t.text }}
        </p>
        @if (t.undo) {
          <button type="button" class="adm-btn" (click)="t.undo()">Deshacer</button>
        }
        @if (t.whatsappHref) {
          <a class="adm-btn adm-btn-whatsapp" [href]="t.whatsappHref" target="_blank" rel="noopener" (click)="dismissToast()">
            <adm-icon name="whatsapp" /> {{ t.undo ? 'Avisar al cliente' : 'Avisar' }}
          </a>
        }
        <button type="button" class="adm-toast-close" (click)="dismissToast()" aria-label="Cerrar aviso">
          <adm-icon name="close" />
        </button>
      </div>
    }
  `,
})
export class Orders {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  readonly store = inject(AdminOrdersStore);
  private readonly settings = inject(BusinessSettingsService);

  readonly tabs = TABS;
  readonly statusLabels = ORDER_STATUS_LABELS;
  readonly tones = STATUS_TONES;
  readonly historyPage = HISTORY_PAGE;

  private readonly params = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });

  readonly activeTab = computed<TabKey>(() => {
    const key = this.params().get('ver') as TabKey | null;
    return TABS.some((t) => t.key === key) ? (key as TabKey) : 'activos';
  });

  /** Búsqueda local (inmediata); la URL se actualiza para poder compartirla. */
  private lastUrlQuery = this.route.snapshot.queryParamMap.get('q') ?? '';
  readonly query = signal(this.lastUrlQuery);

  readonly historyLimit = signal(HISTORY_PAGE);
  /** Pedidos con un cambio en curso: se pueden confirmar pagos seguidos sin esperar. */
  private readonly busy = signal<ReadonlySet<string>>(new Set());
  /** Pedido abierto en su hoja (también desde una notificación). */
  readonly openId = signal<string | null>(null);
  readonly cancelling = signal<OrderView | null>(null);
  /** Pedido al que se le cambia la entrega (fecha, dirección o domicilio). */
  readonly editing = signal<OrderView | null>(null);
  /** Pedido al que se le cambian los productos. */
  readonly changing = signal<OrderView | null>(null);
  /** Se está creando un pedido desde el panel. */
  readonly creating = signal<true | null>(null);
  /** Pedido cuyo saldo se va a marcar como cobrado o devuelto. */
  readonly settling = signal<OrderView | null>(null);
  /** Día cuyos pedidos confirmados se van a pasar a cocina. */
  readonly moving = signal<string | null>(null);
  private readonly injector = inject(Injector);
  private readonly detailSheet = viewChild<AdmSheet>('detail');
  private readonly cancelSheet = viewChild<AdmSheet>('cancelSheet');
  private readonly settleSheet = viewChild<AdmSheet>('settleSheet');
  /** Lo que sigue cuando termine de cerrarse la hoja abierta. */
  private afterClose: (() => void) | null = null;
  private readonly deliverySheet = viewChild(OrderDeliverySheet);
  private readonly itemsSheet = viewChild(OrderItemsSheet);
  private readonly newSheet = viewChild(NewOrderSheet);
  readonly toast = signal<Toast | null>(null);
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private toastSeq = 0;
  private focusRetried = false;
  private focusSearching = false;
  readonly loadingMore = signal(false);
  /**
   * Pagos confirmados en «Verificar pago», como estaban antes. Siguen en su sitio
   * hasta salir de la pestaña, cada uno con su «Deshacer» y su aviso al cliente.
   */
  private readonly confirmed = signal<ReadonlyMap<string, OrderView>>(new Map());
  readonly confirmedNotice = signal('');

  private readonly views = computed(() => {
    const today = todayIso();
    const payments = this.settings.payments();
    return this.store.orders().map((order) => toOrderView(order, today, payments));
  });

  readonly opened = computed(() => {
    const id = this.openId();
    return id ? (this.views().find((v) => v.order.id === id) ?? null) : null;
  });

  private readonly searched = computed(() => searchText(this.query()));
  readonly searching = computed(() => this.searched() !== '');
  /** ?dia=2027-01-01 (desde un día cerrado de Ajustes): solo lo que hay que atender para ese día. */
  readonly day = computed(() => {
    const iso = this.params().get('dia') ?? '';
    return !this.searching() && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : '';
  });

  /** Se están revisando comprobantes uno tras otro. */
  readonly verifying = computed(() => this.activeTab() === 'verificar' && !this.searching() && !this.day());

  /** Lo que se ve: la pestaña abierta o, al buscar o ver un día, los resultados de todas. */
  private readonly shown = computed(() => {
    if (this.searching()) {
      return matchingOrders(this.views(), this.searched());
    }
    const day = this.day();
    if (day) {
      return this.views().filter((v) => isDueOn(v.order, day));
    }
    const tab = TABS.find((t) => t.key === this.activeTab()) ?? TABS[0];
    // Al revisar pagos, la tarjeta no salta bajo el dedo: ni confirmada, ni si la lista cambia antes de saberlo.
    const stays = (v: OrderView) => this.verifying() && (this.isBusy(v) || !!this.justConfirmed(v));
    return this.views().filter((v) => tab.statuses.includes(v.order.status) || stays(v));
  });
  private readonly history = computed(() => historyOf(this.shown()));

  readonly hiddenHistory = computed(() => Math.max(0, this.history().length - this.historyLimit()));

  readonly groups = computed<OrderGroup[]>(() => {
    const list = this.shown();
    if (this.searching() || this.day()) {
      return groupByStage(list, this.historyLimit());
    }
    if (this.activeTab() === 'historial') {
      const recent = this.history().slice(0, this.historyLimit());
      return recent.length ? [{ key: 'historial', label: '', late: false, views: recent }] : [];
    }

    const today = todayIso();
    const sorted = [...list].sort((a, b) => a.sortKey.localeCompare(b.sortKey));
    const groups: OrderGroup[] = [];
    for (const view of sorted) {
      const label = dayGroupLabel(view.dateIso, today);
      const last = groups[groups.length - 1];
      if (last && last.label === label) {
        last.views.push(view);
      } else {
        groups.push({ key: label, label, late: label === 'Atrasados', views: [view] });
      }
    }
    if (this.verifying()) {
      return groups.map((group) => ({ ...group, total: group.views.filter((v) => !v.paid).length }));
    }
    if (this.activeTab() === 'preparar') {
      // Con uno basta deslizar. Los atrasados son de varios días: se miran uno por uno.
      return groups.map((group) =>
        group.late || group.views.length < 2 || !group.views[0].dateIso ? group : { ...group, day: group.views[0].dateIso },
      );
    }
    return groups;
  });

  readonly emptyTitle = computed(() => {
    if (this.searching()) {
      return 'Sin resultados';
    }
    if (this.day()) {
      return 'Nada por atender ese día';
    }
    switch (this.activeTab()) {
      case 'verificar':
        return 'No hay pagos por verificar';
      case 'preparar':
        return 'Nada por preparar';
      case 'cocina':
        return 'Nada en cocina';
      case 'camino':
        return 'Nada en camino';
      case 'historial':
        return 'Aún no hay historial';
      default:
        return 'Todo al día';
    }
  });

  readonly emptyText = computed(() =>
    this.searching()
      ? `Ningún pedido coincide con “${this.query().trim()}”${this.store.hasMoreHistory() ? ' entre los más recientes' : ''}.`
      : this.day()
        ? 'Sus pedidos ya se entregaron, se cancelaron o cambiaron de fecha.'
        : this.activeTab() === 'historial'
          ? 'Aquí quedan los pedidos entregados y cancelados.'
          : 'Cuando llegue un pedido sonará una alerta y aparecerá aquí.',
  );

  constructor() {
    this.store.start();
    // Los mensajes de cobro llevan la cuenta: que sea la de ahora, no la de cuando se abrió el panel.
    void this.settings.refresh().catch(() => undefined);
    inject(AdmRefresh).register(() => this.store.load(true), inject(DestroyRef));
    // Si llega una búsqueda por enlace (por ejemplo, desde Inicio), se aplica.
    effect(() => {
      const fromUrl = this.params().get('q') ?? '';
      if (fromUrl !== this.lastUrlQuery) {
        this.lastUrlQuery = fromUrl;
        this.query.set(fromUrl);
      }
    });
    effect(() => {
      if (this.activeTab() !== 'verificar') {
        this.confirmed.set(new Map());
      }
    });
    // El pedido abierto ya no existe: su hoja se quitó sin cerrarse.
    effect(() => {
      if (this.openId() && !this.opened()) {
        this.openId.set(null);
        this.afterClose = null;
      }
    });
    // ?pedido=1234 (notificación o aviso): abre la pestaña del pedido y lo muestra.
    effect(() => {
      const wanted = this.params().get('pedido');
      const loaded = this.store.loaded();
      this.store.orders();
      if (wanted && loaded) {
        untracked(() => this.focusOrder(wanted));
      }
    });
    inject(DestroyRef).onDestroy(() => {
      this.clearToastTimer();
    });
  }

  tabCount(tab: TabDef): number {
    const counts = this.store.counts();
    return tab.statuses.reduce((acc, status) => acc + counts[status], 0);
  }

  setTab(key: TabKey): void {
    this.historyLimit.set(HISTORY_PAGE);
    this.updateParams({ ver: key === 'activos' ? null : key });
  }

  setQuery(value: string): void {
    this.historyLimit.set(HISTORY_PAGE);
    this.query.set(value);
    this.lastUrlQuery = value.trim() ? value : '';
    this.updateParams({ q: value.trim() ? value : null, dia: null });
  }

  /** «Entrega: viernes 1 de enero». */
  dayLabel(iso: string): string {
    const day = formatFriendlyDate(iso);
    return `Entrega: ${day.charAt(0).toLowerCase()}${day.slice(1)}`;
  }

  /** Pasa a otro pedido por su número, aunque sea viejo. */
  openNumber(number: string): void {
    this.updateParams({ pedido: number });
  }

  showAll(): void {
    this.updateParams({ dia: null });
  }

  readonly itemsLine = itemsLine;

  /** El grupo ya dice el día, salvo en los atrasados y al buscar. */
  timeLine(view: OrderView): string {
    const time = view.timeLabel || 'Sin hora';
    if (this.searching()) {
      return `${formatShortDate(view.dateIso)} · ${time}`;
    }
    return view.urgency === 'late' ? `${shortDay(view.dateIso)} · ${time}` : time;
  }

  paymentLine(view: OrderView): string {
    if (view.order.status === 'cancelled') {
      return view.delivery;
    }
    return `${view.paymentLabel} · ${view.paid ? 'verificado' : 'por verificar'}`;
  }

  /** Pasa del pedido a otra hoja (corregir, cancelar, saldo) sin apilarlas. */
  switchTo(sheet: WritableSignal<OrderView | null>, view: OrderView): void {
    this.afterClosing(() => sheet.set(view));
  }

  onClosed(sheet: { set(value: null): void }): void {
    sheet.set(null);
    const next = this.afterClose;
    this.afterClose = null;
    if (next) {
      // Cuando ya se quitó: si no, otro pedido reutilizaría esta misma hoja, ya cerrada.
      afterNextRender({ write: next }, { injector: this.injector });
    }
  }

  private afterClosing(next: () => void): void {
    const editing = this.newSheet() ?? this.itemsSheet();
    const allowed = editing?.canClose() ?? true;
    if (editing && allowed !== true) {
      // Hay algo sin guardar: se va a lo otro solo si acepta descartarlo.
      void allowed.then((ok) => ok && this.closeAndThen(next));
      return;
    }
    this.closeAndThen(next);
  }

  private closeAndThen(next: () => void): void {
    const open = this.newSheet() ?? this.itemsSheet() ?? this.detailSheet() ?? this.deliverySheet() ?? this.cancelSheet() ?? this.settleSheet();
    if (open) {
      this.afterClose = next;
      open.dismiss();
    } else {
      next();
    }
  }

  async loadMoreHistory(): Promise<void> {
    if (this.loadingMore()) {
      return;
    }
    this.loadingMore.set(true);
    // Muestra una página más desde lo que ya se veía (el límite local puede
    // ir por delante de lo cargado).
    const shown = Math.min(this.historyLimit(), this.history().length);
    try {
      await this.store.loadMoreHistory();
      this.historyLimit.set(shown + this.historyPage);
    } finally {
      this.loadingMore.set(false);
    }
  }

  /** El pedido como estaba, si su pago se confirmó en esta visita a la pestaña y nadie lo ha movido después. */
  justConfirmed(view: OrderView): OrderView | null {
    return view.order.status === 'payment_validated' ? (this.confirmed().get(view.order.id ?? '') ?? null) : null;
  }

  async advance(view: OrderView, next: OrderStatus): Promise<void> {
    await this.changeStatus(view, next);
  }

  async confirmCancel(view: OrderView): Promise<void> {
    await this.changeStatus(view, 'cancelled');
  }

  async saveDelivery(view: OrderView, change: DeliveryChange): Promise<void> {
    await this.write(view, () => this.store.setDelivery(view.order, change), () => {
      this.deliverySheet()?.dismiss();
      const order = this.store.orders().find((o) => o.id === view.order.id);
      if (!order) {
        return;
      }
      const fresh = toOrderView(order, todayIso(), this.settings.payments());
      const when = change.when ? `Queda para ${endSentence(fresh.deliveryPhrase)} ` : '';
      const paidMore = fresh.balance > 0 ? 'Queda pendiente en la tarjeta. ' : '';
      const total = change.place ? `Total ${formatCop(order.total)}. ${paidMore}` : '';
      this.showToast({
        title: `#${view.number} · Entrega actualizada`,
        text: `${when}${total}¿Le avisas a ${view.firstName || 'el cliente'}?`,
        whatsappHref: whatsappLink(
          nationalPhone(order.customerPhone),
          change.place
            ? deliveryChangeMessage(fresh, view.order.total, change.when !== null)
            : rescheduleMessage(fresh),
        ),
      });
    });
  }

  async saveItems(view: OrderView, change: ItemsChange): Promise<void> {
    await this.write(view, () => this.store.setItems(view.order, change), () => {
      this.itemsSheet()?.dismiss();
      const order = this.store.orders().find((o) => o.id === view.order.id);
      if (!order) {
        return;
      }
      const fresh = toOrderView(order, todayIso(), this.settings.payments());
      const pending = fresh.balance > 0 ? ` Falta cobrar ${formatCop(fresh.balance)}.` : fresh.balance < 0 ? ` Por devolver ${formatCop(-fresh.balance)}.` : '';
      this.showToast({
        title: `#${view.number} · Productos cambiados`,
        text: `Total ${formatCop(order.total)}.${pending} ¿Le avisas a ${view.firstName || 'el cliente'}?`,
        whatsappHref: whatsappLink(nationalPhone(order.customerPhone), itemsChangeMessage(fresh, view.order.total)),
      });
    });
  }

  /** Recién creado desde aquí: se ve en la lista y se le pueden mandar los datos de pago. */
  onCreated(number: string): void {
    this.newSheet()?.dismiss();
    this.query.set('');
    this.lastUrlQuery = '';
    this.updateParams({ q: null, dia: null, ver: this.activeTab() === 'verificar' ? 'verificar' : null });
    const view = this.views().find((v) => v.number === number);
    this.showToast({
      title: `Pedido #${number} creado`,
      text: view ? `Total ${formatCop(view.order.total)}. ¿Le mandas los datos de pago a ${view.firstName}?` : 'Ya sale en la lista.',
      whatsappHref: view?.whatsappHref ?? null,
    });
    setTimeout(() => document.getElementById(`pedido-${number}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 400);
  }

  async settle(view: OrderView): Promise<void> {
    await this.write(view, () => this.store.settleBalance(view.order), () =>
      this.showToast({
        title: `#${view.number} · ${view.refund > 0 ? (view.balanceOfProducts ? 'Diferencia devuelta' : 'Domicilio devuelto') : 'Sin saldo pendiente'}`,
        text: view.balance > 0 ? 'Ya cuenta en las ventas.' : 'Quedó registrada la devolución.',
        whatsappHref: null,
      }),
    );
  }

  /** Guarda un cambio del pedido bloqueando la tarjeta y explica el error si falla. */
  private async write(view: OrderView, action: () => Promise<void>, done: () => void): Promise<void> {
    if (!view.order.id || this.isBusy(view)) {
      return;
    }
    this.hold(view.order.id);
    try {
      await action();
      done();
    } catch (err) {
      console.error('No se pudo guardar el cambio del pedido', err);
      const changed = err instanceof OrderChangedError;
      if (changed) {
        // La hoja muestra datos viejos: se cierra para volver a abrirla con los actuales.
        this.deliverySheet()?.dismiss();
        this.itemsSheet()?.dismiss();
      } else if (err instanceof OrderRejectedError && this.itemsSheet()) {
        this.itemsSheet()?.pricesChanged();
        return;
      }
      this.showToast({
        title: changed ? `El pedido #${view.number} ya había cambiado` : 'No se pudo guardar el cambio',
        text: changed
          ? 'Se actualizó desde otro dispositivo. Revísalo e inténtalo de nuevo.'
          : err instanceof MissingMigrationError
            ? 'A la página le falta una actualización. Pídesela a quien te ayuda con ella.'
            : 'Revisa la conexión e inténtalo de nuevo.',
        whatsappHref: null,
        error: true,
      });
    } finally {
      this.release(view.order.id);
    }
  }

  dismissToast(): void {
    this.clearToastTimer();
    this.toast.set(null);
  }

  private async changeStatus(view: OrderView, status: OrderStatus): Promise<void> {
    const id = view.order.id;
    // Un segundo toque mientras se guarda no repite el cambio.
    if (!id || this.isBusy(view)) {
      return;
    }
    this.hold(id);
    try {
      if (status === 'payment_validated') {
        const outcome = await this.store.confirmPayment(view.order);
        if (outcome !== 'done') {
          this.showToast({ ...unconfirmedPayment(outcome, view.number), whatsappHref: null, error: true });
          return;
        }
      } else {
        await this.store.setStatus(view.order, status);
      }
      const updated: Order = { ...view.order, status };
      const fresh = toOrderView(updated, todayIso(), this.settings.payments());
      const message = customerMessage(fresh, status, updated.total);
      // Cancelar ya se confirmó en su hoja y no se reactiva: no lleva «Deshacer».
      const undoable = status !== 'cancelled';
      if (status === 'payment_validated' && this.verifying()) {
        // Lo dice su tarjeta: un aviso flotante taparía el siguiente comprobante y se perdería al confirmarlo.
        this.confirmed.update((map) => new Map(map).set(id, view));
        this.confirmedNotice.set(`Pago de ${view.order.customerName} confirmado`);
        this.dismissToast();
      } else {
        this.showToast({
          title: undoable ? `Marcado como ${ORDER_STATUS_LABELS[status]}` : ORDER_STATUS_LABELS[status],
          text: undoable ? view.order.customerName : `¿Le avisas a ${view.firstName || 'el cliente'}?`,
          whatsappHref: whatsappLink(nationalPhone(updated.customerPhone), message),
          undo: undoable ? () => void this.undoStatus(view, status) : undefined,
        });
      }
      if ('vibrate' in navigator) {
        navigator.vibrate(30);
      }
    } catch (err) {
      console.error('No se pudo actualizar el estado', err);
      const changed = err instanceof OrderChangedError;
      this.showToast({
        title: changed ? `El pedido #${view.number} ya había cambiado` : 'No se pudo actualizar el pedido',
        text: changed
          ? 'Se actualizó desde otro dispositivo. Ya cargamos su estado actual.'
          : 'Revisa la conexión e inténtalo de nuevo.',
        whatsappHref: null,
        error: true,
      });
    } finally {
      this.release(id);
    }
  }

  /** Devuelve el pedido a como estaba antes de marcarlo como `applied`. */
  async undoStatus(view: OrderView, applied: OrderStatus): Promise<void> {
    if (!view.order.id || this.isBusy(view)) {
      return;
    }
    this.dismissToast();
    this.hold(view.order.id);
    try {
      await this.store.undoStatus(view.order, applied);
      this.confirmed.update((map) => new Map([...map].filter(([id]) => id !== view.order.id)));
      this.showToast({
        title: 'Cambio deshecho',
        text: `${view.order.customerName} vuelve a «${ORDER_STATUS_LABELS[view.order.status]}».`,
        whatsappHref: null,
      });
    } catch (err) {
      console.error('No se pudo deshacer el cambio de estado', err);
      const changed = err instanceof OrderChangedError;
      this.showToast({
        title: changed ? `El pedido #${view.number} ya había cambiado` : 'No se pudo deshacer',
        text: changed
          ? 'Se actualizó desde otro dispositivo. Ya cargamos su estado actual.'
          : 'Revisa la conexión e inténtalo de nuevo.',
        whatsappHref: null,
        error: true,
        undo: changed ? undefined : () => void this.undoStatus(view, applied),
      });
    } finally {
      this.release(view.order.id);
    }
  }

  showKitchenUndone(count: number): void {
    this.showToast({
      title: 'Cambio deshecho',
      text: count === 1 ? 'El pedido vuelve a «Por preparar».' : `Los ${count} pedidos vuelven a «Por preparar».`,
      whatsappHref: null,
    });
  }

  isBusy(view: OrderView): boolean {
    return this.busy().has(view.order.id ?? '');
  }

  private hold(id: string): void {
    this.busy.update((ids) => new Set(ids).add(id));
  }

  private release(id: string): void {
    this.busy.update((ids) => new Set([...ids].filter((other) => other !== id)));
  }

  private showToast(toast: Omit<Toast, 'id'>): void {
    this.clearToastTimer();
    this.toast.set({ ...toast, id: ++this.toastSeq });
    // Un «Deshacer» que falló se queda hasta que se repita o se cierre.
    if (!(toast.error && toast.undo)) {
      this.toastTimer = setTimeout(() => this.toast.set(null), 9000);
    }
  }

  private clearToastTimer(): void {
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
  }

  private focusOrder(wanted: string): void {
    const number = wanted.replace(/^#/, '').trim().toLowerCase();
    const view = this.views().find((v) => v.number.toLowerCase() === number);

    if (!view) {
      // Ya se está buscando en el servidor: un cambio en vivo de la lista no
      // debe concluir antes de tiempo que el pedido no existe.
      if (this.focusSearching) {
        return;
      }
      // Puede que el pedido acabe de entrar o sea viejo (fuera del historial
      // cargado): se busca en el servidor una vez.
      if (!this.focusRetried) {
        this.focusRetried = true;
        this.focusSearching = true;
        void this.store.ensureOrder(wanted).then((found) => {
          this.focusSearching = false;
          if (found) {
            return;
          }
          this.focusRetried = false;
          this.updateParams({ pedido: null });
          this.showToast(
            found === null
              ? {
                  title: `No pudimos abrir el pedido #${wanted}`,
                  text: 'Revisa la conexión e inténtalo de nuevo.',
                  whatsappHref: null,
                  error: true,
                }
              : {
                  title: `No encontramos el pedido #${wanted}`,
                  text: 'Puede que lo hayan eliminado.',
                  whatsappHref: null,
                  error: true,
                },
          );
        });
        return;
      }
      this.focusRetried = false;
      this.updateParams({ pedido: null });
      this.showToast({
        title: `No encontramos el pedido #${wanted}`,
        text: 'Puede que lo hayan eliminado.',
        whatsappHref: null,
        error: true,
      });
      return;
    }
    this.focusRetried = false;

    const current = TABS.find((t) => t.key === this.activeTab()) ?? TABS[0];
    const tab: TabKey = current.statuses.includes(view.order.status)
      ? current.key
      : view.active
        ? 'activos'
        : 'historial';
    if (tab === 'historial') {
      const position = historyOf(this.views()).findIndex((v) => v.order.id === view.order.id);
      this.historyLimit.set(Math.max(HISTORY_PAGE, position + 1));
    }

    this.query.set('');
    this.lastUrlQuery = '';
    this.updateParams({ pedido: null, q: null, dia: null, ver: tab === 'activos' ? null : tab });

    // Espera a que la pestaña pinte la tarjeta, la centra y abre el pedido.
    setTimeout(() => {
      document.getElementById(`pedido-${view.number}`)?.scrollIntoView({ behavior: 'instant', block: 'center' });
      if (this.openId() !== view.order.id) {
        this.afterClosing(() => this.openId.set(view.order.id ?? null));
      }
    }, 120);
  }

  private updateParams(params: Record<string, string | null>): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: params,
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }
}
