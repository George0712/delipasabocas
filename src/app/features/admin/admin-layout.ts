import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  effect,
  inject,
  signal,
} from '@angular/core';
import { NavigationEnd, NavigationStart, Params, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, skip, take } from 'rxjs';

import { AdminOrdersStore } from '../../core/services/admin-orders.store';
import { AdminOrderNotifyService } from '../../core/services/admin-order-notify.service';
import { AdminUpdateService } from '../../core/services/admin-update.service';
import { AdminPushService } from '../../core/services/admin-push.service';
import { AdminTheme, AdminThemeService } from '../../core/services/admin-theme.service';
import { AuthService } from '../../core/services/auth.service';
import { AdminOrderAlert } from '../../shared/components/admin-order-alert/admin-order-alert';
import { PwaInstall } from '../../shared/components/pwa-install/pwa-install';
import { AdmIcon, AdmIconName } from './shared/adm-icon';

/** Fondo del panel (--adm-bg) para la barra de estado del celular. */
const ADMIN_THEME_COLOR: Record<AdminTheme, string> = { light: '#f6f0e7', dark: '#140b0d' };

interface NavItem {
  label: string;
  /** Nombre corto para la barra inferior del celular. */
  short: string;
  path: string;
  icon: AdmIconName;
}

/**
 * Estructura del panel: en computador, barra lateral clara; en celular,
 * barra superior con la marca y pestañas abajo, como una app nativa.
 * El contador de Pedidos muestra los que aún requieren atención.
 */
@Component({
  selector: 'app-admin-layout',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, RouterLink, RouterLinkActive, PwaInstall, AdminOrderAlert, AdmIcon],
  template: `
    <div class="admin-shell adm-app" [attr.data-theme]="theme.theme()">
      <aside class="adm-rail" aria-label="Menú del panel">
        <a routerLink="/admin/dashboard" class="adm-brand">
          <img class="adm-brand-mark" src="/favicon.svg" alt="" width="36" height="36" />
          <span class="min-w-0">
            <span class="adm-brand-name font-brand">DelisAna</span>
            <span class="adm-brand-tag">Panel del negocio</span>
          </span>
        </a>

        <nav class="adm-rail-nav">
          @for (item of nav; track item.path) {
            <a [routerLink]="item.path" [queryParams]="tabParams()[item.path] ?? null" routerLinkActive="adm-rail-link-active" class="adm-rail-link">
              <adm-icon [name]="item.icon" />
              <span class="flex-1">{{ item.label }}</span>
              @if (item.path === 'pedidos' && store.activeCount() > 0) {
                <span class="adm-count" [attr.aria-label]="store.activeCount() + ' por atender'">{{ store.activeCount() }}</span>
              }
            </a>
          }
        </nav>

        <div class="adm-rail-foot">
          <a href="/" target="_blank" rel="noopener" class="adm-rail-link">
            <adm-icon name="store" />
            <span>Ver la tienda</span>
          </a>
          <button type="button" class="adm-rail-link" (click)="theme.toggle()">
            <adm-icon [name]="theme.theme() === 'light' ? 'moon' : 'sun'" />
            <span>{{ theme.theme() === 'light' ? 'Modo oscuro' : 'Modo claro' }}</span>
          </button>
          <button type="button" class="adm-rail-link" (click)="logout()">
            <adm-icon name="logout" />
            <span>Cerrar sesión</span>
          </button>
        </div>
      </aside>

      <div class="adm-main">
        <header class="adm-topbar">
          <a routerLink="/admin/dashboard" class="adm-brand adm-brand-compact">
            <img class="adm-brand-mark" src="/favicon.svg" alt="" width="30" height="30" />
            <span class="adm-brand-name font-brand">DelisAna</span>
          </a>
          <div class="flex items-center gap-1">
            <a href="/" target="_blank" rel="noopener" class="adm-icon-btn" aria-label="Ver la tienda">
              <adm-icon name="store" />
            </a>
            <button
              type="button"
              class="adm-icon-btn"
              (click)="theme.toggle()"
              [attr.aria-label]="theme.theme() === 'light' ? 'Activar modo oscuro' : 'Activar modo claro'"
            >
              <adm-icon [name]="theme.theme() === 'light' ? 'moon' : 'sun'" />
            </button>
            <button type="button" class="adm-icon-btn" (click)="logout()" aria-label="Cerrar sesión">
              <adm-icon name="logout" />
            </button>
          </div>
        </header>

        <main class="adm-content">
          <div class="adm-page">
            @if (store.stale()) {
              <div class="adm-alert adm-alert-error mb-4 flex items-center justify-between gap-3" role="status">
                <span>No pudimos actualizar los pedidos. Puede haber nuevos que no ves.</span>
                <button type="button" class="adm-link shrink-0" [disabled]="store.loading()" (click)="store.load()">
                  {{ store.loading() ? 'Actualizando…' : 'Reintentar' }}
                </button>
              </div>
            }
            <router-outlet />
          </div>
        </main>
      </div>

      <nav class="adm-tabbar" aria-label="Secciones">
        @for (item of nav; track item.path) {
          <a [routerLink]="item.path" [queryParams]="tabParams()[item.path] ?? null" routerLinkActive="adm-tab-active" class="adm-tab">
            <span class="adm-tab-icon">
              <adm-icon [name]="item.icon" />
              @if (item.path === 'pedidos' && store.activeCount() > 0) {
                <span class="adm-tab-badge">{{ store.activeCount() > 99 ? '99+' : store.activeCount() }}</span>
              }
            </span>
            <span class="adm-tab-label">{{ item.short }}</span>
          </a>
        }
      </nav>

      <app-admin-order-alert />
      <app-pwa-install />
    </div>
  `,
})
export class AdminLayout {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly orderNotify = inject(AdminOrderNotifyService);
  private readonly push = inject(AdminPushService);
  private readonly updates = inject(AdminUpdateService);
  private readonly document = inject(DOCUMENT);

  readonly theme = inject(AdminThemeService);
  private leaving = false;
  /** Filtros con que se dejó cada pestaña (?ver=historial…). */
  readonly tabParams = signal<Partial<Record<string, Params>>>({});
  readonly store = inject(AdminOrdersStore);

  readonly nav: NavItem[] = [
    { label: 'Inicio', short: 'Inicio', path: 'dashboard', icon: 'home' },
    { label: 'Pedidos', short: 'Pedidos', path: 'pedidos', icon: 'orders' },
    { label: 'Productos', short: 'Productos', path: 'productos', icon: 'products' },
    { label: 'Campañas', short: 'Campañas', path: 'campanas', icon: 'campaigns' },
    { label: 'Configuración', short: 'Ajustes', path: 'configuracion', icon: 'settings' },
  ];

  constructor() {
    this.orderNotify.ensureListening();
    this.push.start();
    this.updates.start();
    this.store.start();

    // El documento entero (fondo al rebotar el scroll, transiciones y barra
    // de estado del iPhone) toma el color del panel, no el crema de la tienda.
    const root = this.document.documentElement;
    const themeColor = this.document.querySelector('meta[name="theme-color"]');
    root.classList.add('adm-route');
    // Desde la segunda pantalla, sin animación de entrada escalonada.
    const warm = this.router.events
      .pipe(filter((e) => e instanceof NavigationEnd), skip(1), take(1))
      .subscribe(() => root.classList.add('adm-warm'));
    const scrollMemory = this.rememberScrollPerTab();
    effect(() => {
      const theme = this.theme.theme();
      root.dataset['admTheme'] = theme;
      themeColor?.setAttribute('content', ADMIN_THEME_COLOR[theme]);
    });

    // La sesión venció (o se cerró en otra pestaña): sin ella la base responde
    // listas vacías y parecería que no hay pedidos.
    effect(() => {
      if (this.auth.session() === null && !this.leaving) {
        this.leaving = true;
        void this.router.navigate(['/admin/login'], { queryParams: { volver: this.router.url, sesion: 'terminada' } });
      }
    });

    inject(DestroyRef).onDestroy(() => {
      this.store.stop();
      this.orderNotify.stopListening();
      warm.unsubscribe();
      scrollMemory();
      root.classList.remove('adm-route', 'adm-warm');
      delete root.dataset['admTheme'];
      // Color de marca (el del login); la tienda pone el suyo al navegar.
      themeColor?.setAttribute('content', ADMIN_THEME_COLOR.light);
    });
  }

  /**
   * Como en una app nativa, cada pestaña conserva dónde ibas: al volver a
   * Pedidos sigues en el mismo pedido y no arriba de la lista.
   * Devuelve la función que deja de escuchar.
   */
  private rememberScrollPerTab(): () => void {
    const positions = new Map<string, number>();
    let current = this.viewKey(this.router.url);
    let cancelRestore: (() => void) | null = null;
    this.rememberTab(this.router.url);

    const sub = this.router.events.subscribe((event) => {
      if (event instanceof NavigationStart) {
        positions.set(current.key, window.scrollY);
        return;
      }
      if (!(event instanceof NavigationEnd)) {
        return;
      }
      const url = event.urlAfterRedirects;
      const next = this.viewKey(url);
      this.rememberTab(url);
      const samePage = next.path === current.path;
      current = next;
      if (samePage) {
        return; // solo cambiaron filtros en la misma pantalla: no se mueve nada
      }
      cancelRestore?.();
      // Un pedido puntual (?pedido=) se centra solo: no se restaura encima.
      cancelRestore = next.focused ? null : this.restoreScroll(positions.get(next.key) ?? 0);
    });
    return () => {
      sub.unsubscribe();
      cancelRestore?.();
    };
  }

  /** Pantalla y filtros de una URL (sin ?pedido=, que es puntual). */
  private viewKey(url: string): { path: string; key: string; focused: boolean } {
    const tree = this.router.parseUrl(url);
    const path = url.split(/[?#]/)[0];
    const { pedido, ...rest } = tree.queryParams;
    const query = new URLSearchParams(rest as Record<string, string>).toString();
    return { path, key: query ? `${path}?${query}` : path, focused: pedido !== undefined };
  }

  /** La pestaña de abajo vuelve a la vista que dejaste (por ejemplo, Historial). */
  private rememberTab(url: string): void {
    const tree = this.router.parseUrl(url);
    const segment = tree.root.children['primary']?.segments[1]?.path;
    if (!segment || !this.nav.some((item) => item.path === segment)) {
      return;
    }
    const { pedido: _pedido, ...rest } = tree.queryParams;
    this.tabParams.update((all) => ({ ...all, [segment]: rest }));
  }

  /**
   * El router sube al inicio después de navegar; esto vuelve a la posición
   * guardada en los cuadros siguientes, esperando a que la lista tenga altura
   * (los datos pueden llegar un momento después). Si el usuario toca o
   * desplaza, se respeta lo que haga.
   */
  private restoreScroll(target: number): () => void {
    if (target <= 0) {
      return () => undefined;
    }
    let frame = 0;
    let raf = 0;
    const stop = (): void => {
      cancelAnimationFrame(raf);
      window.removeEventListener('touchstart', stop);
      window.removeEventListener('wheel', stop);
    };
    window.addEventListener('touchstart', stop, { passive: true });
    window.addEventListener('wheel', stop, { passive: true });
    const tick = (): void => {
      frame += 1;
      // Los primeros cuadros son del router subiendo al inicio.
      if (frame > 2) {
        window.scrollTo({ top: target, behavior: 'instant' });
        if (Math.abs(window.scrollY - target) < 2 || frame > 60) {
          stop();
          return;
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return stop;
  }

  async logout(): Promise<void> {
    // El ícono está junto al de modo oscuro: un toque por error dejaba el
    // celular sin avisos de pedidos.
    if (!confirm('¿Cerrar sesión? Este celular dejará de recibir avisos de pedidos nuevos.')) {
      return;
    }
    this.leaving = true;
    // Este dispositivo deja de recibir avisos de pedidos al cerrar sesión.
    await this.push.forgetDevice();
    await this.auth.signOut();
    this.router.navigate(['/admin/login']);
  }
}
