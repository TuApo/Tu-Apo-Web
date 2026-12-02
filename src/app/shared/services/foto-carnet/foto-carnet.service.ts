import { Injectable, PLATFORM_ID, inject } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import {
  CALIDAD_JPEG,
  CABEZA_POR_CAJA,
  FRACCION_CABEZA,
  HOLGURA_ARRIBA_CON_FONDO_BLANCO,
  MetricasCalidad,
  Rect,
  RostroDetectado,
  SALIDA_ALTO,
  SALIDA_ANCHO,
  alfaDesdeFondo,
  coberturaPersona,
  componerSobreBlanco,
  escalarMascara,
  evaluarCalidad,
  mascaraCreible,
  medirCalidad,
  recorteAlRostro,
  recorteCentrado,
  rectEnRecorte,
  suavizarMascara,
} from './foto-carnet.util';

/**
 * Archivos de MediaPipe servidos por el propio portal (`public/mediapipe/**`): la cara no
 * sale del teléfono para recortarla ni para ponerle el fondo blanco.
 *  - wasm: copia de `@mediapipe/tasks-vision@1.0.1/wasm` (tiene que ser la MISMA versión que
 *    el paquete de npm: por eso la dependencia va fija, sin `^`).
 *  - detector: BlazeFace de corto alcance (230 KB), pensado para selfis.
 *  - segmentador: `selfie_multiclass_256x256` (16 MB). Pesa: por eso se precarga al abrir la
 *    cámara, mientras la persona se acomoda, y no al entrar al formulario.
 */
const RUTA_WASM = '/mediapipe/wasm';
const MODELO_ROSTRO = '/mediapipe/models/blaze_face_short_range.tflite';
const MODELO_SEGMENTADOR = '/mediapipe/models/selfie_multiclass_256x256.tflite';

/**
 * Cuánto se espera al segmentador en el momento de procesar. En una conexión lenta los 16 MB
 * pueden tardar: pasado este tiempo la foto sigue SIN fondo blanco (la IA dirá si sirve) y el
 * modelo se sigue descargando para el siguiente intento.
 */
const ESPERA_SEGMENTADOR_MS = 25_000;
const ESPERA_DETECTOR_MS = 15_000;

/** Por debajo de este alto (px de origen) el recorte se amplía demasiado y se ve borroso. */
const ALTO_MINIMO_RECORTE = 240;
/** Lado máximo de la copia de trabajo del fotograma o del archivo. */
const LADO_MAX_ORIGEN = 1920;

export interface FotoProcesada {
  /** JPEG 600×800 listo para subir (con fondo blanco si se pudo). */
  dataUrl: string;
  /** Caras encontradas; `null` = no se pudo buscar (sin detector). */
  rostros: number | null;
  /** El recorte se hizo alrededor de la cara (y no al centro, a ciegas). */
  recorteAlRostro: boolean;
  fondoBlanco: boolean;
  /**
   * La cara estaba tan cerca que el recorte 3x4 no alcanzó a meter la cabeza con los hombros
   * (la cara queda > 15 % más grande que en un carné). Se descarta: de tan cerca la cara sale
   * deformada y la IA la rechaza igual.
   */
  muyCerca: boolean;
  calidad: MetricasCalidad | null;
  /** Consejos locales (luz, nitidez, distancia). No bloquean: decide la IA. */
  avisos: string[];
}

type Fuente = HTMLCanvasElement | HTMLImageElement | HTMLVideoElement;

/**
 * FOTO TIPO CARNÉ EN EL NAVEGADOR: recorte 3:4 a la cara, calidad y fondo blanco.
 *
 * <p>Todo corre en el equipo de la persona con MediaPipe sobre WebAssembly. Si algo no carga
 * (navegador viejo, wasm bloqueado, sin datos), cada paso cae a su plan B —recorte centrado
 * como antes, foto sin fondo blanco— y la captura sigue: esto nunca puede dejar a nadie sin
 * poder tomarse la foto.
 *
 * <p>SSR: el módulo de MediaPipe se importa de forma dinámica y SOLO en el navegador; en el
 * servidor ningún método toca `window` ni `document`.
 */
@Injectable({ providedIn: 'root' })
export class FotoCarnetService {
  private readonly esNavegador = isPlatformBrowser(inject(PLATFORM_ID));

  private detector: any | null = null;
  private segmentador: any | null = null;
  private cargandoDetector: Promise<any | null> | null = null;
  private cargandoSegmentador: Promise<any | null> | null = null;
  private fileset: Promise<any> | null = null;

  /**
   * Rechazos de la IA seguidos en esta visita. Un rechazo nunca deja pasar la foto; tras
   * varios, la revisión da consejos concretos de cómo tomarla (`consejosPorRechazo`). Se
   * reinicia al aceptar una foto.
   */
  rechazosIA = 0;

  /** Capturas seguidas sin cara (o con varias) según el detector local. */
  private fallosDeteccionSeguidos = 0;

  /** Empieza a bajar los modelos sin esperar (al abrir la cámara). */
  precargar(): void {
    if (!this.esNavegador) return;
    void this.obtenerDetector();
    void this.obtenerSegmentador();
  }

  /**
   * Procesa una captura: detecta la cara, recorta 3:4, mide la calidad y pone el fondo blanco.
   *
   * @param fuente fotograma SIN espejo (como debe quedar la foto de documento)
   * @throws Error('SIN_ROSTRO') si el detector funcionó y no encontró ninguna cara
   * @throws Error('VARIOS_ROSTROS') si encontró más de una
   */
  async procesar(fuente: Fuente, alAvanzar?: (paso: 'rostro' | 'fondo') => void): Promise<FotoProcesada> {
    if (!this.esNavegador) throw new Error('Solo en el navegador');
    alAvanzar?.('rostro');

    const dim = this.dimensiones(fuente);
    if (!dim.ancho || !dim.alto) throw new Error('Imagen vacía');

    // Una copia fija del fotograma (el video sigue corriendo mientras se procesa), sin pasar
    // de `LADO_MAX_ORIGEN`: la foto de 12 MP de un celular no aporta nada a una de 600×800 y
    // sí se come la memoria del teléfono.
    const escala = Math.min(1, LADO_MAX_ORIGEN / Math.max(dim.ancho, dim.alto));
    const ancho = Math.round(dim.ancho * escala);
    const alto = Math.round(dim.alto * escala);
    const origen = this.lienzo(ancho, alto);
    const ctxOrigen = origen.getContext('2d')!;
    ctxOrigen.imageSmoothingQuality = 'high';
    ctxOrigen.drawImage(fuente, 0, 0, ancho, alto);

    const avisos: string[] = [];

    // 1) ¿Dónde está la cara?
    const detector = await this.conLimite(this.obtenerDetector(), ESPERA_DETECTOR_MS);
    let rostros: RostroDetectado[] | null = null;
    if (detector) {
      try {
        rostros = this.leerRostros(detector.detect(origen), ancho, alto);
      } catch (e) {
        console.warn('[foto-carnet] el detector falló; recorte centrado:', e);
      }
    }
    if (rostros === null) rostros = await this.rostrosConApiDelNavegador(origen);

    // Sin cara o con varias se pide repetir. Pero el detector también se equivoca (poca luz,
    // un cuadro con una cara en la pared de atrás): a la segunda vez seguida se deja pasar
    // —sin cara, con recorte centrado; con varias, la más grande— y decide la IA.
    const cuantas = rostros?.length ?? -1;
    if (cuantas === 0 || cuantas > 1) {
      this.fallosDeteccionSeguidos++;
      if (this.fallosDeteccionSeguidos < 2) throw new Error(cuantas === 0 ? 'SIN_ROSTRO' : 'VARIOS_ROSTROS');
      if (cuantas === 0) {
        rostros = null;
        avisos.push('No logramos ubicar su cara con claridad: póngase de frente y con buena luz.');
      } else {
        rostros = [...rostros!].sort((a, b) => b.caja.w * b.caja.h - a.caja.w * a.caja.h).slice(0, 1);
        avisos.push('Parece que hay otra cara en la foto: en la foto debe estar solo usted.');
      }
    } else {
      this.fallosDeteccionSeguidos = 0;
    }

    // 2) Se espera al segmentador ANTES de recortar: si va a haber fondo blanco, el recorte
    //    puede salirse un poco por arriba (encima de la cabeza solo hay fondo) y la cara queda a
    //    la altura correcta aunque la persona tenga la cabeza pegada al borde.
    alAvanzar?.('fondo');
    const segmentador = await this.conLimite(this.obtenerSegmentador(), ESPERA_SEGMENTADOR_MS);

    // 3) Recorte 3:4 a 600×800.
    const rostro = rostros?.[0] ?? null;
    const recortar = (holguraArriba: number): Rect =>
      rostro ? recorteAlRostro(rostro, ancho, alto, { holguraArriba }) : recorteCentrado(ancho, alto);
    let recorte = recortar(segmentador ? HOLGURA_ARRIBA_CON_FONDO_BLANCO : 0);
    if (rostro && recorte.h < ALTO_MINIMO_RECORTE) {
      avisos.push('Está muy lejos de la cámara: acérquese un poco para que la cara se vea nítida.');
    }

    const salida = this.lienzo(SALIDA_ANCHO, SALIDA_ALTO);
    const ctx = salida.getContext('2d', { willReadFrequently: true })!;
    this.dibujarRecorte(ctx, origen, recorte);

    // 4) Calidad sobre la zona de la cara (con la foto recién recortada, antes del fondo blanco:
    //    el blanco liso bajaría la nitidez de toda la imagen sin que la cara cambie).
    let calidad: MetricasCalidad | null = null;
    try {
      const zona = rostro
        ? rectEnRecorte(rostro.caja, recorte, SALIDA_ANCHO, SALIDA_ALTO)
        : { x: SALIDA_ANCHO * 0.25, y: SALIDA_ALTO * 0.2, w: SALIDA_ANCHO * 0.5, h: SALIDA_ALTO * 0.45 };
      const datos = ctx.getImageData(0, 0, SALIDA_ANCHO, SALIDA_ALTO).data;
      calidad = medirCalidad(datos, SALIDA_ANCHO, SALIDA_ALTO, zona);
      avisos.push(...evaluarCalidad(calidad));
    } catch (e) {
      console.warn('[foto-carnet] no se pudo medir la calidad:', e);
    }

    // 5) Fondo blanco.
    let fondoBlanco = false;
    if (segmentador) {
      try {
        fondoBlanco = this.pintarFondoBlanco(segmentador, salida, ctx);
      } catch (e) {
        console.warn('[foto-carnet] el segmentador falló; la foto queda sin fondo blanco:', e);
      }
    }
    // Sin fondo blanco, la franja de relleno de arriba quedaría como una banda blanca sobre el
    // fondo real: se vuelve a recortar sin salirse de la imagen.
    if (!fondoBlanco && recorte.y < 0) {
      recorte = recortar(0);
      this.dibujarRecorte(ctx, origen, recorte);
    }

    return {
      dataUrl: salida.toDataURL('image/jpeg', CALIDAD_JPEG),
      rostros: rostros ? rostros.length : null,
      recorteAlRostro: !!rostro,
      fondoBlanco,
      muyCerca: !!rostro && 'fraccionRostro' in recorte
        && (recorte as { fraccionRostro: number }).fraccionRostro > (FRACCION_CABEZA / CABEZA_POR_CAJA) * 1.15,
      calidad,
      avisos,
    };
  }

  // ───────────────────────── Fondo blanco ─────────────────────────

  /**
   * Dibuja el recorte a 600×800 sobre blanco. Si el recorte se sale por arriba (y < 0), el
   * navegador recorta el rectángulo de origen y lo que falta queda del blanco de fondo.
   */
  private dibujarRecorte(ctx: CanvasRenderingContext2D, origen: HTMLCanvasElement, r: Rect): void {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, SALIDA_ANCHO, SALIDA_ALTO);
    ctx.drawImage(origen, r.x, r.y, r.w, r.h, 0, 0, SALIDA_ANCHO, SALIDA_ALTO);
  }

  /** Devuelve true si el fondo quedó blanco; false si la máscara no era creíble. */
  private pintarFondoBlanco(segmentador: any, salida: HTMLCanvasElement, ctx: CanvasRenderingContext2D): boolean {
    const resultado = segmentador.segment(salida);
    try {
      const mascara = resultado?.confidenceMasks?.[0];
      if (!mascara) return false;
      const fondo: Float32Array = mascara.getAsFloat32Array();
      const mw: number = mascara.width;
      const mh: number = mascara.height;

      let alfa = alfaDesdeFondo(fondo);
      if (mw !== SALIDA_ANCHO || mh !== SALIDA_ALTO) {
        alfa = escalarMascara(alfa, mw, mh, SALIDA_ANCHO, SALIDA_ALTO);
      }
      alfa = suavizarMascara(alfa, SALIDA_ANCHO, SALIDA_ALTO, 2);

      if (!mascaraCreible(coberturaPersona(alfa))) {
        console.warn('[foto-carnet] máscara poco creíble; se deja el fondo original');
        return false;
      }

      const img = ctx.getImageData(0, 0, SALIDA_ANCHO, SALIDA_ALTO);
      componerSobreBlanco(img.data, alfa);
      ctx.putImageData(img, 0, 0);
      return true;
    } finally {
      // Las máscaras viven en la memoria del wasm: hay que soltarlas o se acumulan.
      try { resultado?.close?.(); } catch { /* nada */ }
    }
  }

  // ───────────────────────── Rostro ─────────────────────────

  /** Detecciones de MediaPipe → cajas en píxeles con los dos ojos (puntos 0 y 1 de BlazeFace). */
  private leerRostros(r: any, ancho: number, alto: number): RostroDetectado[] {
    const dets: any[] = Array.isArray(r?.detections) ? r.detections : [];
    return dets
      .filter((d) => d?.boundingBox)
      .map((d) => {
        const b = d.boundingBox;
        const k: any[] = Array.isArray(d.keypoints) ? d.keypoints : [];
        const ojos = k.length >= 2
          ? [{ x: k[0].x * ancho, y: k[0].y * alto }, { x: k[1].x * ancho, y: k[1].y * alto }] as RostroDetectado['ojos']
          : null;
        return { caja: { x: b.originX, y: b.originY, w: b.width, h: b.height }, ojos };
      });
  }

  /**
   * Plan B: la API `FaceDetector` del navegador (algunos Chrome). `null` = tampoco existe, y
   * entonces no se sabe si hay cara: se recorta al centro y decide la IA.
   */
  private async rostrosConApiDelNavegador(img: HTMLCanvasElement): Promise<RostroDetectado[] | null> {
    const FD = (window as any).FaceDetector;
    if (!FD) return null;
    try {
      const caras: any[] = await new FD({ fastMode: true, maxDetectedFaces: 3 }).detect(img);
      if (!Array.isArray(caras)) return null;
      return caras.map((c) => {
        const b = c.boundingBox;
        const ojos = (c.landmarks ?? []).filter((l: any) => l?.type === 'eye').map((l: any) => l.locations?.[0]).filter(Boolean);
        return {
          caja: { x: b.x, y: b.y, w: b.width, h: b.height },
          ojos: ojos.length >= 2 ? [ojos[0], ojos[1]] as RostroDetectado['ojos'] : null,
        };
      });
    } catch {
      return null;
    }
  }

  // ───────────────────────── Carga de modelos ─────────────────────────

  private obtenerFileset(): Promise<any> {
    if (!this.fileset) {
      this.fileset = (async () => {
        const vision = await import('@mediapipe/tasks-vision');
        const fs = await vision.FilesetResolver.forVisionTasks(RUTA_WASM);
        return { vision, fs };
      })();
      // Si falla (red caída), que el siguiente intento lo vuelva a probar.
      this.fileset.catch(() => { this.fileset = null; });
    }
    return this.fileset;
  }

  private obtenerDetector(): Promise<any | null> {
    if (this.detector) return Promise.resolve(this.detector);
    if (!this.cargandoDetector) {
      this.cargandoDetector = (async () => {
        try {
          const { vision, fs } = await this.obtenerFileset();
          this.detector = await vision.FaceDetector.createFromOptions(fs, {
            baseOptions: { modelAssetPath: MODELO_ROSTRO, delegate: 'CPU' },
            runningMode: 'IMAGE',
            minDetectionConfidence: 0.5,
          });
          return this.detector;
        } catch (e) {
          console.warn('[foto-carnet] no cargó el detector de rostro:', e);
          return null;
        } finally {
          this.cargandoDetector = null;
        }
      })();
    }
    return this.cargandoDetector;
  }

  private obtenerSegmentador(): Promise<any | null> {
    if (this.segmentador) return Promise.resolve(this.segmentador);
    if (!this.cargandoSegmentador) {
      this.cargandoSegmentador = (async () => {
        try {
          const { vision, fs } = await this.obtenerFileset();
          this.segmentador = await vision.ImageSegmenter.createFromOptions(fs, {
            baseOptions: { modelAssetPath: MODELO_SEGMENTADOR, delegate: 'CPU' },
            runningMode: 'IMAGE',
            outputConfidenceMasks: true,
            outputCategoryMask: false,
          });
          return this.segmentador;
        } catch (e) {
          console.warn('[foto-carnet] no cargó el segmentador (fondo blanco):', e);
          return null;
        } finally {
          this.cargandoSegmentador = null;
        }
      })();
    }
    return this.cargandoSegmentador;
  }

  /** Espera una promesa como máximo `ms`; si se pasa, `null` (la promesa sigue viva por detrás). */
  private conLimite<T>(p: Promise<T | null>, ms: number): Promise<T | null> {
    return new Promise((resolve) => {
      const t = setTimeout(() => resolve(null), ms);
      p.then(
        (v) => { clearTimeout(t); resolve(v); },
        () => { clearTimeout(t); resolve(null); },
      );
    });
  }

  // ───────────────────────── Utilidades de lienzo ─────────────────────────

  private dimensiones(f: Fuente): { ancho: number; alto: number } {
    if (f instanceof HTMLVideoElement) return { ancho: f.videoWidth, alto: f.videoHeight };
    if (f instanceof HTMLImageElement) return { ancho: f.naturalWidth, alto: f.naturalHeight };
    return { ancho: f.width, alto: f.height };
  }

  private lienzo(ancho: number, alto: number): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = ancho;
    c.height = alto;
    return c;
  }
}
