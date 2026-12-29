import {
  ChangeDetectionStrategy,
  Component,
  HostListener,
  input,
  signal,
} from '@angular/core';

import { DialogFocus } from '../../directives/dialog-focus';

@Component({
  selector: 'app-qr-image',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DialogFocus],
  template: `
    @if (failed()) {
      <div class="app-qr-empty" role="img" [attr.aria-label]="alt() + ' no disponible'">
        <svg viewBox="0 0 24 24" class="h-8 w-8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="3.5" width="6" height="6" rx="1.2" /><rect x="14.5" y="3.5" width="6" height="6" rx="1.2" /><rect x="3.5" y="14.5" width="6" height="6" rx="1.2" /><path d="M14.5 14.5h2.5v2.5M20.5 14.5v.01M14.5 20.5h.01M18 18h2.5v2.5" /></svg>
        <p class="app-text text-sm font-semibold">El código QR no cargó</p>
        <p class="app-text-muted text-xs">Puedes pagar al número que ves abajo.</p>
      </div>
    } @else {
    <div class="flex flex-col items-center gap-2">
      <button
        type="button"
        (click)="open()"
        class="app-card app-card-interactive w-full max-w-[min(100%,20rem)] p-3"
        [attr.aria-label]="'Ampliar ' + alt()"
      >
        <img
          [src]="src()"
          [alt]="alt()"
          width="320"
          height="320"
          loading="eager"
          decoding="async"
          class="qr-code mx-auto block w-full max-w-[18rem] bg-white"
          (error)="failed.set(true)"
        />
      </button>
      <p class="app-text-muted text-center text-xs">
        Toca el código para verlo en grande y escanearlo más fácil
      </p>
    </div>
    }

    @if (expanded()) {
      <div class="app-modal-overlay z-50 flex items-center justify-center p-6" appDialogFocus role="dialog" aria-modal="true" [attr.aria-label]="alt()" (click)="close()">
        <div class="app-card w-full max-w-sm p-4" (click)="$event.stopPropagation()">
          <img [src]="src()" [alt]="alt()" class="qr-code mx-auto block w-full bg-white" />
          <p class="app-text-muted mt-3 text-center text-sm">Escanea con la cámara de Nequi</p>
          <button type="button" (click)="close()" class="app-btn-primary mt-4 w-full">Cerrar</button>
        </div>
      </div>
    }
  `,
  styles: `
    .app-qr-empty {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 0.35rem;
      margin-inline: auto;
      max-width: 20rem;
      border-radius: 1.25rem;
      border: 1px dashed var(--app-border);
      background: var(--app-bg-subtle);
      padding: 1.5rem 1rem;
      text-align: center;
      color: var(--app-text-muted);
    }

    .qr-code {
      image-rendering: -webkit-optimize-contrast;
      image-rendering: crisp-edges;
    }
  `,
})
export class QrImage {
  readonly src = input.required<string>();
  readonly alt = input<string>('Código QR');

  readonly expanded = signal(false);
  /** La imagen del QR no cargó: se ofrece pagar con el número. */
  readonly failed = signal(false);

  @HostListener('document:keydown.escape')
  onEscape(): void {
    this.close();
  }

  open(): void {
    this.expanded.set(true);
  }

  close(): void {
    this.expanded.set(false);
  }
}

