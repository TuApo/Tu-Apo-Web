/**
 * Lo que ya está en la ficha aunque lo haya subido la oficina (18-nov-2026): la foto de perfil y
 * las caras del documento que se suben por el Escáner de documento (tesoro.tuapo.co/escaner-documento)
 * aparecen en el formulario al refrescar la sección, y el paso solo lleva ✓ si de verdad están.
 *
 * Sin TestBed, como los otros specs del componente: `Object.create(prototype)` y a mano solo lo
 * que usan estos métodos.
 */
import { FormArray, FormControl, FormGroup } from '@angular/forms';
import { of, throwError } from 'rxjs';

import { FormVacanciesV2 } from './form-vacancies-v2';
import { CAPTURAS, PASOS } from './form-vacancies-v2.esquema';
import { mismoNumeroDocumento } from './archivos-ficha';
import type { ArchivosFicha } from '../../../../../../shared/services/candidato-new/candidato-new-s';

const FOTO = 'data:image/jpeg;base64,Rk9UTw==';
const FRENTE = 'data:image/jpeg;base64,RlJFTlRF';
const REVERSO = 'data:image/jpeg;base64,UkVWRVJTTw==';

function respuesta(extra: Partial<ArchivosFicha> = {}): ArchivosFicha {
  const no = { cargado: false, document_id: null, file_url: null };
  return {
    con_imagenes: false,
    foto: { ...no }, cedula_frente: { ...no }, cedula_reverso: { ...no },
    hoja_vida: { cargado: false, nombre: null },
    ...extra,
  };
}

describe('FormVacanciesV2: foto y documento que ya están en la ficha (18-11)', () => {
  let c: any;
  let pedir: jasmine.Spy;
  const idx = (clave: string) => PASOS.findIndex(p => p.clave === clave);

  beforeEach(() => {
    c = Object.create(FormVacanciesV2.prototype);
    c.cdr = { markForCheck: () => {} };
    c.pasos = PASOS;
    c.capturas = CAPTURAS;
    c.pasoActual = 0;
    c.maxPasoVisto = 0;
    c.subidas = new Set<string>();
    c.imagenes = {};
    c.estadoImagen = {};
    c.nombreGuardado = {};
    c.enFichaSinVista = {};
    c.avisoArchivos = {};
    c.refrescandoArchivos = null;
    c.archivosTraidos = null;
    c.claveArchivos = null;
    c.tokenAcceso = null;
    c.form = new FormGroup({
      tipoDoc: new FormControl('CC'),
      numeroCedula: new FormControl('1012345678'),
      correo: new FormControl('ana@correo.co'),
      hijos: new FormArray<FormGroup>([]),
    });
    pedir = jasmine.createSpy('getArchivosFicha').and.returnValue(of(respuesta()));
    c.candidatoNewS = { getArchivosFicha: pedir };
  });

  describe('el ✓ del riel', () => {
    beforeEach(() => {
      c.maxPasoVisto = idx('nacimiento');   // ya pasó por foto (4) y documento (7)
      c.pasoActual = idx('nacimiento');
    });

    it('la foto y el documento sin subir no llevan ✓ sino «!»; los demás pasos sí', () => {
      expect(c.pasoSinArchivo(idx('foto'))).toBeTrue();
      expect(c.bolitaPaso(idx('foto'))).toBe('!');
      expect(c.bolitaPaso(idx('identidad'))).toBe('!');
      expect(c.bolitaPaso(idx('personales'))).toBe('✓');
      expect(c.bolitaPaso(idx('documento'))).toBe('✓');
    });

    it('con la foto subida, ✓; el documento necesita LAS DOS caras', () => {
      c.subidas.add('foto');
      c.subidas.add('cedula_frente');
      expect(c.bolitaPaso(idx('foto'))).toBe('✓');
      expect(c.bolitaPaso(idx('identidad'))).toBe('!');
      c.subidas.add('cedula_reverso');
      expect(c.bolitaPaso(idx('identidad'))).toBe('✓');
    });

    it('una foto en pantalla que NO se pudo subir tampoco lleva ✓', () => {
      c.imagenes.foto = FOTO;
      c.estadoImagen.foto = 'error';
      expect(c.bolitaPaso(idx('foto'))).toBe('!');
    });

    it('la hoja de vida es opcional: su paso se marca como siempre', () => {
      c.maxPasoVisto = idx('revisar');
      c.pasoActual = idx('revisar');
      expect(c.pasoSinArchivo(idx('documentos'))).toBeFalse();
      expect(c.bolitaPaso(idx('documentos'))).toBe('✓');
    });

    it('el paso actual y los que no ha visto muestran su número', () => {
      expect(c.bolitaPaso(idx('nacimiento'))).toBe(String(idx('nacimiento') + 1));
      expect(c.bolitaPaso(idx('residencia'))).toBe(String(idx('residencia') + 1));
    });
  });

  describe('refrescar la sección', () => {
    it('con la clave de la sesión que creó la ficha, se ve la foto que subió la oficina', async () => {
      c.claveArchivos = { ficha: 'CC|1012345678', clave: 'f1.55.123.firma' };
      pedir.and.returnValue(of(respuesta({
        con_imagenes: true, tipo_doc: 'CC', numero_documento: '1012345678',
        foto: { cargado: true, document_id: 9, file_url: FOTO },
      })));

      await c.refrescarArchivos('foto', true);

      expect(pedir).toHaveBeenCalledWith(jasmine.objectContaining({
        tipoDoc: 'CC', numeroDocumento: '1012345678', grupo: 'foto', clave: 'f1.55.123.firma', token: null,
      }));
      expect(c.imagenes.foto).toBe(FOTO);
      expect(c.enFicha('foto')).toBeTrue();
      expect(c.estadoImagen.foto).toBe('guardado');
      expect(c.enFichaSinVista.foto).toBeUndefined();
      expect(c.avisoArchivos.foto).toBe('');   // trajo algo: no hay nada que avisar
    });

    it('con el token de «Entrar con un código» se ven las dos caras del documento', async () => {
      c.tokenAcceso = 'tok';
      pedir.and.returnValue(of(respuesta({
        con_imagenes: true, numero_documento: '1012345678',
        cedula_frente: { cargado: true, document_id: 1, file_url: FRENTE },
        cedula_reverso: { cargado: true, document_id: 2, file_url: REVERSO },
      })));

      await c.refrescarArchivos('identidad');

      expect(pedir).toHaveBeenCalledWith(jasmine.objectContaining({ grupo: 'identidad', token: 'tok', clave: null }));
      expect(c.imagenes.cedula_frente).toBe(FRENTE);
      expect(c.imagenes.cedula_reverso).toBe(REVERSO);
      expect(c.pasoSinArchivo(idx('identidad'))).toBeFalse();
    });

    it('sin credencial solo se sabe que está: ✓ en el paso, pero sin la imagen', async () => {
      pedir.and.returnValue(of(respuesta({ foto: { cargado: true, document_id: null, file_url: null } })));

      await c.refrescarArchivos('foto');

      expect(c.imagenes.foto).toBeUndefined();
      expect(c.enFicha('foto')).toBeTrue();
      expect(c.enFichaSinVista.foto).toContain('entra con su código');
    });

    it('la clave de OTRA ficha (cambió el documento) no se manda', async () => {
      c.claveArchivos = { ficha: 'CC|999999999', clave: 'f1.1.2.x' };
      await c.refrescarArchivos('foto');
      expect(pedir.calls.mostRecent().args[0].clave).toBeNull();
    });

    it('imágenes de una ficha que no es la de la pantalla no se muestran', async () => {
      c.tokenAcceso = 'tok';
      pedir.and.returnValue(of(respuesta({
        con_imagenes: true, numero_documento: '5555555',
        foto: { cargado: true, document_id: 9, file_url: FOTO },
      })));
      await c.refrescarArchivos('foto');
      expect(c.imagenes.foto).toBeUndefined();
    });

    it('no pisa una foto que la persona está subiendo o que no alcanzó a subir', async () => {
      c.imagenes.foto = 'data:image/jpeg;base64,TUlB';
      c.estadoImagen.foto = 'error';
      c.claveArchivos = { ficha: 'CC|1012345678', clave: 'k' };
      pedir.and.returnValue(of(respuesta({
        con_imagenes: true, numero_documento: '1012345678',
        foto: { cargado: true, document_id: 9, file_url: FOTO },
      })));
      await c.refrescarArchivos('foto');
      expect(c.imagenes.foto).toBe('data:image/jpeg;base64,TUlB');
      expect(c.estadoImagen.foto).toBe('error');
    });

    it('«Actualizar» sin nada nuevo lo dice; un fallo de red también', async () => {
      await c.refrescarArchivos('foto', true);
      expect(c.avisoArchivos.foto).toContain('Todavía no está en su ficha');

      pedir.and.returnValue(throwError(() => ({ status: 0 })));
      await c.refrescarArchivos('foto', true);
      expect(c.avisoArchivos.foto).toContain('No pudimos consultar');
      expect(c.refrescandoArchivos).toBeNull();
    });

    it('sin documento no consulta', async () => {
      c.form.get('numeroCedula').setValue('');
      await c.refrescarArchivos('foto', true);
      expect(pedir).not.toHaveBeenCalled();
      expect(c.avisoArchivos.foto).toContain('número de documento');
    });

    it('si corrige el documento, lo traído de la ficha anterior se quita', async () => {
      pedir.and.returnValue(of(respuesta({ foto: { cargado: true, document_id: null, file_url: null } })));
      await c.refrescarArchivos('foto');
      expect(c.enFicha('foto')).toBeTrue();

      c.form.get('numeroCedula').setValue('1012345679');
      c.olvidarArchivosDeOtraFicha();

      expect(c.enFicha('foto')).toBeFalse();
      expect(c.enFichaSinVista.foto).toBeUndefined();
      expect(c.estadoImagen.foto).toBeUndefined();
    });

    it('al ENTRAR al paso consulta solo si le falta algo', () => {
      const refrescar = spyOn(c, 'refrescarArchivos').and.resolveTo();
      c.pasoActual = idx('foto');
      c.alEntrarPasoArchivos();
      expect(refrescar).toHaveBeenCalledWith('foto');

      refrescar.calls.reset();
      c.subidas.add('foto');
      c.alEntrarPasoArchivos();
      expect(refrescar).not.toHaveBeenCalled();

      c.pasoActual = idx('identidad');
      c.alEntrarPasoArchivos();
      expect(refrescar).toHaveBeenCalledWith('identidad');

      refrescar.calls.reset();
      c.pasoActual = idx('personales');
      c.alEntrarPasoArchivos();
      expect(refrescar).not.toHaveBeenCalled();
    });
  });

  it('el primer guardado que crea la ficha deja la clave en memoria', async () => {
    c.colaGuardado = Promise.resolve();
    c.candidateS = {
      crearActualizarCandidato: () => of({ ok: true, id: 55, clave_formulario: 'f1.55.999.firma' }),
    };
    await c.upsertEnCola(() => ({ tipo_doc: 'CC', numero_documento: '1012345678' }));
    expect(c.claveArchivos).toEqual({ ficha: 'CC|1012345678', clave: 'f1.55.999.firma' });

    // Los guardados siguientes no traen clave: la que hay se conserva.
    c.candidateS = { crearActualizarCandidato: () => of({ ok: true, id: 55 }) };
    await c.upsertEnCola(() => ({ tipo_doc: 'CC', numero_documento: '1012345678' }));
    expect(c.claveArchivos.clave).toBe('f1.55.999.firma');
  });

  it('mismoNumeroDocumento: sin puntos ni espacios y con o sin la X del legacy', () => {
    expect(mismoNumeroDocumento('1.012.345.678', '1012345678')).toBeTrue();
    expect(mismoNumeroDocumento('X1012345678', '1012345678')).toBeTrue();
    expect(mismoNumeroDocumento('1012345678', '1012345679')).toBeFalse();
    expect(mismoNumeroDocumento('', '')).toBeFalse();
    expect(mismoNumeroDocumento(undefined, '1')).toBeFalse();
  });
});
