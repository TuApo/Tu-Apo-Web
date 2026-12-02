/**
 * Tipo y número de documento de los hijos (24-nov-2026): lista SISPRO/BDUA y validación del
 * número según el tipo. Funciones puras de form-vacancies-v2.esquema.ts.
 */
import {
  CAMPOS_HIJO, REGLAS_DOC_HIJO, inputmodeDocHijo, problemaDocumentoHijo,
} from './form-vacancies-v2.esquema';

describe('FormVacanciesV2 · documento de los hijos', () => {
  it('cubre los tipos de SISPRO/BDUA con los códigos del sistema (PPT y PEP, no PT y PE)', () => {
    expect(Object.keys(REGLAS_DOC_HIJO).sort()).toEqual(
      ['AS', 'CC', 'CD', 'CE', 'CN', 'DE', 'MS', 'PA', 'PEP', 'PPT', 'RC', 'SC', 'TI']);
  });

  it('el tipo sale del catálogo TIPOS_DOC_DEPENDIENTE y el número admite letras (pasaporte)', () => {
    const tipo = CAMPOS_HIJO.find(c => c.name === 'tipoDocHijo')!;
    const num = CAMPOS_HIJO.find(c => c.name === 'docIdentidadHijo')!;
    expect(tipo.cat).toBe('TIPOS_DOC_DEPENDIENTE');
    expect(tipo.req).toBeTrue();
    expect(tipo.ayuda).toContain('registro civil');
    expect(num.tipo).toBe('texto');
    expect(num.req).toBeTrue();
    expect(num.maxlength).toBe(20);
  });

  const buenos: [string, string][] = [
    ['RC', '1023456789'], ['RC', '10234567891'], ['TI', '1023456789'], ['CC', '1023456789'],
    ['CC', '52123456'], ['PPT', '5864113'], ['PEP', '123456789012345'], ['CE', '123456'],
    ['PA', '123456789'], ['PA', 'ab1234567'], ['SC', '1234ABCD'], ['CD', 'D12345'], ['DE', 'V12345678'],
    ['CN', '123456789'], ['MS', '11001A0001'], ['AS', '11001I0001'],
  ];
  for (const [tipo, numero] of buenos) {
    it(`${tipo} ${numero} vale`, () => expect(problemaDocumentoHijo(tipo, numero)).toBeNull());
  }

  const malos: [string, string][] = [
    ['RC', '123456'], ['RC', '1.023.456.789'], ['TI', '10234567A9'], ['CC', '123'],
    ['PPT', '123456789'], ['PPT', 'V1234567'], ['PEP', '12345678901234'], ['CE', '12345678'],
    ['PA', 'AB-12345'], ['PA', '1234'], ['MS', '123'],
  ];
  for (const [tipo, numero] of malos) {
    it(`${tipo} ${numero} no vale`, () => expect(problemaDocumentoHijo(tipo, numero)).toEqual(jasmine.any(String)));
  }

  it('vacío, sin tipo o con un tipo viejo que no está en la lista: no opina', () => {
    expect(problemaDocumentoHijo('RC', '')).toBeNull();
    expect(problemaDocumentoHijo('', '123')).toBeNull();
    expect(problemaDocumentoHijo('NUIP', '123')).toBeNull();
  });

  it('acepta el tipo escrito con puntos o en minúsculas («c.c», «p.p.t»)', () => {
    expect(problemaDocumentoHijo('c.c', '123')).not.toBeNull();
    expect(problemaDocumentoHijo('p.p.t', '5864113')).toBeNull();
  });

  it('teclado numérico salvo los documentos con letras', () => {
    expect(inputmodeDocHijo('RC')).toBe('numeric');
    expect(inputmodeDocHijo('PPT')).toBe('numeric');
    expect(inputmodeDocHijo('')).toBe('numeric');
    expect(inputmodeDocHijo('PA')).toBe('text');
    expect(inputmodeDocHijo('MS')).toBe('text');
  });
});
