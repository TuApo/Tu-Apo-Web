/**
 * Reglas puras del formulario de vacantes v2 para dos fallos que dejaban a la persona trabada
 * sin explicación (20-nov-2026): las listas que no llegan y el dato repetido que ms-hr rechaza.
 * Viven aparte del componente para poder probarlas sin montarlo.
 */

/** Texto del aviso cuando ms-hr responde 409 sin código propio («Conflicto de datos»). */
export const AVISO_DATO_REPETIDO =
  'Hay un dato repetido que no deja guardar su ficha. Lo más común: dos hijos con el mismo '
  + 'número de documento. Revise el paso «Hijos».';

/** Documento sin espacios, puntos ni guiones y en mayúsculas, para comparar. '' si está vacío. */
export function documentoComparable(v: unknown): string {
  return String(v ?? '').replace(/[\s.\-]/g, '').toUpperCase();
}

/**
 * Número (desde 1) del primer OTRO hijo cuyo documento coincide con el del hijo `i`, o null si
 * no hay coincidencia o el del hijo `i` está vacío.
 */
export function otroHijoConMismoDocumento(docs: unknown[], i: number): number | null {
  const propio = documentoComparable(docs[i]);
  if (!propio) return null;
  for (let j = 0; j < docs.length; j++) {
    if (j !== i && documentoComparable(docs[j]) === propio) return j + 1;
  }
  return null;
}

/**
 * Teléfonos de las referencias personales y familiares, en el orden en que el formulario las pide
 * (25-nov-2026: «que no den dos referencias diferentes con el mismo número»; la ficha técnica ya
 * descartaba la segunda y la persona quedaba con una referencia de menos).
 */
export const TELEFONOS_REFERENCIA: ReadonlyArray<{ campo: string; etiqueta: string }> = [
  { campo: 'telefonoReferencia1', etiqueta: 'la referencia personal 1' },
  { campo: 'telefonoReferencia2', etiqueta: 'la referencia personal 2' },
  { campo: 'telefonoReferenciaFamiliar1', etiqueta: 'el familiar 1' },
  { campo: 'telefonoReferenciaFamiliar2', etiqueta: 'el familiar 2' },
];

/** Solo dígitos, los 10 últimos (sin el +57). '' si está vacío. */
export function telefonoComparable(v: unknown): string {
  const d = String(v ?? '').replace(/\D/g, '');
  return d.length > 10 ? d.slice(-10) : d;
}

/**
 * Etiqueta de la referencia ANTERIOR (en el orden de {@link TELEFONOS_REFERENCIA}) que ya tiene el
 * mismo teléfono que `campo`, o null. Solo se avisa en la que repite, no en la primera.
 */
export function referenciaConMismoTelefono(valores: Record<string, unknown>, campo: string): string | null {
  const i = TELEFONOS_REFERENCIA.findIndex(r => r.campo === campo);
  if (i < 0) return null;
  const propio = telefonoComparable(valores[campo]);
  if (!propio) return null;
  for (let j = 0; j < i; j++) {
    const r = TELEFONOS_REFERENCIA[j];
    if (telefonoComparable(valores[r.campo]) === propio) return r.etiqueta;
  }
  return null;
}

/**
 * Cuántas de las listas pedidas llegaron con al menos una opción. `bulkValores` devuelve
 * `results: {}` cuando la petición falla (429, red), así que 0 significa «no llegaron».
 */
export function listasConOpciones(results: Record<string, unknown> | null | undefined, codigos: Iterable<string>): number {
  let n = 0;
  for (const cod of codigos) {
    const v = results?.[cod];
    if (Array.isArray(v) && v.length) n++;
  }
  return n;
}
