import { ChangeDetectionStrategy, Component, input, OnDestroy, signal } from '@angular/core';

/**
 * Un dato para pegar en otra app (número de Nequi, cuenta, valor) con su
 * botón «Copiar». En el celular el cliente paga desde el mismo teléfono:
 * copiar es más rápido y seguro que memorizar o escanear.
 */
@Component({
  selector: 'app-copy-field',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="app-copy-field">
      <div class="min-w-0">
        <p class="app-text-muted text-xs">{{ label() }}</p>
        <!-- Nunca cortado: es la cuenta o el valor a pagar -->
        <p class="app-copy-value app-text break-words text-lg font-bold tabular-nums" [class.select-all]="failed()">{{ display() || value() }}</p>
        @if (failed()) {
          <p class="text-xs text-red-700">No pudimos copiarlo: mantén presionado el dato para copiarlo.</p>
        }
      </div>
      <button
        type="button"
        class="app-copy-btn"
        [class.app-copy-btn-done]="copied()"
        [attr.aria-label]="copied() ? label() + ' copiado' : 'Copiar ' + label().toLowerCase()"
        (click)="copy()"
      >
        @if (copied()) {
          <svg viewBox="0 0 24 24" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 13l4 4L19 7" /></svg>
          Copiado
        } @else {
          <svg viewBox="0 0 24 24" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8.5" y="8.5" width="11" height="11" rx="2" /><path d="M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5" /></svg>
          Copiar
        }
      </button>
      <span class="sr-only" aria-live="polite">{{ copied() ? 'Copiado' : '' }}</span>
    </div>
  `,
  styles: `
    .app-copy-field {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.75rem;
      padding: 0.7rem 0;
    }
    :host(:not(:first-of-type)) .app-copy-field {
      border-top: 1px solid var(--app-border);
    }
    .app-copy-btn {
      display: inline-flex;
      flex-shrink: 0;
      align-items: center;
      gap: 0.35rem;
      min-height: 2.5rem;
      border-radius: 9999px;
      border: 1px solid color-mix(in srgb, var(--app-primary) 30%, transparent);
      background: color-mix(in srgb, var(--app-primary) 8%, transparent);
      padding: 0 0.95rem;
      font-size: 0.8rem;
      font-weight: 600;
      color: var(--app-primary);
      transition: transform 0.15s ease, background-color 0.2s ease;
    }
    .app-copy-btn:active {
      transform: scale(0.96);
    }
    .app-copy-btn-done {
      border-color: #86efac;
      background: #f0fdf4;
      color: #166534;
    }
    @media (max-width: 359px) {
      .app-copy-field {
        gap: 0.5rem;
      }
      .app-copy-value {
        font-size: 1.05rem;
      }
      .app-copy-btn {
        padding: 0 0.6rem;
      }
      .app-copy-btn svg {
        display: none;
      }
    }
  `,
})
export class CopyField implements OnDestroy {
  /** Lo que se ve: "Número Nequi", "Valor a pagar". */
  readonly label = input.required<string>();
  /** Lo que se copia, tal como lo pide la otra app (solo dígitos). */
  readonly value = input.required<string>();
  /** Cómo se muestra, si es distinto de lo que se copia ("$ 18.000"). */
  readonly display = input<string>('');

  readonly copied = signal(false);
  readonly failed = signal(false);
  private timer: ReturnType<typeof setTimeout> | null = null;

  async copy(): Promise<void> {
    const ok = await this.writeClipboard(this.value());
    // Nunca decir «Copiado» si no copió: el cliente pegaría otro valor en su banco.
    this.failed.set(!ok);
    this.copied.set(ok);
    if (!ok) {
      return;
    }
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(() => this.copied.set(false), 2000);
  }

  private async writeClipboard(text: string): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Safari sin permiso: copia con una selección temporal.
      const field = document.createElement('textarea');
      field.value = text;
      field.setAttribute('readonly', '');
      field.style.position = 'fixed';
      field.style.opacity = '0';
      document.body.appendChild(field);
      field.select();
      field.setSelectionRange(0, text.length);
      let ok = false;
      try {
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      }
      field.remove();
      return ok;
    }
  }

  ngOnDestroy(): void {
    if (this.timer) {
      clearTimeout(this.timer);
    }
  }
}
