/**
 * OFICINAS QUE SELECCIÓN OFRECE EN EL PORTAL — lógica pura (pedido #3, 24-sep-2026:
 * "quitar ANDES y MONTEVERDE").
 *
 * La fuente es `GET /gestion_admin/sedes/public/?seleccion=1` (ms-auth-admin V129: solo
 * `activa = 1 AND opera_seleccion = 1`). ANDES y MONTE_VERDE siguen ACTIVAS —hay usuarios
 * con esas sedes y Turnos, Nómina e Incapacidades las usan—, por eso el filtro es el flag
 * `opera_seleccion` y no `activa`.
 *
 * Lo ya registrado con esas oficinas se respeta: si un borrador o una ficha vieja trae
 * ANDES, la opción se conserva en la lista para que el campo no quede en blanco
 * (`conservarOficinaActual`).
 */

/**
 * Respaldo cuando el endpoint falla o aún no está desplegado: las mismas oficinas que
 * había en las listas fijas, SIN ANDES ni MONTE_VERDE. Todas tienen rango de numeración de
 * contratos (`CodigoContrato.NUMERO_POR_OFICINA` en ms-hr).
 */
export const OFICINAS_RESPALDO: readonly string[] = [
  'ADMINISTRATIVOS',
  'BOSA',
  'CARTAGENITA',
  'FACA_PRIMERA',
  'FACA_PRINCIPAL',
  'FONTIBÓN',
  'FORANEOS',
  'FUNZA',
  'MADRID',
  'ROSAL',
  'SOACHA',
  'SOTAQUIRA',
  'SUBA',
  'TOCANCIPÁ',
  'USME',
  'VIRTUAL',
  'ZIPAQUIRÁ',
];

/**
 * Defensa por si responde un backend anterior a V129, que ignora `?seleccion=1` y devuelve
 * todas las activas. Es el mismo conjunto que `CodigoContrato.OFICINAS_FUERA_DE_SELECCION`.
 */
export const FUERA_DE_SELECCION: readonly string[] = ['ANDES', 'MONTE_VERDE'];

/**
 * Sedes activas que NO reciben aspirantes: PRINCIPAL no tiene rango de numeración de
 * contratos (`NUMERO_POR_OFICINA`), así que un aspirante inscrito ahí terminaría en un
 * contrato sin código. Nunca se ha usado como oficina de entrevista. Si algún día recibe
 * aspirantes, basta con quitarla de aquí (y darle rango en ms-hr).
 */
export const NO_OFRECER_EN_PORTAL: readonly string[] = ['PRINCIPAL'];

/**
 * Clave para comparar oficinas sin importar tildes, "_", espacios ni mayúsculas:
 * 'Monte Verde' / 'MONTE_VERDE' / 'monteverde' → 'MONTEVERDE'.
 */
export function claveOficina(valor: unknown): string {
  return String(valor ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '');
}

const CLAVES_EXCLUIDAS = new Set([...FUERA_DE_SELECCION, ...NO_OFRECER_EN_PORTAL].map(claveOficina));

interface SedePublica {
  nombre?: unknown;
  activa?: unknown;
  opera_seleccion?: unknown;
}

function esFalso(v: unknown): boolean {
  return v === false || v === 0 || v === '0' || v === 'false';
}

/** Acepta el arreglo plano o la forma paginada `{ results: [...] }`. */
function comoLista(data: unknown): SedePublica[] {
  if (Array.isArray(data)) return data as SedePublica[];
  const results = (data as { results?: unknown } | null)?.results;
  return Array.isArray(results) ? (results as SedePublica[]) : [];
}

/**
 * Nombres (tal cual en `db_admin.sede`), sin repetir y ordenados, de las sedes que el
 * portal puede ofrecer. Vacío si la respuesta no trae nada utilizable (el llamador usa
 * entonces `OFICINAS_RESPALDO`).
 */
export function nombresOficinasSeleccion(data: unknown): string[] {
  const vistos = new Set<string>();
  const out: string[] = [];
  for (const s of comoLista(data)) {
    if (!s || typeof s !== 'object') continue;
    const nombre = String(s.nombre ?? '').trim();
    const clave = claveOficina(nombre);
    if (!clave || vistos.has(clave) || CLAVES_EXCLUIDAS.has(clave)) continue;
    if (esFalso(s.activa) || esFalso(s.opera_seleccion)) continue;
    vistos.add(clave);
    out.push(nombre);
  }
  return out.sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' }));
}

/**
 * La lista a mostrar para un campo que YA tiene `actual`: si ese valor no está (un registro
 * viejo con ANDES, p. ej.), se agrega al final para que el desplegable no quede en blanco ni
 * se pierda el dato. Devuelve la MISMA lista si no hay nada que agregar.
 */
export function conservarOficinaActual(lista: readonly string[], actual: unknown): string[] {
  const v = String(actual ?? '').trim();
  const base = lista as string[];
  if (!v) return base;
  const clave = claveOficina(v);
  return base.some((o) => claveOficina(o) === clave) ? base : [...base, v];
}

/**
 * Opciones de oficina memoizadas: el getter de un componente la llama en cada detección de
 * cambios, y devolver un arreglo nuevo cada vez hace que el desplegable se repinte sin razón.
 */
export class OpcionesOficina {
  private base: string[];
  private ultimaActual: string | null = null;
  private cache: string[] | null = null;

  constructor(base: readonly string[] = OFICINAS_RESPALDO) {
    this.base = [...base];
  }

  /** Cambia la lista base (llegó la del endpoint). Una lista vacía se ignora. */
  fijarBase(lista: readonly string[]): void {
    if (!lista.length) return;
    this.base = [...lista];
    this.cache = null;
  }

  get lista(): readonly string[] {
    return this.base;
  }

  para(actual: unknown): string[] {
    const v = String(actual ?? '').trim();
    if (this.cache && this.ultimaActual === v) return this.cache;
    this.ultimaActual = v;
    this.cache = conservarOficinaActual(this.base, v);
    return this.cache;
  }
}
