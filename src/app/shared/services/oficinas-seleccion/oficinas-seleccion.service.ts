import { Injectable, inject } from '@angular/core';
import { HttpBackend, HttpClient } from '@angular/common/http';
import { Observable, of } from 'rxjs';
import { catchError, map, shareReplay, timeout } from 'rxjs/operators';
import { environment } from '../../../../environments/environment';
import { OFICINAS_RESPALDO, nombresOficinasSeleccion } from './oficinas-seleccion.util';

/** Más de esto esperando el catálogo y se usa el respaldo (el formulario no puede esperar). */
const ESPERA_MS = 8_000;

/**
 * Oficinas que el portal ofrece al aspirante (pedido #3): `GET
 * /gestion_admin/sedes/public/?seleccion=1`, público y sin token.
 *
 * <p>Va SIN interceptores (`HttpBackend`), igual que la verificación de la foto: el
 * interceptor offline responde un GET fallido con 0/504 abriendo un "Sin conexión" en
 * pantalla, y este catálogo se pide de fondo al abrir el formulario. Si falla, tarda o viene
 * vacío, se usa `OFICINAS_RESPALDO` (la lista fija de siempre sin ANDES ni MONTE_VERDE):
 * nunca emite error ni una lista vacía.
 */
@Injectable({ providedIn: 'root' })
export class OficinasSeleccionService {
  private readonly http = new HttpClient(inject(HttpBackend));
  private readonly url = `${String(environment.apiUrl || '').replace(/\/+$/, '')}/gestion_admin/sedes/public/`;
  private cache$: Observable<string[]> | null = null;

  nombres(): Observable<string[]> {
    if (!this.cache$) {
      this.cache$ = this.http.get<unknown>(this.url, { params: { seleccion: '1' } }).pipe(
        timeout(ESPERA_MS),
        map((data) => {
          const lista = nombresOficinasSeleccion(data);
          return lista.length ? lista : [...OFICINAS_RESPALDO];
        }),
        catchError((err) => {
          console.warn('[oficinas] se usa la lista de respaldo:', err?.status ?? err);
          this.cache$ = null; // un fallo no se cachea: el próximo formulario reintenta
          return of([...OFICINAS_RESPALDO]);
        }),
        shareReplay({ bufferSize: 1, refCount: false }),
      );
    }
    return this.cache$;
  }
}
