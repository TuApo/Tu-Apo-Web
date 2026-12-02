/**
 * Espera entre envíos de código al correo (24-nov-2026).
 *
 * <p>Quien no ve llegar el código en unos segundos pulsa «Enviar código» otra vez, y otra. Cada
 * envío nuevo ANULA el anterior (ms-auth-admin), así que luego teclea el del primer correo y le
 * sale «no es correcto»; y a los 3 envíos en 15 minutos se queda sin código. Tras un envío el
 * botón queda apagado {@link ESPERA_REENVIO_S} segundos con un contador a la vista.
 *
 * <p>La espera es por destino (documento + correo): si la persona corrige el correo, el nuevo
 * sale enseguida. Vive en memoria: recargar la página la borra, y para eso sigue el tope del
 * backend.
 */
export const ESPERA_REENVIO_S = 60;

export class EsperaReenvio {
  private readonly hasta = new Map<string, number>();

  constructor(private readonly segundos = ESPERA_REENVIO_S) {}

  /** Clave del destino: mismas mayúsculas/espacios = mismo destino. */
  static clave(...partes: (string | null | undefined)[]): string {
    return partes.map(p => String(p ?? '').trim().toLowerCase()).join('|');
  }

  /** Se acaba de mandar un código a `clave`. */
  marcar(clave: string, ahora = Date.now()): void {
    this.hasta.set(clave, ahora + this.segundos * 1000);
  }

  /** Segundos que faltan para poder pedir otro (0 = ya puede). */
  restantes(clave: string, ahora = Date.now()): number {
    const h = this.hasta.get(clave);
    if (!h) return 0;
    const s = Math.ceil((h - ahora) / 1000);
    if (s <= 0) { this.hasta.delete(clave); return 0; }
    return s;
  }

  /** ¿Queda alguna espera corriendo? (para apagar el reloj cuando no hace falta). */
  algunaActiva(ahora = Date.now()): boolean {
    for (const h of this.hasta.values()) if (h > ahora) return true;
    return false;
  }

  /** Olvida la espera de `clave` (p. ej. el envío falló y no salió ningún correo). */
  olvidar(clave: string): void {
    this.hasta.delete(clave);
  }
}

/** 45 → «0:45»; 60 → «1:00». */
export function formatoEspera(segundos: number): string {
  const s = Math.max(0, Math.ceil(segundos));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
