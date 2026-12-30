import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  input,
  NgZone,
  output,
  viewChild,
} from '@angular/core';
import { NavigationSkipped, Router, Scroll } from '@angular/router';

/** Curva de las hojas de iOS: arranca rápido y se asienta suave. */
const EASE = 'cubic-bezier(0.32, 0.72, 0, 1)';
const ENTER_MS = 420;
const LEAVE_MS = 280;
const SNAP_MS = 380;
/** Por debajo de este ancho se comporta como hoja inferior (igual que el CSS). */
const SHEET_QUERY = '(max-width: 639.98px)';
/** Fracción de la altura que hay que arrastrar para cerrar. */
const CLOSE_RATIO = 0.25;
/** Velocidad (px/ms) de un "lanzamiento" hacia abajo que cierra aunque sea corto. */
const FLING_VELOCITY = 0.55;

/** Hojas abiertas, la última es la de arriba. */
const openSheets: number[] = [];
/**
 * Arranca distinto en cada carga: el historial conserva entradas de hojas
 * de antes de recargar y un id repetido las confundía con la hoja actual.
 */
let sheetSeq = Date.now();

interface Sample {
  y: number;
  t: number;
}

/**
 * Velocidad (px/ms) al soltar, con los últimos ~100 ms del gesto. Si el dedo
 * se quedó quieto antes de soltar, no hay lanzamiento.
 */
function releaseVelocity(samples: Sample[], now: number): number {
  const last = samples[samples.length - 1];
  if (!last || now - last.t > 120) {
    return 0;
  }
  let first = samples[samples.length - 2];
  for (let i = samples.length - 2; i >= 0 && last.t - samples[i].t <= 100; i--) {
    first = samples[i];
  }
  return first && last.t > first.t ? (last.y - first.y) / (last.t - first.t) : 0;
}

/** Lleva a un campo de la hoja abierta, a la vista y con el teclado listo. */
export function focusSheetField(control: string): void {
  const field = document.querySelector<HTMLElement>(`adm-sheet [formControlName="${control}"]`);
  field?.focus({ preventScroll: true });
  field?.scrollIntoView({ block: 'center' });
}

/**
 * Hoja inferior del panel con gestos nativos: se arrastra desde la manija o
 * desde el contenido cuando está arriba del todo, sigue el dedo con
 * resistencia, se cierra con un lanzamiento hacia abajo, con el fondo, con
 * Escape o con el botón "atrás" del celular. En pantallas anchas es un modal.
 *
 * El padre la muestra con @if y la quita en (closed), que llega después de la
 * animación de salida. Para cerrarla desde un botón: dismiss(), o
 * requestClose() si puede haber algo sin guardar (`canClose`).
 */
@Component({
  selector: 'adm-sheet',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="adm-modal-overlay" role="dialog" aria-modal="true" [attr.aria-labelledby]="labelledBy() || null">
      <div #backdrop class="adm-modal-backdrop" (click)="requestClose()" aria-hidden="true"></div>
      <div #panel class="adm-sheet" tabindex="-1">
        <div class="adm-sheet-grip" data-sheet-grip aria-hidden="true"><span></span></div>
        <div #body class="adm-sheet-body">
          <ng-content />
        </div>
      </div>
    </div>
  `,
})
export class AdmSheet {
  readonly labelledBy = input<string>();
  /** Se mira cuando la persona la cierra (✕, fondo, arrastre, «atrás»); con `false` sigue abierta. */
  readonly canClose = input<() => true | Promise<boolean>>();
  readonly closed = output<void>();

  private readonly zone = inject(NgZone);
  private readonly router = inject(Router);
  private readonly panel = viewChild.required<ElementRef<HTMLElement>>('panel');
  private readonly backdrop = viewChild.required<ElementRef<HTMLElement>>('backdrop');
  private readonly body = viewChild.required<ElementRef<HTMLElement>>('body');

  private readonly id = ++sheetSeq;
  /** Ya se va: lo que se escriba en ella no se alcanza a leer. */
  closing = false;
  private asking = false;
  private historyEntry = false;
  private popped = Promise.resolve();
  private destroyed = false;
  private leaveTimer: ReturnType<typeof setTimeout> | null = null;

  // Estado del gesto.
  private tracking = false;
  private dragging = false;
  private fromGrip = false;
  private startX = 0;
  private startY = 0;
  private offset = 0;
  private samples: Sample[] = [];
  private pointerId: number | null = null;

  constructor() {
    const destroyRef = inject(DestroyRef);
    const cleanups: (() => void)[] = [];

    // Al cerrar, el foco vuelve al botón que la abrió (teclado y VoiceOver).
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    openSheets.push(this.id);
    document.documentElement.classList.add('adm-sheet-open');

    afterNextRender(() => {
      this.zone.runOutsideAngular(() => {
        const panel = this.panel().nativeElement;
        const backdrop = this.backdrop().nativeElement;
        const listen = <K extends keyof HTMLElementEventMap>(
          target: HTMLElement | Window | Document,
          type: K | string,
          handler: (event: never) => void,
          options?: AddEventListenerOptions,
        ): void => {
          target.addEventListener(type, handler as EventListener, options);
          cleanups.push(() => target.removeEventListener(type, handler as EventListener, options));
        };

        listen(panel, 'touchstart', (e: TouchEvent) => this.onTouchStart(e), { passive: true });
        listen(panel, 'touchmove', (e: TouchEvent) => this.onTouchMove(e), { passive: false });
        listen(panel, 'touchend', () => this.onRelease());
        listen(panel, 'touchcancel', () => this.onRelease());
        listen(panel, 'pointerdown', (e: PointerEvent) => this.onPointerDown(e));
        listen(panel, 'pointermove', (e: PointerEvent) => this.onPointerMove(e));
        listen(panel, 'pointerup', (e: PointerEvent) => this.onPointerUp(e));
        listen(panel, 'pointercancel', (e: PointerEvent) => this.onPointerUp(e));
        // El fondo no debe desplazar la página de atrás.
        listen(backdrop, 'touchmove', (e: TouchEvent) => e.preventDefault(), { passive: false });
        listen(document, 'keydown', (e: KeyboardEvent) => {
          if (e.key === 'Escape' && this.isTopmost()) {
            e.preventDefault(); // si no, la misma tecla cierra la pregunta apenas sale
            this.zone.run(() => this.requestClose());
          }
        });
        listen(window, 'popstate', () => this.onPopState());

        this.enter();
        panel.focus({ preventScroll: true });
      });
      this.pushHistoryEntry();
    });

    destroyRef.onDestroy(() => {
      this.destroyed = true;
      cleanups.forEach((fn) => fn());
      if (this.leaveTimer) {
        clearTimeout(this.leaveTimer);
      }
      openSheets.splice(openSheets.indexOf(this.id), 1);
      if (openSheets.length === 0) {
        document.documentElement.classList.remove('adm-sheet-open');
      }
      if (opener?.isConnected && opener !== document.body) {
        opener.focus({ preventScroll: true });
      }
      // Si el padre la quitó sin pasar por dismiss(), se limpia la entrada del historial.
      if (this.historyEntry && this.ownsHistoryTop()) {
        this.historyEntry = false;
        this.popHistoryEntry();
      }
    });
  }

  /** La cierra la persona: antes, `canClose` puede preguntar. */
  requestClose(leftHistory = false): void {
    const answer = this.closing || this.asking ? false : (this.canClose()?.() ?? true);
    if (answer === true) {
      this.dismiss();
      return;
    }
    if (leftHistory && !this.closing) {
      // «Atrás» ya quitó su entrada: vuelve a ponerla mientras sigue abierta.
      this.pushHistoryEntry();
    }
    if (answer) {
      this.asking = true;
      void answer.then((close) => {
        this.asking = false;
        if (close && !this.destroyed) {
          this.dismiss();
        }
      });
    }
  }

  /** Cierra con animación y luego emite (closed). */
  dismiss(): void {
    if (this.closing) {
      return;
    }
    this.closing = true;
    this.releaseHistoryEntry();
    this.animateOut();
  }

  // ---------------------------------------------------------------------
  // Animaciones
  // ---------------------------------------------------------------------

  private get isSheet(): boolean {
    return matchMedia(SHEET_QUERY).matches;
  }

  private get reducedMotion(): boolean {
    return matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  private enter(): void {
    const panel = this.panel().nativeElement;
    const backdrop = this.backdrop().nativeElement;
    if (this.reducedMotion) {
      return;
    }
    panel.style.transition = 'none';
    backdrop.style.transition = 'none';
    panel.style.transform = this.isSheet ? 'translateY(100%)' : 'translateY(0.75rem) scale(0.97)';
    if (!this.isSheet) {
      panel.style.opacity = '0';
    }
    backdrop.style.opacity = '0';
    void panel.offsetHeight; // fuerza el primer cuadro antes de animar
    const ms = this.isSheet ? ENTER_MS : 260;
    panel.style.transition = `transform ${ms}ms ${EASE}, opacity ${ms}ms ease`;
    backdrop.style.transition = `opacity ${ms}ms ease`;
    panel.style.transform = '';
    panel.style.opacity = '';
    backdrop.style.opacity = '';
  }

  private animateOut(): void {
    const panel = this.panel().nativeElement;
    const backdrop = this.backdrop().nativeElement;
    const ms = this.reducedMotion ? 0 : LEAVE_MS;
    panel.style.transition = `transform ${ms}ms ${EASE}, opacity ${ms}ms ease`;
    backdrop.style.transition = `opacity ${ms}ms ease`;
    if (this.isSheet) {
      panel.style.transform = 'translateY(100%)';
    } else {
      panel.style.transform = 'translateY(0.5rem) scale(0.97)';
      panel.style.opacity = '0';
    }
    backdrop.style.opacity = '0';
    // También espera al historial: si no, la entrada de una hoja que se abra
    // enseguida sería la que se quita.
    this.leaveTimer = setTimeout(
      () => void this.popped.then(() => this.destroyed || this.zone.run(() => this.closed.emit())),
      ms,
    );
  }

  private snapBack(): void {
    const panel = this.panel().nativeElement;
    const backdrop = this.backdrop().nativeElement;
    panel.style.transition = `transform ${SNAP_MS}ms ${EASE}`;
    backdrop.style.transition = `opacity ${SNAP_MS}ms ease`;
    panel.style.transform = '';
    backdrop.style.opacity = '';
  }

  private follow(dy: number): void {
    const panel = this.panel().nativeElement;
    const height = panel.offsetHeight || 1;
    // Hacia arriba ofrece resistencia, como una hoja real.
    const y = dy >= 0 ? dy : -Math.sqrt(-dy) * 3;
    this.offset = dy;
    panel.style.transform = `translateY(${y}px)`;
    this.backdrop().nativeElement.style.opacity = String(Math.max(0, 1 - Math.max(0, dy) / height));
  }

  // ---------------------------------------------------------------------
  // Gesto táctil
  // ---------------------------------------------------------------------

  private onTouchStart(event: TouchEvent): void {
    if (this.closing || event.touches.length !== 1 || !this.isSheet) {
      this.tracking = false;
      return;
    }
    const touch = event.touches[0];
    this.begin(touch.clientX, touch.clientY, event.target as HTMLElement);
  }

  private onTouchMove(event: TouchEvent): void {
    if (!this.tracking || event.touches.length !== 1) {
      return;
    }
    const touch = event.touches[0];
    if (this.move(touch.clientX, touch.clientY, event.target as HTMLElement)) {
      event.preventDefault();
    }
  }

  // Con mouse o lápiz solo se arrastra desde la manija.
  private onPointerDown(event: PointerEvent): void {
    if (event.pointerType === 'touch' || this.closing || !this.isSheet) {
      return;
    }
    const target = event.target as HTMLElement;
    if (!target.closest('[data-sheet-grip]')) {
      return;
    }
    this.pointerId = event.pointerId;
    this.panel().nativeElement.setPointerCapture(event.pointerId);
    this.begin(event.clientX, event.clientY, target);
  }

  private onPointerMove(event: PointerEvent): void {
    if (event.pointerId === this.pointerId) {
      this.move(event.clientX, event.clientY, event.target as HTMLElement);
    }
  }

  private onPointerUp(event: PointerEvent): void {
    if (event.pointerId === this.pointerId) {
      this.pointerId = null;
      this.onRelease();
    }
  }

  private begin(x: number, y: number, target: HTMLElement): void {
    this.tracking = true;
    this.dragging = false;
    this.fromGrip = !!target.closest('[data-sheet-grip]');
    this.startX = x;
    this.startY = y;
    this.offset = 0;
    this.samples = [{ y, t: performance.now() }];
  }

  /** Devuelve true si el gesto es de la hoja (hay que bloquear el scroll nativo). */
  private move(x: number, y: number, target: HTMLElement): boolean {
    const dx = x - this.startX;
    const dy = y - this.startY;

    if (!this.dragging) {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) {
        return false;
      }
      const vertical = Math.abs(dy) > Math.abs(dx);
      if (!vertical || (!this.fromGrip && (dy < 0 || this.canScrollUp(target)))) {
        // Es un scroll del contenido o un gesto horizontal: no es de la hoja.
        this.tracking = false;
        return false;
      }
      this.dragging = true;
      this.startY = y; // sin salto al empezar a arrastrar
      this.panel().nativeElement.style.transition = 'none';
      this.backdrop().nativeElement.style.transition = 'none';
      (document.activeElement as HTMLElement | null)?.blur?.();
    }

    this.samples.push({ y, t: performance.now() });
    if (this.samples.length > 12) {
      this.samples.shift();
    }
    this.follow(y - this.startY);
    return true;
  }

  private onRelease(): void {
    if (!this.tracking) {
      return;
    }
    this.tracking = false;
    if (!this.dragging) {
      return;
    }
    this.dragging = false;

    const velocity = releaseVelocity(this.samples, performance.now());
    const height = this.panel().nativeElement.offsetHeight || 1;
    const shouldClose =
      this.offset > height * CLOSE_RATIO || (velocity > FLING_VELOCITY && this.offset > 24);

    if (!shouldClose || this.canClose()) {
      this.snapBack();
    }
    if (shouldClose) {
      this.zone.run(() => this.requestClose());
    }
  }

  /** ¿Algún contenedor entre el dedo y la hoja todavía puede subir su scroll? */
  private canScrollUp(target: HTMLElement): boolean {
    const stop = this.panel().nativeElement;
    for (let el: HTMLElement | null = target; el && el !== stop; el = el.parentElement) {
      if (el.scrollTop > 0) {
        const overflowY = getComputedStyle(el).overflowY;
        if (overflowY === 'auto' || overflowY === 'scroll' || el.tagName === 'TEXTAREA') {
          return true;
        }
      }
    }
    return false;
  }

  // ---------------------------------------------------------------------
  // Botón "atrás" del celular
  // ---------------------------------------------------------------------

  private pushHistoryEntry(): void {
    const state = (history.state ?? {}) as Record<string, unknown>;
    history.pushState({ ...state, admSheet: this.id }, '');
    this.historyEntry = true;
  }

  private releaseHistoryEntry(): void {
    if (this.historyEntry && this.ownsHistoryTop()) {
      this.historyEntry = false;
      this.popHistoryEntry();
    }
  }

  private popHistoryEntry(): void {
    this.holdScroll();
    this.popped = new Promise((resolve) => {
      const done = (): void => {
        window.removeEventListener('popstate', done);
        resolve();
      };
      window.addEventListener('popstate', done);
      setTimeout(done, 500);
    });
    history.back();
  }

  /**
   * Para el router, quitar la entrada de la hoja es volver a la misma
   * dirección y sube la página al inicio: se deja donde estaba.
   */
  private holdScroll(): void {
    const top = window.scrollY;
    const sub = this.router.events.subscribe((event) => {
      if (event instanceof Scroll && event.routerEvent instanceof NavigationSkipped) {
        sub.unsubscribe();
        // Justo después de que el router la mueva, antes de pintar.
        queueMicrotask(() => window.scrollTo({ top, behavior: 'instant' }));
      }
    });
    setTimeout(() => sub.unsubscribe(), 1000);
  }

  private ownsHistoryTop(): boolean {
    return (history.state as { admSheet?: number } | null)?.admSheet === this.id;
  }

  private onPopState(): void {
    if (this.historyEntry && !this.ownsHistoryTop()) {
      // El usuario pulsó "atrás": la entrada ya salió del historial.
      this.holdScroll();
      this.historyEntry = false;
      this.zone.run(() => this.requestClose(true));
    }
  }

  private isTopmost(): boolean {
    return openSheets[openSheets.length - 1] === this.id;
  }
}
