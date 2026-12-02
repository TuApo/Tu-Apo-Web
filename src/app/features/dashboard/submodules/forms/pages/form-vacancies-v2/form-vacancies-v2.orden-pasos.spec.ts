/**
 * Orden de los pasos con el esquema REAL (17-nov-2026): Emergencia y Padres van justo después de
 * Tallas, y la cuenta se crea antes de Tallas, al llegar a Evaluación (paso 14). Y lo que
 * dependía del número de paso: el `formulario_paso` de la ficha («Entrar con un código») no
 * debe retomar en el paso equivocado. Y desde el 18-nov-2026, nada de borrador en el equipo.
 *
 * Sin TestBed, como los otros specs del componente: `Object.create(prototype)` y a mano solo lo
 * que usan `irA` y `pasoParaRetomar`.
 */
import { FormArray, FormControl, FormGroup } from '@angular/forms';

import { FormVacanciesV2 } from './form-vacancies-v2';
import { CAMPOS_HIJO, PASOS } from './form-vacancies-v2.esquema';

describe('FormVacanciesV2: orden de pasos (Emergencia y Padres tras Tallas, cuenta en Evaluación, 17-11)', () => {
  let c: any;
  let altas: number;
  const idx = (clave: string) => PASOS.findIndex(p => p.clave === clave);

  /** Deja vacíos los obligatorios de un paso (los demás pasos quedan respondidos). */
  function vaciar(clave: string): void {
    for (const campo of PASOS[idx(clave)].campos) c.form.get(campo.name).setValue('');
  }

  beforeEach(() => {
    altas = 0;
    c = Object.create(FormVacanciesV2.prototype);
    for (const m of ['guardarEnServidor', 'centrarPaso', 'pararSondeoCorreo', 'alEntrarPasoCorreo', 'alEntrarPasoArchivos']) {
      c[m] = () => {};
    }
    // 20-nov-2026: la cuenta ya no se crea en el hito sino al «Enviar». Lo que sale en el hito son
    // los robots de antecedentes (y la felicitación): `altas` cuenta esas salidas, y crear la
    // cuenta al navegar es un error.
    // 25-nov-2026: fuera del portal el hito TERMINA el formulario (`terminarPrimeraParte`); `altas`
    // cuenta esos finales.
    c.terminarPrimeraParte = () => { altas++; c.terminado = true; };
    c.terminado = false;
    c.pedirAntecedentes = () => {};
    c.felicitarPrimeraFase = () => {};
    c.asegurarCuentaAcceso = () => { throw new Error('la cuenta la crea terminarPrimeraParte, no irA'); };
    c.cdr = { markForCheck: () => {} };
    c.portal = false;
    c.compNoDisponible = false;
    // Correo ya confirmado: así `irA` salta «Confirme su correo» como en una sesión real.
    Object.defineProperty(c, 'correoConfirmado', { get: () => true });
    c.trasCorreo = null;
    c.pasos = PASOS;
    c.pasoActual = 0;
    c.maxPasoVisto = 0;
    c.problemas = [];
    c.listoParaContratacion = false;
    c.camposHijo = CAMPOS_HIJO;
    // Todas las preguntas del esquema respondidas: cada test vacía lo que necesita.
    const controles: Record<string, any> = { hijos: new FormArray<FormGroup>([]) };
    for (const paso of PASOS) for (const campo of paso.campos) controles[campo.name] = new FormControl('X');
    c.form = new FormGroup(controles);
  });

  it('el recorrido es el pedido y «Paso X de 28» sale del índice', () => {
    expect(PASOS.map(p => p.titulo)).toEqual([
      'Autorización de datos', '¿Ya se registró antes?', 'Su número de documento', 'Su foto',
      'Sus datos personales', 'Confirme su correo', 'Foto de su documento',
      'Dónde nació y dónde sacó el documento', 'Dónde vive y cómo lo ubicamos', 'Estado civil',
      'Hijos', 'Estudios', 'Experiencia laboral', 'Evaluación ocupacional', 'Tallas de dotación',
      'A quién llamamos en una emergencia', 'Datos de sus padres', 'Referencias personales',
      'Referencias familiares', 'Su hogar',
      // 20-nov-2026: secciones de la segunda parte (después de «Su hogar»).
      'Datos de su pareja', 'Datos de sus hijos', 'Dónde vivía antes', 'Detalle de sus estudios',
      'Detalle de su experiencia', 'Otros datos suyos',
      'Su hoja de vida', 'Revise y envíe',
    ]);
    expect(idx('emergencia')).toBe(idx('tallas') + 1);
    expect(idx('padres')).toBe(idx('tallas') + 2);
  });

  it('fuera del portal el recorrido acaba en la Evaluación: «Siguiente» ahí termina el formulario', () => {
    const vistos: string[] = [c.pasos[c.pasoActual].clave];
    while (!c.terminado) {
      c.irA(c.destino(c.pasoActual, 1));
      if (!c.terminado) vistos.push(c.pasos[c.pasoActual].clave);
    }
    expect(altas).toBe(1);
    expect(vistos).toEqual(PASOS.slice(0, idx('tallas')).map(p => p.clave).filter(k => k !== 'correo'));
    expect(c.pasoActual).toBe(idx('evaluacion'));
  });

  it('el recorrido completo (el de «Mis datos») va adelante y atrás saltando las secciones que no aplican', () => {
    // Sin el corte de la primera parte; el resto, como el formulario público (correo confirmado).
    Object.defineProperty(c, 'soloPrimeraParte', { get: () => false });
    // Se avanza como el botón «Siguiente» (`destino`), sin validar: cada test vacía lo que necesita.
    const vistos: string[] = [c.pasos[c.pasoActual].clave];
    while (c.pasoActual < PASOS.length - 1) {
      c.irA(c.destino(c.pasoActual, 1));
      vistos.push(c.pasos[c.pasoActual].clave);
      expect(altas).withContext(`llegando a ${vistos[vistos.length - 1]}`).toBe(0);
    }
    expect(idx('evaluacion')).toBe(idx('tallas') - 1);   // antes del paso 15 (Tallas)
    // «Confirme su correo» se salta con el correo confirmado (04-nov). 20-nov-2026: las secciones de
    // la segunda parte que no aplican también se saltan. Con estas respuestas (todo «X»): sin pareja,
    // sin hijos y sin estudios que detallar; sí vivía en otro lado (no es «toda la vida»).
    const saltados = ['correo', 'pareja_detalle', 'hijos_detalle', 'estudios_detalle'];
    expect(vistos).toEqual(PASOS.map(p => p.clave).filter(k => !saltados.includes(k)));
    expect(c.maxPasoVisto).toBe(PASOS.length - 1);

    const atras: string[] = [];
    while (c.pasoActual > 0) { c.atras(); atras.push(c.pasos[c.pasoActual].clave); }
    expect(atras.slice(0, 7)).toEqual(['documentos', 'otros_datos', 'experiencia_detalle', 'residencia_anterior', 'hogar', 'ref_familiares', 'ref_personales']);
    expect(atras).not.toContain('correo');
    expect(c.pasoActual).toBe(0);
  });

  // 20-nov-2026 (pedido del usuario): el aviso de entrevista y los robots salen DESPUÉS de la
  // Evaluación ocupacional: el hito volvió a Tallas.
  it('el aviso NO espera a Tallas, Emergencia ni Padres (van en el hito o después)', () => {
    vaciar('tallas');
    vaciar('emergencia');
    vaciar('padres');
    c.irA(idx('tallas'));
    expect(altas).toBe(1);
    expect(c.terminado).toBe(true);
  });

  it('la Evaluación va antes del hito: vacía, frena el aviso', () => {
    vaciar('evaluacion');
    c.irA(idx('tallas'));
    expect(altas).toBe(0);
    expect(c.listoParaContratacion).toBe(false);
  });

  it('llegar a Evaluación no dispara el aviso: el hito es Tallas, después de la evaluación', () => {
    c.irA(idx('evaluacion'));
    expect(altas).toBe(0);
    expect(c.listoParaContratacion).toBe(false);
  });

  it('Experiencia va antes del hito: vacía, frena el aviso', () => {
    vaciar('experiencia');
    c.irA(idx('tallas'));
    expect(altas).toBe(0);
  });

  describe('sin borrador en este equipo (18-11)', () => {
    const VIEJAS = ['formVacantesV2', 'formVacantesV2:1012345678', 'formVacantesV2:X9999001'];
    const AJENA = 'otraCosaDeLaApp';
    afterEach(() => { for (const k of [...VIEJAS, AJENA]) localStorage.removeItem(k); });

    it('ya no existe ni el aviso al abrir, ni «Retomar mi formulario», ni el guardado local', () => {
      const p: any = FormVacanciesV2.prototype;
      expect(p.recuperarBorrador).toBeUndefined();
      expect(p.retomar).toBeUndefined();
      expect(p.guardar).toBeUndefined();
    });

    it('recorrer los pasos no escribe nada en el navegador', () => {
      jasmine.clock().install();
      try {
        const set = spyOn(localStorage, 'setItem');
        c.irA(idx('tallas'));
        c.irA(idx('ref_personales'));
        jasmine.clock().tick(2000);
        expect(set).not.toHaveBeenCalled();
      } finally {
        jasmine.clock().uninstall();
      }
    });

    it('al abrir borra los borradores que dejaron las versiones anteriores, y nada más', () => {
      for (const k of VIEJAS) localStorage.setItem(k, '{"datos":{"pNombre":"ANA","numeroCedula":"1"}}');
      localStorage.setItem(AJENA, 'se queda');
      c.borrarBorradoresDelEquipo();
      for (const k of VIEJAS) expect(localStorage.getItem(k)).withContext(k).toBeNull();
      expect(localStorage.getItem(AJENA)).toBe('se queda');
    });
  });

  describe('«Retomar con código» (formulario_paso de la ficha)', () => {
    it('no retoma más allá de un paso con obligatorios vacíos', () => {
      vaciar('evaluacion');
      // formulario_paso = 16 con el orden anterior = había visto hasta Evaluación (sin terminarla).
      expect(c.pasoParaRetomar(15)).toBe(idx('evaluacion'));
    });

    it('con todo lo anterior respondido, retoma en el paso guardado', () => {
      expect(c.pasoParaRetomar(idx('ref_personales'))).toBe(idx('ref_personales'));
      expect(c.pasoParaRetomar(99)).toBe(PASOS.length - 1);
    });
  });
});
