/**
 * Segunda parte del formulario (20-nov-2026, pedido del usuario). Lo que el requerimiento de
 * Selección no pide para pasar a entrevista se pregunta DESPUÉS del aviso «¡Felicitaciones!», en
 * secciones propias al final —nada de volver a pasos ya llenados—, y solo las que aplican según lo
 * respondido: la pareja si vive en pareja, un bloque por cada hijo, la residencia anterior si no
 * vive ahí de toda la vida.
 * Sin TestBed, como los demás specs del formulario.
 */
import { FormArray, FormControl, FormGroup } from '@angular/forms';

import { FormVacanciesV2 } from './form-vacancies-v2';
import { CAMPOS_HIJO, PASOS } from './form-vacancies-v2.esquema';

describe('Formulario v2: secciones de la segunda parte (20-11)', () => {
  const idx = (clave: string) => PASOS.findIndex(p => p.clave === clave);
  const iHito = PASOS.findIndex(p => p.hito === 'cuenta');
  const SECCIONES = ['pareja_detalle', 'hijos_detalle', 'residencia_anterior', 'estudios_detalle', 'experiencia_detalle', 'otros_datos'];

  function crear(valores: Record<string, unknown> = {}, nHijos = 0) {
    const c: any = Object.create(FormVacanciesV2.prototype);
    const controles: Record<string, any> = {};
    for (const p of PASOS) for (const f of p.campos) controles[f.name] = new FormControl(f.tipo === 'multi' ? [] : '');
    controles['hijos'] = new FormArray(Array.from({ length: nHijos }, () => {
      const g = new FormGroup<Record<string, FormControl>>({});
      for (const h of CAMPOS_HIJO) g.addControl(h.name, new FormControl(''));
      return g;
    }));
    c.form = new FormGroup(controles);
    c.form.patchValue(valores);
    c.pasos = PASOS;
    c.pasoActual = 0;
    c.camposHijo = CAMPOS_HIJO;
    c.erroresCampo = {};
    c.portal = true;   // sin capturas en estas pruebas
    return c;
  }

  it('las secciones nuevas van después de «Su hogar» y antes de «Su hoja de vida»; los pasos 1-20 no se movieron', () => {
    expect(PASOS.slice(idx('hogar') + 1, idx('documentos')).map(p => p.clave)).toEqual(SECCIONES);
    expect(idx('hogar')).toBe(19);   // «Paso 20»: ms-hr evalúa foto 4, identidad 7 e hijos 11 por posición
    expect(idx('foto')).toBe(3);
    expect(idx('identidad')).toBe(6);
    expect(idx('hijos')).toBe(10);
  });

  it('todo lo de la segunda parte está después del aviso; ninguna pregunta de los pasos 1-13 espera fase', () => {
    for (const clave of SECCIONES) expect(idx(clave)).withContext(clave).toBeGreaterThan(iHito);
    PASOS.forEach(p => p.campos.forEach(c => expect(c.fase).withContext(c.name).toBeUndefined()));
  });

  it('las preguntas que se movieron son las de antes, con el mismo nombre (el envío no cambia)', () => {
    const en = (clave: string) => PASOS[idx(clave)].campos.map(c => c.name);
    expect(en('residencia_anterior')).toEqual(['departamentoAnterior', 'municipioAnterior', 'barrioAnterior', 'direccionAnterior', 'razonCambioResidencia']);
    expect(en('otros_datos')).toEqual(['lateralidad', 'planDatos', 'zonasConocidas', 'preferenciaResidencia']);
    expect(en('pareja_detalle')).toContain('barrioConyuge');
    expect(en('experiencia_detalle')).toContain('areaExperiencia');
    expect(en('estudios_detalle')).toContain('queEstudiaActualmente');
  });

  it('«Hijos» pide la fecha de nacimiento; «Datos de sus hijos», el resto', () => {
    const c = crear({ numHijosDependientes: '2' }, 2);
    const hijos = PASOS[idx('hijos')];
    const detalle = PASOS[idx('hijos_detalle')];
    expect(CAMPOS_HIJO.filter(h => c.mostrarHijo(h, 0, hijos)).map(h => h.name)).toEqual(['fechaNacimientoHijo']);
    const enDetalle = CAMPOS_HIJO.filter(h => c.mostrarHijo(h, 1, detalle)).map(h => h.name);
    expect(enDetalle).toContain('nombresHijo');
    expect(enDetalle).toContain('docIdentidadHijo');
    expect(enDetalle).not.toContain('fechaNacimientoHijo');
  });

  it('cada sección aparece solo si aplica, según lo respondido', () => {
    const solo = crear({ estadoCivil: 'SO', tiempoResidenciaZona: 'TODA LA VIDA', estudiaActualmente: 'NO' });
    expect(solo.pasoAplica(idx('pareja_detalle'))).toBeFalse();
    expect(solo.pasoAplica(idx('hijos_detalle'))).toBeFalse();
    expect(solo.pasoAplica(idx('residencia_anterior'))).toBeFalse();
    expect(solo.pasoAplica(idx('estudios_detalle'))).toBeTrue();
    expect(solo.pasoAplica(idx('otros_datos'))).toBeTrue();

    const familia = crear({ estadoCivil: 'CA', tiempoResidenciaZona: 'MAS DE 5 AÑOS' }, 2);
    expect(familia.pasoAplica(idx('pareja_detalle'))).toBeTrue();
    expect(familia.pasoAplica(idx('hijos_detalle'))).toBeTrue();
    expect(familia.pasoAplica(idx('residencia_anterior'))).toBeTrue();
  });

  it('«Siguiente» avanza sin volver atrás y salta lo que no aplica', () => {
    const solo = crear({ estadoCivil: 'SO', tiempoResidenciaZona: 'TODA LA VIDA', estudiaActualmente: 'NO' });
    expect(solo.destino(idx('hogar'), 1)).toBe(idx('estudios_detalle'));
    expect(solo.destino(idx('estudios_detalle'), -1)).toBe(idx('hogar'));

    const familia = crear({ estadoCivil: 'CA', tiempoResidenciaZona: 'MAS DE 5 AÑOS', estudiaActualmente: 'NO' }, 2);
    expect(familia.destino(idx('hogar'), 1)).toBe(idx('pareja_detalle'));
    expect(familia.destino(idx('pareja_detalle'), 1)).toBe(idx('hijos_detalle'));
    expect(familia.destino(idx('hijos_detalle'), 1)).toBe(idx('residencia_anterior'));

    // Todo hacia adelante: de Experiencia se pasa a Evaluación, y de ahí a Tallas (el aviso).
    expect(familia.destino(idx('experiencia'), 1)).toBe(idx('evaluacion'));
    expect(familia.destino(idx('evaluacion'), 1)).toBe(iHito);
  });

  it('la residencia anterior no se pide antes del aviso, aunque no viva ahí de toda la vida', () => {
    const c = crear({ tiempoResidenciaZona: 'MAS DE 5 AÑOS' });
    expect(c.revisar(idx('residencia')).join(' ')).not.toContain('vivía antes');
    expect(c.revisar(idx('residencia_anterior')).join(' ')).toContain('vivía antes');
  });
});
