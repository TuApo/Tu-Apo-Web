import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  OnInit,
  PLATFORM_ID,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { Subscription } from 'rxjs';
import { FotoCarnetService, FotoProcesada } from '../../services/foto-carnet/foto-carnet.service';
import { VerificacionFotoService } from '../../services/foto-carnet/verificacion-foto.service';
import {
  EstadoVerificacion,
  RECHAZOS_PARA_CONSEJOS,
  ResultadoVerificacion,
  consejosPorRechazo,
} from '../../services/foto-carnet/foto-carnet.util';

/** Lo que recibe el formulario cuando la persona acepta la foto. */
export interface FotoAceptada {
  /** JPEG 600×800 (fondo blanco si se pudo). */
  dataUrl: string;
  archivo: File;
  /** Cómo quedó la verificación: `apta`, o por qué se dejó pasar sin serlo. */
  verificacion: EstadoVerificacion;
  puntaje: number | null;
}

type Fase = 'procesando' | 'verificando' | 'resultado' | 'error';
type EstadoPaso = 'pendiente' | 'activo' | 'ok' | 'mal' | 'omitido';

/** Segundos antes de poder reintentar tras un 429. */
const ESPERA_REINTENTO_S = 10;
/** Tras este número de 429 seguidos se deja continuar sin verificar. */
const MAX_ESPERAS = 2;

/**
 * REVISIÓN DE LA FOTO TIPO CARNÉ (portal del aspirante).
 *
 * Recibe el fotograma o el archivo tal cual y hace, a la vista de la persona:
 *  1. recorte 3:4 a la cara (600×800),
 *  2. fondo blanco,
 *  3. verificación por IA.
 * Solo con la IA conforme se habilita "Continuar". Si la IA dice que no, muestra los motivos y
 * "Volver a tomar". Si la IA no responde (apagada, error, 15 s), deja continuar con aviso:
 * una caída de la IA no puede dejar a nadie sin postularse.
 *
 * No sube nada: emite `usar` con el archivo listo y el formulario decide cuándo subirlo.
 */
@Component({
  selector: 'app-revision-foto',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './revision-foto.html',
  styleUrl: './revision-foto.css',
})
export class RevisionFoto implements OnInit, AfterViewInit {
  /** Fotograma SIN espejo (canvas) o imagen del archivo. */
  readonly fuente = input.required<HTMLCanvasElement | HTMLImageElement>();
  /** Cédula, si ya se conoce: la IA la guarda con la verificación y nombra el archivo. */
  readonly cedula = input<string | null | undefined>('');
  /** Color principal de los botones (cada formulario tiene su marca). */
  readonly acento = input('#111827');

  readonly usar = output<FotoAceptada>();
  readonly repetir = output<void>();
  readonly cancelar = output<void>();

  private readonly procesador = inject(FotoCarnetService);
  private readonly verificador = inject(VerificacionFotoService);
  private readonly esNavegador = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly destroyRef = inject(DestroyRef);
  private readonly tarjeta = viewChild<ElementRef<HTMLElement>>('tarjeta');

  readonly fase = signal<Fase>('procesando');
  /** Paso del procesamiento local en curso, para la lista de pasos. */
  readonly pasoLocal = signal<'rostro' | 'fondo'>('rostro');
  readonly foto = signal<FotoProcesada | null>(null);
  readonly verif = signal<ResultadoVerificacion | null>(null);
  readonly errorLocal = signal('');
  /** Segundos que faltan para poder reintentar tras un 429. */
  readonly cuenta = signal(0);
  readonly rechazos = signal(0);

  private esperas = 0;
  private sub: Subscription | null = null;
  private reloj: ReturnType<typeof setInterval> | null = null;

  /**
   * Solo dos salidas dejan continuar: la IA la aprobó, o la IA no estaba (caída, error, 15 s,
   * dos 429 seguidos). Un rechazo de la IA NUNCA deja pasar: hay que volver a tomarla.
   */
  readonly puedeContinuar = computed(() => {
    const f = this.foto();
    if (this.fase() !== 'resultado' || !f) return false;
    // Sin recorte a la cara o sin fondo blanco nunca pasa (ms-hr también lo rechaza al subirla).
    if (!f.recorteAlRostro || !f.fondoBlanco || f.muyCerca) return false;
    const e = this.verif()?.estado;
    return e === 'apta' || e === 'sin_verificar';
  });

  readonly textoContinuar = computed(() =>
    this.verif()?.estado === 'sin_verificar' ? 'Continuar con esta foto' : 'Continuar',
  );

  /**
   * Tras varios rechazos seguidos, consejos concretos de CÓMO tomarla según lo que la IA vio
   * ("quítese la gorra", "busque más luz", "mire de frente"): repetir los motivos no ayuda a
   * quien ya lo intentó dos veces.
   */
  readonly consejosIA = computed(() => {
    const v = this.verif();
    if (v?.estado !== 'no_apta' || this.rechazos() < RECHAZOS_PARA_CONSEJOS) return [] as string[];
    return consejosPorRechazo(v);
  });

  readonly titulo = computed(() => {
    if (this.fase() === 'error') return 'Tomemos la foto otra vez';
    const e = this.verif()?.estado;
    if (this.fase() === 'resultado' && e === 'apta') return '¡Su foto quedó bien!';
    if (this.fase() === 'resultado' && e === 'no_apta') return 'Hay que tomarla de nuevo';
    return 'Revisemos su foto';
  });

  /** Consejos locales; solo se muestran si la foto no quedó aprobada. */
  readonly consejos = computed(() => {
    const f = this.foto();
    if (!f || this.verif()?.estado === 'apta') return [] as string[];
    const c = [...f.avisos];
    if (!f.fondoBlanco) c.push('En este teléfono no se pudo poner el fondo blanco: tómese la foto delante de una pared clara y lisa.');
    return c;
  });

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.sub?.unsubscribe();
      this.pararReloj();
    });
  }

  ngOnInit(): void {
    this.rechazos.set(this.procesador.rechazosIA);
    if (this.esNavegador) void this.procesar();
  }

  ngAfterViewInit(): void {
    // Foco en el diálogo: el lector de pantalla anuncia el título y Tab no se queda detrás.
    if (this.esNavegador) this.tarjeta()?.nativeElement.focus();
  }

  estadoPaso(paso: 'recorte' | 'fondo' | 'ia'): EstadoPaso {
    const fase = this.fase();
    const f = this.foto();
    if (paso === 'recorte') {
      if (fase === 'error' && !f) return 'mal';
      if (!f) return this.pasoLocal() === 'rostro' ? 'activo' : 'ok';
      return f.recorteAlRostro ? 'ok' : 'mal';
    }
    if (paso === 'fondo') {
      if (fase === 'error' && (!f || !f.recorteAlRostro)) return 'pendiente';
      if (!f) return this.pasoLocal() === 'fondo' ? 'activo' : 'pendiente';
      return f.fondoBlanco ? 'ok' : 'mal';
    }
    if (fase === 'verificando') return 'activo';
    if (fase !== 'resultado') return 'pendiente';
    switch (this.verif()?.estado) {
      case 'apta': return 'ok';
      case 'no_apta': return 'mal';
      case 'espera': return 'pendiente';
      default: return 'omitido';
    }
  }

  // ───────────────────────── Flujo ─────────────────────────

  private async procesar(): Promise<void> {
    this.fase.set('procesando');
    try {
      const f = await this.procesador.procesar(this.fuente(), (p) => this.pasoLocal.set(p));
      // Foto de carné ESTRICTA (4-nov): sin la cara recortada o sin el fondo blanco la foto
      // queda descartada aquí mismo, sin preguntarle a la IA. Antes seguía "a ver qué decía".
      const bloqueo = !f.recorteAlRostro
        ? 'No logramos ubicar su cara para hacer la foto de carné. Póngase de frente, con la cara completa dentro del óvalo y buena luz, y tómela de nuevo.'
        : f.muyCerca
          ? 'Está muy cerca de la cámara. Aleje el teléfono (con el brazo estirado) hasta que toda su cabeza quepa en el óvalo y se vean sus hombros, y tómela de nuevo.'
        : (f.rostros ?? 1) > 1
          ? 'Aparece más de una persona. En la foto debe estar solo usted.'
          : !f.fondoBlanco
            ? 'No pudimos ponerle el fondo blanco a la foto. Tómela de nuevo delante de una pared clara y lisa, con buena luz.'
            : '';
      if (bloqueo) {
        this.foto.set(f);
        this.errorLocal.set(bloqueo);
        this.fase.set('error');
        return;
      }
      this.foto.set(f);
      this.verificar();
    } catch (e: any) {
      const codigo = String(e?.message || '');
      this.errorLocal.set(
        codigo === 'SIN_ROSTRO'
          ? 'No encontramos su cara en la foto. Póngase de frente, con buena luz, y tómela de nuevo.'
          : codigo === 'VARIOS_ROSTROS'
            ? 'Aparece más de una persona. En la foto debe estar solo usted.'
            : 'No pudimos procesar la foto. Intente de nuevo.',
      );
      this.fase.set('error');
    }
  }

  private verificar(): void {
    const f = this.foto();
    if (!f) return;
    this.fase.set('verificando');
    this.sub?.unsubscribe();
    this.sub = this.verificador.verificar(f.dataUrl, this.cedula()).subscribe((r) => {
      if (r.estado === 'espera') {
        this.esperas++;
        if (this.esperas >= MAX_ESPERAS) {
          // Dos veces "espere": ya no es un pico momentáneo. Se deja seguir sin verificar.
          r = { ...r, estado: 'sin_verificar' };
        } else {
          this.arrancarCuenta();
        }
      } else {
        this.esperas = 0;
      }
      if (r.estado === 'no_apta') {
        this.procesador.rechazosIA++;
        this.rechazos.set(this.procesador.rechazosIA);
      }
      this.verif.set(r);
      this.fase.set('resultado');
    });
  }

  reintentar(): void {
    if (this.cuenta() > 0) return;
    this.verificar();
  }

  continuar(): void {
    const f = this.foto();
    const v = this.verif();
    if (!f || !v || !this.puedeContinuar()) return;
    const archivo = this.aArchivo(f.dataUrl);
    if (!archivo) return;
    this.procesador.rechazosIA = 0;
    this.usar.emit({ dataUrl: f.dataUrl, archivo, verificacion: v.estado, puntaje: v.puntaje });
  }

  // ───────────────────────── Utilidades ─────────────────────────

  private arrancarCuenta(): void {
    this.pararReloj();
    this.cuenta.set(ESPERA_REINTENTO_S);
    this.reloj = setInterval(() => {
      const n = this.cuenta() - 1;
      this.cuenta.set(Math.max(0, n));
      if (n <= 0) this.pararReloj();
    }, 1000);
  }

  private pararReloj(): void {
    if (this.reloj) clearInterval(this.reloj);
    this.reloj = null;
  }

  /**
   * dataURL → File sin `fetch(data:)`: la CSP del portal no lista `data:` en `connect-src`
   * y el día que pase de Report-Only a obligatoria ese `fetch` se caería.
   */
  private aArchivo(dataUrl: string): File | null {
    try {
      const [cab, b64] = dataUrl.split(',');
      const mime = /data:([^;]+)/.exec(cab)?.[1] || 'image/jpeg';
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const nombre = `foto_${String(this.cedula() || '').trim() || 'candidato'}.jpg`;
      return new File([bytes], nombre, { type: mime });
    } catch {
      return null;
    }
  }
}
