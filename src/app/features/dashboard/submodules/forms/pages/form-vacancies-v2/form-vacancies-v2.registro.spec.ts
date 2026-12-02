/**
 * Formulario v2 frente a las guardas de propiedad del 2026-11-08:
 * - `/register` (ms-auth-admin) responde 403 REGISTRO_REQUIERE_CODIGO / REGISTRO_EN_OFICINA y
 *   503 REGISTRO_NO_DISPONIBLE con `{ok:false, codigo, mensaje, message}`;
 * - `by-document-upsert` (ms-hr) responde 409 CORREO_CONFIRMADO si se cambia un correo ya
 *   confirmado sin el `token_acceso` del código de «¿Ya se registró antes?»;
 * - «Confirme su correo» lo decide `/enviar`, no la marca de la ficha.
 *
 * Sin TestBed, como `form-vacancies-v2.cuenta.spec.ts`: `Object.create(prototype)` y a mano solo
 * los colaboradores que usan estos métodos.
 */
import { FormControl, FormGroup } from '@angular/forms';
import { of, throwError } from 'rxjs';
import Swal from 'sweetalert2';

import { FormVacanciesV2 } from './form-vacancies-v2';
import { CandidateS } from '../../../../../../shared/services/candidate-s/candidate-s';
import { environment } from '../../../../../../../environments/environment';

describe('FormVacanciesV2: guardas de propiedad de /register y del upsert (11-08)', () => {
  const API = environment.apiUrl.replace(/\/$/, '');
  const REGISTER = `${API}/gestion_admin/auth/register/`;
  const DOC = '1023456789';
  const CORREO = 'nuevo@gmail.com';
  const DESCARTADO = { isConfirmed: false, isDenied: false, isDismissed: true };
  // Pasos mínimos: 0 identificación, 1 personales, 2 correo, 3..5 resto (5 = Tallas, hito).
  const PASOS = [
    { clave: 'identificacion' }, { clave: 'personales' }, { clave: 'correo', especial: 'correo' },
    { clave: 'a' }, { clave: 'b' }, { clave: 'tallas', hito: 'cuenta' },
  ];

  let c: any;
  let posts: Array<{ url: string; body: any }>;
  let modales: any[];

  function crear(responder: (url: string, body: any) => any = () => of({})) {
    posts = [];
    c = Object.create(FormVacanciesV2.prototype);
    c.portal = false;
    c.cuenta = null;
    c.cuentaEnCurso = false;
    c.cuentaAvisada = false;
    c.antecedentesPedidos = true;     // no encolar antecedentes en la prueba
    c.codigoCuentaOfrecido = false;
    c.trasCorreo = null;
    c.avanzando = true;
    c.compNoDisponible = false;
    c.correoVerificado = '';
    c.comp = null;
    c.compCodigo = '';
    c.compMensaje = '';
    c.compError = '';
    c.compOcupado = false;
    c.enviado = false;
    c.tokenAcceso = null;
    c.avisoCorreoFicha = '';
    c.colaGuardado = Promise.resolve();
    c.fichaGuardada = null;
    c.correoGuardado = null;
    c.pasos = PASOS;
    c.pasoActual = 5;
    c.cdr = { markForCheck: () => {} };
    c.urlComprobarCorreo = `${API}/api/v1/auth/candidato/comprobar-correo`;
    c.form = new FormGroup({
      numeroCedula: new FormControl(DOC),
      correo: new FormControl(CORREO.toUpperCase()),
      tipoDoc: new FormControl('CC'),
      pNombre: new FormControl('IVAN'), sNombre: new FormControl(''),
      pApellido: new FormControl('PEREZ'), sApellido: new FormControl(''),
      numCelular: new FormControl('3001234567'),
    });
    c.http = {
      post: (url: string, body: any) => {
        posts.push({ url, body });
        return responder(url, body);
      },
    };
  }

  function fingirSwal(o: { confirma?: boolean } = {}) {
    modales = [];
    spyOn(Swal, 'fire').and.callFake(((opts: any) => {
      modales.push(opts);
      if (opts?.confirmButtonText === 'Confirmar mi correo') {
        return Promise.resolve(o.confirma ? { isConfirmed: true } : DESCARTADO);
      }
      return Promise.resolve(DESCARTADO);
    }) as any);
  }

  const esperar = () => new Promise((r) => setTimeout(r, 0));
  const rechazo = (status: number, codigo: string, mensaje: string) =>
    () => throwError(() => ({ status, error: { ok: false, codigo, mensaje, message: mensaje } }));

  // ── (c) /register 403 / 503 ────────────────────────────────────────────────
  describe('/register rechazado por la guarda', () => {
    const MSG_OFICINA = 'Para crear su cuenta de acceso acérquese a la oficina con su documento de identidad.';
    const MSG_CODIGO = 'Para crear su cuenta use el correo que tiene registrado con nosotros y confírmelo '
      + 'con el código que le enviamos (paso «Confirme su correo» del formulario).';

    it('403 REGISTRO_EN_OFICINA: «No pudimos crear su cuenta» con el mensaje del backend, sin sondear agregar-credenciales', async () => {
      fingirSwal();
      crear((url) => (url === REGISTER ? rechazo(403, 'REGISTRO_EN_OFICINA', MSG_OFICINA)() : of({})));

      c.asegurarCuentaAcceso(true);
      await esperar();

      expect(posts.map((p) => p.url)).toEqual([REGISTER]);
      expect(c.cuenta).toEqual(jasmine.objectContaining({ estado: 'ajena', usuario: '', nota: MSG_OFICINA }));
      expect(c.cuentaEnCurso).toBeFalse();
      const aviso = modales[modales.length - 1];
      expect(aviso.icon).toBe('warning');
      expect(aviso.title).toBe('No pudimos crear su cuenta');
      expect(aviso.html).toContain('acérquese a la oficina');
      expect(aviso.html).not.toContain('Usuario:');

      // Resuelto: pasar otra vez por Tallas no reintenta el alta.
      c.asegurarCuentaAcceso(true);
      expect(posts.length).toBe(1);
    });

    it('403 REGISTRO_REQUIERE_CODIGO en Tallas: ofrece UNA vez ir a «Confirme su correo» y vuelve a Tallas', async () => {
      fingirSwal({ confirma: true });
      crear((url) => (url === REGISTER ? rechazo(403, 'REGISTRO_REQUIERE_CODIGO', MSG_CODIGO)() : of({})));
      c.correoVerificado = CORREO;          // confirmación vieja que al registro no le sirve
      c.comp = { id: 'x', correo: CORREO, confirmado: true, vigente: false, intentos_restantes: 0 };
      const irA = spyOn(c, 'irA');

      c.asegurarCuentaAcceso(true);
      await esperar(); await esperar();

      expect(c.cuenta).toEqual(jasmine.objectContaining({
        estado: 'fallo', codigoRegistro: 'REGISTRO_REQUIERE_CODIGO', nota: MSG_CODIGO }));
      const oferta = modales.find((m) => m.confirmButtonText === 'Confirmar mi correo');
      expect(oferta.html).toContain('Confirme su correo');
      expect(oferta.cancelButtonText).toBe('Ahora no');
      // Al aceptar: se olvida la confirmación, se va al paso del correo y se recuerda Tallas.
      expect(irA).toHaveBeenCalledWith(2);
      expect(c.trasCorreo).toBe(5);
      expect(c.correoVerificado).toBe('');
      expect(c.comp).toBeNull();

      // `fallo` se reintenta, pero el diálogo no vuelve a salir.
      c.asegurarCuentaAcceso(true);
      await esperar(); await esperar();
      expect(posts.map((p) => p.url)).toEqual([REGISTER, REGISTER]);
      expect(modales.filter((m) => m.confirmButtonText === 'Confirmar mi correo').length).toBe(1);
    });

    it('403 REGISTRO_REQUIERE_CODIGO en el envío final: sin diálogos; la cuenta queda en fallo con el mensaje', async () => {
      fingirSwal();
      crear((url) => (url === REGISTER ? rechazo(403, 'REGISTRO_REQUIERE_CODIGO', MSG_CODIGO)() : of({})));

      c.asegurarCuentaAcceso(false);
      await esperar();

      expect(modales.length).toBe(0);
      expect(c.cuenta.estado).toBe('fallo');
      expect(c.cuenta.nota).toBe(MSG_CODIGO);
    });

    it('«Confirmar mi correo y crear mi cuenta» (pantalla final): reabre el formulario en el paso del correo y vuelve al último', () => {
      crear();
      c.enviado = true;
      c.correoVerificado = CORREO;
      const irA = spyOn(c, 'irA');

      c.confirmarCorreoParaCuenta(PASOS.length - 1);

      expect(c.enviado).toBeFalse();
      expect(c.correoVerificado).toBe('');
      expect(irA).toHaveBeenCalledWith(2);
      expect(c.trasCorreo).toBe(PASOS.length - 1);
    });

    it('503 REGISTRO_NO_DISPONIBLE: fallo con el mensaje, sin diálogo (se reintenta solo)', async () => {
      fingirSwal();
      const msg = 'No pudimos crear su cuenta en este momento. Intente de nuevo en unos minutos.';
      crear((url) => (url === REGISTER ? rechazo(503, 'REGISTRO_NO_DISPONIBLE', msg)() : of({})));

      c.asegurarCuentaAcceso(true);
      await esperar();

      expect(c.cuenta).toEqual(jasmine.objectContaining({ estado: 'fallo', nota: msg }));
      expect(modales.length).toBe(0);
    });

    it('un 403 o 503 SIN `codigo` (gateway, circuito abierto) sigue siendo el fallo genérico, sin nota', async () => {
      fingirSwal();
      crear((url) => (url === REGISTER ? throwError(() => ({ status: 503, error: 'Service Unavailable' })) : of({})));

      c.asegurarCuentaAcceso(true);
      await esperar();

      expect(c.cuenta).toEqual({ usuario: CORREO.toUpperCase(), clave: DOC, estado: 'fallo' });
      expect(modales.length).toBe(0);
    });
  });

  // ── (a) y (b) by-document-upsert ───────────────────────────────────────────
  describe('by-document-upsert', () => {
    function conUpsert(resp: () => any) {
      crear();
      const enviados: Array<{ p: any; token: any }> = [];
      c.candidateS = {
        crearActualizarCandidato: (p: any, token: any) => { enviados.push({ p, token }); return resp(); },
      };
      return enviados;
    }

    it('con token de acceso lo manda (y sin token, nada)', async () => {
      const enviados = conUpsert(() => of({ ok: true }));
      await c.upsertEnCola(() => ({ tipo_doc: 'CC', numero_documento: DOC }));
      c.tokenAcceso = '0f8c2d1e-aaaa-bbbb-cccc-1234567890ab';
      await c.upsertEnCola(() => ({ tipo_doc: 'CC', numero_documento: DOC }));

      expect(enviados[0].token).toBeNull();
      expect(enviados[1].token).toBe('0f8c2d1e-aaaa-bbbb-cccc-1234567890ab');
    });

    // 20-nov-2026: ya no hay recuadro «No pudimos guardar sus respuestas». El 409 se reintenta
    // SIN el correo: se guarda lo demás y la ficha conserva el correo confirmado.
    it('409 CORREO_CONFIRMADO: reintenta sin el correo, guarda lo demás y recuerda el motivo', async () => {
      const msg = 'Esta cédula ya tiene un correo confirmado (m***o@gmail.com). Escriba ese mismo correo para continuar.';
      const enviados = conUpsert(() => (enviados.length === 1
        ? throwError(() => ({ status: 409, error: { ok: false, codigo: 'CORREO_CONFIRMADO', error: msg, mensaje: msg, message: msg } }))
        : of({ ok: true })));
      const armar = () => ({ tipo_doc: 'CC', numero_documento: DOC, nombres: 'IVAN', contacto: { email: CORREO, celular: '3001234567' } });

      await c.upsertEnCola(armar);

      expect(enviados.length).toBe(2);
      expect(enviados[1].p.contacto).toEqual({ email: null, celular: '3001234567' });
      expect(enviados[1].p.nombres).toBe('IVAN');
      expect(c.avisoCorreoFicha).toBe(msg);
      expect(c.fichaGuardada).toBe(`CC|${DOC}`);
      expect(c.correoGuardado).toBeNull();     // el escrito no quedó: «Confirme su correo» reintenta
    });

    it('un guardado que pasa con su correo borra el motivo', async () => {
      conUpsert(() => of({ ok: true }));
      c.avisoCorreoFicha = 'Esta cédula ya tiene un correo confirmado (m***o@gmail.com).';
      await c.upsertEnCola(() => ({ tipo_doc: 'CC', numero_documento: DOC, contacto: { email: 'm@gmail.com' } }));
      expect(c.avisoCorreoFicha).toBe('');
    });

    it('si el reintento sin correo también falla, el guardado falla (y el motivo queda)', async () => {
      const msg = 'Esta cédula ya tiene un correo confirmado (m***o@gmail.com).';
      const enviados = conUpsert(() => (enviados.length === 1
        ? throwError(() => ({ status: 409, error: { codigo: 'CORREO_CONFIRMADO', mensaje: msg } }))
        : throwError(() => ({ status: 0 }))));
      await expectAsync(c.upsertEnCola(() => ({ tipo_doc: 'CC', numero_documento: DOC, contacto: { email: CORREO } }))).toBeRejected();
      expect(enviados.length).toBe(2);
      expect(c.avisoCorreoFicha).toBe(msg);
      expect(c.fichaGuardada).toBeNull();
    });

    it('«Confirme su correo»: con el correo retenido explica el motivo en vez de «Todavía no tenemos guardado…»', async () => {
      const msg = 'Esta cédula ya tiene un correo confirmado (m***o@gmail.com). Escriba ese mismo correo para continuar.';
      conUpsert(() => of({ ok: true }));
      c.avisoCorreoFicha = msg;
      c.fichaGuardada = `CC|${DOC}`;
      c.correoGuardado = CORREO;
      c.payloadUpsert = () => ({ tipo_doc: 'CC', numero_documento: DOC });
      c.http.post = () => throwError(() => ({ status: 422, error: { mensaje: 'Todavía no tenemos guardado ese correo en su registro.' } }));
      c.pasoActual = 2;

      await c.enviarCodigoCorreo();

      expect(c.compError).toBe(msg);
    });

    it('otro 409 o un 500 no pintan el aviso del correo', async () => {
      conUpsert(() => throwError(() => ({ status: 500, error: { error: 'Error interno' } })));
      await expectAsync(c.upsertEnCola(() => ({ tipo_doc: 'CC', numero_documento: DOC }))).toBeRejected();
      expect(c.avisoCorreoFicha).toBe('');
    });

    it('CandidateS: token_acceso viaja tal cual (no en mayúsculas) y el resto sí se pasa a mayúsculas', () => {
      const svc: any = Object.create(CandidateS.prototype);
      const salidas: any[] = [];
      svc.apiUrl = API;
      svc.http = { post: (_u: string, body: any) => { salidas.push(body); return of({}); } };

      svc.crearActualizarCandidato({ numero_documento: DOC, contacto: { email: CORREO, barrio: 'centro' } }, 'abc-def');
      svc.crearActualizarCandidato({ numero_documento: DOC });

      expect(salidas[0].token_acceso).toBe('abc-def');
      expect(salidas[0].contacto).toEqual({ email: CORREO, barrio: 'CENTRO' });
      expect('token_acceso' in salidas[1]).toBeFalse();
    });
  });

  // ── (d) «Confirme su correo» lo decide /enviar ─────────────────────────────
  describe('«Confirme su correo» al reanudar', () => {
    beforeEach(() => crear());

    it('reanudar más allá del paso sin confirmar en esta sesión: pasa primero por el correo y recuerda adónde iba', () => {
      const irA = spyOn(c, 'irA');
      c.reanudarEn(4);
      expect(irA).toHaveBeenCalledOnceWith(2);
      expect(c.trasCorreo).toBe(4);
    });

    it('reanudar antes del paso del correo, o en el portal: directo', () => {
      const irA = spyOn(c, 'irA');
      c.reanudarEn(1);
      c.portal = true;
      c.reanudarEn(4);
      expect(irA.calls.allArgs()).toEqual([[1], [4]]);
      expect(c.trasCorreo).toBeNull();
    });

    it('/enviar responde «confirmado» (no hace falta código): sigue solo hasta el paso guardado', async () => {
      c.http.post = (url: string, body: any) => { posts.push({ url, body }); return of({ id: null, correo: CORREO, confirmado: true }); };
      c.payloadUpsert = () => ({ tipo_doc: 'CC', numero_documento: DOC });
      c.fichaGuardada = `CC|${DOC}`;
      c.correoGuardado = CORREO;
      c.pasoActual = 2;
      c.trasCorreo = 4;
      c.avanzando = false;        // se llegó «hacia atrás» desde Tallas
      // irA real, con los efectos de lado apagados.
      for (const m of ['guardarEnServidor', 'centrarPaso', 'pararSondeoCorreo', 'alEntrarPasoCorreo', 'alEntrarPasoArchivos', 'asegurarCuentaAcceso']) {
        c[m] = () => {};
      }
      c.maxPasoVisto = 2;
      c.problemas = [];

      await c.enviarCodigoCorreo();

      expect(posts.map((p) => p.url)).toEqual([`${API}/api/v1/auth/candidato/comprobar-correo/enviar`]);
      expect(c.pasoActual).toBe(4);
      expect(c.trasCorreo).toBeNull();
    });

    it('/enviar manda el código (ficha confirmada SIN cuenta): el paso lo pide y explica por qué se llegó ahí', async () => {
      c.http.post = () => of({ id: 'abc', correo: 'n***o@gmail.com', confirmado: false, vigente: true, intentos_restantes: 5 });
      c.payloadUpsert = () => ({ tipo_doc: 'CC', numero_documento: DOC });
      c.fichaGuardada = `CC|${DOC}`;
      c.correoGuardado = CORREO;
      c.pasoActual = 2;
      c.trasCorreo = 4;
      const irA = spyOn(c, 'irA');
      spyOn(c, 'iniciarSondeoCorreo');

      await c.enviarCodigoCorreo();

      expect(irA).not.toHaveBeenCalled();
      expect(c.correoConfirmado).toBeFalse();
      expect(c.compMensaje).toContain('Antes de seguir donde iba, confirme su correo.');
      expect(c.compMensaje).toContain('n***o@gmail.com');
    });

    it('confirmado el código, «Siguiente» desde el paso del correo vuelve al paso recordado', () => {
      for (const m of ['guardarEnServidor', 'centrarPaso', 'pararSondeoCorreo', 'alEntrarPasoCorreo', 'alEntrarPasoArchivos', 'asegurarCuentaAcceso']) {
        c[m] = () => {};
      }
      c.maxPasoVisto = 5;
      c.problemas = [];
      c.pasoActual = 2;
      // 25-nov-2026: el destino es el 4 y no el hito (5): fuera del portal, llegar al hito
      // termina el formulario en vez de mostrar el paso.
      c.trasCorreo = 4;
      c.correoVerificado = CORREO;

      c.irA(3);

      expect(c.pasoActual).toBe(4);
      expect(c.trasCorreo).toBeNull();
    });

    it('sin confirmar, ir a otro paso olvida el destino', () => {
      for (const m of ['guardarEnServidor', 'centrarPaso', 'pararSondeoCorreo', 'alEntrarPasoCorreo', 'alEntrarPasoArchivos', 'asegurarCuentaAcceso']) {
        c[m] = () => {};
      }
      c.maxPasoVisto = 5;
      c.problemas = [];
      c.pasoActual = 2;
      c.trasCorreo = 5;

      c.irA(1);

      expect(c.pasoActual).toBe(1);
      expect(c.trasCorreo).toBeNull();
    });
  });
});
