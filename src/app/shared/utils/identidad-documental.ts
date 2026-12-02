/**
 * Titular de un documento (ADR-010): una persona se identifica por la pareja (tipo, número).
 *
 * El número va SIN la «x/X» que antes se anteponía a los extranjeros (no se vuelve a escribir) y
 * el tipo viaja aparte en `tipo_documento`. Misma normalización que ms-documents (la «aduana»):
 * si aquí no se conoce el tipo, allá se resuelve con la ficha de la persona.
 */

/** Tipo canónico: CC | PPT | CE | PA | TI. PET, PEP, P.E.P, PT y P.P.T = PPT; C.C, CONT, CTRA = CC. */
export function tipoDocumental(raw: unknown): string | null {
  const s = String(raw ?? '')
    .toUpperCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Z]/g, '');
  if (!s) return null;
  if (s === 'CE' || s === 'CEX' || s.startsWith('CEDULADEEXTRANJERIA') || s.startsWith('CEDULAEXTRANJERIA')) return 'CE';
  if (s === 'CC' || s.startsWith('CEDULA') || s.startsWith('CONT') || s.startsWith('CTRA')) return 'CC';
  if (s === 'PPT' || s === 'PET' || s === 'PEP' || s === 'PT' || s.startsWith('PERMISO')) return 'PPT';
  if (s === 'PA' || s.startsWith('PASAPORTE')) return 'PA';
  if (s === 'TI' || s.startsWith('TARJETA')) return 'TI';
  return null;
}

/**
 * Número sin la x/X de los extranjeros ni espacios. Puntos o guiones NO se quitan: misma regla que
 * la aduana de ms-documents (un owner con otros caracteres se deja intacto).
 */
export function numeroDocumental(raw: unknown): string {
  return String(raw ?? '').replace(/\s+/g, '').replace(/^[xX]+(?=\d)/, '');
}

/**
 * Tipo a declarar al subir o consultar: el de la persona si se conoce; si no, y el número llegó
 * con la x vieja, PPT (la convención que aplica ms-documents a lo que llega con x); si no, null.
 */
export function tipoDeclarado(numero: unknown, tipo: unknown): string | null {
  const t = tipoDocumental(tipo);
  if (t) return t;
  return /^[xX]+\d/.test(String(numero ?? '').trim()) ? 'PPT' : null;
}
