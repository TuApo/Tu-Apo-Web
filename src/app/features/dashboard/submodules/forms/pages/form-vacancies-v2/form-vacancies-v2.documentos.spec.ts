import { CAMPOS_HIJO, CampoDef, PASOS } from './form-vacancies-v2.esquema';

/**
 * Preguntas que llenan un documento de contratación (23-nov-2026, pedido del usuario: «todas las
 * preguntas necesarias para la contratación que se cargan en un documento, como la ficha técnica,
 * deben ser obligatorias»). La lista sale del diccionario de ms-templates
 * (db_templates.diccionario_campo_plantilla: ficha técnica de Apoyo y de Tu Alianza, ficha social,
 * referenciación, entrevista de ingreso, contrato, carné) cruzado con `payloadUpsert`.
 *
 * Las que tienen condición (pareja, papá, mamá, segunda empresa…) siguen exigiéndose solo cuando
 * se muestran. Todas las que se volvieron obligatorias ese día están en la SEGUNDA parte, así que
 * el aviso «¡Felicitaciones! Ya estás listo para tu entrevista» no cambia.
 */
describe('form-vacancies-v2 · preguntas que llenan documentos', () => {
  const pasoDe = new Map<string, string>();
  const campos = new Map<string, CampoDef>();
  for (const p of PASOS) for (const c of p.campos) { pasoDe.set(c.name, p.clave); campos.set(c.name, c); }
  const hijo = new Map(CAMPOS_HIJO.map(c => [c.name, c]));

  /** Obligatorias desde el 23-nov-2026. */
  const NUEVAS = [
    // Su hogar → ficha social y entrevista de ingreso.
    'familiaSolo', 'tipoVivienda2', 'tiposViviendaChecks', 'caracteristicasVivienda', 'comodidadesChecks',
    'numeroHabitaciones', 'personasPorHabitacion',
    // Contacto de emergencia → ficha social y ficha técnica de Tu Alianza.
    'ocupacionFamiliar_Emergencia', 'departamentoFamiliarEmergencia', 'municipioFamiliarEmergencia',
    'direccionFamiliarEmergencia',
    // Papá y mamá (si viven) → ficha técnica.
    'nombresPadre', 'apellidosPadre', 'telefonoPadre', 'ocupacionPadre', 'departamentoPadre', 'municipioPadre',
    'direccionPadre',
    'nombresMadre', 'apellidosMadre', 'telefonoMadre', 'ocupacionMadre', 'departamentoMadre', 'municipioMadre',
    'direccionMadre',
    // Referencias → ficha técnica y referenciación.
    'ocupacionReferencia1', 'tiempoConoceReferenciaPersonal1', 'ocupacionReferencia2', 'tiempoConoceReferenciaPersonal2',
    'tiempoConoceReferenciaFamiliar1', 'tiempoConoceReferenciaFamiliar2',
    // Pareja (casado o unión libre) → ficha social y ficha técnica.
    'viveConyuge', 'nombresConyuge', 'apellidosConyuge', 'documentoIdentidadConyuge', 'telefonoConyuge',
    'ocupacionConyuge', 'departamentoConyuge', 'municipioConyuge', 'direccionConyuge',
    // Empresas (si tiene experiencia) → ficha técnica y entrevista de ingreso.
    'telefonosEmpresa1', 'direccionEmpresa1', 'nombreJefe1', 'apellidoJefe1',
    'telefonosEmpresa2', 'direccionEmpresa2', 'nombreJefe2', 'apellidoJefe2', 'empresas_laborado',
    // Otros datos → ficha social.
    'planDatos',
  ];
  const NUEVAS_HIJO = ['tipoDocHijo', 'docIdentidadHijo', 'nivelEducativoHijo', 'estudiaFundacionHijo',
    'viveConHijo', 'discapacidadHijo', 'hijastroHijo', 'custodiaHijo',
    'otroPadreNombre', 'otroPadreDocumento', 'otroPadreEnCompania'];

  it('todas las que llenan un documento son obligatorias', () => {
    const faltan = NUEVAS.filter(n => !campos.get(n)?.req);
    expect(faltan).toEqual([]);
    expect(NUEVAS_HIJO.filter(n => !hijo.get(n)?.req)).toEqual([]);
  });

  it('están en la segunda parte: no cambian lo que se pide para la entrevista', () => {
    const hito = PASOS.findIndex(p => p.hito === 'cuenta');
    const enPrimera = NUEVAS.filter(n => PASOS.findIndex(p => p.clave === pasoDe.get(n)) < hito);
    expect(enPrimera).toEqual([]);
    expect(NUEVAS_HIJO.filter(n => hijo.get(n)?.fase !== 2)).toEqual([]);
  });

  it('las condicionadas conservan su condición', () => {
    expect(campos.get('nombresPadre')?.siCampo).toBe('elPadreVive');
    expect(campos.get('direccionMadre')?.siCampo).toBe('madreVive');
    expect(campos.get('documentoIdentidadConyuge')?.siCampo).toBe('estadoCivil');
    expect(campos.get('nombreJefe1')?.siCampo).toBe('experienciaLaboral');
    expect(campos.get('nombreJefe2')?.siCampo).toBe('otraExperiencia');
  });

  it('siguen opcionales a propósito el segundo nombre y el segundo apellido: no todos tienen', () => {
    for (const n of ['sNombre', 'sApellido']) expect(campos.get(n)?.req).withContext(n).toBeFalsy();
  });
});
