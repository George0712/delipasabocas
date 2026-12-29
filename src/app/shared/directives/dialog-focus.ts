import { afterRenderEffect, Directive, ElementRef, inject, input, OnDestroy } from '@angular/core';

const FOCUSABLE = 'button:not([disabled]):not([tabindex="-1"]), a[href], input:not([disabled]), [tabindex="0"]';

/**
 * Foco de una hoja o ventana: entra al abrirse (el lector de pantalla la anuncia), no se sale con
 * Tab a lo que quedó detrás y vuelve a donde estaba al cerrarse.
 */
@Directive({
  selector: '[appDialogFocus]',
  host: { tabindex: '-1', style: 'outline: none', '(keydown.tab)': 'trap($event)', '(keydown.shift.tab)': 'trap($event)' },
})
export class DialogFocus implements OnDestroy {
  /** Abierta o no, para las hojas que siempre están en la página. */
  readonly active = input(true, { alias: 'appDialogFocus', transform: (v: boolean | '') => v !== false });
  /** A dónde vuelve el foco. Sin esto, a lo que lo tenía al abrirse. */
  readonly returnTo = input<HTMLElement | null>(null, { alias: 'appDialogFocusReturn' });

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private opener: HTMLElement | null = null;
  private inside = false;

  constructor() {
    afterRenderEffect(() => (this.active() ? this.enter() : this.leave()));
  }

  ngOnDestroy(): void {
    this.leave();
  }

  protected trap(event: Event): void {
    const items = Array.from(this.host.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent);
    if (!items.length) {
      event.preventDefault();
      return;
    }
    const back = (event as KeyboardEvent).shiftKey;
    const current = document.activeElement;
    if (current === (back ? items[0] : items[items.length - 1]) || (back && current === this.host)) {
      event.preventDefault();
      items[back ? items.length - 1 : 0].focus();
    }
  }

  private enter(): void {
    if (this.inside) {
      return;
    }
    this.inside = true;
    this.opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.host.focus({ preventScroll: true });
  }

  private leave(): void {
    if (!this.inside) {
      return;
    }
    this.inside = false;
    // Si el foco ya se movió a otra parte a propósito, no se le quita.
    const current = document.activeElement;
    if (!current || current === document.body || this.host.contains(current)) {
      (this.returnTo() ?? this.opener)?.focus({ preventScroll: true });
    }
  }
}
