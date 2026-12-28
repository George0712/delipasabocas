/** Funciones que solo consultan: se permiten en modo desarrollo. */
const READ_ONLY_RPC = new Set(['get_order_status', 'is_admin', 'admin_dashboard_metrics']);

/** ¿La petición solo lee? (el ingreso al panel también se permite). */
export function isReadOnlyRequest(url: string, method: string): boolean {
  const { pathname } = new URL(url);
  if (['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase()) || pathname.startsWith('/auth/v1/')) {
    return true;
  }
  const rpc = /^\/rest\/v1\/rpc\/(\w+)$/.exec(pathname)?.[1];
  return !!rpc && READ_ONLY_RPC.has(rpc);
}

export function isLocalUrl(url: string): boolean {
  return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname);
}

/**
 * `npm start` muestra los datos reales del negocio. Para que una prueba no
 * cree un pedido de verdad ni cambie el panel, lo que escribe se detiene
 * aquí. Para probar pedidos hay que apuntar a una base local (ver README).
 */
export const devReadOnlyFetch: typeof fetch = async (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
  if (isReadOnlyRequest(url, method)) {
    return fetch(input, init);
  }
  const message = 'Modo desarrollo: no se escribe en la base real. Usa una base local para probar pedidos.';
  console.warn(message, method, new URL(url).pathname);
  return new Response(JSON.stringify({ code: 'DEV_READ_ONLY', message, details: null, hint: null }), {
    status: 403,
    headers: { 'Content-Type': 'application/json' },
  });
};
