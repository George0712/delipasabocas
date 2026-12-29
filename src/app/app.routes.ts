import { Routes } from '@angular/router';

import type { Settings } from './features/admin/settings/settings';
import { adminGuard } from './core/guards/admin.guard';
import { adminGuestGuard } from './core/guards/admin-guest.guard';
import { adminStylesGuard } from './core/guards/admin-styles.guard';

export const routes: Routes = [
  {
    path: '',
    loadComponent: () =>
      import('./features/home/home').then((m) => m.Home),
    title: 'DelisAna | Elige tu pasabocas',
  },
  {
    // Ruta anterior de "pedido personalizado": ahora todo vive en el catálogo.
    path: 'pedido',
    redirectTo: '',
  },
  {
    path: 'entrega',
    loadComponent: () =>
      import('./features/checkout/delivery').then((m) => m.Delivery),
    title: 'Información de entrega | DelisAna',
    data: { preload: true },
  },
  {
    path: 'pago',
    loadComponent: () =>
      import('./features/checkout/payment').then((m) => m.Payment),
    title: 'Pago | DelisAna',
    data: { preload: true },
  },
  {
    path: 'confirmacion',
    loadComponent: () =>
      import('./features/confirmation/confirmation').then(
        (m) => m.Confirmation,
      ),
    title: 'Pedido recibido | DelisAna',
    data: { preload: true },
  },
  {
    path: 'seguimiento',
    loadComponent: () =>
      import('./features/tracking/tracking').then((m) => m.Tracking),
    title: 'Rastrear pedido | DelisAna',
  },
  {
    path: 'seguimiento/:orderNumber',
    loadComponent: () =>
      import('./features/tracking/tracking').then((m) => m.Tracking),
    title: 'Rastrear pedido | DelisAna',
  },
  {
    path: 'admin/login',
    loadComponent: () =>
      import('./features/admin/login/login').then((m) => m.Login),
    canActivate: [adminStylesGuard, adminGuestGuard],
    title: 'Ingresar | Admin',
  },
  {
    path: 'admin',
    loadComponent: () =>
      import('./features/admin/admin-layout').then((m) => m.AdminLayout),
    canActivate: [adminStylesGuard, adminGuard],
    canActivateChild: [adminGuard],
    children: [
      {
        path: '',
        pathMatch: 'full',
        redirectTo: 'dashboard',
      },
      {
        path: 'dashboard',
        loadComponent: () =>
          import('./features/admin/dashboard/dashboard').then(
            (m) => m.Dashboard,
          ),
        title: 'Dashboard | Admin',
      },
      {
        path: 'pedidos',
        loadComponent: () =>
          import('./features/admin/orders/orders').then((m) => m.Orders),
        title: 'Pedidos | Admin',
      },
      {
        path: 'productos',
        loadComponent: () =>
          import('./features/admin/products/products-admin').then(
            (m) => m.ProductsAdmin,
          ),
        title: 'Productos | Admin',
      },
      {
        path: 'campanas',
        loadComponent: () =>
          import('./features/admin/campaigns/campaigns-admin').then(
            (m) => m.CampaignsAdmin,
          ),
        title: 'Campañas | Admin',
      },
      {
        path: 'configuracion',
        loadComponent: () =>
          import('./features/admin/settings/settings').then((m) => m.Settings),
        canDeactivate: [(settings: Settings) => settings.canLeave()],
        title: 'Ajustes | Admin',
      },
    ],
  },
  {
    path: '**',
    redirectTo: '',
  },
];
