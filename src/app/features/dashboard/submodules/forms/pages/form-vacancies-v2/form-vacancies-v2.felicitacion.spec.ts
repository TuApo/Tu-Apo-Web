/**
 * Felicitación de la primera fase (20-nov-2026, pedido del usuario): al llegar al aviso de
 * entrevista se felicita y se invita a terminar el formulario —sin esos datos no se puede contratar,
 * sin prometer la contratación— y NO se muestran usuario ni contraseña: eso queda para el final.
 * Sin TestBed, como los demás specs del formulario.
 */
import { FormArray, FormControl, FormGroup } from '@angular/forms';
import Swal from 'sweetalert2';

import { FormVacanciesV2 } from './form-vacancies-v2';
import { MENSAJE_LISTO_ENTREVISTA } from './form-vacancies-v2.esquema';

describe('FormVacanciesV2: felicitación de la primera fase (20-11)', () => {
  let modales: any[];

  beforeEach(() => {
    modales = [];
    spyOn(Swal, 'fire').and.callFake(((o: any) => { modales.push(o); return Promise.resolve({ isConfirmed: true }); }) as any);
  });

  function crear(extra: Record<string, unknown> = {}) {
    const c: any = Object.create(FormVacanciesV2.prototype);
    Object.assign(c, { felicitado: false, portal: false }, extra);
    return c;
  }

  it('felicita y motiva a terminar, sin mostrar la cuenta ni prometer el contrato', () => {
    crear().felicitarPrimeraFase();
    expect(modales.length).toBe(1);
    const m = modales[0];
    expect(m.title).toBe(MENSAJE_LISTO_ENTREVISTA);
    expect(m.html).toContain('ya puede llamarlo a entrevista');
    expect(m.html).toContain('sin ellos no podremos contratarlo');
    expect(m.html).toContain('no garantiza');
    for (const prohibido of ['Usuario', 'Contraseña', 'tesoro.tuapo.co', 'cuenta']) {
      expect(m.html).withContext(prohibido).not.toContain(prohibido);
    }
  });

  it('sale una sola vez y nunca en «Mis datos»', () => {
    const c = crear();
    c.felicitarPrimeraFase();
    c.felicitarPrimeraFase();
    crear({ portal: true }).felicitarPrimeraFase();
    expect(modales.length).toBe(1);
  });

  // 25-nov-2026 (pedido del usuario): el formulario público TERMINA al quedar listo para la
  // entrevista. Ahí se guarda, salen los robots, se crea la cuenta (usuario = correo, contraseña =
  // documento) y se muestra la pantalla final; la segunda parte se llena en tesoro.tuapo.co.
  function enElHito() {
    const c = crear({
      pasos: [{ clave: 'a', titulo: 'A', campos: [] }, { clave: 'evaluacion', titulo: 'E', campos: [] },
        { clave: 'tallas', titulo: 'T', hito: 'cuenta', campos: [] }, { clave: 'emergencia', titulo: 'Em', campos: [] }],
      pasoActual: 1, maxPasoVisto: 1, trasCorreo: null, faseDos: false, enviando: false, enviado: false,
      primeraParteTerminada: false,
      listoParaContratacion: false, problemas: [], form: new FormGroup({ hijos: new FormArray([]) }),
      cdr: { markForCheck: () => {} },
    });
    for (const m of ['guardarEnServidor', 'alEntrarPasoArchivos', 'centrarPaso', 'pararSondeoCorreo',
      'subirImagenes', 'subirSoportesHijos']) c[m] = () => {};
    c.form.addControl('numeroCedula', new FormControl('1023456789'));
    c.form.addControl('tipoDoc', new FormControl('CC'));
    c.payloadUpsert = () => ({});
    c.guardados = [];
    c.upsertEnCola = (armar: () => any) => { c.guardados.push(armar()); return Promise.resolve({ ok: true }); };
    return c;
  }

  it('fuera del portal, llegar al aviso termina el formulario: guarda, robots, cuenta y pantalla final', async () => {
    const c = enElHito();
    const cuenta = spyOn(c, 'asegurarCuentaAcceso');
    const robots = spyOn(c, 'pedirAntecedentes');

    c.irA(2);
    await Promise.resolve(); await Promise.resolve();

    expect(c.pasoActual).toBe(1);                 // Tallas no se muestra
    expect(c.guardados.length).toBe(1);
    expect(c.guardados[0].formulario_completo).toBe(0);   // la ficha NO queda «completa»
    expect(c.guardados[0].formulario_paso).toBe(2);       // = la Evaluación (1-based)
    expect(robots).toHaveBeenCalledOnceWith('1023456789', 'CC');
    expect(cuenta).toHaveBeenCalledOnceWith(false);
    expect(c.enviado).toBeTrue();
    expect(c.primeraParteTerminada).toBeTrue();
    expect(modales.length).toBe(0);               // el aviso es la pantalla final, no un diálogo
  });

  it('si el guardado falla no termina: avisa y deja a la persona donde estaba', async () => {
    const c = enElHito();
    c.upsertEnCola = () => Promise.reject({ status: 0 });
    const cuenta = spyOn(c, 'asegurarCuentaAcceso');

    c.irA(2);
    await Promise.resolve(); await Promise.resolve();

    expect(cuenta).not.toHaveBeenCalled();
    expect(c.enviado).toBeFalse();
    expect(c.enviando).toBeFalse();
    expect(c.problemas[0]).toContain('No pudimos enviar el formulario');
  });

  it('un segundo toque mientras guarda no manda otro guardado', () => {
    const c = enElHito();
    c.upsertEnCola = (armar: () => any) => { c.guardados.push(armar()); return new Promise(() => {}); };
    c.irA(2);
    c.irA(2);
    expect(c.guardados.length).toBe(1);
  });

  it('la cuenta se crea al ENVIAR, en silencio (la muestra la pantalla final)', async () => {
    const c = crear({ pasos: [], problemas: [], enviando: false, enviado: false, cdr: { markForCheck: () => {} } });
    c.payloadUpsert = () => ({});
    c.upsertEnCola = (armar: () => any) => { armar(); return Promise.resolve({ ok: true }); };
    c.subirImagenes = () => {};
    c.subirSoportesHijos = () => {};
    const cuenta = spyOn(c, 'asegurarCuentaAcceso');

    c.enviar();
    await Promise.resolve(); await Promise.resolve();

    expect(cuenta).toHaveBeenCalledOnceWith(false);
    expect(c.enviado).toBeTrue();
  });
});
