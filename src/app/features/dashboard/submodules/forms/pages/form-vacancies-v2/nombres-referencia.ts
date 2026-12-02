/**
 * Nombres y apellidos de las referencias personales y familiares (25-nov-2026).
 *
 * Ya eran obligatorios, pero llegaban referencias con solo el nombre o solo el apellido por dos
 * caminos:
 *  - relleno que la regla 'nombre' (solo letras) aceptaba: «A», «MAMÁ», «HERMANA», «NN», o el
 *    mismo texto en nombres y en apellidos;
 *  - el autoguardado: las referencias van después del hito de la primera parte, así que el
 *    borrador llegaba a la ficha con lo que hubiera escrito hasta ese momento.
 * Aquí viven las reglas, aparte del componente, para probarlas sin montarlo.
 */

/** Nombres y apellidos de cada referencia, en el orden del formulario. */
export const NOMBRES_REFERENCIA: ReadonlyArray<{ nombres: string; apellidos: string }> = [
  { nombres: 'nombresReferenciaPersonal1', apellidos: 'apellidosReferenciaPersonal1' },
  { nombres: 'nombresReferenciaPersonal2', apellidos: 'apellidosReferenciaPersonal2' },
  { nombres: 'nombresReferenciaFamiliar1', apellidos: 'apellidosReferenciaFamiliar1' },
  { nombres: 'nombresReferenciaFamiliar2', apellidos: 'apellidosReferenciaFamiliar2' },
];

/**
 * Palabras que se escriben en lugar del nombre o del apellido: parentescos, tratamientos y
 * rellenos. Sin tildes ni eñes (se comparan con {@link sinTildes}).
 */
const RELLENO = new Set([
  'MAMA', 'MAMI', 'MADRE', 'PAPA', 'PAPI', 'PADRE', 'HERMANO', 'HERMANA', 'HNO', 'HNA',
  'TIO', 'TIA', 'PRIMO', 'PRIMA', 'ABUELO', 'ABUELA', 'ABUELITO', 'ABUELITA',
  'SOBRINO', 'SOBRINA', 'HIJO', 'HIJA', 'NIETO', 'NIETA', 'CUNADO', 'CUNADA', 'SUEGRO', 'SUEGRA',
  'ESPOSO', 'ESPOSA', 'NOVIO', 'NOVIA', 'PAREJA', 'COMPADRE', 'COMADRE', 'PADRINO', 'MADRINA',
  'PADRASTRO', 'MADRASTRA', 'AMIGO', 'AMIGA', 'VECINO', 'VECINA', 'COMPANERO', 'COMPANERA',
  'JEFE', 'JEFA', 'SENOR', 'SENORA', 'SR', 'SRA', 'DON', 'DONA',
  'NN', 'NA', 'NO', 'SIN', 'NINGUNO', 'NINGUNA', 'NOMBRE', 'NOMBRES', 'APELLIDO', 'APELLIDOS',
  'X', 'XX', 'XXX',
]);

/** Mayúsculas sin tildes ni eñe, espacios simples. */
export function sinTildes(v: unknown): string {
  return String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toUpperCase().replace(/\s+/g, ' ').trim();
}

/**
 * Problema del nombre o del apellido de una referencia, o null si está bien. Vacío = null: de
 * eso ya se encarga `req`. Solo mira lo que la regla 'nombre' (solo letras) deja pasar.
 */
export function problemaNombreReferencia(v: unknown, parte: 'nombres' | 'apellidos'): string | null {
  const t = sinTildes(v).replace(/[^A-Z' -]/g, '');
  if (!t) return null;
  const palabras = t.split(/[ -]+/).filter(Boolean);
  const cual = parte === 'nombres' ? 'el nombre' : 'el apellido';
  if (!palabras.some(p => p.replace(/'/g, '').length >= 2)) {
    return `Escriba ${cual} completo, no solo una letra.`;
  }
  if (palabras.every(p => RELLENO.has(p.replace(/'/g, '')) || /^(.)\1+$/.test(p))) {
    return parte === 'nombres'
      ? 'Escriba el nombre de la persona, no el parentesco. Ejemplo: María José.'
      : 'Escriba los apellidos de la persona. Ejemplo: Pérez Gómez.';
  }
  return null;
}

/** Los apellidos repiten los nombres (se escribió lo mismo en las dos casillas). */
export function apellidosRepitenNombres(nombres: unknown, apellidos: unknown): boolean {
  const n = sinTildes(nombres), a = sinTildes(apellidos);
  return !!n && n === a;
}

/** La referencia de `i` (0..3) tiene nombre Y apellido, y ninguno es relleno. */
export function referenciaCompleta(valores: Record<string, unknown>, i: number): boolean {
  const r = NOMBRES_REFERENCIA[i];
  if (!r) return false;
  const n = valores[r.nombres], a = valores[r.apellidos];
  if (!sinTildes(n) || !sinTildes(a)) return false;
  if (![n, a].every(x => /^[A-Z' -]+$/.test(sinTildes(x)))) return false;   // números, símbolos
  return !problemaNombreReferencia(n, 'nombres') && !problemaNombreReferencia(a, 'apellidos')
    && !apellidosRepitenNombres(n, a);
}

/** La referencia de `i` tiene algo escrito en nombres o apellidos, pero no está completa. */
export function referenciaAMedias(valores: Record<string, unknown>, i: number): boolean {
  const r = NOMBRES_REFERENCIA[i];
  if (!r) return false;
  const algo = !!sinTildes(valores[r.nombres]) || !!sinTildes(valores[r.apellidos]);
  return algo && !referenciaCompleta(valores, i);
}
