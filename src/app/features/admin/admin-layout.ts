import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
} from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';

import { AdminOrdersStore } from '../../core/services/admin-orders.store';
import { AdminOrderNotifyService } from '../../core/services/admin-order-notify.service';
import { AdminUpdateService } from '../../core/services/admin-update.service';
import { AdminPushService } from '../../core/services/admin-push.service';
import { AdminThemeService } from '../../core/services/admin-theme.service';
import { AuthService } from '../../core/services/auth.service';
import { AdminOrderAlert } from '../../shared/components/admin-order-alert/admin-order-alert';
import { PwaInstall } from '../../shared/components/pwa-install/pwa-install';
import { AdmIcon, AdmIconName } from './shared/adm-icon';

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
            <a [routerLink]="item.path" routerLinkActive="adm-rail-link-active" class="adm-rail-link">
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
            <router-outlet />
          </div>
        </main>
      </div>

      <nav class="adm-tabbar" aria-label="Secciones">
        @for (item of nav; track item.path) {
          <a [routerLink]="item.path" routerLinkActive="adm-tab-active" class="adm-tab">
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

  readonly theme = inject(AdminThemeService);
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
    inject(DestroyRef).onDestroy(() => {
      this.store.stop();
      this.orderNotify.stopListening();
    });
  }

  async logout(): Promise<void> {
    // Este dispositivo deja de recibir avisos de pedidos al cerrar sesión.
    await this.push.forgetDevice();
    await this.auth.signOut();
    this.router.navigate(['/admin/login']);
  }
}
