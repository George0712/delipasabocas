import { computed, inject, Injectable, signal } from '@angular/core';
import { Session, User } from '@supabase/supabase-js';

import { SupabaseService } from './supabase.service';

/** Cada cuánto se vuelve a confirmar con el servidor que el usuario es admin. */
const ADMIN_CHECK_TTL_MS = 10 * 60_000;

/** Por qué no se pudo ingresar: la clave, muchos intentos o la conexión. */
export type SignInProblem = 'credentials' | 'too_many' | 'connection';

export class SignInError extends Error {
  constructor(
    readonly problem: SignInProblem,
    message: string,
  ) {
    super(message);
  }
}

/** Sin respuesta o con el servidor caído: no dice nada sobre el usuario. */
function isUnreachable(status: number | undefined): boolean {
  return !status || status >= 500;
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly supabase = inject(SupabaseService);

  private readonly _session = signal<Session | null>(null);
  private readonly _initialized = signal(false);

  readonly session = this._session.asReadonly();
  readonly user = computed<User | null>(() => this._session()?.user ?? null);
  readonly isAuthenticated = computed(() => this._session() !== null);
  readonly initialized = this._initialized.asReadonly();

  /** Se resuelve cuando ya se restauró la sesión inicial desde el storage. */
  private readonly ready: Promise<void>;
  /** Última confirmación de rol admin (por usuario). */
  private adminCheck: { userId: string; at: number } | null = null;

  constructor() {
    this.ready = this.restoreSession();
    this.supabase.client.auth.onAuthStateChange((_event, session) => {
      this._session.set(session);
      this._initialized.set(true);
    });
  }

  /** Espera a que la sesión guardada esté lista (útil al arrancar la app). */
  whenReady(): Promise<void> {
    return this.ready;
  }

  private async restoreSession(): Promise<void> {
    const { data } = await this.supabase.client.auth.getSession();
    this._session.set(data.session);
    this._initialized.set(true);
  }

  async signIn(email: string, password: string): Promise<void> {
    const { data, error } = await this.supabase.client.auth.signInWithPassword({
      email,
      password,
    });
    if (error) {
      const problem = isUnreachable(error.status) ? 'connection' : error.status === 429 ? 'too_many' : 'credentials';
      throw new SignInError(problem, error.message);
    }
    this._session.set(data.session);
  }

  async signOut(): Promise<void> {
    const { error } = await this.supabase.client.auth.signOut();
    if (error) {
      // Sin señal supabase-js conserva la sesión guardada y el panel se
      // volvería a abrir solo: se borra de este dispositivo.
      Object.keys(localStorage)
        .filter((key) => /^sb-.+-auth-token$/.test(key))
        .forEach((key) => localStorage.removeItem(key));
    }
    this._session.set(null);
    this.adminCheck = null;
  }

  /**
   * El servidor respondió sin reconocer al administrador. Confirma si la
   * sesión de verdad terminó (entonces la cierra en este dispositivo y
   * devuelve true) o si solo falló la renovación por mala señal.
   */
  async confirmSessionLost(): Promise<boolean> {
    this.adminCheck = null;
    const { data } = await this.supabase.client.auth.getSession();
    if (!data.session) {
      // Si de verdad venció, supabase-js ya avisó con SIGNED_OUT.
      return this._session() === null;
    }
    const { data: admin, error } = await this.supabase.client.rpc('is_admin');
    if (error || admin === true) {
      return false;
    }
    await this.supabase.client.auth.signOut({ scope: 'local' });
    this._session.set(null);
    return true;
  }

  /**
   * Verifica que el usuario autenticado tenga rol admin usando la función
   * `is_admin()` (SECURITY DEFINER) del backend.
   */
  async isAdmin(): Promise<boolean> {
    await this.ready;
    const userId = this._session()?.user.id;
    if (!userId) {
      return false;
    }
    // El guard corre en cada cambio de pestaña del panel: sin esta memoria
    // cada toque esperaba una consulta al servidor (y sin señal te mandaba
    // al login). Los datos los sigue protegiendo el servidor (RLS).
    const cached = this.adminCheck;
    if (cached && cached.userId === userId && Date.now() - cached.at < ADMIN_CHECK_TTL_MS) {
      return true;
    }
    const { data, error, status } = await this.supabase.client.rpc('is_admin');
    if (error) {
      // Sin señal no se manda al login a quien tiene su sesión guardada: el
      // panel avisa que no pudo cargar y el servidor igual rechaza cualquier
      // dato si dejó de ser administrador.
      return isUnreachable(status) || cached?.userId === userId;
    }
    const isAdmin = data === true;
    this.adminCheck = isAdmin ? { userId, at: Date.now() } : null;
    return isAdmin;
  }
}
