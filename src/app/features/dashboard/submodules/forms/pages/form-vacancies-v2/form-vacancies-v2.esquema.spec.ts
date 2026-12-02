import { CampoDef, NIVELES_SUPERIORES, PASOS, nivelSuperiorDeEstudiosExtra } from './form-vacancies-v2.esquema';

/**
 * Reglas del esquema que piden las novedades de Contratación del 2026-11-10:
 *   - «Información académica»: con "Otros" el nivel de educación superior es obligatorio.
 *   - «Información familiar»: el barrio o vereda de pareja, papá, mamá y contacto de emergencia
 *     es obligatorio, pero solo cuando ese familiar aplica (las mismas condiciones de siempre).
 */
describe('form-vacancies-v2 · esquema', () => {
  const campo = (name: string): CampoDef => {
    for (const p of PASOS) {
      const c = p.campos.find(x => x.name === name);
      if (c) return c;
    }
    throw new Error(`No existe el campo ${name}`);
  };

  it('el nivel de educación superior es obligatorio y solo con "Otros"', () => {
    const c = campo('nivelEducacionSuperior');
    expect(c.req).toBeTrue();
    expect(c.siCampo).toBe('escolaridad');
    expect(c.siValor).toEqual(['OTROS']);
    expect(c.fijas).toBe(NIVELES_SUPERIORES);
  });

  it('los barrios de la familia son obligatorios y conservan su condición', () => {
    const pareja = campo('barrioConyuge');
    expect(pareja.req).toBeTrue();
    expect(pareja.siCampo).toBe('estadoCivil');
    expect(pareja.siValor).toEqual(['CASADO', 'UNION_LIBRE', 'CA', 'UL']);

    const papa = campo('barrioPadre');
    expect(papa.req).toBeTrue();
    expect(papa.siCampo).toBe('elPadreVive');
    expect(papa.siValor).toEqual(['SI']);

    const mama = campo('barrioMadre');
    expect(mama.req).toBeTrue();
    expect(mama.siCampo).toBe('madreVive');
    expect(mama.siValor).toEqual(['SI']);

    // El contacto de emergencia es obligatorio (nombres, apellidos, teléfono): su barrio también.
    const emergencia = campo('barrioFamiliarEmergencia');
    expect(emergencia.req).toBeTrue();
    expect(emergencia.siCampo).toBeUndefined();
    expect(campo('nombresFamiliarEmergencia').req).toBeTrue();

    for (const c of [pareja, papa, mama, emergencia]) {
      expect(c.label).toMatch(/^Barrio o vereda/);
    }
  });

  // 17-nov-2026 (pedido del usuario): Emergencia y Padres van JUSTO DESPUÉS de Tallas, y la cuenta
  // y los robots de antecedentes salen ANTES de Tallas, al llegar a Evaluación (paso 14).
  it('emergencia y padres van justo después de Tallas; la cuenta se crea antes, en Evaluación', () => {
    const claves = PASOS.map(p => p.clave);
    // 20-nov-2026: 28 pasos (6 secciones de la segunda parte). ms-hr (EstadoFormularioService.PASOS)
    // tiene su propia copia del orden y debe desplegarse igual.
    expect(claves.length).toBe(28);
    const iTallas = claves.indexOf('tallas');
    expect(iTallas).toBe(14);         // «Paso 15 de 28»
    expect(PASOS[iTallas].hito).toBe('cuenta');            // 20-nov-2026: aviso tras la Evaluación
    expect(PASOS[iTallas - 1].clave).toBe('evaluacion');   // «Paso 14 de 28»
    expect(PASOS[iTallas - 1].hito).toBeUndefined();
    expect(PASOS.filter(p => p.hito === 'cuenta').length).toBe(1);
    expect(claves.slice(iTallas - 2, iTallas + 3))
      .toEqual(['experiencia', 'evaluacion', 'tallas', 'emergencia', 'padres']);
    expect(claves.slice(iTallas + 3))
      .toEqual(['ref_personales', 'ref_familiares', 'hogar',
        'pareja_detalle', 'hijos_detalle', 'residencia_anterior', 'estudios_detalle', 'experiencia_detalle', 'otros_datos',
        'documentos', 'revisar']);
    // El resto del recorrido no se movió (foto 4, identidad 7, hijos 11: ms-hr los cuenta por posición).
    expect(claves.slice(0, iTallas - 1)).toEqual([
      'autorizacion', 'identificacion', 'documento', 'foto', 'personales', 'correo', 'identidad',
      'nacimiento', 'residencia', 'pareja', 'hijos', 'estudios', 'experiencia',
    ]);
  });

  it('los obligatorios de la Entrevista que viven en esos pasos siguen obligatorios', () => {
    for (const n of ['barrioFamiliarEmergencia', 'barrioPadre', 'barrioMadre', 'motivacion',
      'relacionFamiliar', 'rendimiento', 'porqueLofelicitarian', 'malentendido', 'actividadesDi']) {
      expect(campo(n).req).withContext(n).toBeTrue();
    }
  });

  it('«¿Quién los cuida?» es obligatorio, solo con hijos que dependan', () => {
    const c = campo('cuidadorHijos');
    expect(c.req).toBeTrue();
    expect(c.siCampo).toBe('numHijosDependientes');
    expect(c.siValor).toEqual(['@MAYOR_QUE_CERO']);
  });

  it('estudios_extra guardado vuelve a una opción de la lista', () => {
    // La Entrevista guarda sin tildes; el formulario, con tildes.
    expect(nivelSuperiorDeEstudiosExtra('TECNOLOGO')).toBe('TECNÓLOGO');
    expect(nivelSuperiorDeEstudiosExtra('Especialización')).toBe('ESPECIALIZACIÓN');
    expect(nivelSuperiorDeEstudiosExtra('CURSO / DIPLOMADO')).toBe('CURSO / DIPLOMADO');
    // Varias marcas del formulario viejo: vale la primera que sea opción.
    expect(nivelSuperiorDeEstudiosExtra('NINGUNA,TÉCNICO')).toBe('TÉCNICO');
    // Lo que no es opción no se precarga: el select queda vacío y el obligatorio lo pide.
    expect(nivelSuperiorDeEstudiosExtra('tecnico: SENA | tecnologo: SENA')).toBe('');
    expect(nivelSuperiorDeEstudiosExtra('')).toBe('');
    expect(nivelSuperiorDeEstudiosExtra(null)).toBe('');
  });

  it('el único hito es Tallas: el aviso sale después de la Evaluación (20-11; del 17 al 20-11 fue Evaluación)', () => {
    expect(PASOS.filter(p => p.hito).map(p => p.clave)).toEqual(['tallas']);
  });
});
