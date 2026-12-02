/**
 * «¿Ya se registró antes?» (23-nov-2026): con un correo de varias personas el aviso pide el documento
 * ahí mismo y manda el código; con el tope de códigos o un envío fallido explica por qué no llega.
 * Sin TestBed, como los demás specs del formulario.
 */
import { of } from 'rxjs';
import { FormVacanciesV2 } from './form-vacancies-v2';
import { EsperaReenvio } from './espera-reenvio';

describe('FormVacanciesV2: retomar con código (23-11)', () => {
  function crear(respuestas: any[], extra: Record<string, unknown> = {}) {
    const c: any = Object.create(FormVacanciesV2.prototype);
    const solicitar = jasmine.createSpy('solicitarCodigoAcceso')
      .and.returnValues(...respuestas.map(r => of(r)));
    Object.assign(c, {
      idDoc: '', idCorreo: '', idCodigo: '', idFase: 'pregunta', idAviso: '', idMotivo: '',
      idInvitacion: '', idCorreoDestino: '', idOcupado: false, idError: '', idDocBuscado: '',
      tokenAcceso: null, pasoActual: 0, pasos: [{ especial: 'identificacion', campos: [] }],
      REGLAS: { email: { prueba: () => true, mensaje: '' } },
      candidatoNewS: { solicitarCodigoAcceso: solicitar },
      cdr: { markForCheck: () => {} },
      espera: new EsperaReenvio(), ahoraEspera: Date.now(), relojEspera: null,
    }, extra);
    return { c, solicitar };
  }

  const AMBIGUO = { registrado: false, enviado: false, motivo: 'ambiguo', mensaje: 'varias personas' };
  const ENVIADO = { registrado: true, enviado: true, motivo: '', correo: 'a***@gmail.com', mensaje: 'Le enviamos un código.' };

  it('correo de varias personas sin documento: aviso que pide el documento', async () => {
    const { c } = crear([AMBIGUO]);
    c.idCorreo = 'familia@gmail.com';
    await c.continuar();
    expect(c.idFase).toBe('aviso');
    expect(c.idAviso).toContain('Escriba su número de documento');
  });

  it('escribe el documento en el aviso y «Siguiente» manda el código', async () => {
    const { c, solicitar } = crear([AMBIGUO, ENVIADO]);
    c.idCorreo = 'familia@gmail.com';
    await c.continuar();
    c.idDoc = '1234567';
    c.siguiente();
    await new Promise(r => setTimeout(r));
    expect(solicitar).toHaveBeenCalledTimes(2);
    expect(solicitar.calls.mostRecent().args).toEqual(['1234567', 'familia@gmail.com']);
    expect(c.idFase).toBe('codigo');
  });

  it('documento que no está en base: el aviso lo dice en vez de pedirlo otra vez', async () => {
    const { c } = crear([AMBIGUO]);
    c.idDoc = '999';
    c.idCorreo = 'familia@gmail.com';
    await c.continuar();
    expect(c.idAviso).toContain('No encontramos el número 999');
  });

  it('sin documento nuevo, «Siguiente» en el aviso sigue llenando', async () => {
    const { c, solicitar } = crear([AMBIGUO]);
    c.idCorreo = 'familia@gmail.com';
    await c.continuar();
    const seguir = spyOn(c, 'continuarSinCodigo');
    c.siguiente();
    expect(seguir).toHaveBeenCalled();
    expect(solicitar).toHaveBeenCalledTimes(1);
  });

  it('registrada con el tope de códigos: aviso, no la pantalla del código', async () => {
    const { c } = crear([{ registrado: true, enviado: false, motivo: 'limite', correo: 'a***@gmail.com', mensaje: 'x' }]);
    c.idDoc = '1234567';
    await c.continuar();
    expect(c.idFase).toBe('aviso');
    expect(c.idAviso).toContain('no podemos mandar otro');
  });
  describe('espera de 60 s entre códigos (24-11)', () => {
    afterEach(() => jasmine.clock().uninstall());

    it('tras enviar, «Siguiente» otra vez NO pide otro código: va a escribirlo', async () => {
      const { c, solicitar } = crear([ENVIADO, ENVIADO]);
      c.idCorreo = 'yo@gmail.com';
      await c.continuar();
      expect(c.idFase).toBe('codigo');
      expect(c.esperaAcceso).toBeGreaterThan(55);
      c.volverAPreguntar();
      await c.continuar();
      expect(solicitar).toHaveBeenCalledTimes(1);
      expect(c.idFase).toBe('codigo');
      c.pararRelojEspera();
    });

    it('otro correo sí sale enseguida', async () => {
      const { c, solicitar } = crear([ENVIADO, ENVIADO]);
      c.idCorreo = 'yo@gmail.com';
      await c.continuar();
      c.volverAPreguntar();
      c.idCorreo = 'otro@gmail.com';
      await c.continuar();
      expect(solicitar).toHaveBeenCalledTimes(2);
      c.pararRelojEspera();
    });

    it('«Enviarme otro código» no hace nada hasta que pasan los 60 s', async () => {
      jasmine.clock().install();
      jasmine.clock().mockDate(new Date(2026, 10, 24, 10, 0, 0));
      const { c, solicitar } = crear([ENVIADO, ENVIADO]);
      c.idCorreo = 'yo@gmail.com';
      await c.continuar();
      c.reenviarCodigoAcceso();
      expect(solicitar).toHaveBeenCalledTimes(1);
      jasmine.clock().tick(61_000);
      expect(c.esperaAcceso).toBe(0);
      c.reenviarCodigoAcceso();
      await Promise.resolve(); await Promise.resolve();
      expect(solicitar).toHaveBeenCalledTimes(2);
      c.pararRelojEspera();
    });

    it('con el tope del backend (sin código nuevo) no arranca la espera', async () => {
      const { c } = crear([{ registrado: true, enviado: false, motivo: 'limite', correo: 'a***@gmail.com' }]);
      c.idCorreo = 'yo@gmail.com';
      await c.continuar();
      expect(c.esperaAcceso).toBe(0);
    });
  });
});
