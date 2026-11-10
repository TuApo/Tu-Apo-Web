import {
  ChangeDetectionStrategy, Component, DOCUMENT, ViewEncapsulation,
  afterNextRender, inject, signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';

const CLAVE_PREFERENCIA = 'tuapo.temporada.adornos.navidad';

/** Únicas rutas con guirnalda: nunca sobre formularios, nómina, video ni documentos. */
const RUTAS_CON_GUIRNALDA = new Set(['/']);

/** 10 de noviembre a 6 de enero, en la fecha local de quien visita. */
function enTemporada(hoy: Date): boolean {
  const mes = hoy.getMonth();
  return (mes === 10 && hoy.getDate() >= 10) || mes === 11 || (mes === 0 && hoy.getDate() <= 6);
}

function rutaPermitida(url: string): boolean {
  return RUTAS_CON_GUIRNALDA.has(url.split(/[?#]/)[0].replace(/\/+$/, '') || '/');
}

/**
 * Capa de Navidad autónoma: guirnalda decorativa y control para apagarla.
 * Se revisa fuera de fecha con `?temporada=navidad`. Sin dependencias ni contenido religioso.
 */
@Component({
  selector: 'app-guirnalda-navidad',
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  template: `
    @if (temporada() && encendida() && permitida()) {
      <div class="navidad-guirnalda" aria-hidden="true" data-html2canvas-ignore="true">
        <span class="navidad-guirnalda__hilo"></span>
        <span class="navidad-guirnalda__oro"></span>
        <span class="navidad-guirnalda__cereza"></span>
        <span class="navidad-guirnalda__pino"></span>
      </div>
    }
    @if (temporada() && permitida()) {
      <button type="button" class="navidad-control" data-html2canvas-ignore="true"
              [attr.data-apagada]="encendida() ? null : ''" (click)="alternar()">
        {{ encendida() ? 'Apagar luces' : 'Encender luces' }}
      </button>
    }
  `,
  styles: [`
    /* Tiras repetidas: tres capas de bombillas que titilan por opacidad (solo compositor). */
    .navidad-guirnalda { position: fixed; inset: 0 0 auto 0; height: 28px; z-index: 900; pointer-events: none; overflow: hidden; contain: strict; }
    .navidad-guirnalda > span { position: absolute; inset: 0; background-repeat: repeat-x; background-size: 144px 28px; }
    .navidad-guirnalda__hilo { background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='144' height='28'%3E%3Cpath d='M0 3Q36 17 72 3Q108 17 144 3' fill='none' stroke='%232b3a30' stroke-opacity='.6' stroke-width='1.2'/%3E%3C/svg%3E"); }
    .navidad-guirnalda__oro { background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='144' height='28'%3E%3Cg transform='translate(12 6.9)'%3E%3Ccircle cy='7.5' r='7.5' fill='%23E8BC63' opacity='.26'/%3E%3Crect x='-1.5' width='3' height='3.5' rx='.6' fill='%233a3a30'/%3E%3Cpath d='M-2.6 3.5C-4 7-2.5 10.5 0 11.5 2.5 10.5 4 7 2.6 3.5Z' fill='%23E8BC63'/%3E%3C/g%3E%3Cg transform='translate(60 6.9)'%3E%3Ccircle cy='7.5' r='7.5' fill='%23E8BC63' opacity='.26'/%3E%3Crect x='-1.5' width='3' height='3.5' rx='.6' fill='%233a3a30'/%3E%3Cpath d='M-2.6 3.5C-4 7-2.5 10.5 0 11.5 2.5 10.5 4 7 2.6 3.5Z' fill='%23E8BC63'/%3E%3C/g%3E%3Cg transform='translate(108 10)'%3E%3Ccircle cy='7.5' r='7.5' fill='%23E8BC63' opacity='.26'/%3E%3Crect x='-1.5' width='3' height='3.5' rx='.6' fill='%233a3a30'/%3E%3Cpath d='M-2.6 3.5C-4 7-2.5 10.5 0 11.5 2.5 10.5 4 7 2.6 3.5Z' fill='%23E8BC63'/%3E%3C/g%3E%3C/svg%3E"); animation: navidad-titilar 3.2s ease-in-out infinite; }
    .navidad-guirnalda__cereza { background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='144' height='28'%3E%3Cg transform='translate(36 10)'%3E%3Ccircle cy='7.5' r='7.5' fill='%23E0525E' opacity='.26'/%3E%3Crect x='-1.5' width='3' height='3.5' rx='.6' fill='%233a3a30'/%3E%3Cpath d='M-2.6 3.5C-4 7-2.5 10.5 0 11.5 2.5 10.5 4 7 2.6 3.5Z' fill='%23E0525E'/%3E%3C/g%3E%3Cg transform='translate(132 6.9)'%3E%3Ccircle cy='7.5' r='7.5' fill='%23E0525E' opacity='.26'/%3E%3Crect x='-1.5' width='3' height='3.5' rx='.6' fill='%233a3a30'/%3E%3Cpath d='M-2.6 3.5C-4 7-2.5 10.5 0 11.5 2.5 10.5 4 7 2.6 3.5Z' fill='%23E0525E'/%3E%3C/g%3E%3C/svg%3E"); animation: navidad-titilar 2.6s ease-in-out -.8s infinite; }
    .navidad-guirnalda__pino { background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='144' height='28'%3E%3Cg transform='translate(84 6.9)'%3E%3Ccircle cy='7.5' r='7.5' fill='%232FA36B' opacity='.26'/%3E%3Crect x='-1.5' width='3' height='3.5' rx='.6' fill='%233a3a30'/%3E%3Cpath d='M-2.6 3.5C-4 7-2.5 10.5 0 11.5 2.5 10.5 4 7 2.6 3.5Z' fill='%232FA36B'/%3E%3C/g%3E%3C/svg%3E"); animation: navidad-titilar 3.8s ease-in-out -1.6s infinite; }
    @keyframes navidad-titilar { 0%, 100% { opacity: 1; } 50% { opacity: .45; } }

    .navidad-control {
      position: fixed; left: max(12px, env(safe-area-inset-left)); bottom: max(12px, env(safe-area-inset-bottom));
      z-index: 900; display: inline-flex; align-items: center; gap: 7px; min-height: 40px; padding: 0 14px;
      border: 1px solid rgba(232, 188, 99, .55); border-radius: 999px; background: #1f2933; color: #FBF7EE;
      font: 600 13px/1 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; cursor: pointer;
    }
    .navidad-control::before { content: ''; width: 8px; height: 8px; border-radius: 50%; background: #E8BC63; box-shadow: 0 0 6px #E8BC63; }
    .navidad-control[data-apagada]::before { background: transparent; box-shadow: none; border: 1px solid #E8BC63; }
    .navidad-control:focus-visible { outline: 2px solid #E8BC63; outline-offset: 2px; }

    @media (prefers-reduced-motion: reduce) { .navidad-guirnalda > span { animation: none; } }
    @media print { .navidad-guirnalda, .navidad-control { display: none !important; } }
  `],
})
export class GuirnaldaNavidad {
  private readonly router = inject(Router);
  private readonly documento = inject(DOCUMENT);

  protected readonly temporada = signal(false);
  protected readonly encendida = signal(true);
  protected readonly permitida = signal(false);

  constructor() {
    this.router.events
      .pipe(filter((e) => e instanceof NavigationEnd), takeUntilDestroyed())
      .subscribe(() => this.permitida.set(rutaPermitida(this.router.url)));

    // Solo en el navegador y después de hidratar: el HTML del servidor no cambia.
    afterNextRender(() => {
      const forzada = new URLSearchParams(this.documento.location.search).get('temporada') === 'navidad';
      this.temporada.set(forzada || enTemporada(new Date()));
      this.encendida.set(this.leerPreferencia() !== 'off');
      // Antes de la primera navegación `router.url` vale '/': la ruta real llega con NavigationEnd.
      if (this.router.navigated) this.permitida.set(rutaPermitida(this.router.url));
      this.aplicarPaleta();
    });
  }

  protected alternar(): void {
    this.encendida.update((v) => !v);
    try {
      localStorage.setItem(CLAVE_PREFERENCIA, this.encendida() ? 'on' : 'off');
    } catch { /* sin almacenamiento: dura hasta recargar */ }
    this.aplicarPaleta();
  }

  private leerPreferencia(): string | null {
    try {
      return localStorage.getItem(CLAVE_PREFERENCIA);
    } catch {
      return null;
    }
  }

  private aplicarPaleta(): void {
    // Tu-Apo-Web no tiene tokens de color: solo guirnalda.
  }
}
