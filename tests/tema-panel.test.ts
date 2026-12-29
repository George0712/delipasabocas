import '@angular/compiler';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DOCUMENT } from '@angular/common';
import { ApplicationRef, createEnvironmentInjector, EnvironmentInjector, Injector, provideZonelessChangeDetection, runInInjectionContext, signal, ɵINJECTOR_SCOPE as SCOPE } from '@angular/core';
import { DefaultUrlSerializer, Router } from '@angular/router';
import { Subject } from 'rxjs';

import { AdminOrderNotifyService } from '../src/app/core/services/admin-order-notify.service';
import { AdminOrdersStore } from '../src/app/core/services/admin-orders.store';
import { AdminPushService } from '../src/app/core/services/admin-push.service';
import { AdminTheme, AdminThemeService } from '../src/app/core/services/admin-theme.service';
import { AdminUpdateService } from '../src/app/core/services/admin-update.service';
import { AuthService } from '../src/app/core/services/auth.service';
import { AdminLayout } from '../src/app/features/admin/admin-layout';
import { AdmRefresh } from '../src/app/features/admin/shared/adm-refresh';

/** Abre el panel con un tema y sale de él; devuelve el color de la barra del celular en cada momento. */
function openAndLeave(theme: AdminTheme): string[] {
  const nothing = () => undefined;
  const meta = { content: '', setAttribute: (_: string, value: string) => void (meta.content = value) };
  const classList = { add: nothing, remove: nothing, toggle: nothing };
  const urls = new DefaultUrlSerializer();
  const injector = createEnvironmentInjector(
    [
      { provide: SCOPE, useValue: 'root' },
      provideZonelessChangeDetection(),
      { provide: DOCUMENT, useValue: { documentElement: { classList, dataset: {} }, querySelector: () => meta } },
      { provide: Router, useValue: { url: '/admin/configuracion', events: new Subject(), parseUrl: (url: string) => urls.parse(url) } },
      { provide: AuthService, useValue: { leaving: false, session: signal({}) } },
      { provide: AdminThemeService, useValue: { theme: signal(theme) } },
      { provide: AdminOrderNotifyService, useValue: { ensureListening: nothing, stopListening: nothing } },
      { provide: AdminOrdersStore, useValue: { start: nothing, stop: nothing } },
      { provide: AdminPushService, useValue: { start: nothing } },
      { provide: AdminUpdateService, useValue: { start: nothing } },
      { provide: AdmRefresh, useValue: {} },
    ],
    Injector.NULL as EnvironmentInjector,
  );
  runInInjectionContext(injector, () => new AdminLayout());
  injector.get(ApplicationRef).tick();
  const inside = meta.content;
  injector.destroy();
  return [inside, meta.content];
}

test('al cerrar sesión la barra del celular sigue con el tema del panel', () => {
  assert.deepEqual(openAndLeave('dark'), ['#000000', '#000000']);
  assert.deepEqual(openAndLeave('light'), ['#f2f2f7', '#f2f2f7']);
});
