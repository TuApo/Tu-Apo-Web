/**
 * Requerimiento de Selección (20-nov-2026): datos con los que un aspirante pasa a entrevista sin
 * llenar todo el formulario. Al completarlos —los obligatorios de los pasos ANTERIORES al hito
 * (`hito: 'cuenta'`, Evaluación ocupacional)— sale «¡FELICITACIONES! YA ESTÁS LISTO PARA TU
 * ENTREVISTA.». Esta prueba fija que cada dato de la lista siga siendo obligatorio y siga antes
 * del hito, y que la evaluación inicial (opcional para la entrevista) quede después.
 */
import { CAMPOS_HIJO, MENSAJE_LISTO_ENTREVISTA, PASOS } from './form-vacancies-v2.esquema';

describe('Formulario v2: primera fase para pasar a entrevista (20-11)', () => {
  const iHito = PASOS.findIndex(p => p.hito === 'cuenta');
  const pasoDe = (n: string) => PASOS.findIndex(p => p.campos.some(c => c.name === n));
  const campo = (n: string) => PASOS.flatMap(p => p.campos).find(c => c.name === n)!;

  /** Siempre obligatorios, antes del hito. */
  const SIEMPRE = [
    // 1. Datos personales (los segundos nombre/apellido se piden pero no todos los tienen)
    'tipoDoc', 'numeroCedula', 'fechaExpedicionCC', 'municipioExpedicionCC', 'pApellido', 'pNombre',
    'fechaNacimiento', 'municipioNacimiento', 'departamentoNacimiento', 'genero', 'rh',
    // 2. Información básica
    'correoUsuario', 'correoDominio', 'numCelular', 'whatsappIgualCelular', 'direccionResidencia',
    'zonaResidencia', 'estadoCivil', 'conQuienViveChecks', 'tiempoResidenciaZona', 'relacionFamiliar',
    'numHijosDependientes',
    // 3. Formación
    'escolaridad', 'estudiaActualmente',
    // 4. Experiencia
    'experienciaLaboral',
  ];

  /** Obligatorios cuando su pregunta disparadora lo pide, también antes del hito. */
  const SEGUN_RESPUESTA: Record<string, string> = {
    cuidadorHijos: 'numHijosDependientes',
    numWha: 'whatsappIgualCelular',
    nombreEmpresa1: 'experienciaLaboral', cargoEmpresa1: 'experienciaLaboral',
    tiempoTrabajado1: 'experienciaLaboral', fechaRetiro1: 'experienciaLaboral', motivoRetiro1: 'experienciaLaboral',
    nombreEmpresa2: 'otraExperiencia', cargoEmpresa2: 'otraExperiencia',
    tiempoTrabajado2: 'otraExperiencia', fechaRetiro2: 'otraExperiencia', motivoRetiro2: 'otraExperiencia',
  };

  /** 5. Evaluación inicial: el requerimiento la marca opcional, pero el aviso sale DESPUÉS de ella (20-11). */
  const EVALUACION = ['rendimiento', 'porqueLofelicitarian', 'malentendido', 'actividadesDi'];

  it('el hito es Tallas: el aviso sale justo después de la Evaluación ocupacional (20-11)', () => {
    expect(iHito).toBeGreaterThan(0);
    expect(PASOS[iHito].clave).toBe('tallas');
    expect(PASOS[iHito - 1].clave).toBe('evaluacion');
  });

  it('cada dato de la primera fase es obligatorio y está antes del hito', () => {
    for (const n of SIEMPRE) {
      expect(pasoDe(n)).withContext(n).toBeGreaterThanOrEqual(0);
      expect(pasoDe(n)).withContext(n).toBeLessThan(iHito);
      expect(campo(n).req).withContext(n).toBeTrue();
      expect(campo(n).siCampo).withContext(n).toBeUndefined();
      expect(campo(n).fase).withContext(`${n} no es de segunda parte`).toBeUndefined();
    }
  });

  it('los que dependen de otra respuesta son obligatorios cuando aplican, antes del hito', () => {
    for (const [n, gatillo] of Object.entries(SEGUN_RESPUESTA)) {
      expect(pasoDe(n)).withContext(n).toBeLessThan(iHito);
      expect(campo(n).req).withContext(n).toBeTrue();
      expect(campo(n).siCampo).withContext(n).toBe(gatillo);
      expect(campo(n).fase).withContext(`${n} no es de segunda parte`).toBeUndefined();
    }
  });

  it('las edades de los hijos salen de su fecha de nacimiento, que es obligatoria', () => {
    expect(CAMPOS_HIJO.find(c => c.name === 'fechaNacimientoHijo')?.req).toBeTrue();
    expect(CAMPOS_HIJO.find(c => c.name === 'fechaNacimientoHijo')?.fase).toBeUndefined();
  });

  it('la evaluación inicial va justo antes del aviso de entrevista (20-11, pedido del usuario)', () => {
    for (const n of EVALUACION) {
      expect(pasoDe(n)).withContext(n).toBe(iHito - 1);
      expect(campo(n).req).withContext(n).toBeTrue();
    }
  });

  it('el mensaje es el texto del requerimiento', () => {
    expect(MENSAJE_LISTO_ENTREVISTA).toBe('¡FELICITACIONES! YA ESTÁS LISTO PARA TU ENTREVISTA.');
  });
});
