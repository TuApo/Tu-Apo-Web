import { Injectable, inject } from '@angular/core';
import { HttpBackend, HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Observable, of } from 'rxjs';
import { catchError, map, timeout } from 'rxjs/operators';
import { environment } from '../../../../environments/environment';
import { ResultadoVerificacion, interpretarVerificacion } from './foto-carnet.util';

/** Más de esto esperando a la IA y se deja continuar con aviso. */
const ESPERA_IA_MS = 15_000;

/**
 * Verificación por IA de la foto tipo carné (contrato de ms-hr):
 * `POST {apiUrl}/gestion_contratacion/biometria/foto/validar`, público, sin token.
 *
 * <p>Va con un `HttpClient` construido sobre `HttpBackend`, o sea SIN interceptores, a
 * propósito:
 *  - el interceptor offline encola en IndexedDB todo POST que falle con 0 o 504 y responde un
 *    200 falso `{success:true, offline:true}`. Una verificación no se "reenvía después": con
 *    ese interceptor, un 401 sin cabeceras CORS (endpoint aún no publicado en el gateway) o un
 *    504 dejarían la foto encolada —en base64— y un "Guardado localmente" engañoso;
 *  - el endpoint es público: no hay token que pegar.
 *
 * <p>Nunca emite error: cualquier falla se traduce a un estado de pantalla
 * (`interpretarVerificacion`), y lo peor que pasa es "no se pudo verificar".
 */
@Injectable({ providedIn: 'root' })
export class VerificacionFotoService {
  private readonly http = new HttpClient(inject(HttpBackend));
  /** OJO: el prefijo `/gestion_contratacion` va UNA sola vez (ya rompió la biometría antes). */
  private readonly url = `${String(environment.apiUrl || '').replace(/\/+$/, '')}/gestion_contratacion/biometria/foto/validar`;

  verificar(imagenDataUrl: string, numeroDocumento?: string | null): Observable<ResultadoVerificacion> {
    const cuerpo: Record<string, string> = { imagen: imagenDataUrl, origen: 'PORTAL' };
    const doc = String(numeroDocumento ?? '').trim();
    if (doc) cuerpo['numero_documento'] = doc;

    return this.http.post<unknown>(this.url, cuerpo, { observe: 'response' }).pipe(
      timeout(ESPERA_IA_MS),
      map((resp) => interpretarVerificacion(resp.status, resp.body)),
      catchError((err: unknown) => {
        const status = err instanceof HttpErrorResponse ? err.status : 0;
        if (status !== 429) console.warn('[verificacion-foto] sin verificar:', status || err);
        return of(interpretarVerificacion(status, null));
      }),
    );
  }
}
