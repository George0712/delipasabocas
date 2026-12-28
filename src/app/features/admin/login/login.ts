import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import {
  FormBuilder,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';

import { adminReturnUrl } from '../../../core/guards/admin-guest.guard';
import { AuthService, SignInError, SignInProblem } from '../../../core/services/auth.service';
import { AdminThemeService } from '../../../core/services/admin-theme.service';

const SIGN_IN_PROBLEMS: Record<SignInProblem, string> = {
  credentials: 'Correo o contraseña incorrectos. Inténtalo de nuevo.',
  too_many: 'Demasiados intentos seguidos. Espera unos minutos e inténtalo de nuevo.',
  connection: 'No pudimos conectarnos. Revisa tu internet e inténtalo de nuevo.',
};

@Component({
  selector: 'app-login',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule],
  template: `
    <div class="admin-shell adm-login" [attr.data-theme]="theme.theme()">
      <section class="adm-login-visual" aria-hidden="true">
        <img src="/images/hero-picada-600.webp" srcset="/images/hero-picada-600.webp 600w, /images/hero-picada.webp 1200w" sizes="(min-width: 1024px) 55vw, 100vw" alt="" />
        <div>
          <p class="adm-eyebrow !text-[#f6c08f]">Panel del negocio</p>
          <p class="adm-login-quote mt-2">Cada pedido, <em>a tiempo</em> y bien atendido.</p>
        </div>
      </section>

      <div class="adm-login-panel">
      <div class="adm-page w-full max-w-sm">
        <div class="mb-6 flex items-center gap-3">
          <img class="adm-brand-mark" src="/favicon.svg" alt="" width="44" height="44" />
          <div>
            <span class="adm-brand-name font-brand">DelisAna</span>
            <span class="adm-brand-tag">Ingreso del administrador</span>
          </div>
        </div>
        <h1 class="adm-heading">Hola de nuevo</h1>
        <p class="adm-subheading mb-6">Ingresa para ver y atender tus pedidos.</p>

        <form
          [formGroup]="form"
          (ngSubmit)="submit()"
          class="space-y-4"
        >
          <label class="block">
            <span class="adm-label">Correo</span>
            <input
              type="email"
              formControlName="email"
              autocomplete="username"
              placeholder="admin@delipasabocas.com"
              class="adm-input"
            />
          </label>

          <label class="block">
            <span class="adm-label">Contraseña</span>
            <input
              type="password"
              formControlName="password"
              autocomplete="current-password"
              placeholder="••••••••"
              class="adm-input"
            />
          </label>

          @if (error()) {
            <p class="adm-alert adm-alert-error" role="alert">{{ error() }}</p>
          } @else if (sessionEnded) {
            <p class="adm-alert adm-alert-error" role="status">Tu sesión terminó. Ingresa de nuevo para seguir viendo los pedidos.</p>
          }

          <button
            type="submit"
            [disabled]="form.invalid || loading()"
            class="adm-btn-primary w-full"
          >
            {{ loading() ? 'Ingresando…' : 'Ingresar' }}
          </button>
        </form>

        <div class="mt-6 flex items-center justify-between gap-3">
          <a href="/" class="adm-link">Ir a la tienda</a>
          <button
            type="button"
            (click)="theme.toggle()"
            class="adm-btn-ghost"
            [attr.aria-label]="theme.theme() === 'light' ? 'Activar modo oscuro' : 'Activar modo claro'"
          >
            {{ theme.theme() === 'light' ? 'Modo oscuro' : 'Modo claro' }}
          </button>
        </div>
      </div>
      </div>
    </div>
  `,
})
export class Login {
  private readonly fb = inject(FormBuilder);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  readonly theme = inject(AdminThemeService);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  /** El panel lo trajo aquí porque la sesión venció. */
  readonly sessionEnded = this.route.snapshot.queryParamMap.get('sesion') === 'terminada';

  readonly form = this.fb.nonNullable.group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required, Validators.minLength(6)]],
  });

  constructor() {
    // Se abrió sin señal con la sesión guardada: al recuperarla, entra solo.
    effect(() => {
      if (this.auth.session() && !untracked(this.loading)) {
        void this.auth.isAdmin().then((admin) => admin && !this.loading() && this.enter());
      }
    });
  }

  private enter(): void {
    void this.router.navigateByUrl(adminReturnUrl(this.route.snapshot.queryParamMap.get('volver')));
  }

  async submit(): Promise<void> {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    this.loading.set(true);
    this.error.set(null);
    const { email, password } = this.form.getRawValue();

    try {
      await this.auth.signIn(email, password);
      const isAdmin = await this.auth.isAdmin();
      if (!isAdmin) {
        await this.auth.signOut();
        this.error.set('Esta cuenta no tiene permisos de administrador.');
        return;
      }
      this.enter();
    } catch (err) {
      this.error.set(SIGN_IN_PROBLEMS[err instanceof SignInError ? err.problem : 'connection']);
    } finally {
      this.loading.set(false);
    }
  }
}
