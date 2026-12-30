// Lo que comparten las pruebas de las pantallas del panel: una base en memoria
// que atiende las peticiones reales del cliente, y un documento donde responder
// las preguntas de admAsk.
import '@angular/compiler';
import { createEnvironmentInjector, EnvironmentInjector, Injector, Provider, provideZonelessChangeDetection, runInInjectionContext, Type, ɵINJECTOR_SCOPE as SCOPE } from '@angular/core';
import { createClient } from '@supabase/supabase-js';

import { SupabaseService } from '../src/app/core/services/supabase.service';

export type Row = Record<string, unknown>;

const listeners: Record<string, (() => void)[]> = {};
/** Preguntas que salieron, con el texto del botón que se tocó en cada una. */
export const asked: { title: string; text: string; tapped: string }[] = [];
let answers: string[] = [];

/** Qué botón se toca en cada pregunta que salga, en orden. */
export function answerWith(...buttons: string[]): void {
  asked.length = 0;
  answers = buttons;
}

function element(tag: string) {
  const el = {
    tag, id: '', className: '', type: '', tabIndex: 0, textContent: '',
    children: [] as ReturnType<typeof element>[],
    clicks: [] as (() => void)[],
    classList: { add: () => undefined },
    setAttribute: () => undefined,
    addEventListener: (type: string, fn: () => void) => void (type === 'click' && el.clicks.push(fn)),
    append: (...nodes: ReturnType<typeof element>[]) => void el.children.push(...nodes),
    close: () => undefined, remove: () => undefined, focus: () => undefined, scrollIntoView: () => undefined,
    showModal: () => {
      const part = (name: string) => el.children.find((c) => c.tag === name)?.textContent ?? '';
      const buttons = el.children.flatMap((c) => c.children);
      const wanted = answers.shift();
      const button = buttons.find((b) => b.textContent === wanted);
      asked.push({ title: part('h2'), text: part('p').replaceAll('\u00a0', ' '), tapped: wanted ?? '' });
      if (!button) {
        throw new Error(`No se esperaba la pregunta «${part('h2')}» (botones: ${buttons.map((b) => b.textContent).join(', ')})`);
      }
      button.clicks.forEach((fn) => fn());
    },
  };
  return el;
}

Object.assign(globalThis, {
  document: {
    visibilityState: 'visible',
    createElement: element,
    querySelector: () => element('div'),
    addEventListener: (type: string, fn: () => void) => void (listeners[type] ??= []).push(fn),
    removeEventListener: () => undefined,
  },
  window: { addEventListener: () => undefined, removeEventListener: () => undefined, scrollTo: () => undefined },
});

/** La persona vuelve a la app en todos los celulares abiertos. */
export function comeBack(): void {
  listeners['visibilitychange']?.forEach((fn) => fn());
}

/** Deja que terminen las peticiones y las preguntas pendientes. */
export const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

export class Base {
  /** Qué le pasa a cada escritura: no llega, llega y se pierde la respuesta, o la base la rechaza con ese error. */
  network: ('ok' | 'lost' | 'lost-answer' | { error: string })[] = [];
  /** Sin señal: tampoco llegan las lecturas. */
  offline = false;
  /** Tope de filas por respuesta, como el del servidor. */
  maxRows = Infinity;
  /** Columnas que mandó cada escritura. */
  readonly writes: string[][] = [];

  /** Qué responde cada función de la base; si es una función, recibe lo que se mandó. */
  readonly functions: Record<string, unknown> = {};

  constructor(readonly tables: Record<string, Row[]>) {}

  readonly client = createClient('http://localhost', 'prueba', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (input, init) => this.answer(new URL(String(input)), init) },
  });

  private async answer(url: URL, init?: RequestInit): Promise<Response> {
    const method = init?.method ?? 'GET';
    const network = method === 'GET' ? (this.offline ? 'lost' : 'ok') : (this.network.shift() ?? 'ok');
    if (network === 'lost') {
      throw new TypeError('Failed to fetch');
    }
    if (typeof network === 'object') {
      return new Response(JSON.stringify({ message: network.error }), { status: 400, headers: { 'content-type': 'application/json' } });
    }
    const name = url.pathname.split('/').pop() ?? '';
    if (url.pathname.includes('/rpc/')) {
      const answer = this.functions[name];
      const value = typeof answer === 'function' ? answer(JSON.parse(String(init?.body))) : answer;
      return new Response(JSON.stringify(value ?? null), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    const table = this.tables[name] ?? [];
    let rows = table.filter((row) =>
      [...url.searchParams].every(([column, filter]) =>
        filter.startsWith('match.') ? new RegExp(filter.slice(6)).test(String(row[column])) : !filter.startsWith('eq.') || filter === `eq.${row[column]}`,
      ),
    );
    const after = url.searchParams.get('id');
    if (after?.startsWith('gt.')) {
      rows = rows.filter((row) => String(row['id']) > after.slice(3));
    }
    if (url.searchParams.get('order')?.startsWith('id')) {
      rows = [...rows].sort((a, b) => (String(a['id']) < String(b['id']) ? -1 : 1));
    }
    rows = rows.slice(0, Math.min(Number(url.searchParams.get('limit') ?? Infinity), this.maxRows));
    if (method !== 'GET') {
      const change = JSON.parse(String(init?.body)) as Row;
      this.writes.push(Object.keys(change).sort());
      if (method === 'POST') {
        const same = table.find((row) => row['id'] === change['id'] && url.searchParams.has('on_conflict'));
        rows = [same ?? { id: crypto.randomUUID(), deleted: false }];
        if (!same) {
          table.push(rows[0]);
        }
      }
      rows.forEach((row) => Object.assign(row, change));
    }
    if (network === 'lost-answer') {
      throw new TypeError('Failed to fetch');
    }
    const one = new Headers(init?.headers).get('accept')?.includes('vnd.pgrst.object');
    return new Response(JSON.stringify(one ? rows[0] : rows), { status: 200, headers: { 'content-type': 'application/json' } });
  }
}

/** Abre una pantalla del panel sobre esa base, como en un celular aparte. */
export async function openScreen<T extends object>(base: Base, screen: Type<T>, providers: Provider[] = []): Promise<T> {
  const injector = createEnvironmentInjector(
    [
      { provide: SCOPE, useValue: 'root' },
      provideZonelessChangeDetection(),
      { provide: SupabaseService, useValue: { client: base.client } },
      ...providers,
    ],
    Injector.NULL as EnvironmentInjector,
  );
  const opened = runInInjectionContext(injector, () => new screen());
  await (opened as { ngOnInit?: () => unknown }).ngOnInit?.();
  await settle();
  return opened;
}
