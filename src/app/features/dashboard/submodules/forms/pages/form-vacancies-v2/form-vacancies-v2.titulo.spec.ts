/**
 * «Título obtenido» sale del grado (pedido de Selección, 2026-11-28; corregido esa tarde): es el último
 * título YA obtenido. De primero a quinto, TRANSICIÓN; de sexto a undécimo, PRIMARIA; con «Otros», una lista
 * de títulos de Colombia que empieza por Bachiller, sin texto libre; con «Sin estudio», no se pregunta.
 * Sin nota de ayuda. Sin TestBed, como los demás specs del formulario.
 */
import { FormArray, FormControl, FormGroup } from '@angular/forms';

import { FormVacanciesV2 } from './form-vacancies-v2';
import {
  CampoDef, PASOS, TITULOS_COLOMBIA, gradoPideTitulo, tituloDeLista, tituloFijoDelGrado,
} from './form-vacancies-v2.esquema';

describe('Formulario v2: título obtenido según el grado (11-28)', () => {
  const campoTitulo = (): CampoDef => PASOS.flatMap(p => p.campos).find(c => c.name === 'tituloObtenido')!;

  function crear(valores: Record<string, unknown> = {}) {
    const c: any = Object.create(FormVacanciesV2.prototype);
    const controles: Record<string, any> = {};
    for (const p of PASOS) for (const f of p.campos) controles[f.name] = new FormControl(f.tipo === 'multi' ? [] : '');
    controles['hijos'] = new FormArray([]);
    c.form = new FormGroup(controles);
    c.form.patchValue(valores);
    c.pasos = PASOS;
    c.erroresCampo = {};
    c.portal = true;
    c.general = false;
    return c;
  }

  it('el grado impone el último título obtenido: 1-5 Transición, 6-11 Primaria; Otros y Sin estudio, no', () => {
    for (const g of ['1', '2', '3', '4', '5']) expect(tituloFijoDelGrado(g)?.codigo).withContext(g).toBe('TRANSICIÓN');
    for (const g of ['6', '7', '8', '9', '10', '11']) expect(tituloFijoDelGrado(g)?.codigo).withContext(g).toBe('PRIMARIA');
    for (const g of ['OTROS', 'SIN ESTUDIOS', '', null, '12', '0']) expect(tituloFijoDelGrado(g)).withContext(String(g)).toBeNull();
    expect(gradoPideTitulo('OTROS')).toBeTrue();
    expect(gradoPideTitulo('7')).toBeTrue();
    expect(gradoPideTitulo('SIN ESTUDIOS')).toBeFalse();
    expect(gradoPideTitulo('')).toBeFalse();
  });

  it('el campo ya no es texto libre: es una lista obligatoria que cuelga de «ya no estudia»', () => {
    const c = campoTitulo();
    expect(c.tipo).toBe('select');
    expect(c.cat).toBe('@TITULOS');
    expect(c.req).toBeTrue();
    expect(c.siCampo).toBe('estudiaActualmente');
    expect(c.siValor).toEqual(['NO']);
  });

  it('la lista de Otros empieza por Bachiller y trae los títulos de Colombia, sin repetidos', () => {
    const codigos = TITULOS_COLOMBIA.map(t => t.codigo);
    expect(new Set(codigos).size).toBe(codigos.length);
    expect(codigos[0]).toBe('BACHILLER');
    for (const t of ['BACHILLER', 'BACHILLER TÉCNICO', 'TÉCNICO LABORAL', 'TÉCNICO PROFESIONAL',
      'TECNÓLOGO', 'PROFESIONAL UNIVERSITARIO', 'ESPECIALISTA', 'MAGÍSTER', 'DOCTOR']) {
      expect(codigos).withContext(t).toContain(t);
    }
  });

  it('lo guardado se lleva a una opción de la lista (sin tildes también); el texto libre no', () => {
    expect(tituloDeLista('TECNOLOGO')).toBe('TECNÓLOGO');
    expect(tituloDeLista('bachiller tecnico')).toBe('BACHILLER TÉCNICO');
    expect(tituloDeLista('TÉCNICO EN SISTEMAS')).toBe('');
    expect(tituloDeLista('BACHILLER')).toBe('BACHILLER');
    expect(tituloDeLista('BACHILLER ACADEMICO')).withContext('opción de la primera versión').toBe('BACHILLER');
    expect(tituloDeLista('PRIMARIA')).toBe('');
    expect(tituloDeLista('')).toBe('');
  });

  it('grado de colegio: el título queda fijo (Transición / Primaria), bloqueado y sin nota de ayuda', () => {
    const c = crear({ escolaridad: '4', estudiaActualmente: 'NO', tituloObtenido: 'BACHILLER ACADEMICO' });
    const t = campoTitulo();
    expect(c.visible(t)).toBeTrue();
    c.fijarTituloPorGrado();
    expect(c.form.get('tituloObtenido').value).toBe('TRANSICIÓN');
    expect(c.bloqueado(t)).toBeTrue();
    expect(c.opciones(t).map((o: any) => o.codigo)).toEqual(['TRANSICIÓN']);
    expect(c.ayudaDe(t)).toBe('');

    c.form.get('escolaridad').setValue('11');
    c.fijarTituloPorGrado();
    expect(c.form.get('tituloObtenido').value).toBe('PRIMARIA');
    expect(c.textoDe(t)).toBe('Primaria');
  });

  it('Otros: se elige de la lista (con Bachiller), no está bloqueado y lo que no sea una opción se vacía', () => {
    const c = crear({ escolaridad: '11', estudiaActualmente: 'NO' });
    const t = campoTitulo();
    c.fijarTituloPorGrado();
    expect(c.form.get('tituloObtenido').value).toBe('PRIMARIA');

    c.form.get('escolaridad').setValue('OTROS');
    c.fijarTituloPorGrado();
    expect(c.form.get('tituloObtenido').value).toBe('');   // la Primaria del grado anterior no es una opción
    expect(c.bloqueado(t)).toBeFalse();
    expect(c.opciones(t)).toBe(TITULOS_COLOMBIA);
    expect(c.ayudaDe(t)).toBe('');

    c.form.get('tituloObtenido').setValue('BACHILLER');
    c.fijarTituloPorGrado();
    expect(c.form.get('tituloObtenido').value).toBe('BACHILLER');

    c.form.get('tituloObtenido').setValue('TECNOLOGO');   // así lo guarda la Entrevista
    c.fijarTituloPorGrado();
    expect(c.form.get('tituloObtenido').value).toBe('TECNÓLOGO');
  });

  it('Sin estudio, o si estudia hoy: no se pregunta el título', () => {
    const t = campoTitulo();
    expect(crear({ escolaridad: 'SIN ESTUDIOS', estudiaActualmente: 'NO' }).visible(t)).toBeFalse();
    expect(crear({ escolaridad: '3', estudiaActualmente: 'SI' }).visible(t)).toBeFalse();
    const c = crear({ escolaridad: '3', estudiaActualmente: 'SI' });
    c.fijarTituloPorGrado();
    expect(c.form.get('tituloObtenido').value).toBe('');
  });

  it('el envío manda el título del grado aunque el control traiga otra cosa', () => {
    const p = crear({ escolaridad: '5', estudiaActualmente: 'NO', tituloObtenido: 'BACHILLER ACADÉMICO' }).payloadUpsert();
    expect(p.formaciones[0].titulo_obtenido).toBe('TRANSICIÓN');
    const q = crear({ escolaridad: '10', estudiaActualmente: 'NO' }).payloadUpsert();
    expect(q.formaciones[0].titulo_obtenido).toBe('PRIMARIA');
    const r = crear({ escolaridad: 'OTROS', estudiaActualmente: 'NO', tituloObtenido: 'TECNÓLOGO', nivelEducacionSuperior: 'TECNÓLOGO' }).payloadUpsert();
    expect(r.formaciones[0].titulo_obtenido).toBe('TECNÓLOGO');
    expect(r.formaciones[0].estudios_extra).toBe('TECNÓLOGO');
    const s = crear({ escolaridad: '7', estudiaActualmente: 'SI', queEstudiaActualmente: 'Octavo grado' }).payloadUpsert();
    expect(s.formaciones[0].titulo_obtenido).toBe('OCTAVO GRADO');
  });
});
