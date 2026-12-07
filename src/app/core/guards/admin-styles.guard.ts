import { CanActivateFn } from '@angular/router';

let loading: Promise<void> | null = null;

/**
 * Carga la hoja de estilos del panel (bundle "admin" en angular.json) solo
 * al entrar al admin: los clientes de la tienda no la descargan.
 */
export function loadAdminStyles(): Promise<void> {
  if (typeof document === 'undefined') {
    return Promise.resolve();
  }
  if (loading) {
    return loading;
  }
  loading = new Promise<void>((resolve) => {
    if (document.querySelector('link[data-admin-styles]')) {
      resolve();
      return;
    }
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = adminStylesUrl();
    link.setAttribute('data-admin-styles', '');
    link.onload = () => resolve();
    link.onerror = () => {
      // Sin estilos el panel sigue funcionando; se reintenta en la próxima entrada.
      link.remove();
      loading = null;
      resolve();
    };
    document.head.appendChild(link);
  });
  return loading;
}

/**
 * Ruta con hash de la hoja (la pone scripts/hash-admin-css.mjs en index.html),
 * así cada versión del panel carga exactamente sus estilos y ninguna caché
 * puede mezclar una hoja vieja con el código nuevo.
 */
function adminStylesUrl(): string {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="admin-styles"]');
  return meta?.content || '/admin.css';
}

/** Espera la hoja del panel antes de mostrarlo, para evitar un parpadeo sin estilos. */
export const adminStylesGuard: CanActivateFn = async () => {
  await loadAdminStyles();
  return true;
};
