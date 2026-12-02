/**
 * Cuenta de acceso del formulario v2 cuando el register dice «ya existe» (2026-11-08).
 *
 * Sin TestBed a propósito: el componente tiene muchas dependencias que no tocan esto. Se crea
 * con `Object.create(prototype)` (no corre el constructor ni los `inject()`) y se le ponen a
 * mano solo los colaboradores que usan estos métodos: `http`, `cdr` y el formulario.
 */
import { FormControl, FormGroup } from '@angular/forms';
import { of, throwError } from 'rxjs';
import Swal from 'sweetalert2';

import { FormVacanciesV2 } from './form-vacancies-v2';
import { environment } from '../../../../../../../environments/environment';

describe('FormVacanciesV2: cuenta existente y código para agregar el correo', () => {
  const API = environment.apiUrl.replace(/\/$/, '');
  const REGISTER = `${API}/gestion_admin/auth/register/`;
  const AGREGAR = `${API}/gestion_admin/auth/agregar-credenciales/`;
  const CODIGO = `${API}/gestion_admin/auth/agregar-credenciales/codigo/`;
  const DOC = '1023456789';
  const DESCARTADO = { isConfirmed: false, isDenied: false, isDismissed: true };

  let c: any;
  let posts: Array<{ url: string; body: any }>;
  let modales: any[];

  /** POST falso por URL. `register` responde lo que diga `alRegistrar` (observable). */
  function crear(responder: (url: string, body: any) => any) {
    posts = [];
    c = Object.create(FormVacanciesV2.prototype);
    c.portal = false;
    c.cuenta = null;
    c.cuentaEnCurso = false;
    c.cuentaAvisada = false;
    c.antecedentesPedidos = true;     // no encolar antecedentes en la prueba
    c.cdr = { markForCheck: () => {} };
    c.form = new FormGroup({
      numeroCedula: new FormControl(DOC),
      correo: new FormControl('NUEVO@GMAIL.COM'),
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

  /** Swal falso: acepta el código y lo descarta todo lo demás. */
  function fingirSwal(o: { acepta?: boolean } = {}) {
    modales = [];
    spyOn(Swal, 'fire').and.callFake(((opts: any) => {
      modales.push(opts);
      if (opts?.confirmButtonText === 'Enviar código') return Promise.resolve((o.acepta ?? true) ? { isConfirmed: true } : DESCARTADO);
      if (opts?.title === 'Escriba el código') return Promise.resolve({ isConfirmed: true, value: '012345' });
      return Promise.resolve(DESCARTADO);
    }) as any);
  }

  /** Espera a que termine la resolución asíncrona (sondeo + código). */
  async function hastaResolver() {
    for (let i = 0; i < 50 && c.cuentaEnCurso; i++) await new Promise((r) => setTimeout(r, 0));
  }

  const yaExiste = () => throwError(() => ({ status: 400, error: { message: 'No se puede crear el usuario con esos datos' } }));
  const pideCodigo = { agregadas: [], requiere_codigo: true, rechazadas: [{ correo: 'nuevo@gmail.com', motivo: 'Para agregar...', causa: 'CODIGO_REQUERIDO' }] };

  it('en el hito: ofrece el código, lo manda, reintenta con él (string) y muestra el correo agregado', async () => {
    fingirSwal();
    crear((url, body) => {
      if (url === REGISTER) return yaExiste();
      if (url === CODIGO) return of({ enviado: true, correo: 'm***o@gmail.com', motivo: '', vence_en_minutos: 10 });
      return of(body.codigo ? { agregadas: [{ correo: 'nuevo@gmail.com', etiqueta: 'PERSONAL' }], rechazadas: [] } : pideCodigo);
    });

    c.asegurarCuentaAcceso(true);
    await hastaResolver();

    expect(posts.map((p) => p.url)).toEqual([REGISTER, AGREGAR, CODIGO, AGREGAR]);
    expect(posts[1].body.codigo).toBeUndefined();
    expect(posts[1].body.credenciales[0]).toEqual({ correo: 'nuevo@gmail.com', password: DOC, etiqueta: 'PERSONAL' });
    expect(posts[2].body).toEqual({ numero_de_documento: DOC, tipo_documento: 'CC', correo: 'nuevo@gmail.com' });
    expect(posts[3].body.codigo).toBe('012345');
    expect(c.cuenta).toEqual({ usuario: 'nuevo@gmail.com', clave: DOC, estado: 'existia', correoAgregado: true });

    expect(modales.find((m) => m.title === 'Escriba el código').html).toContain('m***o@gmail.com');
    const aviso = modales[modales.length - 1];
    expect(aviso.title).toBe('Usted ya tenía una cuenta');
    expect(aviso.html).toContain('Agregamos este correo');
    expect(aviso.html).toContain(`Contraseña (solo la primera vez):</span> <b>${DOC}`);
    expect(aviso.html).toContain('solo la primera vez: le pediremos crear una contraseña suya');
  });

  it('«Ahora no»: el usuario mostrado es el documento, NO el correo tecleado', async () => {
    fingirSwal({ acepta: false });
    crear((url) => (url === REGISTER ? yaExiste() : of(pideCodigo)));

    c.asegurarCuentaAcceso(true);
    await hastaResolver();

    expect(posts.map((p) => p.url)).toEqual([REGISTER, AGREGAR]);
    expect(c.cuenta.usuario).toBe(DOC);
    const aviso = modales[modales.length - 1];
    expect(aviso.html).toContain(`Usuario:</span> <b>${DOC}</b>`);
    expect(aviso.html).not.toContain('nuevo@gmail.com</b></div>');
    expect(aviso.html).not.toContain('Contraseña:');
    expect(aviso.html).toContain('No agregamos nuevo@gmail.com');
  });

  it('envío final (sin aviso): no salta ningún diálogo y el usuario es el documento', async () => {
    fingirSwal();
    crear((url) => (url === REGISTER ? yaExiste() : of(pideCodigo)));

    c.asegurarCuentaAcceso(false);
    await hastaResolver();

    expect(modales.length).toBe(0);
    expect(posts.map((p) => p.url)).toEqual([REGISTER, AGREGAR]);
    expect(c.cuenta).toEqual({ usuario: DOC, clave: DOC, estado: 'existia' });
  });

  it('"principal": el correo tecleado sí es su acceso → usuario = correo, sin pedir código', async () => {
    fingirSwal();
    crear((url) => (url === REGISTER ? yaExiste()
      : of({ agregadas: [], rechazadas: [{ motivo: 'Ese correo ya es su acceso principal.' }] })));

    c.asegurarCuentaAcceso(true);
    await hastaResolver();

    expect(posts.map((p) => p.url)).toEqual([REGISTER, AGREGAR]);
    expect(c.cuenta.usuario).toBe('NUEVO@GMAIL.COM'.toLowerCase());
    expect(modales[modales.length - 1].html).toContain('la contraseña que ya venía usando');
  });

  it('"no existe una cuenta" (correo de otra persona): aviso de advertencia, sin usuario', async () => {
    fingirSwal();
    crear((url) => (url === REGISTER ? yaExiste()
      : of({ agregadas: [], rechazadas: [{ motivo: 'No existe una cuenta con ese documento.' }] })));

    c.asegurarCuentaAcceso(true);
    await hastaResolver();

    expect(c.cuenta.estado).toBe('ajena');
    const aviso = modales[modales.length - 1];
    expect(aviso.icon).toBe('warning');
    expect(aviso.title).toBe('No pudimos crear su cuenta');
    expect(aviso.html).not.toContain('Usuario:');
  });

  it('un 400 de VALIDACIÓN (con `errors`) es fallo, no «ya tenía cuenta», y no sondea', async () => {
    fingirSwal();
    crear((url) => (url === REGISTER
      ? throwError(() => ({ status: 400, error: { ok: false, errors: { correo_electronico: 'must be a well-formed email address' } } }))
      : of(pideCodigo)));

    c.asegurarCuentaAcceso(true);
    await hastaResolver();

    expect(posts.map((p) => p.url)).toEqual([REGISTER]);
    expect(c.cuenta.estado).toBe('fallo');
    expect(modales.length).toBe(0);
  });

  it('cuenta nueva: sin cambios (usuario = correo, con su clave)', async () => {
    fingirSwal();
    crear(() => of({ token: 'x' }));

    c.asegurarCuentaAcceso(true);
    await hastaResolver();

    expect(posts.map((p) => p.url)).toEqual([REGISTER]);
    expect(c.cuenta).toEqual({ usuario: 'NUEVO@GMAIL.COM', clave: DOC, estado: 'nueva' });
    expect(modales[modales.length - 1].title).toBe('¡Su cuenta quedó creada!');
  });
});
