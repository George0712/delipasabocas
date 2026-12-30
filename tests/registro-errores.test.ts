/** Qué se anota cuando a un cliente le falla algo, y qué no. */
import '@angular/compiler';
import { Injector, runInInjectionContext } from '@angular/core';
import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';

import { ErrorLogService, ReportingErrorHandler } from '../src/app/core/services/error-log.service';
import { MissingMigrationError, NotAdminError } from '../src/app/core/services/order.service';
import { SupabaseService } from '../src/app/core/services/supabase.service';
import { errorsText } from '../src/app/features/admin/shared/adm-errors';
import { connectErrorReports, describeError, ErrorReport, reportError } from '../src/app/shared/utils/error-report';

const ORIGIN = 'https://tienda.test';
const world = globalThis as unknown as Record<string, unknown>;
const at = (path: string) => (world['location'] = { pathname: path, origin: ORIGIN });
mock.method(console, 'error', () => undefined);
afterEach(() => connectErrorReports(null));

/** Un error como lo da el navegador, con la dirección del archivo donde pasó. */
function thrown(message: string, stack: string): Error {
  const error = new Error(message);
  error.stack = stack;
  return error;
}
const own = thrown('x is not a function', `TypeError: x is not a function\n    at a (${ORIGIN}/chunk-AB12.js:3:4567)\n    at b (${ORIGIN}/main-CD34.js:1:2)`);
const safari = thrown('undefined is not an object', `a@${ORIGIN}/chunk-AB12.js:3:4567\nb@${ORIGIN}/main-CD34.js:1:2`);

test('se anota la pantalla sin el número del pedido, y dónde pasó', () => {
  assert.deepEqual(describeError('unexpected', own, '/seguimiento/DPB-123456', ORIGIN), {
    screen: 'seguimiento', what: 'unexpected', message: 'x is not a function', place: 'chunk-AB12.js:3:4567',
  });
  assert.equal(describeError('unexpected', safari, '/', ORIGIN)?.place, 'chunk-AB12.js:3:4567');
  assert.equal(describeError('unexpected', { rejection: own }, '/admin/pedidos', ORIGIN)?.screen, 'panel');
  assert.equal(describeError('menu', { message: 'permission denied' }, '/cualquiera', ORIGIN)?.screen, 'inicio');
});

test('no se anota lo ajeno a la tienda ni la mala señal; un pedido que no entró, siempre', () => {
  const foreign = thrown('no existe', 'Error\n    at c (https://otro.test/x.js:1:2)');
  const injected = thrown('ajeno', `Error: ajeno\n    at <anonymous>:1:30\n    at t (${ORIGIN}/polyfills-Y2ZP.js:2:1434)`);
  const lost = new TypeError('Failed to fetch');
  lost.stack = `TypeError\n at ${ORIGIN}/main-CD34.js:1:2`;
  const eventOnly = new Error('Script error.', { cause: { type: 'error' } });
  const missing = thrown('Importing a module script failed.', `x@${ORIGIN}/main-CD34.js:1:2`);
  for (const error of [foreign, injected, lost, eventOnly, missing, null, undefined]) {
    assert.equal(describeError('unexpected', error, '/', ORIGIN), null);
  }
  assert.equal(describeError('menu', new Error('TypeError: Load failed'), '/', ORIGIN), null);
  assert.equal(describeError('order', new Error('TypeError: Load failed'), '/entrega', ORIGIN)?.what, 'order');
});

test('cada error una vez por visita y diez como mucho; anotar nunca falla', () => {
  at('/entrega');
  const sent: ErrorReport[] = [];
  reportError('order', own); // sin conectar no hace nada
  connectErrorReports((report) => void sent.push(report));
  reportError('order', own);
  reportError('order', own);
  assert.equal(sent.length, 1);
  for (let i = 0; i < 20; i++) {
    reportError('order', new Error(`error ${i}`));
  }
  assert.equal(sent.length, 10);
  connectErrorReports(() => {
    throw new Error('no se pudo anotar');
  });
  reportError('order', own);
});

function service(client: Record<string, unknown>): ErrorLogService {
  const injector = Injector.create({ providers: [{ provide: SupabaseService, useValue: { client } }] });
  return runInInjectionContext(injector, () => new ErrorLogService());
}

test('lo que nadie esperaba llega a la base con la versión publicada', async () => {
  at('/');
  world['document'] = { querySelector: () => ({ src: `${ORIGIN}/main-CD34.js` }) };
  const calls: unknown[] = [];
  service({
    rpc: (name: string, args: unknown) => {
      calls.push([name, args]);
      return { abortSignal: () => Promise.reject(new Error('sin red')) };
    },
  }).start();
  new ReportingErrorHandler().handleError(own);
  assert.deepEqual(calls, [['report_error', {
    p_screen: 'inicio', p_what: 'unexpected', p_message: 'x is not a function', p_place: 'chunk-AB12.js:3:4567', p_version: 'main-CD34.js',
  }]]);
  await new Promise((resolve) => setImmediate(resolve)); // que falle al enviar no lanza nada
});

test('el panel no dice «Sin errores» si la sesión se cerró o falta el SQL', async () => {
  const read = (answer: unknown, admin: boolean) => {
    const query = { select: () => query, order: () => query, limit: () => query, abortSignal: () => Promise.resolve(answer) };
    return service({ from: () => query, rpc: () => ({ abortSignal: () => Promise.resolve({ data: admin, error: null }) }) }).recent();
  };
  assert.deepEqual(await read({ data: [], error: null }, true), []);
  await assert.rejects(read({ data: [], error: null }, false), NotAdminError);
  await assert.rejects(read({ data: null, error: { code: 'PGRST205', message: 'x' } }, true), MissingMigrationError);
  const row = { id: 1, screen: 'entrega', what: 'order', message: 'falló', place: '', version: 'main-A.js', times: 3, last_at: '2020-01-06T15:30:00' };
  const [error] = await read({ data: [row], error: null }, true);
  assert.equal(errorsText([error]), 'No se pudo hacer un pedido · Entrega y pago · 3 veces · 6 ene, 3:30 p. m.\nfalló\nmain-A.js');
});
