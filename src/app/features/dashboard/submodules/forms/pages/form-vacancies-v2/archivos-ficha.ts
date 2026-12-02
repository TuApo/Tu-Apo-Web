/**
 * Reglas puras de «lo que ya está en la ficha» del formulario de vacantes v2 (18-nov-2026).
 */

/**
 * ¿Es el mismo número de documento? Sin espacios, puntos ni guiones, y con o sin las X iniciales
 * que el legacy antepone a los documentos que no son cédula (ms-hr los trata como la misma
 * persona: `DocumentoResolver.variantes`). Vacío nunca coincide.
 */
export function mismoNumeroDocumento(a: string | null | undefined, b: string | null | undefined): boolean {
  const n = (s: string | null | undefined) =>
    String(s ?? '').toUpperCase().replace(/[\s.,-]+/g, '').replace(/^X+/, '');
  const x = n(a), y = n(b);
  return !!x && x === y;
}
