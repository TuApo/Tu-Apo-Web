/**
 * 2026-11-08: el login con la clave INICIAL (= número de documento) ya no da sesión. ms-auth-admin
 * responde 403 `{codigo: 'CLAVE_INICIAL', message, login_recuperacion}` sin token; el login pide
 * el código al correo principal con ese documento, deja crear una clave (que no sea el documento)
 * y entra con ella. El resto del login no cambia.
 */
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { Router, provideRouter } from '@angular/router';
import Swal from 'sweetalert2';

import { Login, MAX_INTENTOS_CODIGO, esClaveDeDocumento } from './login';
import { LoginS } from '../service/login-s';

describe('Login (Tu-Apo-Web) · clave inicial (= documento)', () => {
  const DOC = '1005851505';
  const MSG = 'Por seguridad, su clave inicial (su número de documento) ya no sirve para entrar. '
    + 'Le enviaremos un código a su correo para que cree una clave nueva.';
  const MSG_LIMITE_DIA = 'Ya enviamos el máximo de códigos de hoy a esta cuenta. '
    + 'Intenta de nuevo mañana o comunícate con tu oficina.';

  let comp: Login;
  let loginS: jasmine.SpyObj<LoginS>;
  let fire: jasmine.Spy;
  let navigate: jasmine.Spy;
  const ultimoAviso = () => fire.calls.mostRecent().args[0] as { icon: string; title: string; text: string };

  function claveInicial(conDocumento = true): HttpErrorResponse {
    return new HttpErrorResponse({
      status: 403,
      error: { ok: false, codigo: 'CLAVE_INICIAL', message: MSG, mensaje: MSG,
        ...(conDocumento ? { login_recuperacion: DOC } : {}) },
    });
  }
  const http = (status: number, message?: string) =>
    new HttpErrorResponse({ status, error: message === undefined ? null : { message } });

  beforeEach(() => {
    loginS = jasmine.createSpyObj<LoginS>('LoginS', ['login', 'solicitarOtp', 'verificarOtp', 'resetContrasena']);
    TestBed.configureTestingModule({
      imports: [Login],
      providers: [provideRouter([]), { provide: LoginS, useValue: loginS }],
    });
    // Solo interesa la lógica: la plantilla (Material) no se pinta.
    TestBed.overrideComponent(Login, { set: { template: '', imports: [] } });
    comp = TestBed.createComponent(Login).componentInstance;
    comp.ngOnInit();
    fire = spyOn(Swal, 'fire').and.resolveTo({ isConfirmed: true } as any);
    navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    loginS.solicitarOtp.and.resolveTo({ correo_enmascarado: 'd***o@gmail.com' });
  });

  afterEach(() => {
    for (const k of ['key', 'user']) localStorage.removeItem(k);
  });

  async function entrar(login = DOC, password = DOC): Promise<void> {
    comp.loginForm.setValue({ login, password });
    await comp.onSubmit();
  }

  it('pide el código con el documento y pasa a «código», sin guardar sesión', async () => {
    loginS.login.and.rejectWith(claveInicial());
    await entrar('dueno@gmail.com', DOC);

    expect(loginS.solicitarOtp).toHaveBeenCalledOnceWith(DOC);
    expect(comp.paso()).toBe('codigo');
    expect(comp.correoEnmascarado()).toBe('d***o@gmail.com');
    expect(comp.loginForm.value.password).toBe('');
    expect(localStorage.getItem('key')).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
    expect(ultimoAviso().title).toBe('Cree una clave nueva');
    expect(ultimoAviso().text).toContain(MSG);
    expect(ultimoAviso().text).toContain('d***o@gmail.com');
    expect(comp.loading).toBeFalse();
  });

  it('volver a entrar con la cédula antes de 15 min no pide otro código (anularía el del buzón)', async () => {
    loginS.login.and.rejectWith(claveInicial());
    await entrar();
    comp.volverAlLogin();
    await entrar();
    expect(loginS.solicitarOtp).toHaveBeenCalledTimes(1);
    expect(comp.paso()).toBe('codigo');
    expect(comp.correoEnmascarado()).toBe('d***o@gmail.com');
    expect(ultimoAviso().title).toBe('Revise su correo');
    await comp.reenviarCodigo();
    expect(loginS.solicitarOtp).toHaveBeenCalledTimes(2);
  });

  it('esClaveDeDocumento: misma regla que el backend', () => {
    for (const v of ['1005851505', '1.005.851.505', '01005851505', 'C1005851505']) {
      expect(esClaveDeDocumento(v, DOC)).withContext(v).toBeTrue();
    }
    for (const v of ['1005851505x', 'Mi1005851505Clave', '']) {
      expect(esClaveDeDocumento(v, DOC)).withContext(v).toBeFalse();
    }
  });

  it('sin login_recuperacion usa la clave tecleada (la inicial ES el documento)', async () => {
    loginS.login.and.rejectWith(claveInicial(false));
    await entrar('alterno@yahoo.com', DOC);
    expect(loginS.solicitarOtp).toHaveBeenCalledOnceWith(DOC);
  });

  it('si el envío se niega (tope del freno), lo dice y se queda en el login', async () => {
    loginS.login.and.rejectWith(claveInicial());
    loginS.solicitarOtp.and.rejectWith(http(429, MSG_LIMITE_DIA));
    await entrar();
    expect(comp.paso()).toBe('login');
    expect(ultimoAviso().text).toContain(MSG_LIMITE_DIA);
  });

  for (const status of [401, 403]) {
    it(`un ${status} que no es CLAVE_INICIAL sigue siendo «Usuario o contraseña incorrectos»`, async () => {
      loginS.login.and.rejectWith(http(status, 'Credenciales invalidas'));
      await entrar();
      expect(loginS.solicitarOtp).not.toHaveBeenCalled();
      expect(ultimoAviso().text).toBe('Usuario o contraseña incorrectos.');
      expect(comp.paso()).toBe('login');
    });
  }

  it('con una clave suya entra como siempre (operario → desprendibles)', async () => {
    loginS.login.and.resolveTo({ token: 't', user: { rol: { nombre: 'OPERARIO' } } });
    await entrar(DOC, 'Mi.Clave-2026');
    expect(localStorage.getItem('key')).toBe('t');
    expect(navigate).toHaveBeenCalledWith(['/dashboard/desprendibles-de-pago']);
  });

  describe('código', () => {
    beforeEach(async () => {
      loginS.login.and.rejectWith(claveInicial());
      await entrar();
      fire.calls.reset();
    });

    const verificar = async (codigo = '123456') => {
      comp.codigoForm.setValue({ codigo });
      await comp.verificarCodigo();
    };

    it('acierto (acepta «123 456» como lo muestra el correo): pasa a la clave', async () => {
      loginS.verificarOtp.and.resolveTo({ reset_token: 'tok' });
      await verificar('123 456');
      expect(loginS.verificarOtp).toHaveBeenCalledOnceWith(DOC, '123456');
      expect(comp.paso()).toBe('clave');
    });

    it(`401 número ${MAX_INTENTOS_CODIGO}: código anulado; reenviar da intentos nuevos`, async () => {
      loginS.verificarOtp.and.rejectWith(http(401, 'Credenciales invalidas'));
      for (let i = 1; i < MAX_INTENTOS_CODIGO; i++) {
        await verificar();
        expect(ultimoAviso().title).withContext(`errado ${i}`).toBe('Código incorrecto');
      }
      await verificar();
      expect(ultimoAviso().title).toBe('Código anulado');

      await comp.reenviarCodigo();
      expect(loginS.solicitarOtp).toHaveBeenCalledTimes(2);
      await verificar();
      expect(ultimoAviso().title).toBe('Código incorrecto');
    });

    it('429: muestra el texto del backend', async () => {
      loginS.verificarOtp.and.rejectWith(http(429, MSG_LIMITE_DIA));
      await verificar();
      expect(ultimoAviso().text).toBe(MSG_LIMITE_DIA);
      expect(comp.paso()).toBe('codigo');
    });

    it('volver al inicio de sesión deja todo como estaba', () => {
      comp.volverAlLogin();
      expect(comp.paso()).toBe('login');
      expect(comp.correoEnmascarado()).toBe('');
    });
  });

  describe('clave nueva', () => {
    beforeEach(async () => {
      loginS.login.and.rejectWith(claveInicial());
      await entrar();
      loginS.verificarOtp.and.resolveTo({ reset_token: 'tok' });
      comp.codigoForm.setValue({ codigo: '123456' });
      await comp.verificarCodigo();
      fire.calls.reset();
      loginS.login.calls.reset();
    });

    it('no deja poner el documento como clave nueva (tampoco con puntos)', async () => {
      comp.claveForm.setValue({ clave: '1.005.851.505', confirmar: '1.005.851.505' });
      await comp.guardarClave();
      expect(loginS.resetContrasena).not.toHaveBeenCalled();
      comp.claveForm.setValue({ clave: DOC, confirmar: DOC });
      await comp.guardarClave();
      expect(loginS.resetContrasena).not.toHaveBeenCalled();
      expect(ultimoAviso().title).toBe('Elija otra clave');
      expect(comp.paso()).toBe('clave');
    });

    it('claves distintas: el formulario no es válido y no se envía', async () => {
      comp.claveForm.setValue({ clave: 'Una.Clave-1', confirmar: 'Otra.Clave-2' });
      await comp.guardarClave();
      expect(loginS.resetContrasena).not.toHaveBeenCalled();
    });

    it('al guardarla entra con ella (documento + clave nueva)', async () => {
      loginS.resetContrasena.and.resolveTo();
      loginS.login.and.resolveTo({ token: 't2', user: { rol: { nombre: 'ASPIRANTE' } } });
      comp.claveForm.setValue({ clave: 'Mi.Clave-2026', confirmar: 'Mi.Clave-2026' });

      await comp.guardarClave();

      expect(loginS.resetContrasena).toHaveBeenCalledOnceWith('tok', 'Mi.Clave-2026');
      expect(loginS.login).toHaveBeenCalledOnceWith(DOC, 'Mi.Clave-2026');
      expect(localStorage.getItem('key')).toBe('t2');
      expect(navigate).toHaveBeenCalledWith(['/dashboard/desprendibles-de-pago']);
      expect(comp.paso()).toBe('login');
      expect(comp.enviando()).toBeFalse();
    });

    it('si el reset falla, dice el porqué y sigue en la clave', async () => {
      loginS.resetContrasena.and.rejectWith(http(401, 'El enlace de restablecimiento expiró o ya fue utilizado. Solicita un nuevo código.'));
      comp.claveForm.setValue({ clave: 'Mi.Clave-2026', confirmar: 'Mi.Clave-2026' });
      await comp.guardarClave();
      expect(ultimoAviso().text).toContain('expiró');
      expect(comp.paso()).toBe('clave');
      expect(loginS.login).not.toHaveBeenCalled();
    });
  });
});
