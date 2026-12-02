import { Routes } from '@angular/router';
import { Dashboard } from './pages/dashboard/dashboard';
import { Home } from './pages/home/home';

export const routes: Routes = [
  {
    path: '',
    component: Dashboard,
    children: [
      { path: '', component: Home },
      { path: 'desprendibles-de-pago', loadChildren: () => import('./submodules/payments/payments.routes').then(m => m.routes) },
      // formulario
      { path: 'formulario', loadChildren: () => import('./submodules/forms/form.routes').then(m => m.routes) },
      // capacitaciones (learning-ms)
      { path: 'capacitaciones', loadChildren: () => import('./submodules/training/training.routes').then(m => m.routes) },
      // WhatsApp a trabajadores en contratación (ms-whatsapp + granja de bots)
      { path: 'whatsapp', loadChildren: () => import('./submodules/whatsapp/whatsapp.routes').then(m => m.routes) },
    ]
  },
  // Ruta de fallback
  { path: '**', redirectTo: '', pathMatch: 'full' }
];
