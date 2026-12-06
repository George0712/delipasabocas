import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';

import { AuthService } from '../services/auth.service';

export const adminGuard: CanActivateFn = async (_route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);

  const isAdmin = await auth.isAdmin();
  if (isAdmin) {
    return true;
  }
  // Al ingresar vuelve a donde iba (por ejemplo, el pedido de una notificación).
  const back = state.url.startsWith('/admin') && !state.url.startsWith('/admin/dashboard') ? state.url : null;
  return router.createUrlTree(['/admin/login'], back ? { queryParams: { volver: back } } : {});
};
