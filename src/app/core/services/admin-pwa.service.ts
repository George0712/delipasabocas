import { DestroyRef, inject, Injectable, isDevMode } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';

import { ADMIN_SW_URL } from './admin-push.service';

const MANIFEST_ID = 'admin-manifest-link';
const APPLE_TOUCH_ID = 'admin-apple-touch-icon';
const ADMIN_MANIFEST = '/admin-manifest.webmanifest';

/**
 * Activa la PWA solo en rutas /admin: manifest + service worker.
 * En el sitio cliente no se ofrece instalación.
 */
@Injectable({ providedIn: 'root' })
export class AdminPwaService {
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  private enabled = false;

  constructor() {
    this.sync(this.router.url);

    this.router.events
      .pipe(
        filter((event) => event instanceof NavigationEnd),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((event) => {
        this.sync((event as NavigationEnd).urlAfterRedirects);
      });
  }

  /** En fila: entrar y salir rápido del panel no debe cruzar registro y baja. */
  private queue: Promise<void> = Promise.resolve();

  private sync(url: string): void {
    const step = url.startsWith('/admin') ? () => this.enable() : () => this.disable();
    this.queue = this.queue.then(step).catch((err) => console.warn('No se pudo ajustar la app del panel', err));
  }

  private async enable(): Promise<void> {
    if (this.enabled) {
      return;
    }
    this.enabled = true;
    this.attachManifest();
    this.attachAppleTouchIcon();
    await this.registerServiceWorker();
  }

  private async disable(): Promise<void> {
    if (!this.enabled) {
      return;
    }
    this.enabled = false;
    this.detachManifest();
    await this.unregisterServiceWorker();
  }

  private attachManifest(): void {
    if (document.getElementById(MANIFEST_ID)) {
      return;
    }

    const link = document.createElement('link');
    link.id = MANIFEST_ID;
    link.rel = 'manifest';
    link.href = ADMIN_MANIFEST;
    document.head.appendChild(link);
  }

  private detachManifest(): void {
    document.getElementById(MANIFEST_ID)?.remove();
    document.getElementById(APPLE_TOUCH_ID)?.remove();
  }

  private attachAppleTouchIcon(): void {
    if (document.getElementById(APPLE_TOUCH_ID)) {
      return;
    }

    const link = document.createElement('link');
    link.id = APPLE_TOUCH_ID;
    link.rel = 'apple-touch-icon';
    link.href = '/icons/icon-192x192.png';
    document.head.appendChild(link);
  }

  private async registerServiceWorker(): Promise<void> {
    if (isDevMode() || !('serviceWorker' in navigator)) {
      return;
    }

    const existing = await navigator.serviceWorker.getRegistration();
    // Los celulares que tenían el worker anterior (/ngsw-worker.js) pasan al
    // del panel, que además recibe las notificaciones push.
    if (existing?.active?.scriptURL.endsWith(ADMIN_SW_URL)) {
      return;
    }

    try {
      await navigator.serviceWorker.register(ADMIN_SW_URL);
    } catch (error) {
      console.warn('No se pudo registrar el service worker del admin', error);
    }
  }

  private async unregisterServiceWorker(): Promise<void> {
    if (!('serviceWorker' in navigator)) {
      return;
    }

    const registration = await navigator.serviceWorker.getRegistration();
    // Si este dispositivo recibe avisos de pedidos, el worker se queda:
    // quitarlo cancelaría las notificaciones.
    const subscription = await registration?.pushManager?.getSubscription().catch(() => null);
    if (subscription) {
      return;
    }
    await registration?.unregister();
  }
}
