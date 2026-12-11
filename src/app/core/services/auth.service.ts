import { computed, inject, Injectable, signal } from '@angular/core';
import { Session, User } from '@supabase/supabase-js';

import { SupabaseService } from './supabase.service';

/** Cada cuánto se vuelve a confirmar con el servidor que el usuario es admin. */
const ADMIN_CHECK_TTL_MS = 10 * 60_000;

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
      throw new Error(error.message);
    }
    this._session.set(data.session);
  }

  async signOut(): Promise<void> {
    await this.supabase.client.auth.signOut();
    this._session.set(null);
    this.adminCheck = null;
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
    const { data, error } = await this.supabase.client.rpc('is_admin');
    if (error) {
      // Sin señal no se saca al admin ya confirmado de este usuario: el
      // servidor igual rechaza cualquier dato si dejó de serlo.
      return cached?.userId === userId;
    }
    const isAdmin = data === true;
    this.adminCheck = isAdmin ? { userId, at: Date.now() } : null;
    return isAdmin;
  }
}
