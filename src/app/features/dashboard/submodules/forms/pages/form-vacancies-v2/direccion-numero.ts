/**
 * Números de la dirección guiada (24-nov-2026). Las direcciones colombianas llevan letras y «BIS»
 * en los números: «CALLE 12 BIS # 5-30», «CARRERA 7A BIS # 12C-45», «CALLE 12 BIS A # 3-4»,
 * «DIAGONAL 50 SUR # 2A-15». Antes los tres cuadritos pedían solo números (teclado numérico).
 *
 * FORMATO CANÓNICO (el que se guarda; ya en MAYÚSCULAS):
 *   número + letra PEGADA + « BIS» + « letra» + « CUADRANTE»
 *   12 · 12A · 12 BIS · 12 BIS A · 7A BIS · 7A BIS B · 50 SUR · 12A BIS C ESTE
 * Se acepta escrito de cualquier forma («12bis», «12 a», «12BISA», «7 a bis b») y se deja así.
 *
 * Qué admite cada cuadrito:
 *   N1 (número de la vía)  número de 1 a 3 cifras + letra? + BIS? (+ letra?) + SUR|ESTE|NORTE|OESTE?
 *   N2 (número de la placa) igual, SIN cuadrante
 *   N3 (final de la placa)  número de 1 a 3 cifras + letra?
 * El cuadrante va en N1 («DIAGONAL 50 SUR # 2A-15»). Cuando va al final («CALLE 20 # 1-30 ESTE»)
 * se escribe en el complemento: el texto guardado queda igual.
 * Rechaza lo demás: solo letras, símbolos, dos letras seguidas sin BIS, más de 3 cifras.
 *
 * MISMA REGLA en TesoroApp (submodule/aspirante/utils/direccion-guiada.ts): si cambia aquí,
 * cambiarla allá.
 */

export type CuadritoDir = 'via' | 'placa' | 'final';

const CUADRANTES = 'SUR|ESTE|NORTE|OESTE';
const RE_VIA = new RegExp(`^(\\d{1,3})([A-Z])?(?:(BIS)([A-Z])?)?(${CUADRANTES})?$`);
const RE_PLACA = /^(\d{1,3})([A-Z])?(?:(BIS)([A-Z])?)?$/;
const RE_FINAL = /^(\d{1,3})([A-Z])?$/;

const SIN_TILDE: Readonly<Record<string, string>> = { Á: 'A', É: 'E', Í: 'I', Ó: 'O', Ú: 'U' };

/** Mayúsculas sin tildes (la Ñ no es letra de placa) ni espacios: «12 bis a» → «12BISA». */
function compacto(valor: unknown): string {
  return String(valor ?? '')
    .toUpperCase()
    .replace(/[ÁÉÍÓÚ]/g, (x) => SIN_TILDE[x])
    .replace(/\s+/g, '');
}

/**
 * Un cuadrito → su forma canónica. Vacío → ''. No es un número de dirección → null.
 *   ('12bis', 'via') → '12 BIS'   ('7 a bis b', 'via') → '7A BIS B'   ('abc', 'via') → null
 */
export function normalizarNumeroDir(valor: unknown, cuadrito: CuadritoDir): string | null {
  const c = compacto(valor);
  if (!c) return '';
  const re = cuadrito === 'via' ? RE_VIA : cuadrito === 'placa' ? RE_PLACA : RE_FINAL;
  const m = re.exec(c);
  if (!m) return null;
  const numero = String(Number(m[1]));            // «05» → «5»
  let t = numero + (m[2] || '');
  if (m[3]) t += ' BIS' + (m[4] ? ' ' + m[4] : '');
  if (m[5]) t += ' ' + m[5];
  return t;
}

export interface NumerosDir { num1: string; num2: string; num3: string; }

/** Los tres cuadritos en forma canónica, o null si alguno está escrito pero no vale. */
export function normalizarNumerosDir(p: NumerosDir): NumerosDir | null {
  const num1 = normalizarNumeroDir(p.num1, 'via');
  const num2 = normalizarNumeroDir(p.num2, 'placa');
  const num3 = normalizarNumeroDir(p.num3, 'final');
  if (num1 === null || num2 === null || num3 === null) return null;
  return { num1, num2, num3 };
}

export const MENSAJE_NUMERO_DIR =
  'Revise los números: van con su letra o «BIS» si la tienen (12, 12A, 12 BIS, 7A BIS B, 50 SUR).';

/** Mensaje para mostrar bajo la dirección si algún cuadrito escrito no vale; '' si todo bien. */
export function errorNumerosDir(p: NumerosDir): string {
  return normalizarNumerosDir(p) ? '' : MENSAJE_NUMERO_DIR;
}

/**
 * Lo que va después de la vía en el texto guardado → los tres números + complemento.
 * Lee el canónico y también lo guardado antes («12BIS», «12 A», «5 SUR»). null si no tiene la
 * forma «N1 # N2-N3 …» o algún número no vale (quien llama lo deja como descripción).
 *   '12 BIS A # 5B-30 CASA 2' → { num1: '12 BIS A', num2: '5B', num3: '30', comp: 'CASA 2' }
 */
export function leerPlacaDir(resto: string): (NumerosDir & { comp: string }) | null {
  const v = String(resto ?? '').toUpperCase().replace(/\s+/g, ' ').trim();
  const m = /^([^#]+?)\s*#\s*([^#-]+?)\s*-\s*(\d{1,3}(?:\s?[A-Z](?![A-Z0-9]))?)(?![A-Z0-9])\s*(.*)$/.exec(v);
  if (!m) return null;
  const n = normalizarNumerosDir({ num1: m[1], num2: m[2], num3: m[3] });
  if (!n || !n.num1 || !n.num2 || !n.num3) return null;
  return { ...n, comp: (m[4] || '').trim() };
}
