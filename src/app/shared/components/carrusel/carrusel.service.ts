import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { environment } from '../../../../environments/environment';
import { BannerItem, TipoInteraccion } from './carrusel.models';

/**
 * Cliente del carrusel (ms-marketing). Solo lectura: en Tu-Apo-Web no se administra nada,
 * los banners se crean en TesoroApp (Marketing › Carrusel del home) marcando el lugar
 * «Portal Tu Apo».
 *
 * El token NO lo pone el interceptor de esta app (ese lee `localStorage.token`, que el login
 * no escribe): como el resto de servicios, se toma de `localStorage.key`, que guarda
 * `{ jwt: "Bearer …" }`.
 */
@Injectable({ providedIn: 'root' })
export class CarruselService {
  private readonly http = inject(HttpClient);
  private readonly api = (environment.apiUrl ?? '').replace(/\/$/, '');
  private readonly base = `${this.api}/api/v1/marketing`;

  urlMedio(relativa: string | null | undefined): string {
    if (!relativa) return '';
    return /^(https?:|blob:|data:)/i.test(relativa) ? relativa : `${this.api}${relativa}`;
  }

  /** Nunca falla hacia la pantalla: sin sesión o sin banners, el carrusel no se pinta. */
  feed(superficie = 'TUAPO_WEB'): Observable<BannerItem[]> {
    const headers = this.headers();
    if (!headers) return of([]);
    return this.http
      .get<BannerItem[]>(`${this.base}/carrusel`, { params: { superficie }, headers })
      .pipe(catchError(() => of([])));
  }

  /** Telemetría: se dispara y se olvida. */
  interaccion(bannerId: string, tipo: TipoInteraccion): void {
    const headers = this.headers();
    if (!headers) return;
    this.http.post(`${this.base}/carrusel/${bannerId}/interaccion`, { tipo }, { headers })
      .pipe(catchError(() => of(null)))
      .subscribe();
  }

  private headers(): HttpHeaders | null {
    try {
      const raw = localStorage.getItem('key');
      if (!raw) return null;
      let jwt: string | null = null;
      try { jwt = JSON.parse(raw)?.jwt ?? null; } catch { jwt = raw; }
      if (!jwt) return null;
      return new HttpHeaders().set('Authorization', jwt.startsWith('Bearer ') ? jwt : `Bearer ${jwt}`);
    } catch {
      return null;
    }
  }
}
