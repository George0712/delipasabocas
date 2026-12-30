import '@angular/compiler';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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

test('el número de pedidos por atender se lee sobre el rojo, en claro y en oscuro', () => {
  const css = readFileSync('src/app/features/admin/admin-theme.css', 'utf8').replace(/\r/g, '');
  const block = (selector: string) => css.slice(css.indexOf(`\n${selector} {`)).split('}')[0];
  const value = (text: string, name: string) => text.match(new RegExp(`\\s${name}:\\s*([^;]+);`))?.[1] ?? '';
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const badge = block('.adm-tab-badge');
  assert.equal(value(badge, 'color'), '#fff');
  const background = value(badge, 'background');
  const token = background.match(/--[\w-]+/)?.[0];
  for (const theme of ['light', 'dark']) {
    const color = token ? value(block(`.admin-shell[data-theme='${theme}']`), token) : background;
    const contrast = 1.05 / (luminance(color) + 0.05);
    assert.ok(contrast >= 4.5, `${theme}: ${color} ${contrast.toFixed(2)}`);
  }
});
