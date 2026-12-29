import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  linkedSignal,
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
import { admAskDismiss } from './shared/adm-ask';
import { AdmIcon, AdmIconName } from './shared/adm-icon';
import { AdmPullRefresh, AdmRefresh } from './shared/adm-refresh';

/** Fondo del panel (--adm-bg) para la barra de estado del celular. */
const ADMIN_THEME_COLOR: Record<AdminTheme, string> = { light: '#f2f2f7', dark: '#000000' };

interface NavItem {
  label: string;
  path: string;
  icon: AdmIconName;
}

/**
 * Estructura del panel: en computador, barra lateral; en celular, barra de
 * pestañas flotante y, aparte, el botón de buscar un pedido. Ajustes está
 * arriba a la derecha de cada pantalla (adm-bar).
 * El contador de Pedidos muestra los que aún requieren atención.
 */
@Component({
  selector: 'app-admin-layout',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, RouterLink, RouterLinkActive, PwaInstall, AdminOrderAlert, AdmIcon, AdmPullRefresh],
  template: `
    <div class="admin-shell adm-app" [attr.data-theme]="theme.theme()">
      <aside class="adm-rail" aria-label="Menú del panel">
        <a routerLink="/admin/dashboard" class="adm-brand">
          <img class="adm-brand-mark" src="/favicon.svg" alt="" width="38" height="38" />
          <span class="min-w-0">
            <span class="adm-brand-name">DelisAna</span>
            <span class="adm-brand-tag">Panel del negocio</span>
          </span>
        </a>

        <nav class="adm-rail-nav">
          @for (item of nav; track item.path) {
            <a [routerLink]="item.path" [queryParams]="tabParams()[item.path] ?? null" routerLinkActive="adm-rail-link-active" class="adm-rail-link">
              <adm-icon [name]="item.icon" />
              <span class="flex-1">{{ item.label }}</span>
              @if (item.path === 'pedidos' && store.activeCount() > 0) {
                <span class="adm-rail-count" [attr.aria-label]="store.activeCount() + ' por atender'">{{ store.activeCount() }}</span>
              }
            </a>
          }
          <a routerLink="configuracion" routerLinkActive="adm-rail-link-active" class="adm-rail-link">
            <adm-icon name="gear" />
            <span>Ajustes</span>
          </a>
        </nav>
      </aside>

      <main class="adm-main">
        <div class="adm-page">
          <router-outlet />
        </div>
      </main>

      <div class="adm-dock">
        <nav class="adm-tabs" [class.adm-tabs-none]="tabIndex() < 0" [style.--adm-tab]="shownTab()" aria-label="Secciones">
          <span class="adm-tabs-pill" aria-hidden="true"></span>
          @for (item of nav; track item.path; let i = $index) {
            <a
              [routerLink]="item.path"
              [queryParams]="tabParams()[item.path] ?? null"
              class="adm-tab"
              [class.adm-tab-active]="tabIndex() === i"
              [attr.aria-current]="tabIndex() === i ? 'page' : null"
              (click)="retap(i)"
            >
              <span class="adm-tab-icon">
                <adm-icon [name]="item.icon" />
                @if (item.path === 'pedidos' && store.activeCount() > 0) {
                  <span class="adm-tab-badge">{{ store.activeCount() > 99 ? '99+' : store.activeCount() }}</span>
                }
              </span>
              {{ item.label }}
            </a>
          }
        </nav>
        <button type="button" class="adm-dock-action" aria-label="Buscar un pedido" (click)="searchOrders()">
          <adm-icon name="search" />
        </button>
      </div>

      <adm-pull-refresh />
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
  private readonly refresh = inject(AdmRefresh);
  /** Pantalla abierta: 'pedidos', 'configuracion'… */
  private readonly section = signal('');
  /** Filtros con que se dejó cada pestaña (?ver=historial…). */
  readonly tabParams = signal<Partial<Record<string, Params>>>({});
  readonly store = inject(AdminOrdersStore);

  readonly nav: NavItem[] = [
    { label: 'Inicio', path: 'dashboard', icon: 'home' },
    { label: 'Pedidos', path: 'pedidos', icon: 'orders' },
    { label: 'Productos', path: 'productos', icon: 'products' },
    { label: 'Campañas', path: 'campanas', icon: 'campaigns' },
  ];

  readonly tabIndex = computed(() => this.nav.findIndex((item) => item.path === this.section()));
  /** En Ajustes no hay pestaña activa: la pastilla se desvanece donde estaba. */
  readonly shownTab = linkedSignal<number, number>({
    source: this.tabIndex,
    computation: (index, previous) => (index < 0 ? (previous?.value ?? 0) : index),
  });

  constructor() {
    this.auth.leaving = false;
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
      // La del arranque (index.html) sigue puesta en el login al cerrar sesión.
      root.classList.toggle('adm-boot-dark', theme === 'dark');
      root.classList.toggle('adm-boot', theme === 'light');
      themeColor?.setAttribute('content', ADMIN_THEME_COLOR[theme]);
    });

    // La sesión venció (o se cerró en otra pestaña): sin ella la base responde
    // listas vacías y parecería que no hay pedidos.
    effect(() => {
      if (this.auth.session() === null && !this.auth.leaving) {
        this.auth.leaving = true;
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
        admAskDismiss();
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
    this.section.set(segment ?? '');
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

  /** Tocar la pestaña en la que ya estás sube al inicio; arriba del todo, actualiza. */
  retap(index: number): void {
    if (index !== this.tabIndex()) {
      return;
    }
    if (window.scrollY > 0) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      void this.refresh.run();
    }
  }

  /**
   * Abre Pedidos con el buscador listo. El iPhone solo muestra el teclado si
   * el foco llega en el mismo toque: lo guarda un campo invisible mientras
   * carga la pantalla.
   */
  async searchOrders(): Promise<void> {
    const field = () => this.document.getElementById('buscar-pedidos');
    if (field()) {
      window.scrollTo({ top: 0, behavior: 'instant' });
      field()?.focus();
      return;
    }
    const holder = this.document.createElement('input');
    holder.setAttribute('aria-hidden', 'true');
    holder.style.cssText = 'position:fixed;top:0;opacity:0;font-size:16px;pointer-events:none';
    this.document.body.append(holder);
    holder.focus();
    try {
      await this.router.navigate(['/admin/pedidos'], { queryParams: this.tabParams()['pedidos'] });
    } finally {
      // También si la pantalla no se pudo descargar: si no, el teclado se queda abierto.
      setTimeout(() => {
        field()?.focus();
        holder.remove();
      }, 50);
    }
  }
}
