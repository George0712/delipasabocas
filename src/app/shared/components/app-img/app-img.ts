import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  input,
  output,
  signal,
} from '@angular/core';

/**
 * Imagen con estado vacío: si no hay URL o la foto no carga, muestra un
 * marcador con el ícono de la marca en el mismo lugar y tamaño, en vez
 * del ícono de imagen rota del navegador.
 *
 * El host usa `display: contents`, así que la <img> (o el marcador) se
 * posiciona igual que una <img> puesta directamente en el contenedor.
 */
@Component({
  selector: 'app-img',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display: contents' },
  template: `
    @if (showImage()) {
      <img
        [class]="imgClass()"
        [src]="src()"
        [attr.srcset]="srcset() || null"
        [attr.sizes]="sizes() || null"
        [alt]="alt()"
        [attr.loading]="priority() ? 'eager' : 'lazy'"
        [attr.fetchpriority]="priority() ? 'high' : null"
        decoding="async"
        (load)="loaded.emit()"
        (error)="failed.set(true)"
      />
    } @else {
      <span
        [class]="emptyClasses()"
        [attr.role]="alt() ? 'img' : null"
        [attr.aria-label]="alt() || null"
        [attr.aria-hidden]="alt() ? null : 'true'"
      >
        <svg class="app-img-empty-icon" viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M7 31.5h34a17 17 0 0 0-34 0Z" />
          <path d="M12.6 19.6l2 2.2M18.4 15.8l1 2.7M24 14.5v2.9M29.6 15.8l-1 2.7M35.4 19.6l-2 2.2" />
          <path d="M5 36.5h38" opacity=".45" />
        </svg>
        @if (label()) {
          <span class="app-img-empty-label">{{ label() }}</span>
        }
      </span>
    }
  `,
})
export class AppImg {
  readonly src = input<string | null | undefined>('');
  readonly alt = input('');
  readonly srcset = input('');
  readonly sizes = input('');
  /** Clases para la <img> y su marcador (por ejemplo, el tamaño del thumb). */
  readonly imgClass = input('');
  /** Fondo del marcador: claro (tarjetas) u oscuro (debajo de textos blancos). */
  readonly tone = input<'light' | 'dark'>('light');
  /** Texto opcional bajo el ícono, para espacios grandes. */
  readonly label = input('');
  /** Imagen principal de la pantalla: carga inmediata y prioritaria. */
  readonly priority = input(false);

  readonly loaded = output<void>();

  readonly failed = signal(false);

  readonly showImage = computed(() => !!this.src()?.trim() && !this.failed());

  readonly emptyClasses = computed(
    () =>
      `app-img-empty app-img-empty-${this.tone()} ${this.imgClass()}`.trim(),
  );

  constructor() {
    // Una URL nueva merece otro intento.
    effect(() => {
      this.src();
      this.failed.set(false);
    });
  }
}
