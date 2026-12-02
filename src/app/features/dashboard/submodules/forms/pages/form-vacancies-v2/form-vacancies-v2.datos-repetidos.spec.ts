/**
 * Tres arreglos del 20-nov-2026 que dejaban a la persona trabada sin explicación:
 *  - listas que no llegan (el servicio convierte el 429/red en una respuesta vacía);
 *  - dos hijos con el mismo documento (ms-hr responde 409 a cada guardado);
 *  - el mensaje del envío fallido prometía un borrador en el equipo que ya no existe.
 *
 * Sin TestBed, como los demás specs del formulario: `Object.create(prototype)` y a mano solo lo
 * que usan los métodos probados.
 */
import { FormArray, FormControl, FormGroup } from '@angular/forms';
import { of, throwError } from 'rxjs';

import { FormVacanciesV2 } from './form-vacancies-v2';
import {
  AVISO_DATO_REPETIDO, documentoComparable, listasConOpciones, otroHijoConMismoDocumento,
  referenciaConMismoTelefono, telefonoComparable,
} from './datos-repetidos';

describe('datos-repetidos (reglas puras)', () => {
  it('compara documentos sin puntos, espacios, guiones ni mayúsculas', () => {
    expect(documentoComparable(' 1.023.456-7 ')).toBe('10234567');
    expect(documentoComparable('x123')).toBe('X123');
    expect(documentoComparable(null)).toBe('');
  });

  it('encuentra el otro hijo con el mismo documento y no confunde vacíos', () => {
    const docs = ['1023456', '', '1.023.456', '999'];
    expect(otroHijoConMismoDocumento(docs, 0)).toBe(3);
    expect(otroHijoConMismoDocumento(docs, 2)).toBe(1);
    expect(otroHijoConMismoDocumento(docs, 1)).toBeNull();   // vacío no choca con nadie
    expect(otroHijoConMismoDocumento(docs, 3)).toBeNull();
    expect(otroHijoConMismoDocumento(['', ''], 0)).toBeNull();
  });

  it('cuenta solo las listas que llegaron con opciones', () => {
    expect(listasConOpciones({}, ['SEXO', 'RH'])).toBe(0);
    expect(listasConOpciones(null, ['SEXO'])).toBe(0);
    expect(listasConOpciones({ SEXO: [{ id: 1 }], RH: [] }, ['SEXO', 'RH'])).toBe(1);
  });
});

describe('FormVacanciesV2: hijos con el mismo documento (20-11)', () => {
  function crear(docs: string[]) {
    const c: any = Object.create(FormVacanciesV2.prototype);
    // 20-nov-2026: el documento del hijo se pide en «Datos de sus hijos» (segunda parte).
    c.camposHijo = [{ name: 'docIdentidadHijo', label: 'Número de documento', tipo: 'tel', fase: 2 }];
    c.form = new FormGroup({
      hijos: new FormArray(docs.map(d => new FormGroup({ docIdentidadHijo: new FormControl(d) }))),
    });
    c.pasos = [{ clave: 'hijos_detalle', titulo: 'Datos de sus hijos', especial: 'hijosDetalle', campos: [] }];
    c.erroresCampo = {};
    c.portal = true;   // sin capturas en este paso
    return c;
  }

  it('«Datos de sus hijos» no deja avanzar y avisa una sola vez, en el hijo que repite', () => {
    const c = crear(['1023456', '1.023.456']);
    const fallas: string[] = c.revisar(0);
    expect(fallas.length).toBe(1);
    expect(fallas[0]).toContain('Hijo 2');
    expect(fallas[0]).toContain('hijo 1');
  });

  it('con documentos distintos o vacíos no hay falla', () => {
    expect(crear(['1023456', '1023457']).revisar(0)).toEqual([]);
    expect(crear(['', '']).revisar(0)).toEqual([]);
  });

  it('el aviso en vivo bajo el campo señala al otro hijo', () => {
    const c = crear(['55', '1', '55']);
    expect(c.docHijoRepetidoCon(0)).toBe(3);
    expect(c.docHijoRepetidoCon(2)).toBe(1);
    expect(c.docHijoRepetidoCon(1)).toBeNull();
  });
});

describe('referencias con el mismo teléfono (25-11)', () => {
  it('compara solo dígitos y los 10 últimos', () => {
    expect(telefonoComparable('+57 322 704 6433')).toBe('3227046433');
    expect(telefonoComparable(null)).toBe('');
  });

  it('avisa en la que repite, no en la primera, y no confunde vacíos', () => {
    const v = {
      telefonoReferencia1: '3134778363', telefonoReferencia2: '3227046433',
      telefonoReferenciaFamiliar1: '', telefonoReferenciaFamiliar2: '322 704 6433',
    };
    expect(referenciaConMismoTelefono(v, 'telefonoReferencia2')).toBeNull();
    expect(referenciaConMismoTelefono(v, 'telefonoReferenciaFamiliar1')).toBeNull();
    expect(referenciaConMismoTelefono(v, 'telefonoReferenciaFamiliar2')).toBe('la referencia personal 2');
    expect(referenciaConMismoTelefono(v, 'numCelular')).toBeNull();   // otros teléfonos no cuentan
  });
});

describe('FormVacanciesV2: referencias con el mismo teléfono (25-11)', () => {
  function crear(tels: Record<string, string>) {
    const c: any = Object.create(FormVacanciesV2.prototype);
    c.form = new FormGroup(Object.fromEntries(Object.entries(tels).map(([k, v]) => [k, new FormControl(v)])));
    c.pasos = [{ clave: 'referencias_familiares', titulo: 'Referencias familiares', campos: [
      { name: 'telefonoReferenciaFamiliar1', label: 'Familiar 1 · celular', tipo: 'tel' },
      { name: 'telefonoReferenciaFamiliar2', label: 'Familiar 2 · celular', tipo: 'tel' },
    ] }];
    c.erroresCampo = {};
    c.portal = true;
    return c;
  }

  it('no deja avanzar si un familiar repite el teléfono de una referencia personal', () => {
    const c = crear({ telefonoReferencia1: '3134778363', telefonoReferencia2: '3227046433',
      telefonoReferenciaFamiliar1: '3007855253', telefonoReferenciaFamiliar2: '3227046433' });
    const fallas: string[] = c.revisar(0);
    expect(fallas.length).toBe(1);
    expect(fallas[0]).toContain('Familiar 2');
    expect(c.erroresCampo['telefonoReferenciaFamiliar2']).toContain('la referencia personal 2');
    expect(c.erroresCampo['telefonoReferenciaFamiliar1']).toBeUndefined();
  });

  it('con teléfonos distintos no hay falla', () => {
    expect(crear({ telefonoReferencia1: '3134778363', telefonoReferencia2: '3227046433',
      telefonoReferenciaFamiliar1: '3007855253', telefonoReferenciaFamiliar2: '3001112233' }).revisar(0)).toEqual([]);
  });
});

describe('FormVacanciesV2: 409 del guardado (20-11)', () => {
  function crear(respuesta: () => any) {
    const c: any = Object.create(FormVacanciesV2.prototype);
    c.cdr = { markForCheck: () => {} };
    c.colaGuardado = Promise.resolve();
    c.tokenAcceso = null;
    c.avisoCorreoFicha = '';
    c.avisoConflicto = '';
    c.fichaGuardada = null;
    c.correoGuardado = null;
    c.form = new FormGroup({ correo: new FormControl('a@b.co') });
    c.candidateS = { crearActualizarCandidato: respuesta };
    return c;
  }
  const armar = () => ({ tipo_doc: 'CC', numero_documento: '1023456' });

  it('un 409 genérico deja el aviso de dato repetido, no «Sin conexión» a secas', async () => {
    const c = crear(() => throwError(() => ({ status: 409, error: { ok: false, message: 'Conflicto de datos' } })));
    await expectAsync(c.upsertEnCola(armar)).toBeRejected();
    expect(c.avisoConflicto).toBe(AVISO_DATO_REPETIDO);
    expect(c.avisoCorreoFicha).toBe('');
  });

  it('el 409 CORREO_CONFIRMADO no es un dato repetido (se guarda sin el correo)', async () => {
    let n = 0;
    const c = crear(() => (++n === 1
      ? throwError(() => ({ status: 409, error: { codigo: 'CORREO_CONFIRMADO', mensaje: 'Use su correo.' } }))
      : of({ ok: true })));
    await c.upsertEnCola(() => ({ ...armar(), contacto: { email: 'otro@b.co' } }));
    expect(c.avisoCorreoFicha).toBe('Use su correo.');
    expect(c.avisoConflicto).toBe('');
  });

  it('un guardado bueno borra el aviso', async () => {
    const c = crear(() => of({ ok: true, id: 7 }));
    c.avisoConflicto = AVISO_DATO_REPETIDO;
    await c.upsertEnCola(armar);
    expect(c.avisoConflicto).toBe('');
  });

  it('el envío fallido ya no promete un borrador en el equipo', async () => {
    const c = crear(() => throwError(() => ({ status: 500, error: {} })));
    c.pasos = [];
    c.problemas = [];
    c.enviando = false;
    c.enviado = false;
    c.portal = false;
    c.payloadUpsert = () => ({});
    c.enviar();
    await c.colaGuardado;
    await Promise.resolve();
    expect(c.problemas.join(' ')).not.toContain('dispositivo');
    expect(c.problemas).toContain('No cierre esta página: sus respuestas siguen aquí mientras la tenga abierta.');
  });

  it('el envío con un 409 genérico explica el dato repetido', async () => {
    const c = crear(() => throwError(() => ({ status: 409, error: { ok: false, message: 'Conflicto de datos' } })));
    c.pasos = [];
    c.problemas = [];
    c.enviando = false;
    c.enviado = false;
    c.portal = false;
    c.payloadUpsert = () => ({});
    c.enviar();
    await c.colaGuardado;
    await Promise.resolve();
    expect(c.problemas[0]).toBe(AVISO_DATO_REPETIDO);
  });
});

describe('FormVacanciesV2: listas que no llegan (20-11)', () => {
  function crear(respuestas: any[]) {
    const c: any = Object.create(FormVacanciesV2.prototype);
    c.cdr = { markForCheck: () => {} };
    c.pasos = [{ clave: 'p', campos: [{ name: 'genero', cat: 'SEXO' }] }];
    c.camposHijo = [];
    c.catalogos = {};
    c.intentosListas = 0;
    c.listasFallaron = false;
    c.temporizadorListas = null;
    c.ESPERAS_LISTAS = [2000, 5000, 10000];
    c.cargarOficinasSeleccion = () => {};
    c.aplicarOficinaDelEnlace = () => {};
    c.normalizar = (items: any[]) => (items || []).map((i: any) => ({ codigo: i.codigo, descripcion: i.codigo }));
    let n = 0;
    c.pedidas = () => n;
    c.parametrizacionS = { bulkValores: () => { const r = respuestas[Math.min(n, respuestas.length - 1)]; n++; return of(r); } };
    return c;
  }
  const VACIA = { results: {}, counts: {}, missing: [] };
  const BUENA = { results: { SEXO: [{ codigo: 'M' }] }, counts: {}, missing: [] };

  beforeEach(() => jasmine.clock().install());
  afterEach(() => jasmine.clock().uninstall());

  it('reintenta solo con espera creciente y carga cuando llegan', () => {
    const c = crear([VACIA, VACIA, BUENA]);
    c.cargarCatalogos();
    expect(c.pedidas()).toBe(1);
    jasmine.clock().tick(2000);
    expect(c.pedidas()).toBe(2);
    jasmine.clock().tick(4999);
    expect(c.pedidas()).toBe(2);
    jasmine.clock().tick(1);
    expect(c.pedidas()).toBe(3);
    expect(c.catalogos['SEXO'].length).toBe(1);
    expect(c.listasFallaron).toBeFalse();
    expect(c.intentosListas).toBe(0);
  });

  it('agotados los reintentos avisa, y «Reintentar» vuelve a pedirlas', () => {
    const c = crear([VACIA]);
    c.cargarCatalogos();
    jasmine.clock().tick(2000 + 5000 + 10000);
    expect(c.pedidas()).toBe(4);
    expect(c.listasFallaron).toBeTrue();
    c.parametrizacionS = { bulkValores: () => of(BUENA) };
    c.reintentarListas();
    expect(c.listasFallaron).toBeFalse();
    expect(c.catalogos['SEXO'].length).toBe(1);
  });
});
