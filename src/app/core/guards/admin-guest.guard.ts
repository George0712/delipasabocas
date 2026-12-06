import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';

import { AuthService } from '../services/auth.service';

/** Redirige al dashboard si el admin ya tiene sesión activa. */
export const adminGuestGuard: CanActivateFn = async (route) => {
  const auth = inject(AuthService);
  const router = inject(Router);

  if (await auth.isAdmin()) {
    return router.parseUrl(adminReturnUrl(route.queryParamMap.get('volver')));
  }
  return true;
};

/** Ruta segura del panel a la que volver después de ingresar. */
export function adminReturnUrl(back: string | null): string {
  return back && back.startsWith('/admin/') && !back.startsWith('/admin/login') ? back : '/admin/dashboard';
}
