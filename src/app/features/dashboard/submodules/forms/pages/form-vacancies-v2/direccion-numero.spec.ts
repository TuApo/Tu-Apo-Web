import { FormControl, FormGroup } from '@angular/forms';

import { FormVacanciesV2 } from './form-vacancies-v2';
import { errorNumerosDir, leerPlacaDir, normalizarNumeroDir, normalizarNumerosDir } from './direccion-numero';

describe('direccion-numero (letras y BIS en la dirección guiada)', () => {
  it('N1: número, letra, BIS, letra tras BIS y cuadrante, en forma canónica', () => {
    const casos: [string, string][] = [
      ['12', '12'], ['12a', '12A'], ['12 a', '12A'], ['12bis', '12 BIS'], ['12 Bis', '12 BIS'],
      ['12BISA', '12 BIS A'], ['12 bis a', '12 BIS A'], ['12 BIS A', '12 BIS A'], ['7abis', '7A BIS'],
      ['7A BIS', '7A BIS'], ['7 a bis b', '7A BIS B'], ['50 sur', '50 SUR'], ['50SUR', '50 SUR'],
      ['1 este', '1 ESTE'], ['1 Éste', '1 ESTE'], ['12 BIS SUR', '12 BIS SUR'], ['12A BIS C ESTE', '12A BIS C ESTE'],
      ['12 norte', '12 NORTE'], ['12N', '12N'], ['05', '5'], ['170', '170'], ['  ', ''],
    ];
    for (const [entra, sale] of casos) expect(normalizarNumeroDir(entra, 'via')).withContext(entra).toBe(sale);
  });

  it('N2: igual que N1 pero sin cuadrante', () => {
    expect(normalizarNumeroDir('5b', 'placa')).toBe('5B');
    expect(normalizarNumeroDir('12 c', 'placa')).toBe('12C');
    expect(normalizarNumeroDir('5 bis a', 'placa')).toBe('5 BIS A');
    expect(normalizarNumeroDir('2 SUR', 'placa')).toBeNull();
  });

  it('N3: número con una letra, y nada más', () => {
    expect(normalizarNumeroDir('30', 'final')).toBe('30');
    expect(normalizarNumeroDir('30a', 'final')).toBe('30A');
    expect(normalizarNumeroDir('120', 'final')).toBe('120');
    expect(normalizarNumeroDir('30 BIS', 'final')).toBeNull();
    expect(normalizarNumeroDir('30 SUR', 'final')).toBeNull();
  });

  it('rechaza basura: solo letras, símbolos, dos letras sin BIS, más de 3 cifras', () => {
    for (const malo of ['abc', 'A', 'BIS', 'SUR', '#', '12-', '12#', '12.5', '12/3', '12AB', '1234', 'A12', '12 BIS AB', '12 BISBIS', '12ñ', '-5']) {
      expect(normalizarNumeroDir(malo, 'via')).withContext(malo).toBeNull();
      expect(normalizarNumeroDir(malo, 'placa')).withContext(malo).toBeNull();
      expect(normalizarNumeroDir(malo, 'final')).withContext(malo).toBeNull();
    }
  });

  it('los tres juntos: null si alguno escrito no vale; vacíos cuentan como vacíos', () => {
    expect(normalizarNumerosDir({ num1: '12bis', num2: '5b', num3: '30' })).toEqual({ num1: '12 BIS', num2: '5B', num3: '30' });
    expect(normalizarNumerosDir({ num1: '12', num2: '', num3: '' })).toEqual({ num1: '12', num2: '', num3: '' });
    expect(normalizarNumerosDir({ num1: 'abc', num2: '5', num3: '30' })).toBeNull();
    expect(errorNumerosDir({ num1: '12', num2: '5', num3: '30' })).toBe('');
    expect(errorNumerosDir({ num1: '12', num2: '', num3: '' })).toBe('');
    expect(errorNumerosDir({ num1: '12', num2: '5$', num3: '' })).toContain('BIS');
  });

  it('lee el texto guardado: canónico y escrito antes', () => {
    expect(leerPlacaDir('12 BIS # 5-30')).toEqual({ num1: '12 BIS', num2: '5', num3: '30', comp: '' });
    expect(leerPlacaDir('12BIS # 5-30')).toEqual({ num1: '12 BIS', num2: '5', num3: '30', comp: '' });
    expect(leerPlacaDir('12A # 5B-30')).toEqual({ num1: '12A', num2: '5B', num3: '30', comp: '' });
    expect(leerPlacaDir('7A BIS # 12C-45 APTO 301')).toEqual({ num1: '7A BIS', num2: '12C', num3: '45', comp: 'APTO 301' });
    expect(leerPlacaDir('12 BIS A # 3-4')).toEqual({ num1: '12 BIS A', num2: '3', num3: '4', comp: '' });
    expect(leerPlacaDir('12BISA # 3-4')).toEqual({ num1: '12 BIS A', num2: '3', num3: '4', comp: '' });
    expect(leerPlacaDir('50 SUR # 2A-15')).toEqual({ num1: '50 SUR', num2: '2A', num3: '15', comp: '' });
    expect(leerPlacaDir('5 # 12-30 CASA 2')).toEqual({ num1: '5', num2: '12', num3: '30', comp: 'CASA 2' });
    expect(leerPlacaDir('5 # 12 - 30A TORRE B')).toEqual({ num1: '5', num2: '12', num3: '30A', comp: 'TORRE B' });
    expect(leerPlacaDir('20 # 1-30 ESTE')).toEqual({ num1: '20', num2: '1', num3: '30', comp: 'ESTE' });
    expect(leerPlacaDir('35 B # 25 C-53')).toEqual({ num1: '35B', num2: '25C', num3: '53', comp: '' });
  });

  it('lo que no tiene placa reconocible no se lee (queda como descripción)', () => {
    for (const t of ['5 SUR', 'ABC # 12-30', '5 # 12', '5 12 30', '5 # 12-3000', '']) {
      expect(leerPlacaDir(t)).withContext(t).toBeNull();
    }
  });
});

describe('FormVacanciesV2: dirección guiada con letras y BIS (24-11)', () => {
  function crear() {
    const c: any = Object.create(FormVacanciesV2.prototype);
    Object.assign(c, {
      partesDir: {}, erroresCampo: {}, cdr: { markForCheck: () => {} },
      form: new FormGroup({ direccionResidencia: new FormControl('') }),
      pasos: [{ clave: 'r', titulo: 'R', campos: [{ name: 'direccionResidencia', tipo: 'direccion', label: 'Dirección' }] }],
    });
    return c;
  }
  const valor = (c: any) => c.form.get('direccionResidencia').value;
  function escribir(c: any, p: Record<string, string>) {
    Object.assign(c.parteDir('direccionResidencia'), p);
    c.alCambiarDireccion('direccionResidencia');
  }

  it('compone en forma canónica los casos del pedido', () => {
    const casos: [Record<string, string>, string][] = [
      [{ via: 'CALLE', num1: '12bis', num2: '5', num3: '30' }, 'CALLE 12 BIS # 5-30'],
      [{ via: 'CALLE', num1: '12a', num2: '5b', num3: '30' }, 'CALLE 12A # 5B-30'],
      [{ via: 'CARRERA', num1: '7a bis', num2: '12c', num3: '45' }, 'CARRERA 7A BIS # 12C-45'],
      [{ via: 'CALLE', num1: '12 BISA', num2: '3', num3: '4' }, 'CALLE 12 BIS A # 3-4'],
      [{ via: 'DIAGONAL', num1: '50 sur', num2: '2a', num3: '15' }, 'DIAGONAL 50 SUR # 2A-15'],
      [{ via: 'CALLE', num1: '20', num2: '1', num3: '30', comp: 'este  casa 2' }, 'CALLE 20 # 1-30 ESTE CASA 2'],
    ];
    for (const [p, t] of casos) {
      const c = crear();
      escribir(c, p);
      expect(valor(c)).withContext(t).toBe(t);
      expect(c.errorNumerosDireccion('direccionResidencia')).toBe('');
    }
  });

  it('con un número que no vale el campo queda vacío y sale el aviso', () => {
    const c = crear();
    escribir(c, { via: 'CALLE', num1: 'abc', num2: '5', num3: '30' });
    expect(valor(c)).toBe('');
    expect(c.errorNumerosDireccion('direccionResidencia')).toContain('BIS');
    escribir(c, { num1: '12', num3: '3$' });
    expect(valor(c)).toBe('');
    escribir(c, { num3: '30' });
    expect(valor(c)).toBe('CALLE 12 # 5-30');
    expect(c.errorNumerosDireccion('direccionResidencia')).toBe('');
  });

  it('al salir del cuadrito lo deja en forma canónica (y no toca lo que no vale)', () => {
    const c = crear();
    escribir(c, { via: 'CALLE', num1: '12bisa', num2: 'x', num3: '' });
    c.alSalirNumeroDir('direccionResidencia', 'num1');
    c.alSalirNumeroDir('direccionResidencia', 'num2');
    expect(c.parteDir('direccionResidencia').num1).toBe('12 BIS A');
    expect(c.parteDir('direccionResidencia').num2).toBe('x');
  });

  it('reparte lo guardado, en canónico o como se guardaba antes', () => {
    const casos: [string, Record<string, string>][] = [
      ['CALLE 12 BIS A # 3-4', { via: 'CALLE', num1: '12 BIS A', num2: '3', num3: '4', comp: '' }],
      ['CALLE 12BIS # 5-30', { via: 'CALLE', num1: '12 BIS', num2: '5', num3: '30', comp: '' }],
      ['CARRERA 7A BIS # 12C-45 APTO 301', { via: 'CARRERA', num1: '7A BIS', num2: '12C', num3: '45', comp: 'APTO 301' }],
      ['DIAGONAL 50 SUR # 2A-15', { via: 'DIAGONAL', num1: '50 SUR', num2: '2A', num3: '15', comp: '' }],
      ['AVENIDA CALLE 26 # 69-76', { via: 'AVENIDA CALLE', num1: '26', num2: '69', num3: '76', comp: '' }],
      ['CALLE 5 # 12-30 CASA 2', { via: 'CALLE', num1: '5', num2: '12', num3: '30', comp: 'CASA 2' }],
    ];
    for (const [t, partes] of casos) {
      const c = crear();
      c.form.get('direccionResidencia').setValue(t);
      c.repartirDirecciones();
      expect(c.parteDir('direccionResidencia')).withContext(t).toEqual({ ...partes, libre: '' });
      c.alCambiarDireccion('direccionResidencia');
      if (!t.includes('12BIS')) expect(valor(c)).withContext('ida y vuelta ' + t).toBe(t);
    }
  });

  it('sin placa reconocible queda como descripción, como antes', () => {
    const c = crear();
    c.form.get('direccionResidencia').setValue('CALLE 5 SUR');
    c.repartirDirecciones();
    expect(c.parteDir('direccionResidencia')).toEqual({ via: 'CALLE', num1: '', num2: '', num3: '', comp: '', libre: '5 SUR' });
    const d = crear();
    d.form.get('direccionResidencia').setValue('FINCA LA ESPERANZA');
    d.repartirDirecciones();
    expect(d.parteDir('direccionResidencia').via).toBe('OTRA');
  });
});
