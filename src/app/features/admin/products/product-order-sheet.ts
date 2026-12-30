import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  Injector,
  input,
  NgZone,
  OnInit,
  output,
  signal,
  viewChild,
} from '@angular/core';

import { Campaign } from '../../../core/models/campaign.model';
import { Product } from '../../../core/models/product.model';
import { ProductService } from '../../../core/services/product.service';
import { AppImg } from '../../../shared/components/app-img/app-img';
import { productPhotoUrl } from '../../../shared/data/stock-photos';
import { admAsk, DISCARD_QUESTION } from '../shared/adm-ask';
import { AdmIcon } from '../shared/adm-icon';
import { AdmSheet } from '../shared/adm-sheet';
import { FieldText, ownChanges } from '../shared/own-changes';
import { StoreGroup, storeGroups } from './store-groups';

/** Lo que tarda la fila en asentarse al soltarla (igual que en el CSS). */
const SETTLE_MS = 260;
/** Cerca de los bordes la lista se desplaza sola: a qué distancia (px) y a qué velocidad (px/ms). */
const EDGE = 80;
const EDGE_SPEED = 0.9;

/** Una fila levantada. */
interface Drag {
  row: HTMLElement;
  rows: HTMLElement[];
  boxes: { top: number; height: number }[];
  scroller: HTMLElement;
  pointerId: number;
  from: number;
  to: number;
  startY: number;
  startScroll: number;
  y: number;
  dy: number;
  frame: number;
  time: number;
}

/**
 * Orden de los productos en la tienda, por grupos. Se arrastra desde las líneas
 * de la derecha; con teclado o VoiceOver están los botones «Subir» y «Bajar».
 */
@Component({
  selector: 'app-product-order-sheet',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AdmIcon, AdmSheet, AppImg],
  template: `
    <adm-sheet #sheet labelledBy="product-order-title" [canClose]="canClose" (closed)="closed.emit()">
      <div class="adm-sheet-bar">
        <button type="button" class="adm-btn" (click)="sheet.requestClose()">Cancelar</button>
        <h2 id="product-order-title" class="adm-sheet-title">Ordenar</h2>
        <button type="button" class="adm-btn adm-btn-primary" [disabled]="saving()" (click)="save()">{{ saving() ? 'Guardando…' : 'Listo' }}</button>
        @if (error(); as text) {
          <p class="adm-form-error" role="alert">{{ text }}</p>
        }
      </div>
      <p class="adm-group-foot !mt-0 text-center">Así salen en tu tienda. Arrastra desde las líneas para cambiar el orden.</p>
      <p class="sr-only" aria-live="polite">{{ moved() }}</p>

      @for (group of groups(); track group.key) {
        <section class="adm-section">
          <h3 class="adm-group-title" [id]="'order-' + group.key">{{ group.label }}</h3>
          <ul class="adm-group adm-order" role="list" [attr.aria-labelledby]="'order-' + group.key">
            @for (product of group.products; track product.id; let i = $index; let first = $first; let last = $last) {
              <li class="adm-prod adm-order-row" [class.adm-prod-off]="!product.available">
                <app-img imgClass="adm-prod-thumb" [src]="photo(product)" alt="" />
                <span class="adm-cell-main">
                  <span class="adm-cell-title font-semibold">{{ product.name }}</span>
                  @if (product.description) {
                    <span class="adm-cell-sub adm-ellipsis">{{ product.description }}</span>
                  }
                  @if (!product.available) {
                    <span class="adm-cell-sub !text-[13px]">Oculto</span>
                  }
                </span>
                <button type="button" class="adm-order-step" [attr.aria-label]="'Subir ' + nameOf(product)" [attr.aria-disabled]="first" (click)="step($event, group.key, i, -1)">
                  <adm-icon name="chevron" class="-rotate-90" />
                </button>
                <button type="button" class="adm-order-step" [attr.aria-label]="'Bajar ' + nameOf(product)" [attr.aria-disabled]="last" (click)="step($event, group.key, i, 1)">
                  <adm-icon name="chevron" class="rotate-90" />
                </button>
                <!-- El toque no llega a la hoja: si no, la arrastraría para cerrarla. -->
                <span class="adm-order-handle" aria-hidden="true" (touchstart)="$event.stopPropagation()" (pointerdown)="grab($event, group.key, i)">
                  <adm-icon name="grip" />
                </span>
              </li>
            }
          </ul>
          @if (group.campaign) {
            <p class="adm-group-foot">El primero que esté visible es «La estrella» de la portada.</p>
          }
        </section>
      }
    </adm-sheet>
  `,
})
export class ProductOrderSheet implements OnInit {
  private readonly productService = inject(ProductService);
  private readonly zone = inject(NgZone);
  private readonly injector = inject(Injector);
  private readonly sheet = viewChild(AdmSheet);

  readonly products = input.required<Product[]>();
  readonly campaigns = input.required<Campaign[]>();
  /** Quedó guardado: hay que volver a leer los productos. */
  readonly saved = output<void>();
  readonly closed = output<void>();

  /** Solo donde hay algo que ordenar. Al abrir se toma una foto: actualizar la lista de atrás no la mueve. */
  readonly groups = signal<StoreGroup[]>([]);
  private seen: StoreGroup[] = [];
  private readonly dirty = computed(() => this.groups().some((g, i) => idsOf(g) !== idsOf(this.seen[i])));

  readonly saving = signal(false);
  readonly error = signal<string | null>(null);
  /** Lo que anuncia el lector de pantalla al subir o bajar un producto. */
  readonly moved = signal('');

  private drag: Drag | null = null;
  private settling: { row: HTMLElement; timer: ReturnType<typeof setTimeout> } | null = null;
  private destroyed = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.finishSettling();
      if (this.drag) {
        cancelAnimationFrame(this.drag.frame);
      }
    });
  }

  ngOnInit(): void {
    this.seen = storeGroups(this.products(), this.campaigns()).filter((g) => g.products.length > 1);
    this.groups.set(this.seen);
  }

  readonly canClose = (): true | Promise<boolean> => !this.dirty() || admAsk(DISCARD_QUESTION);

  photo(product: Product): string {
    return productPhotoUrl(product, 200, 200);
  }

  nameOf(product: Product): string {
    return [product.name, product.description].filter(Boolean).join(', ');
  }

  move(key: string, from: number, to: number): void {
    if (from === to) {
      return;
    }
    this.groups.update((groups) =>
      groups.map((group) => {
        if (group.key !== key) {
          return group;
        }
        const products = [...group.products];
        products.splice(to, 0, ...products.splice(from, 1));
        this.moved.set(`${this.nameOf(products[to])}: ${to + 1} de ${products.length}`);
        return { ...group, products };
      }),
    );
  }

  step(event: Event, key: string, index: number, by: 1 | -1): void {
    const button = event.currentTarget as HTMLElement;
    if (this.saving() || this.drag || button.getAttribute('aria-disabled') === 'true') {
      return;
    }
    this.move(key, index, index + by);
    // Al cambiar de lugar la fila pierde el foco.
    afterNextRender(
      () => {
        button.focus({ preventScroll: true });
        button.closest('li')?.scrollIntoView({ block: 'nearest' });
      },
      { injector: this.injector },
    );
  }

  // ---------------------------------------------------------------------
  // Arrastre
  // ---------------------------------------------------------------------

  grab(event: PointerEvent, key: string, from: number): void {
    if (this.drag || this.saving() || event.button !== 0) {
      return;
    }
    event.preventDefault();
    this.finishSettling();
    const handle = event.currentTarget as HTMLElement;
    const row = handle.closest('li')!;
    const list = row.parentElement!;
    const rows = [...list.children] as HTMLElement[];
    const scroller = row.closest<HTMLElement>('.adm-sheet-body')!;
    const drag: Drag = {
      row, rows, scroller, from,
      boxes: rows.map((r) => ({ top: r.offsetTop, height: r.offsetHeight })),
      pointerId: event.pointerId,
      to: from,
      startY: event.clientY,
      startScroll: scroller.scrollTop,
      y: event.clientY,
      dy: 0,
      frame: 0,
      time: performance.now(),
    };
    this.drag = drag;
    handle.setPointerCapture(event.pointerId);
    list.classList.add('adm-order-moving');
    row.classList.add('adm-order-lifted');
    navigator.vibrate?.(8);

    const release = (cancelled: boolean): void => {
      listeners.abort();
      cancelAnimationFrame(drag.frame);
      this.drop(drag, key, cancelled ? from : drag.to);
    };
    const listeners = new AbortController();
    const own = (type: 'pointermove' | 'pointerup' | 'pointercancel', run: (e: PointerEvent) => void): void =>
      handle.addEventListener(type, (e) => e.pointerId === drag.pointerId && run(e), { signal: listeners.signal });
    this.zone.runOutsideAngular(() => {
      own('pointermove', (e) => (drag.y = e.clientY));
      own('pointerup', (e) => {
        drag.y = e.clientY;
        this.follow(drag);
        release(false);
      });
      own('pointercancel', () => release(true));
      const tick = (time: number): void => {
        this.autoScroll(drag, Math.min(32, Math.max(0, time - drag.time)));
        drag.time = time;
        this.follow(drag);
        drag.frame = requestAnimationFrame(tick);
      };
      drag.frame = requestAnimationFrame(tick);
    });
  }

  /** Hasta dónde puede ir la fila sin salirse de su grupo. */
  private limits({ boxes, from }: Drag): [number, number] {
    const last = boxes[boxes.length - 1];
    return [boxes[0].top - boxes[from].top, last.top + last.height - boxes[from].top - boxes[from].height];
  }

  private autoScroll(drag: Drag, ms: number): void {
    const { scroller, y, dy } = drag;
    const [min, max] = this.limits(drag);
    const top = scroller.querySelector('.adm-sheet-bar')!.getBoundingClientRect().bottom + EDGE / 2;
    const bottom = scroller.getBoundingClientRect().bottom - EDGE;
    // Con la fila ya en la punta de su grupo no hay a dónde seguir.
    const push = y < top && dy > min ? (y - top) / EDGE : y > bottom && dy < max ? (y - bottom) / EDGE : 0;
    if (push) {
      scroller.scrollTop += Math.max(-1, Math.min(1, push)) * EDGE_SPEED * ms;
    }
  }

  /** La fila sigue el dedo y las demás le abren campo. */
  private follow(drag: Drag): void {
    const { row, rows, boxes, from, scroller } = drag;
    const [min, max] = this.limits(drag);
    const dy = Math.min(max, Math.max(min, drag.y - drag.startY + scroller.scrollTop - drag.startScroll));
    drag.dy = dy;
    row.style.transform = `translateY(${dy}px) scale(1.02)`;

    const top = boxes[from].top + dy;
    const bottom = top + boxes[from].height;
    const middle = (i: number): number => boxes[i].top + boxes[i].height / 2;
    let to = from;
    while (to < boxes.length - 1 && dy > 0 && bottom > middle(to + 1)) to++;
    while (to > 0 && dy < 0 && top < middle(to - 1)) to--;
    if (to !== drag.to) {
      drag.to = to;
      rows.forEach((other, i) => {
        if (i !== from) {
          const shift = i > from && i <= to ? -1 : i < from && i >= to ? 1 : 0;
          other.style.transform = shift ? `translateY(${shift * boxes[from].height}px)` : '';
        }
      });
    }
  }

  /** El orden cambia al soltar; la fila llega a su lugar desde donde quedó. */
  private drop(drag: Drag, key: string, to: number): void {
    const { row, rows, boxes, from, dy } = drag;
    this.drag = null;
    this.zone.run(() => this.move(key, from, to));
    row.parentElement?.classList.remove('adm-order-moving');
    rows.forEach((other) => (other.style.transform = ''));
    row.style.transform = `translateY(${boxes[from].top + dy - row.offsetTop}px) scale(1.02)`;
    void row.offsetHeight; // fuerza el primer cuadro antes de animar
    row.classList.add('adm-order-settling');
    row.style.transform = '';
    this.settling = { row, timer: setTimeout(() => this.finishSettling(), SETTLE_MS) };
  }

  private finishSettling(): void {
    if (this.settling) {
      clearTimeout(this.settling.timer);
      this.settling.row.classList.remove('adm-order-lifted', 'adm-order-settling');
      this.settling = null;
    }
  }

  // ---------------------------------------------------------------------
  // Guardar
  // ---------------------------------------------------------------------

  async save(): Promise<void> {
    if (this.saving() || this.drag) {
      return;
    }
    if (!this.dirty()) {
      this.sheet()?.dismiss();
      return;
    }
    this.saving.set(true);
    this.error.set(null);
    try {
      // Sobre lo de ahora: otra persona pudo ordenar, crear o borrar mientras tanto.
      const now = storeGroups(await this.productService.getAll(), this.campaigns());
      if (this.destroyed) {
        return;
      }
      const changes = await this.changesOver(now);
      if (!changes || this.destroyed) {
        return;
      }
      if (changes.length > 0) {
        await this.productService.saveOrder(changes);
      }
      if (!this.destroyed) {
        this.saved.emit();
        this.sheet()?.dismiss();
      }
    } catch (err) {
      console.error('No se pudo guardar el orden de los productos', err);
      this.error.set('No se pudo guardar el orden. Revisa la conexión e inténtalo de nuevo.');
    } finally {
      this.saving.set(false);
    }
  }

  /**
   * Los productos de los grupos que ordenó esta persona, en su orden. Si otra
   * también cambió uno de esos grupos, pregunta; `null` es que no eligió.
   */
  private async changesOver(now: StoreGroup[]): Promise<string[] | null> {
    const current = new Map(now.map((g) => [g.key, g]));
    const orders = (groups: StoreGroup[]): Record<string, string> =>
      Object.fromEntries(
        this.seen.map(({ key, products }, i) => {
          // Lo creado o borrado mientras tanto no cuenta como otro orden.
          const both = new Set(products.map((p) => p.id).filter((id) => current.get(key)?.products.some((p) => p.id === id)));
          return [key, (groups === now ? (current.get(key)?.products ?? []) : groups[i].products).map((p) => p.id).filter((id) => both.has(id)).join()];
        }),
      );
    const fields = Object.fromEntries(this.seen.map((g): [string, FieldText] => [g.key, { label: `el orden de «${g.label}»`, show: () => '' }]));
    const changes = await ownChanges(orders(this.seen), orders(this.groups()), orders(now), fields);
    return changes && Object.values(changes).flatMap((ids) => ids!.split(','));
  }
}

function idsOf(group: StoreGroup): string {
  return group.products.map((p) => p.id).join();
}
