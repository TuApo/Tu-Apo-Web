import {
  Component,
  EventEmitter,
  Input,
  OnDestroy,
  Output,
  ViewChild,
  ElementRef,
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Inject,
  PLATFORM_ID,
} from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import Swal from 'sweetalert2';
import { FotoAceptada, RevisionFoto } from '../revision-foto/revision-foto';
import { FotoCarnetService } from '../../services/foto-carnet/foto-carnet.service';
import { RATIO_CARNET } from '../../services/foto-carnet/foto-carnet.util';

/**
 * Captura de la foto del candidato (tipo carné): cámara frontal con guía oval
 * o archivo del dispositivo, y ejemplo gráfico de cómo debe verse.
 *
 * Desde el 27-sep la foto no se recorta a ciegas al centro: pasa por la
 * revisión (`app-revision-foto`), que la recorta a la cara en 3:4 (600×800),
 * le pone el fondo blanco y la manda a verificar por IA. Solo cuando la
 * revisión la acepta se emite el `File`.
 *
 * NO sube nada: emite el `File` al padre, que decide cuándo enviarlo (la foto
 * de biometría exige que el candidato ya exista en el sistema, así que el
 * formulario la sube al finalizar el registro).
 */
@Component({
  selector: 'app-captura-foto',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, MatIconModule, MatButtonModule, RevisionFoto],
  templateUrl: './captura-foto.html',
  styleUrl: './captura-foto.css',
})
export class CapturaFoto implements OnDestroy {
  @ViewChild('video') videoRef?: ElementRef<HTMLVideoElement>;
  @ViewChild('archivo') archivoRef?: ElementRef<HTMLInputElement>;

  /** Solo para nombrar el archivo emitido (foto_<cedula>.jpg). */
  @Input() cedula = '';

  /** Habilita los botones; el padre decide cuándo se puede capturar. */
  @Input() habilitado = true;

  /** File listo (o null si se repite/limpia). El padre lo sube cuando toque. */
  @Output() archivoListo = new EventEmitter<File | null>();

  readonly ratioFoto = RATIO_CARNET;

  private readonly isBrowser: boolean;

  /** Vista previa de la foto ya recortada. */
  preview: string | null = null;

  visorAbierto = false;
  camaraLista = false;
  videoRatio = 3 / 4;
  procesando = false;

  /** Captura en revisión (recorte + fondo blanco + IA); null = sin revisión abierta. */
  enRevision: HTMLCanvasElement | HTMLImageElement | null = null;
  /** De dónde vino la captura en revisión: "Volver a tomar" repite por la misma vía. */
  private origenRevision: 'camara' | 'archivo' = 'camara';

  /** La cámara frontal se ve en espejo (como un espejo real) pero la foto se
   *  guarda SIN espejo, que es como quedan las fotos de documento. */
  espejo = true;

  private stream: MediaStream | null = null;

  constructor(
    private cdr: ChangeDetectorRef,
    @Inject(PLATFORM_ID) platformId: Object,
    private fotoCarnet: FotoCarnetService,
  ) {
    this.isBrowser = isPlatformBrowser(platformId);
  }

  ngOnDestroy(): void {
    this.apagarCamara();
  }

  get tieneFoto(): boolean {
    return !!this.preview;
  }

  // ───────────────────────── Cámara ─────────────────────────

  async abrirCamara(): Promise<void> {
    if (!this.isBrowser || !this.habilitado) return;

    this.visorAbierto = true;
    this.camaraLista = false;
    this.cdr.markForCheck();
    // Los modelos del recorte y del fondo blanco bajan mientras la persona se acomoda.
    this.fotoCarnet.precargar();

    try {
      this.apagarCamara();
      // `user` = cámara frontal: la persona se toma la foto a sí misma viéndose
      // en pantalla, como en cualquier registro con selfie.
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'user' },
          width: { ideal: 1920 },
          height: { ideal: 1920 },
        },
        audio: false,
      });

      this.espejo = true;
      this.cdr.detectChanges();
      const video = this.videoRef?.nativeElement;
      if (!video) throw new Error('No se pudo iniciar la vista de la cámara.');

      video.srcObject = this.stream;
      await video.play();
    } catch (e: any) {
      console.error('[captura-foto] cámara:', e);
      this.apagarCamara();
      this.visorAbierto = false;
      Swal.fire({
        icon: 'error',
        title: 'No se pudo abrir la cámara',
        html: `<p style="text-align:left">Revise que el navegador tenga permiso para usar la cámara.</p>
               <p style="text-align:left;font-size:13px;color:#6b7280;margin-top:10px;">
                 También puede subir una foto desde el dispositivo con el botón <b>Subir foto</b>.</p>`,
        confirmButtonColor: '#111827',
      });
    } finally {
      this.cdr.markForCheck();
    }
  }

  onVideoListo(): void {
    const v = this.videoRef?.nativeElement;
    if (v?.videoWidth && v.videoHeight) {
      this.videoRatio = v.videoWidth / v.videoHeight;
      this.camaraLista = true;
      this.cdr.markForCheck();
    }
  }

  cancelarCaptura(): void {
    this.apagarCamara();
    this.visorAbierto = false;
    this.cdr.markForCheck();
  }

  private apagarCamara(): void {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.camaraLista = false;
  }

  /**
   * Congela el fotograma COMPLETO y lo pasa a la revisión, que recorta a la cara
   * (ya no se recorta a ciegas el centro: si la persona quedaba corrida, la cara
   * salía cortada).
   */
  async tomarFoto(): Promise<void> {
    const video = this.videoRef?.nativeElement;
    if (!video || !video.videoWidth) return;

    this.procesando = true;
    this.cdr.markForCheck();

    try {
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('canvas no disponible');
      // Sin espejo: la vista previa en vivo se espeja solo con CSS.
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

      this.apagarCamara();
      this.visorAbierto = false;
      this.abrirRevision(canvas, 'camara');
    } catch (e) {
      console.error('[captura-foto] captura:', e);
      Swal.fire('Error', 'No se pudo tomar la foto. Intente de nuevo.', 'error');
    } finally {
      this.procesando = false;
      this.cdr.markForCheck();
    }
  }

  // ───────────────────── Subir desde archivo ─────────────────────

  pedirArchivo(): void {
    if (!this.habilitado) return;
    this.archivoRef?.nativeElement.click();
  }

  async onArchivo(ev: Event): Promise<void> {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    if (!/^image\//.test(file.type)) {
      Swal.fire('Archivo inválido', 'Seleccione una imagen (su foto).', 'warning');
      return;
    }

    this.procesando = true;
    this.cdr.markForCheck();

    try {
      // Mismo camino que la cámara: recorte a la cara, fondo blanco y verificación.
      const img = await this.cargarImagen(file);
      this.abrirRevision(img, 'archivo');
    } catch (e) {
      console.error('[captura-foto] archivo:', e);
      Swal.fire('Error', 'No se pudo leer la imagen.', 'error');
    } finally {
      this.procesando = false;
      this.cdr.markForCheck();
    }
  }

  private cargarImagen(file: File): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('imagen ilegible')); };
      img.src = url;
    });
  }

  // ───────────────────── Revisión (recorte + fondo blanco + IA) ─────────────────────

  private abrirRevision(fuente: HTMLCanvasElement | HTMLImageElement, origen: 'camara' | 'archivo'): void {
    this.origenRevision = origen;
    this.enRevision = fuente;
    this.cdr.markForCheck();
  }

  /** La revisión la dio por buena (o dejó pasar porque la IA no respondió). */
  onFotoAceptada(ev: FotoAceptada): void {
    this.enRevision = null;
    this.preview = ev.dataUrl;
    this.archivoListo.emit(ev.archivo);
    this.cdr.markForCheck();
  }

  /** "Volver a tomar": por la misma vía por la que llegó (cámara o archivo). */
  onRepetirRevision(): void {
    this.enRevision = null;
    this.cdr.markForCheck();
    if (this.origenRevision === 'archivo') this.pedirArchivo();
    else void this.abrirCamara();
  }

  onCancelarRevision(): void {
    this.enRevision = null;
    this.cdr.markForCheck();
  }

  repetir(): void {
    this.preview = null;
    this.archivoListo.emit(null);
    this.cdr.markForCheck();
  }
}
