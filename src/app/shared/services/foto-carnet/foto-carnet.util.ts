/**
 * FOTO TIPO CARNÉ — lógica pura (sin DOM, sin Angular, sin MediaPipe).
 *
 * Aquí vive todo lo que se puede probar con números: dónde recortar alrededor de la cara,
 * cuánta luz y cuánta nitidez tiene la foto, cómo se pinta el fondo de blanco a partir de la
 * máscara del segmentador y cómo se lee la respuesta de la verificación por IA. El servicio
 * `FotoCarnetService` solo pone el lienzo y el modelo; las decisiones se toman aquí.
 */

// ═════════════════════════════════════════════════════════════════════
//  Formato de salida
// ═════════════════════════════════════════════════════════════════════

/** Proporción tipo documento: 3 de ancho por 4 de alto. */
export const RATIO_CARNET = 3 / 4;
export const SALIDA_ANCHO = 600;
export const SALIDA_ALTO = 800;
/** Calidad del JPEG final: 600×800 a 0,9 pesa ~80-150 KB, muy lejos del tope de 1,5 MB. */
export const CALIDAD_JPEG = 0.9;

/**
 * Encuadre objetivo:
 *  - la cabeza completa (mentón a coronilla) ocupa ≈58 % del alto de la foto (pedido: 55-60 %);
 *  - la línea de los ojos queda a ≈40 % del alto, medido desde arriba.
 */
export const FRACCION_CABEZA = 0.58;
export const ALTURA_OJOS = 0.40;

/**
 * La caja de BlazeFace (detector de rostro de MediaPipe) va de la frente al mentón y no
 * incluye el pelo. Medido sobre el retrato de prueba de MediaPipe (`portrait.jpg`, 27-sep):
 * caja de 234 px de alto, cabeza (coronilla a mentón) de ≈335 px → 1,43. Con 1,45 la caja
 * termina ocupando 0,58 / 1,45 ≈ 40 % del alto de la foto.
 */
export const CABEZA_POR_CAJA = 1.45;

/**
 * Si no hay puntos de los ojos, se asume que están a esta fracción de la caja, desde arriba
 * (mismo retrato: ojos a 69 px del borde superior de una caja de 234 → 0,29).
 */
export const OJOS_EN_CAJA = 0.3;

/**
 * Cuánto puede salirse el recorte por ARRIBA de la imagen (fracción del alto del recorte)
 * cuando el fondo se va a pintar de blanco: encima de la cabeza solo hay fondo, así que ese
 * trozo se rellena de blanco y la cara queda a la altura correcta aunque la persona se haya
 * tomado la foto con la cabeza pegada al borde. Por los lados y por abajo NO: ahí estarían
 * los hombros, y un hombro cortado en seco se nota.
 */
export const HOLGURA_ARRIBA_CON_FONDO_BLANCO = 0.15;

export interface Rect { x: number; y: number; w: number; h: number; }
export interface Punto { x: number; y: number; }

/** Una cara detectada, en PÍXELES de la imagen de origen. */
export interface RostroDetectado {
  caja: Rect;
  /** Centros de los dos ojos (orden indiferente). */
  ojos?: [Punto, Punto] | null;
}

export interface Recorte extends Rect {
  /** Hubo que mover o encoger el recorte para que cupiera en la imagen. */
  ajustado: boolean;
  /** Alto de la caja del rostro sobre el alto del recorte (0..1). */
  fraccionRostro: number;
}

export interface OpcionesRecorte {
  ratio?: number;
  /** Fracción del alto del recorte que puede quedar por encima de la imagen (0 = nada). */
  holguraArriba?: number;
}

/** Recorte 3:4 centrado, el más grande que cabe: lo que se hacía antes y el plan B sin detector. */
export function recorteCentrado(ancho: number, alto: number, ratio = RATIO_CARNET): Rect {
  let h = alto;
  let w = h * ratio;
  if (w > ancho) {
    w = ancho;
    h = w / ratio;
  }
  return {
    x: Math.round((ancho - w) / 2),
    y: Math.round((alto - h) / 2),
    w: Math.round(w),
    h: Math.round(h),
  };
}

/**
 * Recorte 3:4 alrededor de la cara con el encuadre de una foto de documento.
 *
 * <p>Se ancla en los OJOS (más estables que la caja, que baila con el pelo y la barba): el
 * centro horizontal es el punto medio entre los ojos y la línea de los ojos queda a
 * `ALTURA_OJOS` del borde superior. El tamaño sale de la caja: cabeza ≈ `CABEZA_POR_CAJA`
 * veces la caja, y la cabeza debe ocupar `FRACCION_CABEZA` del alto.
 *
 * <p>Si la persona está muy cerca o pegada a un borde, el recorte ideal se sale de la imagen:
 * se encoge lo justo para que quepa y se corre hacia adentro, y se marca `ajustado`. La única
 * excepción es la franja de arriba cuando hay fondo blanco (`holguraArriba`): ahí el `y`
 * puede quedar negativo y quien dibuja rellena de blanco.
 */
export function recorteAlRostro(
  rostro: RostroDetectado,
  ancho: number,
  alto: number,
  opciones: OpcionesRecorte = {},
): Recorte {
  const ratio = opciones.ratio ?? RATIO_CARNET;
  const holgura = Math.max(0, Math.min(0.5, opciones.holguraArriba ?? 0));
  const { caja } = rostro;
  const ojos = rostro.ojos;

  const cx = ojos ? (ojos[0].x + ojos[1].x) / 2 : caja.x + caja.w / 2;
  const ojosY = ojos ? (ojos[0].y + ojos[1].y) / 2 : caja.y + caja.h * OJOS_EN_CAJA;

  let h = (caja.h * CABEZA_POR_CAJA) / FRACCION_CABEZA;
  let w = h * ratio;
  let ajustado = false;

  // Más grande que la imagen: se encoge conservando la proporción.
  const escala = Math.min(1, ancho / w, alto / h);
  if (escala < 1) {
    w *= escala;
    h *= escala;
    ajustado = true;
  }

  let x = cx - w / 2;
  let y = ojosY - ALTURA_OJOS * h;

  const xMax = ancho - w;
  const yMin = -holgura * h;
  const yMax = alto - h;
  const xAjustada = Math.min(Math.max(x, 0), Math.max(0, xMax));
  const yAjustada = Math.min(Math.max(y, yMin), Math.max(yMin, yMax));
  // Medio píxel de tolerancia: el redondeo no cuenta como "ajuste".
  if (Math.abs(xAjustada - x) > 0.5 || Math.abs(yAjustada - y) > 0.5) ajustado = true;
  x = xAjustada;
  y = yAjustada;

  return {
    x: Math.round(x),
    y: Math.round(y),
    w: Math.round(w),
    h: Math.round(h),
    ajustado,
    fraccionRostro: h > 0 ? caja.h / h : 0,
  };
}

/** Lleva un rectángulo de la imagen de origen a las coordenadas del recorte ya escalado. */
export function rectEnRecorte(r: Rect, recorte: Rect, anchoSalida: number, altoSalida: number): Rect {
  const sx = anchoSalida / recorte.w;
  const sy = altoSalida / recorte.h;
  return {
    x: (r.x - recorte.x) * sx,
    y: (r.y - recorte.y) * sy,
    w: r.w * sx,
    h: r.h * sy,
  };
}

// ═════════════════════════════════════════════════════════════════════
//  Calidad: luz y nitidez
// ═════════════════════════════════════════════════════════════════════

export interface MetricasCalidad {
  /** Luminancia media (0-255) de la zona de la cara. */
  brillo: number;
  /** Varianza del Laplaciano de la zona de la cara: baja = borrosa. */
  nitidez: number;
}

/**
 * Umbrales de aviso. Son CONSEJOS, no bloqueos: quien decide si la foto sirve es la
 * verificación por IA. Se miden sobre la cara ya llevada a 600×800, así que no dependen de
 * la resolución de la cámara.
 *
 * Bajados el 29-oct ("no ser tan estrictos pues hay usuarios que pueden tener celulares con
 * poca camara"): solo avisan de lo evidente.
 */
export const UMBRALES_CALIDAD = {
  brilloMin: 50,
  brilloMax: 235,
  /** Una cámara web decente da 80-400 en la cara; por debajo de 15 se ve movida. */
  nitidezMin: 15,
};

/** Luminancia (Rec. 601) de un búfer RGBA. */
export function luminancia(rgba: ArrayLike<number>, ancho: number, alto: number): Float32Array {
  const n = ancho * alto;
  const lum = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    lum[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
  }
  return lum;
}

/** Recorta y redondea una región a los límites de la imagen. Sin región = la imagen entera. */
function regionValida(ancho: number, alto: number, region?: Rect | null): { x0: number; y0: number; x1: number; y1: number } {
  if (!region) return { x0: 0, y0: 0, x1: ancho, y1: alto };
  const x0 = Math.max(0, Math.floor(region.x));
  const y0 = Math.max(0, Math.floor(region.y));
  const x1 = Math.min(ancho, Math.ceil(region.x + region.w));
  const y1 = Math.min(alto, Math.ceil(region.y + region.h));
  if (x1 - x0 < 3 || y1 - y0 < 3) return { x0: 0, y0: 0, x1: ancho, y1: alto };
  return { x0, y0, x1, y1 };
}

/** Luminancia media de una región (o de toda la imagen). */
export function brilloMedio(lum: Float32Array, ancho: number, alto: number, region?: Rect | null): number {
  const { x0, y0, x1, y1 } = regionValida(ancho, alto, region);
  let suma = 0;
  let n = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      suma += lum[y * ancho + x];
      n++;
    }
  }
  return n ? suma / n : 0;
}

/**
 * Nitidez = varianza del Laplaciano (núcleo de 4 vecinos). Una foto enfocada tiene bordes
 * marcados y el Laplaciano varía mucho; una movida o desenfocada lo deja casi plano.
 */
export function varianzaLaplaciano(lum: Float32Array, ancho: number, alto: number, region?: Rect | null): number {
  const r = regionValida(ancho, alto, region);
  const x0 = Math.max(1, r.x0);
  const y0 = Math.max(1, r.y0);
  const x1 = Math.min(ancho - 1, r.x1);
  const y1 = Math.min(alto - 1, r.y1);
  let suma = 0;
  let suma2 = 0;
  let n = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = y * ancho + x;
      const l = lum[i - ancho] + lum[i + ancho] + lum[i - 1] + lum[i + 1] - 4 * lum[i];
      suma += l;
      suma2 += l * l;
      n++;
    }
  }
  if (!n) return 0;
  const media = suma / n;
  return suma2 / n - media * media;
}

export function medirCalidad(rgba: ArrayLike<number>, ancho: number, alto: number, region?: Rect | null): MetricasCalidad {
  const lum = luminancia(rgba, ancho, alto);
  return {
    brillo: brilloMedio(lum, ancho, alto, region),
    nitidez: varianzaLaplaciano(lum, ancho, alto, region),
  };
}

/** Consejos en lenguaje de la persona que se toma la foto. Vacío = todo bien. */
export function evaluarCalidad(m: MetricasCalidad, u = UMBRALES_CALIDAD): string[] {
  const avisos: string[] = [];
  if (m.brillo < u.brilloMin) avisos.push('La cara se ve oscura: busque más luz, de frente y no a la espalda.');
  else if (m.brillo > u.brilloMax) avisos.push('Hay demasiada luz sobre la cara: aléjese un poco de la ventana o la lámpara.');
  if (m.nitidez < u.nitidezMin) avisos.push('La foto salió movida o borrosa: quédese quieto al tomarla.');
  return avisos;
}

// ═════════════════════════════════════════════════════════════════════
//  Fondo blanco
// ═════════════════════════════════════════════════════════════════════

/** Rampa suave: por debajo de `bajo` es fondo, por encima de `alto` es persona. */
export function rampa(v: number, bajo = 0.35, alto = 0.65): number {
  if (v <= bajo) return 0;
  if (v >= alto) return 1;
  return (v - bajo) / (alto - bajo);
}

/**
 * Alfa de la persona a partir de la confianza de "fondo" del segmentador (categoría 0 de
 * `selfie_multiclass`): todo lo que no es fondo —pelo, piel, ropa, accesorios— es persona.
 */
export function alfaDesdeFondo(confianzaFondo: ArrayLike<number>): Float32Array {
  const n = confianzaFondo.length;
  const alfa = new Float32Array(n);
  for (let i = 0; i < n; i++) alfa[i] = rampa(1 - confianzaFondo[i]);
  return alfa;
}

/** Escalado bilineal de una máscara (el modelo trabaja a 256×256; la foto es de 600×800). */
export function escalarMascara(m: ArrayLike<number>, w0: number, h0: number, w1: number, h1: number): Float32Array {
  const out = new Float32Array(w1 * h1);
  if (w0 === w1 && h0 === h1) {
    for (let i = 0; i < out.length; i++) out[i] = m[i];
    return out;
  }
  const sx = w0 / w1;
  const sy = h0 / h1;
  for (let y = 0; y < h1; y++) {
    const fy = Math.min(h0 - 1, Math.max(0, (y + 0.5) * sy - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(h0 - 1, y0 + 1);
    const dy = fy - y0;
    for (let x = 0; x < w1; x++) {
      const fx = Math.min(w0 - 1, Math.max(0, (x + 0.5) * sx - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(w0 - 1, x0 + 1);
      const dx = fx - x0;
      const a = m[y0 * w0 + x0] * (1 - dx) + m[y0 * w0 + x1] * dx;
      const b = m[y1 * w0 + x0] * (1 - dx) + m[y1 * w0 + x1] * dx;
      out[y * w1 + x] = a * (1 - dy) + b * dy;
    }
  }
  return out;
}

/** Desenfoque de caja separable: suaviza el borde para que el recorte no se vea "de tijera". */
export function suavizarMascara(m: Float32Array, ancho: number, alto: number, radio = 2): Float32Array {
  if (radio <= 0) return Float32Array.from(m);
  const tmp = new Float32Array(m.length);
  const out = new Float32Array(m.length);
  const pasada = (src: Float32Array, dst: Float32Array, horizontal: boolean) => {
    const largo = horizontal ? ancho : alto;
    const lineas = horizontal ? alto : ancho;
    for (let l = 0; l < lineas; l++) {
      for (let k = 0; k < largo; k++) {
        let s = 0;
        let n = 0;
        for (let d = -radio; d <= radio; d++) {
          const q = k + d;
          if (q < 0 || q >= largo) continue;
          s += horizontal ? src[l * ancho + q] : src[q * ancho + l];
          n++;
        }
        dst[horizontal ? l * ancho + k : k * ancho + l] = s / n;
      }
    }
  };
  pasada(m, tmp, true);
  pasada(tmp, out, false);
  return out;
}

/** Fracción de la foto que es persona (media del alfa). */
export function coberturaPersona(alfa: ArrayLike<number>): number {
  if (!alfa.length) return 0;
  let s = 0;
  for (let i = 0; i < alfa.length; i++) s += alfa[i];
  return s / alfa.length;
}

/**
 * ¿La máscara es creíble? En una foto tipo carné la persona ocupa entre un cuarto y casi
 * toda la imagen. Fuera de ese rango el segmentador se equivocó (no vio a nadie, o se
 * comió el fondo) y es mejor devolver la foto sin tocar que una foto mutilada.
 */
export function mascaraCreible(cobertura: number): boolean {
  return cobertura >= 0.12 && cobertura <= 0.95;
}

/**
 * Pinta de blanco lo que no es persona, EN SITIO: `c = α·c + (1-α)·255`.
 * El canal alfa del búfer no se toca (queda opaco).
 */
export function componerSobreBlanco(rgba: Uint8ClampedArray, alfa: ArrayLike<number>): void {
  const n = Math.min(alfa.length, rgba.length >> 2);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const a = alfa[i];
    if (a >= 1) continue;
    const b = (1 - a) * 255;
    rgba[p] = rgba[p] * a + b;
    rgba[p + 1] = rgba[p + 1] * a + b;
    rgba[p + 2] = rgba[p + 2] * a + b;
  }
}

// ═════════════════════════════════════════════════════════════════════
//  Verificación por IA (contrato de POST /gestion_contratacion/biometria/foto/validar)
// ═════════════════════════════════════════════════════════════════════

export interface ChecksFoto {
  un_rostro?: boolean;
  rostro_centrado?: boolean;
  de_frente?: boolean;
  ojos_abiertos?: boolean;
  fondo_blanco?: boolean;
  iluminacion?: boolean;
  nitidez?: boolean;
  sin_gafas_oscuras_ni_gorra?: boolean;
}

/** Respuesta 200 del endpoint, tal cual la define el contrato. */
export interface RespuestaValidarFoto {
  disponible?: boolean;
  apta?: boolean | null;
  puntaje?: number | null;
  motivos?: string[] | null;
  checks?: ChecksFoto | null;
  modelo?: string | null;
}

/**
 *  - `apta`: la IA dice que sirve → se puede continuar.
 *  - `no_apta`: la IA dice que no → motivos y "Volver a tomar".
 *  - `espera`: 429, demasiadas verificaciones desde esta red → reintentar en un momento.
 *  - `sin_verificar`: la IA no está, falló o tardó → se deja continuar con aviso.
 */
export type EstadoVerificacion = 'apta' | 'no_apta' | 'espera' | 'sin_verificar';

export interface ResultadoVerificacion {
  estado: EstadoVerificacion;
  puntaje: number | null;
  motivos: string[];
  checks: ChecksFoto;
  modelo: string | null;
}

/** Qué decirle a la persona por cada comprobación que falló, si la IA no mandó motivos. */
export const MOTIVO_POR_CHECK: Record<keyof ChecksFoto, string> = {
  un_rostro: 'En la foto debe aparecer solo usted.',
  rostro_centrado: 'Centre la cara en la foto.',
  de_frente: 'Mire de frente a la cámara, sin girar la cabeza.',
  ojos_abiertos: 'Mantenga los ojos abiertos.',
  fondo_blanco: 'El fondo debe quedar blanco y parejo: póngase delante de una pared clara.',
  iluminacion: 'Busque mejor luz: la cara se ve oscura o con sombras.',
  nitidez: 'La foto salió borrosa: quédese quieto al tomarla.',
  sin_gafas_oscuras_ni_gorra: 'Quítese la gorra y las gafas oscuras.',
};

/**
 * Rechazos seguidos de la IA a partir de los cuales, además de los motivos, se dan consejos
 * concretos de cómo tomarla. Un rechazo NUNCA deja pasar la foto (lo pidió el usuario: "que
 * la IA confirme que quedó bien y ya puede continuar"); lo único que cambia es la ayuda.
 */
export const RECHAZOS_PARA_CONSEJOS = 2;

/** Consejo práctico por comprobación fallida, y las palabras que lo delatan en un motivo. */
const CONSEJOS: Array<{ check: keyof ChecksFoto; palabras: RegExp; consejo: string }> = [
  { check: 'sin_gafas_oscuras_ni_gorra', palabras: /gorr|sombrer|cachucha|gafa|lente|capucha/i,
    consejo: 'Quítese la gorra, la capucha y las gafas oscuras antes de tomarla.' },
  { check: 'iluminacion', palabras: /luz|ilumin|oscur|sombra|contraluz|brill/i,
    consejo: 'Busque más luz: póngase de frente a una ventana o a una lámpara, nunca de espaldas a ella.' },
  { check: 'de_frente', palabras: /frente|perfil|girad|gir[oó]|inclin|ladead/i,
    consejo: 'Mire de frente a la cámara, con la cabeza derecha y sin girarla.' },
  { check: 'ojos_abiertos', palabras: /ojo|parpad|cerrad/i,
    consejo: 'Mantenga los ojos bien abiertos y mire a la cámara al disparar.' },
  { check: 'nitidez', palabras: /borros|movid|desenfoc|nitid/i,
    consejo: 'Apoye el celular o los codos y quédese quieto un segundo al tomarla.' },
  { check: 'fondo_blanco', palabras: /fondo|pared/i,
    consejo: 'Párese delante de una pared clara y lisa, sin muebles ni cuadros detrás.' },
  { check: 'rostro_centrado', palabras: /centr|cortad|encuadr|lejos|cerca/i,
    consejo: 'Ponga la cara en el centro del óvalo, a un brazo de distancia de la cámara.' },
  { check: 'un_rostro', palabras: /otra persona|varias|m[aá]s de una|acompa/i,
    consejo: 'Tómese la foto solo: que no aparezca nadie más, ni en el fondo.' },
];

/**
 * Consejos concretos a partir de un rechazo: primero los de las comprobaciones en falso, luego
 * los que delaten las palabras de los motivos de la IA. Sin repetir y en un orden estable.
 */
export function consejosPorRechazo(r: Pick<ResultadoVerificacion, 'checks' | 'motivos'> | null | undefined): string[] {
  if (!r) return [];
  const texto = (r.motivos || []).join(' ');
  return CONSEJOS
    .filter((c) => r.checks?.[c.check] === false || c.palabras.test(texto))
    .map((c) => c.consejo);
}

function sinVerificar(): ResultadoVerificacion {
  return { estado: 'sin_verificar', puntaje: null, motivos: [], checks: {}, modelo: null };
}

/**
 * Traduce la respuesta HTTP del endpoint a un estado de la pantalla.
 *
 * <p>La regla de oro: SOLO `apta === true` con `disponible === true` habilita la foto como
 * aprobada, y SOLO `apta === false` la rechaza. Cualquier otra cosa —IA apagada, 404 porque el
 * endpoint aún no existe, 401 del gateway, 500, cuerpo raro— es "no se pudo verificar", que
 * deja continuar: una caída de la IA no puede dejar a nadie sin postularse.
 *
 * @param status código HTTP (0 = sin respuesta / CORS / tiempo agotado)
 */
export function interpretarVerificacion(status: number, cuerpo: unknown): ResultadoVerificacion {
  if (status === 429) return { ...sinVerificar(), estado: 'espera' };
  if (status !== 200 || !cuerpo || typeof cuerpo !== 'object') return sinVerificar();

  const r = cuerpo as RespuestaValidarFoto;
  const checks: ChecksFoto = r.checks && typeof r.checks === 'object' ? r.checks : {};
  const puntaje = typeof r.puntaje === 'number' && isFinite(r.puntaje) ? r.puntaje : null;
  const modelo = typeof r.modelo === 'string' ? r.modelo : null;
  const motivosIa = Array.isArray(r.motivos)
    ? r.motivos.filter((m): m is string => typeof m === 'string' && m.trim().length > 0).map((m) => m.trim())
    : [];

  if (r.disponible !== true) return { ...sinVerificar(), puntaje, checks, modelo };
  if (r.apta === true) return { estado: 'apta', puntaje, motivos: [], checks, modelo };
  if (r.apta !== false) return { ...sinVerificar(), puntaje, checks, modelo };

  // Rechazada: los motivos de la IA mandan; si no mandó ninguno, se deducen de los checks.
  let motivos = motivosIa;
  if (!motivos.length) {
    motivos = (Object.keys(MOTIVO_POR_CHECK) as Array<keyof ChecksFoto>)
      .filter((k) => checks[k] === false)
      .map((k) => MOTIVO_POR_CHECK[k]);
  }
  if (!motivos.length) motivos = ['La foto no cumple los requisitos. Tómela de nuevo siguiendo las indicaciones.'];
  return { estado: 'no_apta', puntaje, motivos, checks, modelo };
}
