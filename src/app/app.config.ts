import {
  ApplicationConfig,
  inject,
  isDevMode,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
  provideZoneChangeDetection,
} from '@angular/core';
import {
  provideRouter,
  withComponentInputBinding,
  withInMemoryScrolling,
  withViewTransitions,
} from '@angular/router';

import { provideServiceWorker } from '@angular/service-worker';
import { NEVER } from 'rxjs';

import { routes } from './app.routes';
import { AuthService } from './core/services/auth.service';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideZoneChangeDetection({ eventCoalescing: true }),
    provideRouter(
      routes,
      withComponentInputBinding(),
      // Transición suave entre pantallas (estilo app nativa).
      withViewTransitions({ skipInitialTransition: true }),
      withInMemoryScrolling({ scrollPositionRestoration: 'enabled', anchorScrolling: 'enabled' }),
    ),
    provideAppInitializer(() => inject(AuthService).whenReady()),
    // El service worker se registra manualmente solo en /admin (AdminPwaService);
    // aquí solo se habilita SwUpdate para aplicar versiones nuevas
    // (AdminUpdateService), sin que Angular lo registre por su cuenta.
    provideServiceWorker('admin-sw.js', {
      enabled: !isDevMode(),
      registrationStrategy: () => NEVER,
    }),
  ],
};
