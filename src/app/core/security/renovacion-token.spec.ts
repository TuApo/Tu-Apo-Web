import { TestBed } from '@angular/core/testing';
import { HttpClient, HttpHeaders, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import { environment } from '../../../environments/environment';
import { authInterceptor } from '../interceptors/auth-interceptor';
import {
  CLAVE_REFRESH, CLAVE_TOKEN, guardarRefresh, leerToken, renovarToken, revocarEnServidor, tokenParaUsar,
} from './renovacion-token';

const API = environment.apiUrl;
const URL_RENOVAR = `${API}/gestion_admin/auth/refresh/`;
const URL_LOGOUT = `${API}/gestion_admin/auth/logout/`;

/** JWT sin firma válida: el front solo lee `exp`. */
function jwt(nombre: string, expEnSeg: number): string {
  const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  return `${b64({ alg: 'HS512' })}.${b64({ sub: nombre, exp: Math.floor(Date.now() / 1000) + expEnSeg })}.firma`;
}

const VIGENTE = jwt('vigente', 3600);
const VENCIDO = jwt('vencido', -10);
const REFRESH = jwt('refresh', 7 * 24 * 3600);
const NUEVO = jwt('nuevo', 900);
const REFRESH_NUEVO = jwt('refresh-nuevo', 7 * 24 * 3600);

const pausa = () => new Promise((r) => setTimeout(r, 0));
async function esperar(cond: () => boolean, ms = 3000): Promise<void> {
  const fin = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > fin) throw new Error('tiempo agotado esperando la condición');
    await new Promise((r) => setTimeout(r, 5));
  }
}

function respuesta(status = 200, cuerpo: object = { token: NUEVO, refresh_token: REFRESH_NUEVO }) {
  return Promise.resolve(new Response(JSON.stringify(cuerpo), { status, headers: { 'Content-Type': 'application/json' } }));
}

/** Como lo hacen los servicios del portal: Authorization propio con el token de `key`. */
const conSesion = () => ({ headers: new HttpHeaders().set('Authorization', `Bearer ${leerToken()}`) });

describe('renovación del access token (Tu-Apo-Web)', () => {
  let fetchSpy: jasmine.Spy;

  beforeEach(() => {
    localStorage.clear();
    fetchSpy = spyOn(window, 'fetch').and.callFake(() => respuesta());
  });

  afterEach(() => localStorage.clear());

  describe('módulo', () => {
    it('lee el token de `key`, plano o con el formato viejo {"jwt": "Bearer ..."}', () => {
      localStorage.setItem(CLAVE_TOKEN, VIGENTE);
      expect(leerToken()).toBe(VIGENTE);
      localStorage.setItem(CLAVE_TOKEN, JSON.stringify({ jwt: `Bearer ${VIGENTE}` }));
      expect(leerToken()).toBe(VIGENTE);
      localStorage.clear();
      expect(leerToken()).toBeNull();
    });

    it('con el token vigente no renueva', async () => {
      localStorage.setItem(CLAVE_TOKEN, VIGENTE);
      localStorage.setItem(CLAVE_REFRESH, REFRESH);
      expect(await tokenParaUsar()).toBe(VIGENTE);
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('vencido con refresh: renueva, guarda el par nuevo en `key` y lo devuelve', async () => {
      localStorage.setItem(CLAVE_TOKEN, VENCIDO);
      localStorage.setItem(CLAVE_REFRESH, REFRESH);

      expect(await tokenParaUsar()).toBe(NUEVO);

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const [url, init] = fetchSpy.calls.mostRecent().args;
      expect(url).toBe(URL_RENOVAR);
      expect(JSON.parse(init.body)).toEqual({ refresh_token: REFRESH });
      expect(localStorage.getItem(CLAVE_TOKEN)).toBe(NUEVO);
      expect(localStorage.getItem(CLAVE_REFRESH)).toBe(REFRESH_NUEVO);
    });

    it('varias renovaciones a la vez gastan UN solo refresh (el backend lo rota)', async () => {
      localStorage.setItem(CLAVE_TOKEN, VENCIDO);
      localStorage.setItem(CLAVE_REFRESH, REFRESH);
      const r = await Promise.all([renovarToken(), renovarToken(), tokenParaUsar()]);
      expect(r).toEqual([NUEVO, NUEVO, NUEVO]);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it('si otra pestaña ya renovó, usa su token sin volver a renovar', async () => {
      localStorage.setItem(CLAVE_TOKEN, VENCIDO);
      localStorage.setItem(CLAVE_REFRESH, REFRESH);
      const locks = (navigator as any).locks;
      if (!locks?.request) { pending('Web Locks no disponible en este navegador'); return; }
      let soltar: (() => void) | undefined;
      const ocupado = locks.request('tuapo-renovar-token', () => new Promise<void>((r) => (soltar = r)));
      await esperar(() => !!soltar);

      const p = renovarToken();
      localStorage.setItem(CLAVE_TOKEN, NUEVO);
      soltar!();
      await ocupado;

      expect(await p).toBe(NUEVO);
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('refresh rechazado (401): lo borra y devuelve null', async () => {
      fetchSpy.and.callFake(() => respuesta(401, { error: 'Refresh token revocado' }));
      localStorage.setItem(CLAVE_TOKEN, VENCIDO);
      localStorage.setItem(CLAVE_REFRESH, REFRESH);
      expect(await renovarToken()).toBeNull();
      expect(localStorage.getItem(CLAVE_REFRESH)).toBeNull();
    });

    it('servidor caído (503): conserva el refresh para después', async () => {
      fetchSpy.and.callFake(() => respuesta(503, {}));
      localStorage.setItem(CLAVE_TOKEN, VENCIDO);
      localStorage.setItem(CLAVE_REFRESH, REFRESH);
      expect(await renovarToken()).toBeNull();
      expect(localStorage.getItem(CLAVE_REFRESH)).toBe(REFRESH);
    });

    it('sin refresh no hace nada (backend con refresh apagado)', async () => {
      localStorage.setItem(CLAVE_TOKEN, VENCIDO);
      guardarRefresh(undefined);
      expect(await tokenParaUsar()).toBe(VENCIDO);
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('logout: revoca el access token y el refresh en el servidor', async () => {
      await revocarEnServidor(VIGENTE, REFRESH);
      const [url, init] = fetchSpy.calls.mostRecent().args;
      expect(url).toBe(URL_LOGOUT);
      expect(init.method).toBe('POST');
      expect(init.headers['Authorization']).toBe(`Bearer ${VIGENTE}`);
      expect(JSON.parse(init.body)).toEqual({ refresh_token: REFRESH });
    });

    it('logout sin refresh (refresh apagado): revoca solo el access token', async () => {
      await revocarEnServidor(VIGENTE, null);
      const [, init] = fetchSpy.calls.mostRecent().args;
      expect(init.body).toBeNull();
    });

    it('logout con la red caída no lanza', async () => {
      fetchSpy.and.callFake(() => Promise.reject(new TypeError('Failed to fetch')));
      await expectAsync(revocarEnServidor(VIGENTE, REFRESH)).toBeResolved();
    });
  });

  describe('interceptor', () => {
    let http: HttpClient;
    let ctrl: HttpTestingController;

    beforeEach(() => {
      TestBed.configureTestingModule({
        providers: [
          provideHttpClient(withInterceptors([authInterceptor])),
          provideHttpClientTesting(),
        ],
      });
      http = TestBed.inject(HttpClient);
      ctrl = TestBed.inject(HttpTestingController);
    });

    afterEach(() => ctrl.verify());

    it('401 con refresh: renueva y reintenta con el token nuevo', async () => {
      localStorage.setItem(CLAVE_TOKEN, VIGENTE);
      localStorage.setItem(CLAVE_REFRESH, REFRESH);
      let resultado: any;
      http.post(`${API}/api/v1/learning/x`, { a: 1 }, conSesion()).subscribe((r) => (resultado = r));

      const primera = ctrl.expectOne(`${API}/api/v1/learning/x`);
      expect(primera.request.headers.get('Authorization')).toBe(`Bearer ${VIGENTE}`);
      primera.flush(null, { status: 401, statusText: 'Unauthorized' });

      await esperar(() => fetchSpy.calls.count() === 1);
      await pausa();
      const reintento = ctrl.expectOne(`${API}/api/v1/learning/x`);
      expect(reintento.request.headers.get('Authorization')).toBe(`Bearer ${NUEVO}`);
      expect(reintento.request.body).toEqual({ a: 1 });
      reintento.flush({ ok: true });

      expect(resultado).toEqual({ ok: true });
      expect(localStorage.getItem(CLAVE_TOKEN)).toBe(NUEVO);
    });

    it('token ya vencido con refresh: renueva ANTES de enviar', async () => {
      localStorage.setItem(CLAVE_TOKEN, VENCIDO);
      localStorage.setItem(CLAVE_REFRESH, REFRESH);
      http.get(`${API}/api/v1/whatsapp/y`, conSesion()).subscribe();

      ctrl.expectNone(`${API}/api/v1/whatsapp/y`);
      await esperar(() => fetchSpy.calls.count() === 1);
      await pausa();
      const req = ctrl.expectOne(`${API}/api/v1/whatsapp/y`);
      expect(req.request.headers.get('Authorization')).toBe(`Bearer ${NUEVO}`);
      req.flush([]);
    });

    it('401 sin refresh: no renueva y el error llega igual que antes', async () => {
      localStorage.setItem(CLAVE_TOKEN, VIGENTE);
      let error: any;
      http.get(`${API}/api/v1/learning/x`, conSesion()).subscribe({ error: (e) => (error = e) });

      ctrl.expectOne(`${API}/api/v1/learning/x`).flush(null, { status: 401, statusText: 'Unauthorized' });
      await esperar(() => error !== undefined);

      expect(error.status).toBe(401);
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('el reintento vuelve a dar 401: no entra en bucle', async () => {
      localStorage.setItem(CLAVE_TOKEN, VIGENTE);
      localStorage.setItem(CLAVE_REFRESH, REFRESH);
      let error: any;
      http.get(`${API}/api/v1/learning/x`, conSesion()).subscribe({ error: (e) => (error = e) });

      ctrl.expectOne(`${API}/api/v1/learning/x`).flush(null, { status: 401, statusText: 'Unauthorized' });
      await esperar(() => fetchSpy.calls.count() === 1);
      await pausa();
      ctrl.expectOne(`${API}/api/v1/learning/x`).flush(null, { status: 401, statusText: 'Unauthorized' });
      await esperar(() => error !== undefined);

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(error.status).toBe(401);
    });

    it('la renovación falla: el 401 original llega al llamador', async () => {
      fetchSpy.and.callFake(() => respuesta(401, {}));
      localStorage.setItem(CLAVE_TOKEN, VIGENTE);
      localStorage.setItem(CLAVE_REFRESH, REFRESH);
      let error: any;
      http.get(`${API}/api/v1/learning/x`, conSesion()).subscribe({ error: (e) => (error = e) });

      ctrl.expectOne(`${API}/api/v1/learning/x`).flush(null, { status: 401, statusText: 'Unauthorized' });
      await esperar(() => error !== undefined);
      expect(error.status).toBe(401);
      expect(localStorage.getItem(CLAVE_REFRESH)).toBeNull();
    });

    it('sin el token de la sesión (petición pública u otro token) no renueva ni toca la cabecera', async () => {
      localStorage.setItem(CLAVE_TOKEN, VENCIDO);
      localStorage.setItem(CLAVE_REFRESH, REFRESH);
      http.get(`${API}/gestion_admin/sedes/public/`).subscribe({ error: () => undefined });
      http.get(`${API}/api/v1/forms/z`, { headers: new HttpHeaders().set('Authorization', 'Bearer otro') })
        .subscribe({ error: () => undefined });

      const publica = ctrl.expectOne(`${API}/gestion_admin/sedes/public/`);
      expect(publica.request.headers.has('Authorization')).toBeFalse();
      publica.flush(null, { status: 401, statusText: 'Unauthorized' });
      const otra = ctrl.expectOne(`${API}/api/v1/forms/z`);
      expect(otra.request.headers.get('Authorization')).toBe('Bearer otro');
      otra.flush(null, { status: 401, statusText: 'Unauthorized' });
      await pausa();

      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('las rutas de auth (logout) no se renuevan', async () => {
      localStorage.setItem(CLAVE_TOKEN, VENCIDO);
      localStorage.setItem(CLAVE_REFRESH, REFRESH);
      http.post(`${API}/gestion_admin/auth/logout/`, null, conSesion()).subscribe({ error: () => undefined });

      const req = ctrl.expectOne(`${API}/gestion_admin/auth/logout/`);
      expect(req.request.headers.get('Authorization')).toBe(`Bearer ${VENCIDO}`);
      req.flush(null, { status: 401, statusText: 'Unauthorized' });
      await pausa();

      expect(fetchSpy).not.toHaveBeenCalled();
    });
  });
});
