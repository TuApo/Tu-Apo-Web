/**
 * 25-nov-2026: nombres y apellidos de las referencias personales y familiares, de verdad.
 * Llegaban referencias con solo el nombre o solo el apellido: relleno que la regla 'nombre'
 * aceptaba («MAMÁ», «A», lo mismo en las dos casillas) y el autoguardado de una referencia a
 * medio escribir. Sin TestBed, como los demás specs del formulario.
 */
import { FormArray, FormControl, FormGroup } from '@angular/forms';

import { FormVacanciesV2 } from './form-vacancies-v2';
import {
  apellidosRepitenNombres, problemaNombreReferencia, referenciaAMedias, referenciaCompleta,
} from './nombres-referencia';

const COMPLETAS: Record<string, string> = {
  nombresReferenciaPersonal1: 'Carlos Andrés', apellidosReferenciaPersonal1: 'Rojas',
  nombresReferenciaPersonal2: 'Luz Dary', apellidosReferenciaPersonal2: 'Peña Gómez',
  nombresReferenciaFamiliar1: 'María José', apellidosReferenciaFamiliar1: 'De la Cruz',
  nombresReferenciaFamiliar2: 'Li', apellidosReferenciaFamiliar2: "D'Angelo",
};

describe('nombres-referencia (reglas puras)', () => {
  it('acepta nombres y apellidos reales, con tildes, partículas y apóstrofo', () => {
    for (const [k, v] of Object.entries(COMPLETAS)) {
      expect(problemaNombreReferencia(v, k.startsWith('nombres') ? 'nombres' : 'apellidos')).toBeNull();
    }
    expect(problemaNombreReferencia('Mamá Rosa', 'nombres')).toBeNull();
  });

  it('rechaza una sola letra, parentescos y rellenos', () => {
    expect(problemaNombreReferencia('A', 'apellidos')).toContain('no solo una letra');
    expect(problemaNombreReferencia('J. M.', 'nombres')).toContain('no solo una letra');
    expect(problemaNombreReferencia('MAMÁ', 'nombres')).toContain('no el parentesco');
    expect(problemaNombreReferencia('hermana', 'nombres')).toContain('no el parentesco');
    expect(problemaNombreReferencia('Señora', 'nombres')).toContain('no el parentesco');
    expect(problemaNombreReferencia('NN', 'apellidos')).toContain('apellidos de la persona');
    expect(problemaNombreReferencia('sin apellido', 'apellidos')).toContain('apellidos de la persona');
    expect(problemaNombreReferencia('xxxx', 'apellidos')).toContain('apellidos de la persona');
  });

  it('vacío no es problema de esta regla (lo marca `req`)', () => {
    expect(problemaNombreReferencia('', 'nombres')).toBeNull();
    expect(problemaNombreReferencia('  ', 'apellidos')).toBeNull();
  });

  it('detecta lo mismo en nombres y apellidos, sin importar tildes ni mayúsculas', () => {
    expect(apellidosRepitenNombres('Ramírez', 'RAMIREZ')).toBeTrue();
    expect(apellidosRepitenNombres('Ana', 'Ramírez')).toBeFalse();
    expect(apellidosRepitenNombres('', '')).toBeFalse();
  });

  it('a medias = algo escrito pero sin nombre, sin apellido o con relleno', () => {
    expect(referenciaCompleta(COMPLETAS, 0)).toBeTrue();
    expect(referenciaAMedias(COMPLETAS, 0)).toBeFalse();
    expect(referenciaAMedias({ nombresReferenciaPersonal1: 'Carlos' }, 0)).toBeTrue();
    expect(referenciaAMedias({ apellidosReferenciaFamiliar2: 'Rojas' }, 3)).toBeTrue();
    expect(referenciaAMedias({ nombresReferenciaFamiliar1: 'Tía', apellidosReferenciaFamiliar1: 'Rojas' }, 2)).toBeTrue();
    expect(referenciaAMedias({ nombresReferenciaPersonal2: 'Ana2', apellidosReferenciaPersonal2: 'Rojas' }, 1)).toBeTrue();
    expect(referenciaAMedias({}, 1)).toBeFalse();
  });
});

describe('FormVacanciesV2: nombres de las referencias (25-11)', () => {
  function crear(valores: Record<string, string>) {
    const c: any = Object.create(FormVacanciesV2.prototype);
    c.form = new FormGroup({
      ...Object.fromEntries(Object.entries(valores).map(([k, v]) => [k, new FormControl(v)])),
      hijos: new FormArray([]),
    });
    c.pasos = [{ clave: 'ref_familiares', titulo: 'Referencias familiares', campos: [
      { name: 'nombresReferenciaFamiliar1', label: 'Familiar 1 · nombres', tipo: 'texto', req: true },
      { name: 'apellidosReferenciaFamiliar1', label: 'Familiar 1 · apellidos', tipo: 'texto', req: true },
      { name: 'nombresReferenciaFamiliar2', label: 'Familiar 2 · nombres', tipo: 'texto', req: true },
      { name: 'apellidosReferenciaFamiliar2', label: 'Familiar 2 · apellidos', tipo: 'texto', req: true },
    ] }];
    c.erroresCampo = {};
    c.portal = true;
    return c;
  }

  it('sin apellidos no deja avanzar (obligatorio)', () => {
    const c = crear({ ...COMPLETAS, apellidosReferenciaFamiliar2: '' });
    const fallas: string[] = c.revisar(0);
    expect(fallas.length).toBe(1);
    expect(c.erroresCampo['apellidosReferenciaFamiliar2']).toBe('Falta responder esta pregunta.');
  });

  it('sin nombres tampoco', () => {
    const c = crear({ ...COMPLETAS, nombresReferenciaFamiliar1: '' });
    expect(c.revisar(0).length).toBe(1);
    expect(c.erroresCampo['nombresReferenciaFamiliar1']).toBe('Falta responder esta pregunta.');
  });

  it('el parentesco en lugar del nombre y el nombre repetido en apellidos no pasan', () => {
    const c = crear({ ...COMPLETAS,
      nombresReferenciaFamiliar1: 'Mamá', apellidosReferenciaFamiliar1: 'Rojas',
      nombresReferenciaFamiliar2: 'Sandra', apellidosReferenciaFamiliar2: 'sandra' });
    const fallas: string[] = c.revisar(0);
    expect(fallas.length).toBe(2);
    expect(c.erroresCampo['nombresReferenciaFamiliar1']).toContain('no el parentesco');
    expect(c.erroresCampo['apellidosReferenciaFamiliar2']).toContain('lo mismo que en los nombres');
    expect(c.erroresCampo['apellidosReferenciaFamiliar1']).toBeUndefined();
  });

  it('completas, sin falla', () => {
    expect(crear(COMPLETAS).revisar(0)).toEqual([]);
  });

  it('el autoguardado manda las referencias completas, con nombre y apellido separados', () => {
    const p = crear(COMPLETAS).payloadUpsert();
    expect(p.referencias_personales.length).toBe(2);
    expect(p.referencias_familiares.length).toBe(2);
    expect(p.referencias_familiares[0].primer_apellido).toBe('DE');
    expect(p.referencias_familiares[0].nombre).toBe('MARÍA JOSÉ DE LA CRUZ');
  });

  it('con una referencia a medio escribir, esa lista no se manda (la ficha conserva lo que tenía)', () => {
    const p = crear({ ...COMPLETAS, apellidosReferenciaFamiliar2: '' }).payloadUpsert();
    expect(p.referencias_familiares).toBeUndefined();
    expect(p.referencias_personales.length).toBe(2);
    const q = crear({ ...COMPLETAS, nombresReferenciaPersonal1: 'Vecino' }).payloadUpsert();
    expect(q.referencias_personales).toBeUndefined();
    expect(q.referencias_familiares.length).toBe(2);
  });
});
