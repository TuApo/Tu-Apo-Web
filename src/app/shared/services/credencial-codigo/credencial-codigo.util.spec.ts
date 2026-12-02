import {
  MAX_INTENTOS_CODIGO, PasosCodigo, ResultadoCredencial, RespuestaCodigo, SolicitudCodigo,
  anexarConCodigo, leerAgregarCredenciales, leerSolicitudCodigo, normalizarCodigo,
} from './credencial-codigo.util';

describe('credencial-codigo.util', () => {
  describe('leerAgregarCredenciales', () => {
    it('agregada → ok', () => {
      expect(leerAgregarCredenciales({ agregadas: [{ correo: 'a@b.co' }], rechazadas: [] })).toEqual({ ok: true });
    });

    it('sin código → causa CODIGO_REQUERIDO y conserva el motivo', () => {
      const r = leerAgregarCredenciales({
        agregadas: [], requiere_codigo: true,
        rechazadas: [{ correo: 'a@b.co', motivo: 'Para agregar este correo hay que confirmar...', causa: 'CODIGO_REQUERIDO' }],
      });
      expect(r.ok).toBeFalse();
      expect(r.causa).toBe('CODIGO_REQUERIDO');
      expect(r.rechazo).toContain('confirmar');
    });

    it('rechazo de siempre (sin causa) → solo el motivo', () => {
      const r = leerAgregarCredenciales({ agregadas: [], rechazadas: [{ motivo: 'El correo pertenece a otro usuario.' }] });
      expect(r).toEqual({ ok: false, rechazo: 'El correo pertenece a otro usuario.' });
    });

    it('requiere_codigo sin rechazadas → CODIGO_REQUERIDO', () => {
      expect(leerAgregarCredenciales({ agregadas: [], rechazadas: [], requiere_codigo: true }).causa).toBe('CODIGO_REQUERIDO');
    });

    it('respuesta encolada sin red → red', () => {
      expect(leerAgregarCredenciales({ success: true, offline: true }).red).toBeTrue();
    });
  });

  describe('leerSolicitudCodigo', () => {
    it('enviado: correo enmascarado y vencimiento', () => {
      const s = leerSolicitudCodigo({ enviado: true, motivo: '', correo: 'm***o@gmail.com', vence_en_minutos: 10, mensaje: 'Le enviamos...' });
      expect(s.enviado).toBeTrue();
      expect(s.correo).toBe('m***o@gmail.com');
      expect(s.motivo).toBe('');
      expect(s.venceEnMinutos).toBe(10);
    });

    it('límite por cuenta (200) usa el mensaje del backend', () => {
      const s = leerSolicitudCodigo({ enviado: false, motivo: 'limite', correo: 'm***o@gmail.com', mensaje: 'Ya pedimos varios códigos.' });
      expect(s.enviado).toBeFalse();
      expect(s.motivo).toBe('limite');
      expect(s.mensaje).toBe('Ya pedimos varios códigos.');
    });

    it('429 por IP: cuerpo del error', () => {
      const s = leerSolicitudCodigo({ enviado: false, motivo: 'limite', mensaje: 'Espere.' }, 429);
      expect(s.motivo).toBe('limite');
      expect(s.correo).toBeUndefined();
    });

    it('400 correo mal formado', () => {
      expect(leerSolicitudCodigo({ enviado: false, motivo: 'correo', mensaje: 'Revise el correo.' }, 400).motivo).toBe('correo');
    });

    it('sin conexión (status 0) → red con mensaje propio', () => {
      const s = leerSolicitudCodigo(null, 0);
      expect(s.motivo).toBe('red');
      expect(s.mensaje).toContain('conexión');
    });

    it('404 (backend sin el endpoint) → no_disponible', () => {
      expect(leerSolicitudCodigo({ message: 'Recurso no encontrado' }, 404).motivo).toBe('no_disponible');
    });

    it('5xx → envio', () => {
      expect(leerSolicitudCodigo(null, 503).motivo).toBe('envio');
    });

    it('respuesta encolada sin red → red, nunca enviado', () => {
      const s = leerSolicitudCodigo({ success: true, offline: true }, 200);
      expect(s.enviado).toBeFalse();
      expect(s.motivo).toBe('red');
    });

    it('un 4xx que diga enviado:true no cuenta como enviado', () => {
      expect(leerSolicitudCodigo({ enviado: true }, 400).enviado).toBeFalse();
    });
  });

  describe('normalizarCodigo', () => {
    it('conserva el cero inicial como string', () => {
      expect(normalizarCodigo('012345')).toBe('012345');
    });
    it('acepta espacios y guiones', () => {
      expect(normalizarCodigo(' 123 456 ')).toBe('123456');
      expect(normalizarCodigo('123-456')).toBe('123456');
    });
    it('rechaza longitudes distintas de 6 y letras', () => {
      expect(normalizarCodigo('12345')).toBeNull();
      expect(normalizarCodigo('1234567')).toBeNull();
      expect(normalizarCodigo('12a456')).toBeNull();
      expect(normalizarCodigo('')).toBeNull();
      expect(normalizarCodigo(null)).toBeNull();
    });
  });

  describe('anexarConCodigo', () => {
    const ENVIADO: SolicitudCodigo = { enviado: true, correo: 'm***o@gmail.com', motivo: '', mensaje: '', venceEnMinutos: 10 };

    function pasos(o: {
      acepta?: boolean;
      solicitudes?: SolicitudCodigo[];
      respuestas?: RespuestaCodigo[];
      resultados?: ResultadoCredencial[];
    }) {
      const solicitudes = [...(o.solicitudes ?? [ENVIADO])];
      const respuestas = [...(o.respuestas ?? [])];
      const resultados = [...(o.resultados ?? [])];
      const errores: string[] = [];
      const codigos: string[] = [];
      let pedidos = 0;
      const p: PasosCodigo = {
        ofrecer: async () => o.acepta ?? true,
        pedirCodigo: async () => { pedidos++; return solicitudes.shift() ?? ENVIADO; },
        escribirCodigo: async (_s, error) => { errores.push(error); return respuestas.shift() ?? { accion: 'cancelar' }; },
        agregarConCodigo: async (codigo) => { codigos.push(codigo); return resultados.shift() ?? { ok: false }; },
      };
      return { p, errores, codigos, pedidos: () => pedidos };
    }

    it('«Ahora no» → no pide código y queda sin verificar', async () => {
      const t = pasos({ acepta: false });
      const r = await anexarConCodigo(t.p);
      expect(r.ok).toBeFalse();
      expect(r.sinVerificar).toBeTrue();
      expect(t.pedidos()).toBe(0);
    });

    it('camino feliz: un código, agregado, con el correo registrado', async () => {
      const t = pasos({ respuestas: [{ accion: 'confirmar', codigo: '012345' }], resultados: [{ ok: true }] });
      const r = await anexarConCodigo(t.p);
      expect(r.ok).toBeTrue();
      expect(r.correoRegistrado).toBe('m***o@gmail.com');
      expect(t.codigos).toEqual(['012345']);
    });

    it('código errado → vuelve a pedirlo con el error a la vista', async () => {
      const t = pasos({
        respuestas: [{ accion: 'confirmar', codigo: '111111' }, { accion: 'confirmar', codigo: '222222' }],
        resultados: [{ ok: false, causa: 'CODIGO_INVALIDO', rechazo: 'El código no es correcto o ya venció.' }, { ok: true }],
      });
      const r = await anexarConCodigo(t.p);
      expect(r.ok).toBeTrue();
      expect(t.errores[0]).toBe('');
      expect(t.errores[1]).toContain('no es correcto');
      expect(t.pedidos()).toBe(1);
    });

    it(`tras ${MAX_INTENTOS_CODIGO} fallos pide uno nuevo`, async () => {
      const malo: ResultadoCredencial = { ok: false, causa: 'CODIGO_INVALIDO' };
      const t = pasos({
        respuestas: [...Array(MAX_INTENTOS_CODIGO)].map(() => ({ accion: 'confirmar', codigo: '000000' } as RespuestaCodigo)),
        resultados: [...Array(MAX_INTENTOS_CODIGO)].map(() => malo),
      });
      await anexarConCodigo(t.p);
      expect(t.errores[MAX_INTENTOS_CODIGO]).toContain('Enviar otro código');
    });

    it('«Enviar otro código» vuelve a pedirlo y limpia el error', async () => {
      const t = pasos({
        solicitudes: [ENVIADO, ENVIADO],
        respuestas: [{ accion: 'confirmar', codigo: '111111' }, { accion: 'reenviar' }, { accion: 'confirmar', codigo: '333333' }],
        resultados: [{ ok: false, causa: 'CODIGO_INVALIDO' }, { ok: true }],
      });
      const r = await anexarConCodigo(t.p);
      expect(r.ok).toBeTrue();
      expect(t.pedidos()).toBe(2);
      expect(t.errores).toEqual(['', jasmine.stringContaining('no es correcto'), '']);
    });

    it('no_requerido → cae en la rama "principal"', async () => {
      const t = pasos({ solicitudes: [{ enviado: false, motivo: 'no_requerido', mensaje: 'Ese correo ya es el de su cuenta.', venceEnMinutos: 10 }] });
      const r = await anexarConCodigo(t.p);
      expect(r.ok).toBeFalse();
      expect(/principal/i.test(r.rechazo || '')).toBeTrue();
    });

    it('límite de envíos → sin verificar, con el aviso del backend y sin pedir dígitos', async () => {
      const t = pasos({ solicitudes: [{ enviado: false, correo: 'm***o@gmail.com', motivo: 'limite', mensaje: 'Espere unos minutos.', venceEnMinutos: 10 }] });
      const r = await anexarConCodigo(t.p);
      expect(r.sinVerificar).toBeTrue();
      expect(r.aviso).toBe('Espere unos minutos.');
      expect(r.correoRegistrado).toBe('m***o@gmail.com');
      expect(t.errores.length).toBe(0);
    });

    it('rechazo que no es del código se devuelve tal cual (p. ej. "pertenece a otro")', async () => {
      const t = pasos({
        respuestas: [{ accion: 'confirmar', codigo: '123456' }],
        resultados: [{ ok: false, rechazo: 'El correo pertenece a otro usuario.' }],
      });
      const r = await anexarConCodigo(t.p);
      expect(r.rechazo).toBe('El correo pertenece a otro usuario.');
      expect(r.sinVerificar).toBeUndefined();
    });

    it('caída de red al verificar → reintento sin gastar intentos', async () => {
      const t = pasos({
        respuestas: [{ accion: 'confirmar', codigo: '123456' }, { accion: 'confirmar', codigo: '123456' }],
        resultados: [{ ok: false, red: true }, { ok: true }],
      });
      const r = await anexarConCodigo(t.p);
      expect(r.ok).toBeTrue();
      expect(t.errores[1]).toContain('servidor');
    });

    it('cancelar en los dígitos → sin verificar, sin aviso', async () => {
      const t = pasos({ respuestas: [{ accion: 'cancelar' }] });
      const r = await anexarConCodigo(t.p);
      expect(r.sinVerificar).toBeTrue();
      expect(r.aviso).toBe('');
      expect(t.codigos.length).toBe(0);
    });
  });
});
