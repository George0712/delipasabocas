import {
  ApplicationConfig,
  ErrorHandler,
  inject,
  isDevMode,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
  provideZoneChangeDetection,
} from '@angular/core';
import {
  ActivatedRouteSnapshot,
  provideRouter,
  withComponentInputBinding,
  withInMemoryScrolling,
  withNavigationErrorHandler,
  withPreloading,
  withViewTransitions,
} from '@angular/router';

import { provideServiceWorker } from '@angular/service-worker';
import { NEVER } from 'rxjs';

import { routes } from './app.routes';
import { AuthService } from './core/services/auth.service';
import { ErrorLogService, ReportingErrorHandler } from './core/services/error-log.service';
import { FlowPreloading } from './core/services/flow-preloading';
import { ScreenRecoveryService } from './core/services/screen-recovery.service';

/** Ruta completa de una pantalla, sin query params. */
function routePath(snapshot: ActivatedRouteSnapshot): string {
  const parts: string[] = [];
  for (let route: ActivatedRouteSnapshot | null = snapshot; route; route = route.firstChild) {
    parts.push(...route.url.map((segment) => segment.path));
  }
  return parts.join('/');
}

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideZoneChangeDetection({ eventCoalescing: true }),
    provideRouter(
      routes,
      withComponentInputBinding(),
      withPreloading(FlowPreloading),
      withNavigationErrorHandler(({ error, url }) => void inject(ScreenRecoveryService).handle(error, url)),
      // Transición suave entre pantallas (estilo app nativa).
      withViewTransitions({
        skipInitialTransition: true,
        // Cambiar solo filtros o la hoja abierta (query params) en la misma
        // pantalla no es cambiar de pantalla: sin animación, como en una app.
        onViewTransitionCreated: ({ transition, from, to }) => {
          if (routePath(from) === routePath(to)) {
            transition.skipTransition();
          }
        },
      }),
      withInMemoryScrolling({ scrollPositionRestoration: 'enabled', anchorScrolling: 'enabled' }),
    ),
    { provide: ErrorHandler, useClass: ReportingErrorHandler },
    provideAppInitializer(() => inject(ErrorLogService).start()),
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
