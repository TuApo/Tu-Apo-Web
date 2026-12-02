import { Routes } from '@angular/router';

/**
 * Rutas del módulo de WhatsApp.
 *
 * `grupos`, `flota` e `historico` van ANTES que `campanas/:id`: son rutas fijas y
 * si estuvieran después no habría conflicto real —el prefijo `campanas/` las
 * separa—, pero dejarlas arriba mantiene el orden de lectura del módulo y evita
 * la trampa el día que alguien mueva una ruta paramétrica a la raíz.
 */
export const routes: Routes = [
  {
    path: '',
    loadComponent: () => import('./pages/campaigns/campaigns').then(m => m.Campaigns)
  },
  {
    path: 'grupos',
    loadComponent: () => import('./pages/groups/groups').then(m => m.Groups)
  },
  {
    path: 'flota',
    loadComponent: () => import('./pages/fleet/fleet').then(m => m.Fleet)
  },
  {
    path: 'historico',
    loadComponent: () => import('./pages/person-history/person-history').then(m => m.PersonHistory)
  },
  {
    path: 'campanas/:id',
    loadComponent: () => import('./pages/campaign-detail/campaign-detail').then(m => m.CampaignDetail)
  }
];
