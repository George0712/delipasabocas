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
    <main class="admin-shell adm-login" [attr.data-theme]="theme.theme()">
      <div class="adm-login-box">
        <header class="adm-login-head">
          <img src="/favicon.svg" alt="" width="84" height="84" />
          <h1>DelisAna</h1>
          <p>Ingresa para atender tus pedidos</p>
        </header>

        <form [formGroup]="form" (ngSubmit)="submit()">
          <div class="adm-group">
            <label class="adm-cell">
              <span class="sr-only">Correo</span>
              <input type="email" formControlName="email" autocomplete="username" placeholder="Correo" class="adm-field adm-field-wide" />
            </label>
            <label class="adm-cell">
              <span class="sr-only">Contraseña</span>
              <input type="password" formControlName="password" autocomplete="current-password" placeholder="Contraseña" class="adm-field adm-field-wide" />
            </label>
          </div>

          @if (error()) {
            <p class="adm-form-error" role="alert">{{ error() }}</p>
          } @else if (sessionEnded) {
            <p class="adm-form-error" role="status">Tu sesión terminó. Ingresa de nuevo para seguir viendo los pedidos.</p>
          }

          <button type="submit" [disabled]="form.invalid || loading()" class="adm-btn adm-btn-primary adm-btn-large mt-5">
            {{ loading() ? 'Ingresando…' : 'Ingresar' }}
          </button>
        </form>

        <p class="mt-6 text-center"><a href="/" class="adm-link">Ir a la tienda</a></p>
      </div>
    </main>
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
