import { HttpErrorResponse, HttpEvent, HttpInterceptorFn, HttpRequest } from '@angular/common/http';
import { Observable, from, throwError } from 'rxjs';
import { catchError, switchMap } from 'rxjs/operators';
import { environment } from '../../../environments/environment';
import { caduca, leerToken, puedeRenovar, renovarToken, sinEsquema } from '../security/renovacion-token';

// El JWT solo se adjunta a peticiones dirigidas al HOST de la API. Los assets estaticos
// propios (p.ej. 'files/utils/colombia.json') se resuelven contra el ORIGEN DEL DOCUMENTO
// (no contra la API), por lo que NUNCA reciben Authorization. Antes el interceptor pegaba el
// token (JWT > 8 KB) a esos GET y el nginx del frontend respondia 400
// (large_client_header_buffers). Doble guarda: host de API + extension de asset.
const API_HOST = (() => { try { return new URL(environment.apiUrl).host; } catch { return ''; } })();
const API_BASE = (environment.apiUrl ?? '').replace(/\/+$/, '');
const PUBLIC_PATHS = ['/auth/login', '/auth/register', '/auth/refresh'];
const STATIC_RE = /\.(json|svg|png|jpe?g|webp|gif|ico|woff2?|ttf|eot|css|js|map|txt|csv|xlsx?)(\?|$)/i;

// Login, refresh y logout no se renuevan: renovar para cerrar sesion gastaria un refresh en
// balde, y un 401 del propio refresh no debe intentar renovarse con el.
const SIN_RENOVAR = '/gestion_admin/auth/';

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const isBrowser = typeof window !== 'undefined' && typeof localStorage !== 'undefined';
  if (!isBrowser) {
    return next(req); // SSR: no aplicar token
  }

  let u: URL;
  try {
    u = new URL(req.url, window.location.origin);
  } catch {
    return next(req); // URL no parseable: no tocar
  }

  const isApi = (!!API_HOST && u.host === API_HOST) || (!!API_BASE && u.href.startsWith(API_BASE));
  const isPublic = PUBLIC_PATHS.some(p => u.pathname.startsWith(p));
  const isStatic = STATIC_RE.test(u.pathname);

  // No adjuntar token a: terceros/assets/rutas publicas.
  if (!isApi || isPublic || isStatic) {
    return next(req);
  }

  let working = req;
  const jwtToken = localStorage.getItem('token');
  if (jwtToken) {
    working = req.clone({
      headers: req.headers.set('Authorization', `Bearer ${jwtToken}`)
    });
  }

  // Los servicios de este portal ponen su propio Authorization con el token de `key`. Solo se
  // renueva cuando lo que viaja es el token de la sesion: un token de otro origen (enlaces
  // publicos, etc.) o una peticion sin token se envian tal cual, como siempre.
  const enviado = working.headers.get('Authorization');
  const sesion = leerToken();
  const renovable = !!enviado && !!sesion && sinEsquema(enviado) === sesion
    && !u.pathname.startsWith(SIN_RENOVAR);
  if (!renovable) {
    return next(working);
  }

  const conToken = (t: string): HttpRequest<unknown> =>
    working.clone({ headers: working.headers.set('Authorization', `Bearer ${t}`) });

  // Un 401 con refresh disponible se renueva UNA vez y se reintenta con el token nuevo. El 401
  // por token lo da el filtro de seguridad (gateway o MS) antes de ejecutar nada, asi que
  // reintentar un POST no lo duplica. Sin refresh, el error sigue su camino como siempre.
  const enviar = (r: HttpRequest<unknown>): Observable<HttpEvent<unknown>> =>
    next(r).pipe(
      catchError((err: unknown) => {
        if (err instanceof HttpErrorResponse && err.status === 401 && puedeRenovar()) {
          return from(renovarToken()).pipe(
            switchMap((nuevo) => nuevo ? next(conToken(nuevo)) : throwError(() => err)),
          );
        }
        return throwError(() => err);
      }),
    );

  // Token vencido (o a punto) y se puede renovar: se renueva ANTES de enviar, en vez de gastar
  // una peticion en un 401 seguro.
  if (caduca(sesion) && puedeRenovar()) {
    return from(renovarToken()).pipe(switchMap((nuevo) => enviar(nuevo ? conToken(nuevo) : working)));
  }
  return enviar(working);
};
