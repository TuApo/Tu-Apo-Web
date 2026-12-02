import { ChangeDetectorRef, Component, OnDestroy, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { FormArray, FormControl, FormGroup, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { Meta, Title } from '@angular/platform-browser';
import { firstValueFrom } from 'rxjs';
import Swal from 'sweetalert2';

import { CandidateS } from '../../../../../../shared/services/candidate-s/candidate-s';
import { ParametrizacionS } from '../../services/parametrizacion/parametrizacion-s';
import { ArchivoFicha, ArchivosFicha, CandidatoNewS } from '../../../../../../shared/services/candidato-new/candidato-new-s';
import { mismoNumeroDocumento } from './archivos-ficha';
import { DocumentManagementS } from '../../../../../../shared/services/document-management-s/document-management-s';
import { environment } from '../../../../../../../environments/environment';
import { FotoAceptada, RevisionFoto } from '../../../../../../shared/components/revision-foto/revision-foto';
import { FotoCarnetService } from '../../../../../../shared/services/foto-carnet/foto-carnet.service';
import { OficinasSeleccionService } from '../../../../../../shared/services/oficinas-seleccion/oficinas-seleccion.service';
import { OFICINAS_RESPALDO, claveOficina } from '../../../../../../shared/services/oficinas-seleccion/oficinas-seleccion.util';
import { Encuadre, evaluarEncuadre, mensajeEncuadre } from './encuadre-documento';
import { CuentaAcceso, cuentaExistente } from './cuenta-acceso';
import { AYUDA_ULTIMO_CODIGO, CODIGO_NO_SIRVE, avisoCorreoCompartido, avisoSinCodigoNuevo } from './codigo-acceso';
import { EsperaReenvio, formatoEspera } from './espera-reenvio';
import { AVISO_DATO_REPETIDO, listasConOpciones, otroHijoConMismoDocumento, referenciaConMismoTelefono } from './datos-repetidos';
import { NOMBRES_REFERENCIA, apellidosRepitenNombres, problemaNombreReferencia, referenciaAMedias } from './nombres-referencia';
import { CuadritoDir, errorNumerosDir, leerPlacaDir, normalizarNumeroDir, normalizarNumerosDir } from './direccion-numero';
import {
  ResultadoCredencial, SolicitudCodigo, anexarConCodigo, leerAgregarCredenciales, leerSolicitudCodigo, pasosCodigoConSwal,
} from '../../../../../../shared/services/credencial-codigo/credencial-codigo.util';
import {
  CAMPOS_HIJO, CampoDef, CAPTURAS, CapturaDef, DOMINIOS_CORREO, GRADO_LABEL, GRADO_ORDEN,
  INDICATIVOS_PAIS, MENSAJE_LISTO_ENTREVISTA, PASOS, PasoDef, VIAS_DIRECCION, VIAS_SIN_NUMERO,
  TITULOS_COLOMBIA, gradoPideTitulo, inputmodeDocHijo, nivelSuperiorDeEstudiosExtra, problemaDocumentoHijo,
  tituloDeLista, tituloFijoDelGrado,
} from './form-vacancies-v2.esquema';

interface Opcion { codigo: string; descripcion: string; orden?: number; }

/** Partes de una dirección guiada (RF-009). El control guarda el texto ya compuesto. */
interface PartesDir { via: string; num1: string; num2: string; num3: string; comp: string; libre: string; }

/**
 * Formulario público de vacantes — versión 2.
 *
 * Mismas 138 preguntas del formulario raíz (más 5 que estaban en el modelo pero nunca se
 * llegaron a pintar), pero por pasos, con autoguardado, resumen antes de enviar y errores
 * escritos en lenguaje natural.
 *
 * Dos decisiones de fondo:
 *  1. Las preguntas son DATOS (`form-vacancies-v2.esquema.ts`), no plantilla. La vista es un
 *     renderizador genérico de ~200 líneas en vez de las 1.475 con 40 niveles de anidamiento.
 *  2. NINGUNA lista de opciones vive en el código: todas se leen de Parametrización, así que
 *     se editan desde el módulo y quedan auditadas ahí.
 *
 * OJO: la app corre ZONELESS (`provideZonelessChangeDetection`). Todo cambio de estado dentro
 * de un callback asíncrono necesita `markForCheck()` o la vista no se repinta.
 */
@Component({
  selector: 'app-form-vacancies-v2',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule, RevisionFoto],
  templateUrl: './form-vacancies-v2.html',
  styleUrl: './form-vacancies-v2.css',
})
export class FormVacanciesV2 implements OnInit, OnDestroy {
  /**
   * Los pasos visibles. En el PORTAL se quita "¿Ya se registró antes?" (ver `ngOnInit`): esa
   * persona acaba de entrar con un código, preguntarle otra vez si está registrada no tiene
   * sentido. Es campo y no getter a propósito: un getter que filtra devolvería un array nuevo
   * en cada ciclo de detección de cambios.
   */
  pasos: PasoDef[] = PASOS;
  readonly camposHijo = CAMPOS_HIJO;
  readonly capturas = CAPTURAS;
  readonly vias = VIAS_DIRECCION;

  /** RF-009: partes sueltas de cada dirección guiada, por nombre de campo. */
  partesDir: Record<string, PartesDir> = {};
  /** RF-013: aviso bajo el usuario del correo cuando se intenta escribir el dominio ahí. */
  avisoCorreo = '';
  /** RF-021: capturas ya subidas a gestión documental, para no repetirlas al enviar. */
  private subidas = new Set<string>();
  /** RF-021: estado visible de cada captura ('', 'subiendo', 'guardado', 'error'). */
  estadoImagen: Record<string, '' | 'subiendo' | 'guardado' | 'error'> = {};
  /** Nombre del archivo que ya estaba en la ficha (la hoja de vida vuelve sin bytes). */
  nombreGuardado: Record<string, string> = {};
  /** RF-048: soporte documental de cada hijo, por índice de fila. Opcional. */
  soportesHijo: Record<number, { file: File; nombre: string }> = {};
  private soportesHijoSubidos = new Set<number>();

  form!: FormGroup;
  pasoActual = 0;
  maxPasoVisto = 0;
  enviando = false;
  enviado = false;
  /**
   * 25-nov-2026 (pedido del usuario): el formulario público TERMINA al quedar «listo para su
   * entrevista» (el hito, Tallas). Ahí se crea la cuenta y la segunda parte se llena en
   * tesoro.tuapo.co, en el módulo Aspirante. true = la pantalla final es la de ese cierre.
   */
  primeraParteTerminada = false;
  problemas: string[] = [];
  /** Error concreto de cada campo, para pintarlo DEBAJO del campo y no solo en la lista de arriba. */
  erroresCampo: Record<string, string> = {};

  /** Combobox: qué lista está abierta y qué escribió la persona en cada una. */
  abierto: string | null = null;
  filtro: Record<string, string> = {};

  /** Todas las listas, indexadas por código de catálogo. */
  catalogos: Record<string, Opcion[]> = {};
  /** colombia.json: [{departamento, ciudades[]}] */
  private territorio: any[] = [];
  municipios: Record<string, string[]> = {};

  habeas = false;
  /**
   * Credenciales de la cuenta que se crea al enviar el formulario. Se pintan en la pantalla
   * final: es la única vez que se le pueden mostrar, porque la contraseña se guarda cifrada
   * y después ni el sistema la puede volver a leer.
   */
  cuenta: CuentaAcceso | null = null;
  /** Registro en vuelo: el alta es asíncrona y `irA` puede dispararse dos veces seguidas. */
  private cuentaEnCurso = false;
  /** Para la pantalla final: la cuenta se está creando (se crea al enviar desde el 20-nov-2026). */
  get creandoCuenta(): boolean { return this.cuentaEnCurso; }
  /** El diálogo con los datos de acceso ya se mostró; no se repite en cada paso. */
  private cuentaAvisada = false;
  /** Los antecedentes ya se encolaron en esta sesión; `irA` puede pasar por el hito varias veces. */
  private antecedentesPedidos = false;
  /** Se alcanzó el paso a partir del cual el candidato ya sirve para contratación. */
  listoParaContratacion = false;
  /** Estado del guardado contra la base: '', 'guardando', 'guardado', 'error'. */
  estadoServidor: '' | 'guardando' | 'guardado' | 'error' = '';
  edadConfirmada = false;
  edad: number | null = null;
  empresaNombre = 'TU ALIANZA SAS';
  oficinaBloqueada = false;
  /**
   * Enlace único para las dos temporales (`formulario-vacantes-general`): encabezado con
   * los dos logos y oficina SIEMPRE elegida por el candidato. Se activa por `data.general`
   * de la ruta, no por query param, para que el mismo link sirva en todas las oficinas.
   */
  general = false;
  /**
   * Portada de bienvenida (20-nov-2026, pedido del usuario): lo primero que ve quien abre el
   * formulario es que llenarlo es la etapa que se necesita para ser llamado a entrevista. No es
   * un paso del esquema a propósito: ms-hr cuenta algunos pasos por su posición (foto 4,
   * identidad 7, hijos 11) y uno nuevo al principio correría toda la numeración.
   */
  bienvenida = true;

  /**
   * La portada sale solo al abrir el formulario: no en «Mis datos» (esa persona ya está
   * registrada), ni a quien entró con su código (ya había empezado), ni fuera del primer paso.
   */
  get mostrarBienvenida(): boolean {
    return this.bienvenida && !this.portal && !this.tokenAcceso && !this.enviado && this.pasoActual === 0;
  }

  /** Botón «Comenzar» de la portada. */
  comenzar(): void {
    this.bienvenida = false;
    if (typeof window !== 'undefined') window.scrollTo({ top: 0 });
    this.cdr.markForCheck();
  }
  /**
   * Modo PORTAL (`formulario-mis-datos`): la misma máquina de preguntas, pero como sitio
   * donde el candidato entra a mantener sus datos, no a postularse. Arranca cerrado tras el
   * código al correo y, una vez dentro, guarda en vez de "enviar".
   *
   * Es un modo y no un componente aparte a propósito: duplicar el renderizador significaría
   * que cada pregunta nueva hay que añadirla en dos sitios, y el segundo siempre se olvida.
   */
  portal = false;
  /** Logos del encabezado. En modo general van los dos; si no, la barra solo lleva el nombre. */
  logos: { src: string; alt: string }[] = [];

  /**
   * Token de acceso vigente, si la persona entró con el código de su correo. Hoy solo marca
   * que la sesión está autenticada; el guardado sigue yendo por `by-document-upsert`, que es
   * anónimo por diseño para no dejar fuera a quien llena el formulario por primera vez.
   */
  tokenAcceso: string | null = null;

  // ── Confirmación del correo (paso 'correo', obligatorio) ─────────────────
  /** Correo (en minúscula) que la persona demostró que es suyo. '' = ninguno todavía. */
  correoVerificado = '';
  /** Último envío de código (ms-auth-admin, snake_case). */
  comp: { id: string; correo: string; confirmado: boolean; vigente: boolean; intentos_restantes: number } | null = null;
  compCodigo = '';
  compOcupado = false;
  compMensaje = '';
  compError = '';
  /**
   * El servicio de confirmación no existe en este backend (401/403/404): pasa si el front se
   * despliega antes que ms-auth-admin. Entonces el paso avisa y deja seguir, en vez de dejar
   * a todo el mundo atascado en un paso obligatorio que no puede cumplir.
   */
  compNoDisponible = false;
  /**
   * La cédula ya tiene OTRO correo confirmado y la persona escribió uno nuevo (2026-12-01): para
   * cambiarlo, el backend pide la fecha de expedición (`FECHA_PARA_CAMBIAR_CORREO`) y manda el código
   * al correo nuevo. Se usa el mismo campo de la ficha (`fechaExpedicionCC`), así no la escribe dos
   * veces. Vale para el correo con que se pidió: si lo corrige, se olvida.
   */
  compPideFecha = false;
  private compPideFechaPara = '';
  /**
   * No tiene la fecha (o no coincide) y sigue sin cambiar el correo de su registro (2026-12-01): se le
   * comprueba el que escribió para poder seguir, pero la ficha y la cuenta no cambian (lo hace la oficina).
   */
  private compSinCambio = false;
  /** Sentido del último cambio de paso: para saltar el de correo hacia donde se iba. */
  private avanzando = true;
  /**
   * Paso al que se vuelve tras confirmar el correo cuando se llegó a «Confirme su correo» desde
   * otro sitio (reanudar más adelante, crear la cuenta, enviar). null = el de al lado.
   */
  private trasCorreo: number | null = null;
  /** El diálogo «confirme su correo para crear su cuenta» ya salió (no se repite en bucle). */
  private codigoCuentaOfrecido = false;
  private compSondeo: ReturnType<typeof setInterval> | null = null;
  private readonly urlComprobarCorreo =
    `${environment.apiUrl.replace(/\/$/, '')}/api/v1/auth/candidato/comprobar-correo`;

  /**
   * Vuelve al formulario tras guardar en el portal. El token sigue vivo (30 min), así que no
   * hay que pedir otro código para corregir algo que se acaba de ver mal.
   */
  volverAEditar(): void {
    this.enviado = false;
    this.irA(0);
    this.cdr.markForCheck();
  }

  // ══════════════════════════════════════════════════════════════════
  //  PASO "¿YA SE REGISTRÓ ANTES?"
  // ══════════════════════════════════════════════════════════════════
  /** Lo que la persona teclea en el paso de identificación. */
  idDoc = '';
  idCorreo = '';
  idCodigo = '';
  /** Fase del paso: se pregunta, se pidió el código, o ya se trajeron los datos. */
  /**
   * 'aviso' existe porque hay casos en los que SÍ encontramos a la persona pero no podemos
   * mandarle código —su ficha no tiene correo, el correo lo comparten varios, o ya se pidieron
   * tres hace un momento—. Antes esos casos se quedaban en 'pregunta' con un texto en rojo, y
   * como "Siguiente" vuelve a buscar, la persona no tenía por dónde salir. Ahora ese estado
   * muestra opciones y siempre hay una que avanza.
   */
  idFase: 'pregunta' | 'aviso' | 'codigo' | 'listo' = 'pregunta';
  /** Mensaje del backend y motivo, para pintar las opciones que correspondan. */
  idAviso = '';
  idMotivo = '';
  /** "Su inscripción fue hace X. Le invitamos a continuar para actualizar sus datos." */
  idInvitacion = '';
  /** Buzón (enmascarado) al que salió el código. NO se guarda el nombre: ver el controller. */
  idCorreoDestino = '';
  idOcupado = false;
  idError = '';
  /** Documento con el que se hizo la última búsqueda (para saber si en el aviso escribió otro). */
  private idDocBuscado = '';
  /** Ayuda bajo el campo del código (plantilla). */
  readonly AYUDA_ULTIMO_CODIGO = AYUDA_ULTIMO_CODIGO;

  // ── Espera de 60 s entre códigos (24-nov-2026, ver espera-reenvio.ts) ──────
  // Sin ella la gente pulsaba «Enviar código» varias veces: cada envío anula el anterior y a los
  // 3 en 15 minutos ms-auth-admin deja de mandar. Una espera por destino, compartida entre
  // «¿Ya se registró antes?» y «Entrar con un código» (es el mismo código de acceso).
  private readonly espera = new EsperaReenvio();
  /** Hora con la que se pinta el contador; el reloj solo late mientras alguna espera corre. */
  private ahoraEspera = Date.now();
  private relojEspera: ReturnType<typeof setInterval> | null = null;
  readonly formatoEspera = formatoEspera;

  private claveAcceso(doc: string, correo: string): string {
    return 'acceso|' + EsperaReenvio.clave(doc, correo);
  }
  private get claveCorreo(): string {
    return 'correo|' + EsperaReenvio.clave(String(this.form.get('numeroCedula')?.value || ''), this.correoActual);
  }
  /** Segundos para poder pedir otro código de «Confirme su correo». */
  get esperaCorreo(): number { return this.espera.restantes(this.claveCorreo, this.ahoraEspera); }
  /** Segundos para poder pedir otro código de acceso con el documento/correo escritos. */
  get esperaAcceso(): number {
    return this.espera.restantes(this.claveAcceso(this.idDoc, this.idCorreo), this.ahoraEspera);
  }

  private iniciarEspera(clave: string): void {
    this.espera.marcar(clave);
    this.ahoraEspera = Date.now();
    if (this.relojEspera || typeof window === 'undefined') return;
    this.relojEspera = setInterval(() => {
      this.ahoraEspera = Date.now();
      if (!this.espera.algunaActiva(this.ahoraEspera)) this.pararRelojEspera();
      this.cdr.markForCheck();
    }, 1000);
  }

  private pararRelojEspera(): void {
    if (this.relojEspera) { clearInterval(this.relojEspera); this.relojEspera = null; }
  }

  /**
   * UN SOLO botón: mira si la persona ya está registrada y decide el camino.
   *
   * <p>Registrada → pantalla del código, y al canjearlo se trae toda su ficha.
   * <p>No registrada → sigue al paso siguiente con el documento y el correo ya puestos.
   *
   * <p>La persona nunca elige entre "buscar" y "es mi primera vez": la mitad de quien abre
   * esto no sabe si alguna vez quedó registrado —se postuló hace dos años, o lo inscribió un
   * familiar—, y obligarle a acertar era pedirle un dato que no tiene.
   */
  async continuar(): Promise<void> {
    this.idError = '';
    const doc = this.idDoc.trim();
    const correo = this.idCorreo.trim();
    // Basta con uno: quien no recuerda con qué correo se registró entra con la cédula, y
    // quien no se acuerda del número de su documento entra con el correo.
    if (!doc && !correo) {
      this.idError = 'Escriba su número de documento o su correo.';
      return;
    }
    if (correo && !this.REGLAS['email'].prueba(correo)) {
      this.idError = this.REGLAS['email'].mensaje;
      return;
    }
    if (this.idOcupado) return;   // doble clic / Enter repetido: ya va una petición

    // Hace menos de 60 s salió un código a este mismo documento/correo: pedir otro anularía el
    // que viene en camino. Se va directo a escribirlo (24-nov-2026).
    if (this.espera.restantes(this.claveAcceso(doc, correo)) > 0) {
      this.idFase = 'codigo';
      this.cdr.markForCheck();
      return;
    }

    this.idOcupado = true;
    this.idDocBuscado = doc;
    this.cdr.markForCheck();

    let registrado = false;
    try {
      const r = await firstValueFrom(this.candidatoNewS.solicitarCodigoAcceso(doc, correo));
      registrado = !!r?.registrado;
      this.idCorreoDestino = r?.correo || '';
      this.idAviso = r?.mensaje || '';
      this.idMotivo = r?.motivo || '';
      this.idInvitacion = r?.invitacion || '';
    } catch {
      // Si el servicio no responde no se puede saber, y dejar a la persona atascada sería lo
      // peor: se sigue como primera vez. Lo que ya estuviera registrado se recupera después
      // con "Entrar con un código" o desde la oficina.
      registrado = false;
      this.idMotivo = '';
      this.idInvitacion = '';
    }

    this.idOcupado = false;

    // Registrada pero SIN código nuevo (tope de 3 cada 15 min, o falló el envío): se explica y se
    // dan salidas, en vez de la pantalla del código prometiendo un correo que no sale (23-nov-2026).
    if (registrado && (this.idMotivo === 'limite' || this.idMotivo === 'envio')) {
      this.idAviso = avisoSinCodigoNuevo(this.idMotivo, this.idCorreoDestino);
      this.idFase = 'aviso';
      this.cdr.markForCheck();
      return;
    }

    // Registrada y con código en camino: a escribirlo.
    if (registrado) {
      this.iniciarEspera(this.claveAcceso(doc, correo));
      this.idFase = 'codigo';
      this.cdr.markForCheck();
      return;
    }

    // La encontramos pero no hay forma de mandarle código. No es un error suyo ni un
    // "no existe": se le explica y se le dan salidas.
    if (this.idMotivo === 'sin_correo' || this.idMotivo === 'ambiguo' || this.idMotivo === 'limite') {
      // Correo de varias personas (23-nov-2026): el aviso lleva el campo del documento y el botón
      // «Enviarme el código» ahí mismo; con el documento, ms-hr la encuentra y sale el código.
      if (this.idMotivo === 'ambiguo') this.idAviso = avisoCorreoCompartido(doc);
      this.idFase = 'aviso';
      this.cdr.markForCheck();
      return;
    }

    // Primera vez: adelante sin más ceremonia.
    this.continuarSinCodigo();
  }

  /**
   * Confirma el código y trae la ficha.
   *
   * <p>Son DOS llamadas y fallan por motivos distintos, así que se atrapan por separado. Antes
   * compartían un solo `catch` que siempre decía "el código no es correcto": cuando lo que
   * fallaba era la precarga, se culpaba a un código que había funcionado —y que ya había
   * quedado consumido—, dejando a la persona convencida de que tecleaba mal.
   */
  async traerMisDatos(): Promise<void> {
    this.idError = '';
    const codigo = this.idCodigo.trim();
    if (!codigo) { this.idError = 'Escriba el código que le llegó al correo.'; return; }

    this.idOcupado = true;
    this.cdr.markForCheck();

    // ── 1. El código ────────────────────────────────────────────────
    // Si ya hay token de un intento anterior se reutiliza: el código es de un solo uso y
    // volver a canjearlo fallaría aunque la persona lo hubiera escrito bien.
    let token = this.tokenAcceso;
    if (!token) {
      try {
        const r = await firstValueFrom(
          this.candidatoNewS.verificarCodigoAcceso(this.idDoc.trim(), this.idCorreo.trim(), codigo));
        token = r.token_acceso;
        this.tokenAcceso = token;
      } catch {
        this.idError = CODIGO_NO_SIRVE;
        this.idOcupado = false;
        this.cdr.markForCheck();
        return;
      }
    }

    // ── 2. La precarga ──────────────────────────────────────────────
    try {
      // Con los archivos: sin ellos, quien vuelve no ve la foto ni la cédula que ya subió
      // y parece que no se guardaron (2026-11-04).
      const cand = await firstValueFrom(this.candidatoNewS.getPrefillPorToken(token, !this.portal));
      this.aplicarPrefill(cand);
      this.idFase = 'listo';
    } catch {
      // El código era bueno; lo que falló fue traer la ficha. Se dice tal cual y se deja
      // seguir: quedarse aquí repitiendo un código ya consumido es un callejón sin salida.
      this.idError = 'El código era correcto, pero no pudimos traer sus datos en este momento. '
        + 'Puede seguir llenando el formulario: nada se pierde.';
    }
    this.idOcupado = false;
    this.cdr.markForCheck();
  }

  /**
   * Seguir sin código: primera vez, o el correo no es el que teníamos.
   *
   * <p>Lo tecleado no se tira: se copia a los controles de "Sus datos personales" para que
   * nadie escriba dos veces su cédula y su correo en la misma sesión.
   */
  continuarSinCodigo(): void {
    // La fase se marca ANTES de llamar a `siguiente()`: en 'pregunta' ese método rebota a
    // `continuar()` y se haría recursivo.
    this.idFase = 'listo';
    this.siguiente();
  }

  /** ¿Los dos campos del documento dicen lo mismo? Alimenta el aviso en vivo bajo el campo. */
  documentosCoinciden(): boolean {
    const a = String(this.form.get('numeroCedula')?.value || '').trim().toUpperCase();
    const b = String(this.form.get('numeroCedula2')?.value || '').trim().toUpperCase();
    return !!a && a === b;
  }

  /** Copia el documento y el correo tecleados a los controles de "Sus datos personales". */
  private copiarIdentificacion(): void {
    const doc = this.idDoc.trim();
    const correo = this.idCorreo.trim();
    // Solo si el campo destino está vacío: si el prefill ya trajo los datos de base, mandan
    // ésos — son los que están registrados, no los que se tecleen para buscar.
    // SOLO el primer campo. La confirmación se deja vacía a propósito: rellenarla desde aquí
    // convertía la comprobación en un adorno —copiaba el mismo número dos veces, incluido el
    // error si lo había—. Escribirla otra vez es justo lo que la hace servir de algo.
    if (doc && !String(this.form.get('numeroCedula')?.value || '').trim()) {
      this.form.get('numeroCedula')?.setValue(doc, { emitEvent: false });
    }
    if (correo && !String(this.form.get('correo')?.value || '').trim()) {
      // RF-013: el correo se guarda partido; lo que se tecleó para buscar se reparte.
      this.repartirCorreo(correo);
    }
  }

  /** Desde el aviso de límite: el código anterior sigue vivo, así que se puede escribir. */
  irAlCodigo(): void {
    this.idFase = 'codigo';
    this.idError = '';
    this.cdr.markForCheck();
  }


  /** «Enviarme otro código» en la pantalla del código: solo se puede pasada la espera. */
  reenviarCodigoAcceso(): void {
    if (this.idOcupado || this.esperaAcceso > 0) return;
    this.idCodigo = '';
    this.idError = '';
    this.tokenAcceso = null;
    void this.continuar();
  }

  /** Volver a pedir el código (por si se equivocó de correo). */
  volverAPreguntar(): void {
    this.idFase = 'pregunta';
    this.idCodigo = '';
    this.idError = '';
    this.idAviso = '';
    this.idMotivo = '';
    this.idInvitacion = '';
    this.idCorreoDestino = '';
    // Otro documento u otro correo = otra persona: el token anterior no vale para ella.
    this.tokenAcceso = null;
    this.cdr.markForCheck();
  }

  /** En el portal, todo está cerrado hasta que el código del correo abre la puerta. */
  get portalAbierto(): boolean { return !this.portal || !!this.tokenAcceso; }

  /**
   * Claves con las que las versiones anteriores guardaban el borrador en el navegador (el aviso
   * «Tenía un formulario a medias» y el botón «Retomar mi formulario»).
   *
   * <p>18-nov-2026, pedido del usuario: el formulario ya NO se puede retomar desde el equipo.
   * Tampoco se guarda nada en él: un borrador que no se retoma solo deja los datos de la persona
   * —y las fotos de su cédula— en el navegador, que en una oficina es un computador compartido.
   * Para seguir otro día está «Entrar con un código» (pide el código que llega a su correo).
   * Estas claves quedan solo para borrar lo que hubiera de antes (`borrarBorradoresDelEquipo`).
   */
  private static readonly CLAVE_BORRADOR_VIEJA = 'formVacantesV2';
  private static readonly PREFIJO_BORRADOR_VIEJO = 'formVacantesV2:';

  /** Meses para los selectores de fecha de 3 partes. */
  readonly MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio',
    'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

  /**
   * RNF-001 · política de almacenamiento de imágenes y documentos del preregistro.
   *
   * Un candidato sube hasta cuatro archivos desde un celular que hace fotos de 8-12 MB, y
   * una parte grande de los preregistros nunca se termina. Las dos cotas de abajo son la
   * política: sin ellas, los registros incompletos se comen el disco.
   *
   *  - `MAX_MB_ARCHIVO`: tope de lo que se acepta subir.
   *  - `LADO_MAX_PX` + calidad 0,85: toda imagen se reescala ANTES de salir del navegador,
   *    así lo que se guarda ronda los 200-400 KB en vez de varios MB.
   *
   * La retención de lo que YA está en gestión documental no se decide acá: la gobierna
   * ms-documents, que es donde vive el archivo definitivo.
   */
  private static readonly MAX_MB_ARCHIVO = 8;
  private static readonly LADO_MAX_PX = 1600;

  /**
   * Estado civil: equivalencias del vocabulario largo al de dos letras.
   *
   * Durante unos meses este formulario leyó la meta tabla `ESTADO_CIVIL` (SOLTERO /
   * CASADO / UNION_LIBRE) mientras el resto del sistema usaba `ESTADOS_CIVILES`
   * (SO / CA / UL / SE / VI / DI). Quedaron ~2.500 fichas con los códigos largos, que
   * `CruceMapper` descarta en silencio por no estar en su dominio.
   *
   * Traducirlos al precargar hace dos cosas: la persona ve su estado civil bien escrito
   * en vez de un código suelto, y al volver a guardar la ficha queda ya en el vocabulario
   * bueno. El histórico se va corrigiendo solo, sin tocar la base.
   */
  private static readonly ESTADO_CIVIL_LEGACY: Record<string, string> = {
    SOLTERO: 'SO', SOLTERA: 'SO',
    CASADO: 'CA', CASADA: 'CA',
    UNION_LIBRE: 'UL', 'UNION LIBRE': 'UL', 'UNIÓN LIBRE': 'UL',
    SEPARADO: 'SE', SEPARADA: 'SE',
    VIUDO: 'VI', VIUDA: 'VI',
    DIVORCIADO: 'DI', DIVORCIADA: 'DI',
  };

  /** Devuelve el código de dos letras, o lo que venga si no hay equivalencia conocida. */
  private estadoCivilNormalizado(v: any): string {
    const t = String(v ?? '').trim().toUpperCase();
    if (!t) return '';
    return FormVacanciesV2.ESTADO_CIVIL_LEGACY[t] ?? t;
  }

  private static readonly EMPRESAS: Record<string, string> = {
    'apoyo-laboral': 'APOYO LABORAL T.S. S.A.S.',
    'tu-alianza': 'TU ALIANZA SAS',
  };

  /** Rutas relativas al `<base href="/">`: el formulario cuelga de /formulario/…, no de la raíz. */
  private static readonly LOGOS = [
    { src: 'logos/Logo_AL.png', alt: 'Apoyo Laboral T.S.' },
    { src: 'logos/Logo_TA.png', alt: 'Tu Alianza' },
  ];

  constructor(
    private http: HttpClient,
    private candidateS: CandidateS,
    private parametrizacionS: ParametrizacionS,
    private candidatoNewS: CandidatoNewS,
    private documentS: DocumentManagementS,
    private route: ActivatedRoute,
    private titulo: Title,
    private meta: Meta,
    private cdr: ChangeDetectorRef,
  ) {
    this.form = this.construirFormulario();
  }

  // ══════════════════════════════════════════════════════════════════
  //  ARRANQUE
  // ══════════════════════════════════════════════════════════════════
  ngOnInit(): void {
    this.general = this.route.snapshot.data['general'] === true;
    this.portal = this.route.snapshot.data['portal'] === true;
    if (this.portal) {
      // Tampoco el de confirmar el correo: al portal se entra con el código que llegó a él.
      this.pasos = PASOS.filter(p => p.especial !== 'identificacion' && p.especial !== 'correo');
      // En el portal los dos logos son lo correcto: la persona ya está vinculada a una de las
      // dos temporales y no tiene por qué elegir cuál al entrar a ver sus datos.
      this.logos = FormVacanciesV2.LOGOS;
      this.titulo.setTitle('Mis datos');
      this.meta.updateTag({ name: 'robots', content: 'noindex, nofollow' });
      this.cargarCatalogos();
      this.cargarTerritorio();
      this.escucharCambios();
      return;   // NO se recupera borrador: aquí se entra a los datos de base, no a un borrador
    }
    if (this.general) {
      // Un solo enlace para las dos temporales: ni ?empresa= ni ?oficina= se tienen en cuenta.
      this.logos = FormVacanciesV2.LOGOS;
      this.empresaNombre = `${FormVacanciesV2.EMPRESAS['apoyo-laboral']} y ${FormVacanciesV2.EMPRESAS['tu-alianza']}`;
      this.titulo.setTitle('Formulario de vacantes');
    } else {
      const slug = (this.route.snapshot.queryParamMap.get('empresa') || 'tu-alianza').toLowerCase();
      this.empresaNombre = FormVacanciesV2.EMPRESAS[slug] ?? FormVacanciesV2.EMPRESAS['tu-alianza'];
      this.titulo.setTitle(`Formulario de vacantes — ${this.empresaNombre}`);
    }
    this.meta.updateTag({ name: 'robots', content: 'noindex, nofollow' });

    this.cargarCatalogos();
    this.cargarTerritorio();
    this.escucharCambios();
    this.borrarBorradoresDelEquipo();
  }

  /** Construye el FormGroup a partir del esquema: una pregunta = un control. */
  private construirFormulario(): FormGroup {
    const controles: Record<string, any> = {};
    for (const paso of this.pasos) {
      for (const c of paso.campos) {
        const val = c.tipo === 'multi' ? [] : '';
        // `req` se aplica SOLO a los campos siempre visibles. Los condicionados reciben su
        // validador cuando su gatillo los abre (ver `refrescarCondicionales`), porque un
        // required sobre un campo oculto bloquea el envío sin que se vea dónde.
        controles[c.name] = new FormControl(val, c.req && !c.siCampo ? [Validators.required] : []);
      }
    }
    controles['hijos'] = new FormArray([]);
    // RF-013: `correo` ya no es una pregunta, es el resultado de juntar usuario y dominio.
    // Se conserva como control porque es lo que viaja al backend y lo que lee la precarga.
    controles['correo'] = new FormControl('');
    const g = new FormGroup(controles);
    g.get('indicativoWha')?.setValue('57', { emitEvent: false });   // RF-011: Colombia por defecto
    return g;
  }

  // ══════════════════════════════════════════════════════════════════
  //  CORREO PARTIDO (RF-013)
  // ══════════════════════════════════════════════════════════════════
  /**
   * Junta usuario y dominio en el control `correo`. Se llama en cada cambio: así el resto
   * del formulario —precarga, resumen, payload— sigue viendo una sola respuesta.
   */
  private componerCorreo(): void {
    const u = String(this.form.get('correoUsuario')?.value || '').trim();
    const d = String(this.form.get('correoDominio')?.value || '').trim();
    const otro = String(this.form.get('correoDominioOtro')?.value || '').trim().replace(/^@/, '');
    const dom = d === 'OTRO' ? otro : d;
    const nuevo = u && dom ? `${u}@${dom}`.toLowerCase() : '';
    if (this.form.get('correo')?.value !== nuevo) {
      this.form.get('correo')?.setValue(nuevo, { emitEvent: false });
    }
  }

  /** Parte un correo completo en sus dos mitades (precarga y paso de identificación). */
  private repartirCorreo(completo: string): void {
    const v = String(completo || '').trim().toLowerCase();
    const i = v.indexOf('@');
    if (i <= 0) return;
    const usuario = v.substring(0, i);
    const dominio = v.substring(i + 1);
    const conocido = DOMINIOS_CORREO.some(d => d.codigo === dominio);
    this.form.patchValue({
      correoUsuario: usuario,
      correoDominio: conocido ? dominio : 'OTRO',
      correoDominioOtro: conocido ? '' : dominio,
    }, { emitEvent: false });
    this.componerCorreo();
  }

  /**
   * RF-013: en la parte del usuario no cabe una arroba. Si la persona pega o escribe el
   * correo entero, se parte solo y se le dice qué pasó, en vez de dejarla con un campo que
   * "no la deja escribir" sin explicación.
   */
  alEscribirUsuarioCorreo(valor: string): void {
    if (!valor.includes('@')) {
      if (this.avisoCorreo) { this.avisoCorreo = ''; this.cdr.markForCheck(); }
      return;
    }
    const [usuario, ...resto] = valor.split('@');
    const dominio = resto.join('').trim().toLowerCase();
    this.form.get('correoUsuario')?.setValue(usuario.trim(), { emitEvent: false });
    if (dominio) {
      const conocido = DOMINIOS_CORREO.some(d => d.codigo === dominio);
      this.form.patchValue({
        correoDominio: conocido ? dominio : 'OTRO',
        correoDominioOtro: conocido ? '' : dominio,
      }, { emitEvent: false });
      this.avisoCorreo = `La parte de después de la @ va en la lista de abajo: ya la pusimos en "${dominio}".`;
    } else {
      this.avisoCorreo = 'Acá va solo lo que está ANTES de la @. El resto se elige abajo.';
    }
    this.componerCorreo();
    this.cdr.markForCheck();
  }

  // ══════════════════════════════════════════════════════════════════
  //  CATÁLOGOS (Parametrización)
  // ══════════════════════════════════════════════════════════════════
  private cargarCatalogos(): void {
    this.cargarOficinasSeleccion();   // pedido #3: qué oficinas del catálogo se ofrecen
    const codigos = new Set<string>();
    for (const p of this.pasos) for (const c of p.campos) if (c.cat && !c.cat.startsWith('@')) codigos.add(c.cat);
    for (const c of this.camposHijo) if (c.cat && !c.cat.startsWith('@')) codigos.add(c.cat);
    codigos.add('DOTACION_TALLA');              // alimenta las tallas por sexo + prenda
    codigos.add('TALLAS_CALZADO');              // respaldo del calzado si DOTACION_TALLA no lo trae
    codigos.add('CATALOGO_NIVELES_ESCOLARIDAD'); // RF-014/016: detrás de '@GRADOS'
    codigos.add('OCUPACIONES');                  // RF-047: detrás de '@OCUPACION_HIJO'

    this.parametrizacionS.bulkValores([...codigos], true).subscribe(resp => {
      const results: any = resp?.results ?? {};
      // 20-nov-2026: `bulkValores` convierte cualquier fallo (429 del gateway, que limita por IP
      // y pega en las oficinas con muchas personas detrás del mismo internet; red caída) en una
      // respuesta VACÍA, sin error. Sin ninguna lista con opciones, los obligatorios de tipo
      // lista no se pueden responder y la persona queda trabada sin saber por qué: se reintenta
      // con espera creciente y, si sigue igual, se avisa con un botón para volver a pedirlas.
      if (!listasConOpciones(results, codigos)) { this.listasNoLlegaron(); return; }
      this.intentosListas = 0;
      this.listasFallaron = false;
      for (const cod of codigos) this.catalogos[cod] = this.normalizar(results[cod]);
      // DOTACION_TALLA necesita `sexo` y `tipo_prenda`, que `normalizar` descarta: se guarda
      // el crudo aparte para poder filtrar la talla por el sexo que registró la persona.
      this.crudoDotacion = (results['DOTACION_TALLA'] || [])
        .filter((i: any) => i?.activo !== false)
        .map((i: any) => i?.datos ?? {});
      // RF-047: lo mismo con OCUPACIONES, que lleva `edad_minima` / `edad_maxima` en el JSON.
      // Sin cota declarada = sin restricción, para no romper el catálogo actual (hoy solo
      // EMPLEADO trae edad mínima) y poder afinarlo desde Parametrización sin desplegar.
      this.crudoOcupaciones = (results['OCUPACIONES'] || [])
        .filter((i: any) => i?.activo !== false)
        .map((i: any) => i?.datos ?? {});
      this.aplicarOficinaDelEnlace();
      this.cdr.markForCheck();
    });
  }
  private crudoOcupaciones: any[] = [];

  /** Las listas no llegaron tras los reintentos: se muestra el aviso con «Reintentar». */
  listasFallaron = false;
  private intentosListas = 0;
  private temporizadorListas: ReturnType<typeof setTimeout> | null = null;
  /** Esperas antes de cada reintento automático; agotadas, se avisa a la persona. */
  private readonly ESPERAS_LISTAS = [2000, 5000, 10000];

  private listasNoLlegaron(): void {
    const espera = this.ESPERAS_LISTAS[this.intentosListas];
    if (espera !== undefined && typeof window !== 'undefined') {
      this.intentosListas++;
      this.temporizadorListas = setTimeout(() => this.cargarCatalogos(), espera);
      return;
    }
    this.listasFallaron = true;
    this.cdr.markForCheck();
  }

  /** Botón «Reintentar» del aviso: vuelve a pedir las listas desde cero. */
  reintentarListas(): void {
    if (this.temporizadorListas) clearTimeout(this.temporizadorListas);
    this.listasFallaron = false;
    this.intentosListas = 0;
    this.cargarCatalogos();
    this.cdr.markForCheck();
  }

  /**
   * Los catálogos no guardan sus opciones con la misma llave: unos usan `codigo`, otros
   * `talla`, `nombre` o `etiqueta`. En vez de exigir que alguien normalice 35 catálogos
   * históricos, se acepta cualquiera de esas llaves.
   */
  private normalizar(items: any[]): Opcion[] {
    return (items || [])
      .filter(i => i?.activo !== false)
      .map(i => {
        const d = i?.datos ?? {};
        const codigo = String(d.codigo ?? d.talla ?? d.nombre ?? d.valor ?? '').trim();
        const desc = String(d.descripcion ?? d.etiqueta ?? d.nombre ?? codigo).trim();
        return { codigo, descripcion: desc || codigo, orden: Number(d.orden ?? 9999) };
      })
      .filter(o => o.codigo)
      .sort((a, b) => (a.orden! - b.orden!) || a.descripcion.localeCompare(b.descripcion, 'es'));
  }

  /** Opciones de un campo, resolviendo los catálogos calculados (`@…`). */
  opciones(c: CampoDef): Opcion[] {
    if (c.fijas) return c.fijas;
    if (!c.cat) return [];
    if (c.cat === '@ANIOS') {
      const hoy = new Date().getFullYear();
      return Array.from({ length: hoy - 1959 }, (_, i) => String(hoy - i)).map(a => ({ codigo: a, descripcion: a }));
    }
    if (c.cat.startsWith('@TALLA_')) return this.tallas(c.cat.replace('@TALLA_', ''));
    if (c.cat === '@ANIOS_ADELANTE') {
      // Quien está estudiando termina en el futuro: la lista de años hacia atrás no le sirve.
      const hoy = new Date().getFullYear();
      return Array.from({ length: 9 }, (_, i) => String(hoy + i)).map(a => ({ codigo: a, descripcion: a }));
    }
    if (c.cat === '@GRADOS') return this.grados();
    if (c.cat === '@TITULOS') return this.titulos();
    if (c.cat === 'OFICINAS') return this.opcionesOficina();
    return this.catalogos[c.cat] || [];
  }

  // ── Oficinas (pedido #3: sin ANDES ni MONTE_VERDE) ──
  // El catálogo OFICINAS de Parametrización todavía las trae; se cruza con las sedes que
  // Selección ofrece (GET /gestion_admin/sedes/public/?seleccion=1, con respaldo a la lista
  // fija sin esas dos). Lo que ya traiga el registro (portal "mis datos", ficha con código) se
  // conserva como opción para no perder el dato.
  private readonly oficinasSeleccion = inject(OficinasSeleccionService);
  private clavesOficinaSeleccion = new Set(OFICINAS_RESPALDO.map(claveOficina));
  private cacheOficinas: { base: Opcion[] | undefined; actual: string; lista: Opcion[] } | null = null;

  private cargarOficinasSeleccion(): void {
    this.oficinasSeleccion.nombres().subscribe(lista => {
      this.clavesOficinaSeleccion = new Set(lista.map(claveOficina));
      this.cacheOficinas = null;
      this.aplicarOficinaDelEnlace();
      this.cdr.markForCheck();
    });
  }

  /** Oficinas del catálogo que Selección ofrece, más la que ya tenga el registro. Memoizada. */
  private opcionesOficina(): Opcion[] {
    const base = this.catalogos['OFICINAS'];
    const actual = String(this.form?.get('oficina')?.value ?? '').trim();
    const c = this.cacheOficinas;
    if (c && c.base === base && c.actual === actual) return c.lista;
    const claveActual = claveOficina(actual);
    const lista = (base || []).filter(o => {
      const k = claveOficina(o.codigo);
      return this.clavesOficinaSeleccion.has(k) || (!!claveActual && k === claveActual);
    });
    if (claveActual && !lista.some(o => claveOficina(o.codigo) === claveActual)) {
      lista.push({ codigo: actual, descripcion: actual });
    }
    this.cacheOficinas = { base, actual, lista };
    return lista;
  }

  /**
   * RF-014/015/016: los grados del catálogo CATALOGO_NIVELES_ESCOLARIDAD, mostrados con el
   * nombre que usa la gente ("Primero" en vez de "1"), con "Sin estudio" arriba del todo y
   * "Otros" al final. El código que se guarda no cambia: la base y los reportes siguen
   * viendo '1'..'11' / 'SIN ESTUDIOS' / 'OTROS'.
   */
  private grados(): Opcion[] {
    const rango = (c: string) => { const i = GRADO_ORDEN.indexOf(c); return i === -1 ? GRADO_ORDEN.length : i; };
    return [...(this.catalogos['CATALOGO_NIVELES_ESCOLARIDAD'] || [])]
      .sort((a, b) => rango(a.codigo) - rango(b.codigo) || a.codigo.localeCompare(b.codigo, 'es'))
      .map(o => ({ codigo: o.codigo, descripcion: GRADO_LABEL[o.codigo] ?? o.descripcion }));
  }

  /**
   * «Título obtenido» (2026-11-28): con un grado de colegio la única opción es la que impone el
   * grado (Primaria o Bachiller); con «Otros», los títulos que se otorgan en Colombia.
   */
  private titulos(): Opcion[] {
    const fijo = tituloFijoDelGrado(this.form?.get('escolaridad')?.value);
    return fijo ? [fijo] : TITULOS_COLOMBIA;
  }

  /**
   * Deja «Título obtenido» como manda el grado: Primaria o Bachiller con un grado de colegio, y con
   * «Otros» solo una opción de la lista (lo que no lo sea —el Bachiller del grado anterior, el
   * texto libre de antes— se vacía para que la persona elija). Oculto, no se toca:
   * `refrescarCondicionales` ya lo vació.
   */
  private fijarTituloPorGrado(): void {
    const ctrl = this.form.get('tituloObtenido');
    const campo = this.pasos.flatMap(p => p.campos).find(c => c.name === 'tituloObtenido');
    if (!ctrl || !campo || !this.visible(campo)) return;
    const fijo = tituloFijoDelGrado(this.form.get('escolaridad')?.value);
    const debe = fijo ? fijo.codigo : tituloDeLista(ctrl.value);
    if (String(ctrl.value ?? '') !== debe) ctrl.setValue(debe, { emitEvent: false });
  }

  /**
   * RF-047: ocupaciones válidas para un hijo según su edad. Un niño de seis años no puede
   * salir registrado como EMPLEADO, que es lo que pasaba mostrando la lista entera.
   *
   * Mientras no haya fecha de nacimiento se muestran todas: filtrar sin saber la edad sería
   * esconder opciones por un dato que la persona todavía no ha dado.
   */
  ocupacionesHijo(fila?: number): Opcion[] {
    const base = (this.catalogos['OCUPACIONES'] || []);
    const edad = fila === undefined ? null : this.edadHijo(fila);
    if (edad === null) return base;
    const num = (x: any) => { const n = Number(x); return Number.isFinite(n) ? n : null; };
    const cota = new Map<string, { min: number | null; max: number | null }>();
    for (const d of this.crudoOcupaciones) {
      const cod = String(d.codigo ?? '').trim();
      if (cod) cota.set(cod, { min: num(d.edad_minima), max: num(d.edad_maxima) });
    }
    return base.filter(o => {
      const c = cota.get(o.codigo);
      if (!c) return true;                       // sin cota declarada = sin restricción
      if (c.min !== null && edad < c.min) return false;
      if (c.max !== null && edad > c.max) return false;
      return true;
    });
  }

  /** RF-047: años cumplidos del hijo de una fila, o null si aún no hay fecha válida. */
  edadHijo(fila: number): number | null {
    const iso = String(this.hijos.at(fila)?.get('fechaNacimientoHijo')?.value || '');
    if (!/^\d{4}-\d{2}-\d{2}/.test(iso)) return null;
    return this.calcularEdad(iso);
  }

  /** Tallas filtradas por el sexo que la persona registró y el tipo de prenda. */
  private tallas(prenda: string): Opcion[] {
    const sexo = String(this.form.get('genero')?.value || '').toUpperCase().charAt(0);
    const vistas = new Set<string>();
    const propias = this.crudoDotacion
      .filter(d => (!sexo || d.sexo === sexo) && d.tipo_prenda === prenda)
      .sort((a, b) => (a.orden || 0) - (b.orden || 0))
      .map(d => ({ codigo: String(d.talla), descripcion: String(d.talla) }))
      // Sin sexo todavía salen las tallas de los dos: la 38 de calzado no va dos veces.
      .filter(o => !vistas.has(o.codigo) && !!vistas.add(o.codigo));
    // Sin sexo elegido todavía, o si alguien borró el catálogo por prenda, se cae a la lista
    // general en vez de dejar el campo vacío sin explicación.
    if (propias.length) return propias;
    return this.catalogos[prenda === 'CALZADO' ? 'TALLAS_CALZADO' : 'TALLA_ROPA'] || [];
  }

  /**
   * Al cambiar el sexo cambian las tallas que se ofrecen: una talla que ya no está en la
   * lista se vacía para que la persona la vuelva a elegir, en vez de viajar oculta (el
   * desplegable la pinta en blanco y el «obligatorio» la da por buena).
   */
  private limpiarTallasIncompatibles(): void {
    if (!this.crudoDotacion.length) return;   // sin el catálogo por sexo no hay con qué comparar
    const prendas: Record<string, string> = {
      tallaChaqueta: 'CHAQUETA', tallaPantalon: 'PANTALON', tallaCamisa: 'CAMISA', tallaCalzado: 'CALZADO',
    };
    for (const [campo, prenda] of Object.entries(prendas)) {
      const ctrl = this.form.get(campo);
      const v = String(ctrl?.value ?? '').trim();
      if (!v || v === '0') continue;
      if (!this.tallas(prenda).some(o => String(o.codigo) === v)) ctrl?.setValue('', { emitEvent: false });
    }
  }
  private crudoDotacion: any[] = [];

  // ══════════════════════════════════════════════════════════════════
  //  TERRITORIO
  // ══════════════════════════════════════════════════════════════════
  private cargarTerritorio(): void {
    this.http.get<any[]>('files/utils/colombia.json').subscribe({
      next: d => { this.territorio = d || []; this.cdr.markForCheck(); },
      error: () => { /* sin catálogo territorial los selects quedan vacíos, no se rompe nada */ },
    });
  }

  departamentos(): Opcion[] {
    return this.territorio.map(d => ({ codigo: d.departamento, descripcion: d.departamento }));
  }

  /** Municipios del departamento elegido en el campo que alimenta a este. */
  municipiosDe(campoMunicipio: string): Opcion[] {
    const depto = this.deptoQueAlimenta(campoMunicipio);
    if (!depto) return [];
    const valor = String(this.form.get(depto)?.value || '');
    const fila = this.territorio.find(d => d.departamento === valor);
    return (fila?.ciudades || []).map((c: string) => ({ codigo: c, descripcion: c }));
  }

  private deptoQueAlimenta(campoMunicipio: string): string | null {
    for (const p of this.pasos) for (const c of p.campos) if (c.alimenta === campoMunicipio) return c.name;
    return null;
  }

  alCambiarDepto(c: CampoDef): void {
    if (c.alimenta) this.form.get(c.alimenta)?.setValue('');
    this.cdr.markForCheck();
  }

  // ══════════════════════════════════════════════════════════════════
  //  CONDICIONALES
  // ══════════════════════════════════════════════════════════════════
  /** ¿Se ve este campo con los valores actuales? */
  visible(c: CampoDef): boolean {
    // «Título obtenido» depende además del grado: con «Sin estudio» (o sin grado) no se pregunta.
    if (c.cat === '@TITULOS' && !gradoPideTitulo(this.form?.get('escolaridad')?.value)) return false;
    if (!c.siCampo) return true;
    // Un `multi` guarda un ARRAY: hay que mirar si contiene el código, no convertirlo a
    // texto ("A,B,C" no casa con "OTRO" por más que OTRO esté dentro).
    if (c.siContiene) {
      const arr = this.form.get(c.siCampo)?.value;
      const puestos = (Array.isArray(arr) ? arr : String(arr ?? '').split(','))
        .map(x => String(x).trim().toUpperCase());
      return c.siContiene.some(x => puestos.includes(x.toUpperCase()));
    }
    const v = String(this.form.get(c.siCampo)?.value ?? '').toUpperCase();
    // RF-031: "todo lo que NO sea esta respuesta", y solo cuando ya hay respuesta. Sin el
    // primer corte, los campos de residencia anterior aparecerían antes de preguntar
    // cuánto lleva viviendo ahí.
    if (c.siNoValor) return !!v && !c.siNoValor.map(x => x.toUpperCase()).includes(v);
    if ((c.siValor || []).includes('@MAYOR_QUE_CERO')) return !!v && v !== '0';
    return (c.siValor || []).map(x => x.toUpperCase()).includes(v);
  }

  /**
   * Pone o quita `required` según lo que esté visible. Sin esto, un campo obligatorio que
   * quedó oculto (por ejemplo los datos de la pareja cuando la persona es soltera) deja el
   * formulario inválido para siempre y sin nada que señalar en pantalla.
   */
  /**
   * `visible`, pero para un campo DENTRO de una fila de hijo.
   *
   * <p>El disparador de un campo del hijo es otro campo del MISMO hijo, no uno del
   * formulario raíz: "¿cuál discapacidad?" cuelga del "sí" de ese hijo, no del de su
   * hermano. Por eso no se puede reutilizar `visible()`, que mira siempre la raíz.
   */
  /**
   * ¿Se pide este dato del hijo en el paso `paso`? (20-nov-2026) «Hijos», en la primera parte, pide
   * los que no llevan `fase: 2` —la fecha de nacimiento, de donde sale la edad—; «Datos de sus
   * hijos», en la segunda parte, los de `fase: 2`. Además, la condición propia del campo.
   */
  mostrarHijo(c: CampoDef, fila: number, paso: PasoDef | undefined = this.pasos[this.pasoActual]): boolean {
    const enDetalle = paso?.especial === 'hijosDetalle';
    if ((c.fase === 2) !== enDetalle) return false;
    return this.visibleHijo(c, fila);
  }

  /** ¿El paso pinta el bloque de cada hijo? */
  private esPasoDeHijos(paso: PasoDef | undefined): boolean {
    return paso?.especial === 'hijos' || paso?.especial === 'hijosDetalle';
  }

  visibleHijo(c: CampoDef, fila: number): boolean {
    if (!c.siCampo) return true;
    const g = this.hijos.at(fila);
    if (!g) return true;
    const v = String(g.get(c.siCampo)?.value ?? '').toUpperCase();
    if (c.siNoValor) return !!v && !c.siNoValor.map(x => x.toUpperCase()).includes(v);
    return (c.siValor || []).map(x => x.toUpperCase()).includes(v);
  }

  private refrescarCondicionales(): void {
    for (const p of this.pasos) {
      for (const c of p.campos) {
        if (!c.siCampo) continue;
        const ctrl = this.form.get(c.name);
        if (!ctrl) continue;
        if (this.visible(c)) {
          if (c.req) ctrl.setValidators([Validators.required]);
        } else {
          ctrl.clearValidators();
          if (ctrl.value) ctrl.setValue(c.tipo === 'multi' ? [] : '', { emitEvent: false });
        }
        ctrl.updateValueAndValidity({ emitEvent: false });
      }
    }
  }

  /**
   * A un familiar se le conoce de toda la vida (pedido de Selección, 2026-11-04): en cuanto el
   * familiar tiene nombre, el "¿hace cuánto lo conoce?" vacío queda en «Toda la vida». Quien
   * llena puede cambiarlo; ese dato va a la ficha técnica y a la referenciación.
   */
  private tiempoFamiliarPorDefecto(): void {
    for (const i of [1, 2]) {
      const nombre = String(this.form.get(`nombresReferenciaFamiliar${i}`)?.value ?? '').trim();
      const tiempo = this.form.get(`tiempoConoceReferenciaFamiliar${i}`);
      if (nombre && tiempo && !String(tiempo.value ?? '').trim()) {
        tiempo.setValue(FormVacanciesV2.TIEMPO_FAMILIAR_DEFECTO, { emitEvent: false });
      }
    }
  }

  /** Código de «Toda la vida» en el catálogo HACE_CUANTO_CONOCE. */
  private static readonly TIEMPO_FAMILIAR_DEFECTO = 'TODA_LA_VIDA';

  private escucharCambios(): void {
    this.form.valueChanges.subscribe(() => {
      // Apenas escribe algo, se le quita el rojo al campo: dejarlo marcado mientras corrige
      // se siente como si el formulario no estuviera viendo lo que hace.
      for (const n of Object.keys(this.erroresCampo)) {
        const v = this.form.get(n)?.value;
        const lleno = Array.isArray(v) ? v.length > 0 : !!String(v ?? '').trim();
        if (lleno) delete this.erroresCampo[n];
      }
      this.refrescarCondicionales();
      this.fijarTituloPorGrado();
      this.limpiarTallasIncompatibles();
      this.sincronizarHijos();
      this.componerCorreo();   // RF-013: `correo` es derivado de usuario + dominio
      this.copiarWhatsappDelCelular();
      this.tiempoFamiliarPorDefecto();
      this.olvidarArchivosDeOtraFicha();
      this.cdr.markForCheck();
    });
  }

  // ══════════════════════════════════════════════════════════════════
  //  HIJOS
  // ══════════════════════════════════════════════════════════════════
  get hijos(): FormArray { return this.form.get('hijos') as FormArray; }

  /** Crea o quita filas para que coincidan con el número declarado. */
  /**
   * Cuando el WhatsApp es "el mismo número", se copia del celular en vez de pedirlo otra vez.
   *
   * <p>El control `numWha` se sigue llenando —es lo que lee el payload y lo que valida el
   * paso—, así que nada más abajo tiene que enterarse de esta pregunta. Con indicativo
   * colombiano, que es lo que implica "el mismo número".
   */
  private copiarWhatsappDelCelular(): void {
    if (String(this.form.get('whatsappIgualCelular')?.value ?? '') !== 'SI') return;
    const cel = String(this.form.get('numCelular')?.value ?? '').trim();
    if (String(this.form.get('numWha')?.value ?? '') !== cel) {
      this.form.get('numWha')?.setValue(cel, { emitEvent: false });
    }
    if (String(this.form.get('indicativoWha')?.value ?? '') !== '57') {
      this.form.get('indicativoWha')?.setValue('57', { emitEvent: false });
    }
  }

  private sincronizarHijos(): void {
    const n = parseInt(String(this.form.get('numHijosDependientes')?.value || '0'), 10) || 0;
    // Solo se tocan las filas cuando CAMBIA el número. Este método corre con cada
    // `valueChanges` del formulario —y agregar una fila también lo dispara—: sin esta guarda,
    // al precargar los hijos cada fila nueva se recortaba contra el número guardado y la
    // persona veía la sección vacía aunque sus hijos estuvieran en la ficha.
    if (n === this.numHijosSincronizado) return;
    this.numHijosSincronizado = n;
    while (this.hijos.length > n) this.hijos.removeAt(this.hijos.length - 1);
    while (this.hijos.length < n) this.hijos.push(this.nuevoHijo());
    // RF-048: el soporte pertenece a una fila; si la fila desaparece, el archivo también.
    for (const k of Object.keys(this.soportesHijo)) {
      if (Number(k) >= n) { delete this.soportesHijo[Number(k)]; this.soportesHijoSubidos.delete(Number(k)); }
    }
  }

  /** Número de hijos con el que se armaron las filas por última vez; null = reconciliar ya. */
  private numHijosSincronizado: number | null = null;

  /**
   * Número (desde 1) de OTRO hijo con el mismo documento que el hijo `i`, o null si no se repite
   * o está vacío. Se compara sin espacios, puntos ni guiones: «1.023.456» y «1023456» son el
   * mismo documento escrito de dos formas. Alimenta el aviso en vivo bajo el campo y `revisar`.
   */
  docHijoRepetidoCon(i: number): number | null {
    const docs = this.hijos.controls.map(g => g.get('docIdentidadHijo')?.value);
    return otroHijoConMismoDocumento(docs, i);
  }

  /** 24-nov-2026: qué está mal en el número del hijo `i` según su tipo de documento (null = bien). */
  docHijoProblema(i: number): string | null {
    const g = this.hijos.at(i);
    return g ? problemaDocumentoHijo(g.get('tipoDocHijo')?.value, g.get('docIdentidadHijo')?.value) : null;
  }

  /** Teclado del número del hijo `i`: numérico salvo pasaporte, salvoconducto y demás con letras. */
  inputmodeDocHijo(i: number): 'numeric' | 'text' {
    return inputmodeDocHijo(this.hijos.at(i)?.get('tipoDocHijo')?.value);
  }

  /** @param valores datos con los que nace la fila (los trae la precarga); vacía si no se pasan. */
  private nuevoHijo(valores?: Record<string, any>): FormGroup {
    const g: Record<string, FormControl> = {};
    for (const c of this.camposHijo) {
      const v = valores?.[c.name];
      g[c.name] = new FormControl(v == null ? '' : String(v), c.req ? [Validators.required] : []);
    }
    const grupo = new FormGroup(g);
    // El curso solo es obligatorio si el hijo estudia: exigirlo siempre dejaba el formulario
    // imposible de enviar para quien tuviera un hijo que trabaja o aún no está en edad escolar.
    // RF-047: al cambiar la fecha de nacimiento, una ocupación que ya no corresponde a la
    // edad se suelta. Dejarla puesta escondería el problema: el select mostraría una opción
    // que su propia lista ya no ofrece.
    grupo.get('fechaNacimientoHijo')?.valueChanges.subscribe(() => {
      const i = this.hijos.controls.indexOf(grupo);
      if (i < 0) return;
      const actual = String(grupo.get('ocupacionHijo')?.value || '');
      if (actual && !this.ocupacionesHijo(i).some(o => o.codigo === actual)) {
        grupo.get('ocupacionHijo')?.setValue('', { emitEvent: false });
      }
      this.cdr.markForCheck();
    });
    grupo.get('ocupacionHijo')?.valueChanges.subscribe(v => {
      const estudia = String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '')
        .toUpperCase().includes('ESTUDI');
      const curso = grupo.get('cursoHijo');
      if (estudia) curso?.setValidators([Validators.required]);
      else { curso?.clearValidators(); curso?.setValue('', { emitEvent: false }); }
      curso?.updateValueAndValidity({ emitEvent: false });
      this.cdr.markForCheck();
    });
    return grupo;
  }

  // ══════════════════════════════════════════════════════════════════
  //  SOPORTE DOCUMENTAL DE CADA HIJO (RF-048)
  // ══════════════════════════════════════════════════════════════════
  /**
   * Adjunta el registro civil o la tarjeta de identidad del hijo. OPCIONAL a propósito: en
   * el preregistro casi nadie tiene el papel a mano, y exigirlo dejaría fuera al candidato
   * por un documento que la oficina puede pedir después. Se sube al enviar.
   */
  adjuntarSoporteHijo(i: number, ev: Event): void {
    const entrada = ev.target as HTMLInputElement;
    const f = entrada.files?.[0];
    if (entrada) entrada.value = '';
    if (!f) return;
    const ok = /^image\//.test(f.type) || f.type === 'application/pdf';
    if (!ok) { this.avisoSoporte = 'El soporte debe ser una foto (JPG o PNG) o un PDF.'; this.cdr.markForCheck(); return; }
    if (f.size > FormVacanciesV2.MAX_MB_ARCHIVO * 1024 * 1024) {
      this.avisoSoporte = `El archivo pesa demasiado. El máximo son ${FormVacanciesV2.MAX_MB_ARCHIVO} MB.`;
      this.cdr.markForCheck();
      return;
    }
    this.avisoSoporte = '';
    this.soportesHijo[i] = { file: f, nombre: f.name };
    this.soportesHijoSubidos.delete(i);
    this.cdr.markForCheck();
  }
  avisoSoporte = '';

  quitarSoporteHijo(i: number): void {
    delete this.soportesHijo[i];
    this.soportesHijoSubidos.delete(i);
    this.cdr.markForCheck();
  }

  /**
   * Sube los soportes adjuntados, cada uno bajo el documento DEL HIJO y con el tipo que
   * corresponda. Sin número de documento del hijo no hay dueño estable bajo el que
   * archivarlo, así que ese se salta en silencio en vez de guardarlo mal.
   */
  private subirSoportesHijos(): void {
    this.hijos.controls.forEach((g, i) => {
      const d = this.soportesHijo[i];
      if (!d || this.soportesHijoSubidos.has(i)) return;
      const doc = String(g.get('docIdentidadHijo')?.value || '').trim();
      if (!doc) return;
      // ADR-010: el titular es el HIJO (su tipo y su número), no el padre.
      this.documentS.guardarDocumentoPorTipo(d.nombre, doc, 'SOPORTE_HIJO', d.file, g.get('tipoDocHijo')?.value)
        .subscribe({ next: () => this.soportesHijoSubidos.add(i), error: () => { } });
    });
  }

  // ══════════════════════════════════════════════════════════════════
  //  DIRECCIÓN GUIADA (RF-009 / RF-036)
  // ══════════════════════════════════════════════════════════════════
  /**
   * Una dirección deja de ser texto libre: se arma con vía, números y complemento, y el
   * control guarda el resultado ya normalizado ("CALLE 5 # 12-30 CASA 2"). Así "cll 5 12 30
   * cs 2" y "Calle 5 #12-30 casa 2" dejan de ser dos direcciones distintas para el sistema.
   *
   * Las vías sin placa —vereda, kilómetro, otra— piden una sola descripción: exigirles
   * "# 12-30" no tendría sentido en el campo.
   */
  parteDir(campo: string): PartesDir {
    if (!this.partesDir[campo]) this.partesDir[campo] = { via: '', num1: '', num2: '', num3: '', comp: '', libre: '' };
    return this.partesDir[campo];
  }

  viaSinNumero(campo: string): boolean {
    return VIAS_SIN_NUMERO.includes(this.parteDir(campo).via);
  }

  alCambiarDireccion(campo: string): void {
    const p = this.parteDir(campo);
    const limpio = (v: string) => String(v || '').trim().toUpperCase().replace(/\s+/g, ' ');
    let texto = '';
    if (!p.via) {
      texto = '';
    } else if (this.viaSinNumero(campo)) {
      texto = [limpio(p.via), limpio(p.libre)].filter(Boolean).join(' ');
    } else {
      // Los números admiten letra y «BIS» (12A, 12 BIS A, 50 SUR) y se guardan en su forma
      // canónica (direccion-numero.ts). A medias o con un número que no vale no se compone
      // nada, para que el campo siga contando como vacío y el paso no se dé por bueno.
      const n = normalizarNumerosDir(p);
      if (n && n.num1 && n.num2 && n.num3) {
        texto = `${limpio(p.via)} ${n.num1} # ${n.num2}-${n.num3}`;
        if (limpio(p.comp)) texto += ` ${limpio(p.comp)}`;
      }
    }
    this.form.get(campo)?.setValue(texto);
    this.cdr.markForCheck();
  }

  /** Mensaje bajo la dirección si algún número escrito no vale («abc», «12-», «12AB»). */
  errorNumerosDireccion(campo: string): string {
    const p = this.parteDir(campo);
    if (!p.via || this.viaSinNumero(campo)) return '';
    return errorNumerosDir(p);
  }

  /** Al salir de un cuadrito, se deja escrito en su forma canónica («12bisa» → «12 BIS A»). */
  alSalirNumeroDir(campo: string, parte: 'num1' | 'num2' | 'num3'): void {
    const p = this.parteDir(campo);
    const cuadrito: CuadritoDir = parte === 'num1' ? 'via' : parte === 'num2' ? 'placa' : 'final';
    const n = normalizarNumeroDir(p[parte], cuadrito);
    if (n !== null && n !== p[parte]) {
      p[parte] = n;
      this.cdr.markForCheck();
    }
  }

  /**
   * Deshace una dirección ya compuesta para volver a mostrarla en sus partes. Se usa al
   * traer la ficha con el código del correo: sin esto, la persona
   * veía los selectores vacíos aunque su dirección estuviera guardada.
   */
  private repartirDireccion(campo: string, texto: string): void {
    const v = String(texto || '').trim().toUpperCase();
    if (!v) return;
    const via = VIAS_DIRECCION.map(x => x.codigo)
      .sort((a, b) => b.length - a.length)          // "AVENIDA CALLE" antes que "AVENIDA"
      .find(x => v.startsWith(x + ' '));
    if (!via) { this.parteDir(campo).libre = v; this.parteDir(campo).via = 'OTRA'; return; }
    const resto = v.substring(via.length).trim();
    // Lee «12 BIS A # 5B-30 CASA 2» y lo guardado antes («12BIS», «5 SUR»); direccion-numero.ts.
    const m = leerPlacaDir(resto);
    if (m) {
      this.partesDir[campo] = { via, num1: m.num1, num2: m.num2, num3: m.num3, comp: m.comp, libre: '' };
    } else {
      this.partesDir[campo] = { via, num1: '', num2: '', num3: '', comp: '', libre: resto };
    }
  }

  /** Reparte todas las direcciones del formulario (tras la precarga). */
  private repartirDirecciones(): void {
    for (const paso of this.pasos) {
      for (const c of paso.campos) {
        if (c.tipo !== 'direccion') continue;
        const v = String(this.form.get(c.name)?.value || '');
        if (v && !this.partesDir[c.name]?.via) this.repartirDireccion(c.name, v);
      }
    }
  }

  // ══════════════════════════════════════════════════════════════════
  //  FECHAS DE 3 SELECTORES
  // ══════════════════════════════════════════════════════════════════
  dias(): string[] { return Array.from({ length: 31 }, (_, i) => String(i + 1)); }
  anios(campo: string): string[] {
    const hoy = new Date().getFullYear();
    const max = campo === 'fechaNacimiento' ? hoy - 14 : hoy;   // se valida ≥18 aparte
    const min = campo === 'fechaNacimiento' ? 1940 : 1960;
    return Array.from({ length: max - min + 1 }, (_, i) => String(max - i));
  }

  /** Partes sueltas de cada fecha; el control guarda el ISO ya compuesto. */
  partes: Record<string, { d: string; m: string; a: string }> = {};

  parte(campo: string): { d: string; m: string; a: string } {
    if (!this.partes[campo]) this.partes[campo] = { d: '', m: '', a: '' };
    return this.partes[campo];
  }

  alCambiarFecha(campo: string): void {
    const p = this.parte(campo);
    const ctrl = this.form.get(campo);
    if (!p.d || !p.m || !p.a) { ctrl?.setValue(''); this.edad = null; this.cdr.markForCheck(); return; }
    const f = new Date(+p.a, +p.m - 1, +p.d);
    if (f.getDate() !== +p.d || f.getMonth() !== +p.m - 1) {
      // Fechas que no existen (31 de febrero): se avisa en vez de guardar una fecha corrida.
      ctrl?.setValue('');
      this.problemas = [`${this.MESES[+p.m - 1]} de ${p.a} no tiene ${p.d} días.`];
      this.cdr.markForCheck();
      return;
    }
    ctrl?.setValue(`${p.a}-${String(+p.m).padStart(2, '0')}-${String(+p.d).padStart(2, '0')}`);
    if (campo === 'fechaNacimiento') { this.edad = this.calcularEdad(ctrl?.value); this.edadConfirmada = false; }
    this.cdr.markForCheck();
  }

  private calcularEdad(iso: string): number | null {
    const f = new Date(iso + 'T00:00:00');
    if (isNaN(f.getTime())) return null;
    const hoy = new Date();
    let e = hoy.getFullYear() - f.getFullYear();
    const m = hoy.getMonth() - f.getMonth();
    if (m < 0 || (m === 0 && hoy.getDate() < f.getDate())) e--;
    return e;
  }

  // ══════════════════════════════════════════════════════════════════
  //  LISTAS CON BÚSQUEDA
  // ══════════════════════════════════════════════════════════════════
  /** Sin tildes ni mayúsculas: "bogota" tiene que encontrar "BOGOTÁ D.C". */
  private plano(v: any): string {
    return String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
  }

  /**
   * El combobox se usa tanto en los campos del paso como dentro de cada fila de hijos, así
   * que el estado se indexa por una CLAVE, no por el nombre del campo: si no, las tres filas
   * de hijos compartirían el mismo `sexoHijo` y abrir una abriría las tres.
   */
  clave(c: CampoDef, fila?: number): string {
    return fila === undefined ? c.name : `h${fila}.${c.name}`;
  }

  /** Todas las opciones del campo, o las que casen con lo que va escribiendo. */
  opcionesFiltradas(c: CampoDef, fila?: number): Opcion[] {
    const todas = this.opcionesDe(c, fila);
    const t = this.plano(this.filtro[this.clave(c, fila)]);
    if (!t) return todas;
    const casan = todas.filter(o => this.plano(o.descripcion).includes(t));
    // Si nada casa se muestran todas en vez de una lista vacía: la persona escribió algo que
    // no existe y necesita ver qué SÍ puede elegir, no un hueco.
    return casan.length ? casan : todas;
  }

  /**
   * Opciones según el tipo de campo (catálogo, territorio o lista fija).
   *
   * `fila` solo la usan los campos de una fila de hijos: hoy la ocupación, que se recorta
   * según la edad de ESE hijo (RF-047) y por tanto no puede resolverse solo con la definición.
   */
  opcionesDe(c: CampoDef, fila?: number): Opcion[] {
    if (c.tipo === 'depto') return this.departamentos();
    if (c.tipo === 'municipio') return this.municipiosDe(c.name);
    if (c.cat === '@OCUPACION_HIJO') return this.ocupacionesHijo(fila);
    return this.opciones(c);
  }

  /** El control real detrás de un combobox: el del formulario o el de la fila de hijos. */
  private controlDe(c: CampoDef, fila?: number) {
    return fila === undefined ? this.form.get(c.name) : this.hijos.at(fila).get(c.name);
  }

  /** Texto que se ve en la caja: la etiqueta de lo elegido, o lo que va escribiendo. */
  textoVisible(c: CampoDef, fila?: number): string {
    const k = this.clave(c, fila);
    if (this.abierto === k) return this.filtro[k] ?? '';
    const v = this.controlDe(c, fila)?.value;
    if (!v) return '';
    return this.opcionesDe(c, fila).find(o => o.codigo === v)?.descripcion ?? String(v);
  }

  abrir(c: CampoDef, fila?: number): void {
    if (this.bloqueado(c)) return;
    const k = this.clave(c, fila);
    this.abierto = k;
    this.filtro[k] = '';
    this.cdr.markForCheck();
  }

  /** La flecha muestra SIEMPRE la lista completa, aunque haya texto escrito. */
  alternarLista(c: CampoDef, ev: Event, fila?: number): void {
    ev.preventDefault();
    ev.stopPropagation();
    if (this.abierto === this.clave(c, fila)) { this.cerrar(); return; }
    this.abrir(c, fila);
  }

  alEscribir(c: CampoDef, valor: string, fila?: number): void {
    const k = this.clave(c, fila);
    this.filtro[k] = valor;
    this.abierto = k;
    this.cdr.markForCheck();
  }

  elegir(c: CampoDef, o: Opcion, fila?: number): void {
    this.controlDe(c, fila)?.setValue(o.codigo);
    const k = this.clave(c, fila);
    this.filtro[k] = '';
    this.abierto = null;
    delete this.erroresCampo[c.name];
    if (c.tipo === 'depto') this.alCambiarDepto(c);
    this.cdr.markForCheck();
  }

  /**
   * Al salir sin elegir de la lista: si lo escrito coincide EXACTO con una opción se toma esa
   * (la persona escribió el nombre completo y se fue), y si no se descarta el texto suelto —
   * dejarlo visible haría creer que quedó guardado algo que el formulario no reconoce.
   */
  cerrar(c?: CampoDef, fila?: number): void {
    if (c) {
      const k = this.clave(c, fila);
      const t = this.plano(this.filtro[k]);
      if (t) {
        const exacta = this.opcionesDe(c, fila).find(o => this.plano(o.descripcion) === t);
        if (exacta) { this.elegir(c, exacta, fila); return; }
      }
      this.filtro[k] = '';
    }
    this.abierto = null;
    this.cdr.markForCheck();
  }

  /** El campo de oficina llega bloqueado cuando la oficina vino en el enlace. */
  bloqueado(c: CampoDef): boolean {
    if (c.name === 'oficina' && this.oficinaBloqueada) return true;
    // Con un grado de colegio el título lo pone el grado (Primaria / Bachiller): no se elige.
    if (c.cat === '@TITULOS' && !!tituloFijoDelGrado(this.form?.get('escolaridad')?.value)) return true;
    // Tras traer la ficha con el código al correo, el tipo y el número de documento quedan
    // fijos. Cambiarlos ahí no corrige un error: manda el upsert contra OTRA identidad —o
    // crea una tercera— y le escribe encima los datos que se acaban de recuperar. Quien
    // tenga mal la cédula lo arregla en la oficina, que es donde se puede verificar.
    return (c.name === 'tipoDoc' || c.name === 'numeroCedula' || c.name === 'numeroCedula2')
      && !!this.tokenAcceso;
  }

  /**
   * Ayuda del campo. La del esquema sirve para los enlaces por oficina; en el enlace único
   * nadie llega con la oficina puesta, así que la segunda frase sobraba y confundía.
   */
  ayudaDe(c: CampoDef): string {
    if (this.general && c.name === 'oficina') return 'Elija la oficina donde se va a presentar.';
    return c.ayuda || '';
  }

  // ══════════════════════════════════════════════════════════════════
  //  MULTISELECCIÓN
  // ══════════════════════════════════════════════════════════════════
  marcado(campo: string, codigo: string): boolean {
    const v = this.form.get(campo)?.value;
    return Array.isArray(v) && v.includes(codigo);
  }

  alternar(campo: string, codigo: string): void {
    const ctrl = this.form.get(campo);
    const actual: string[] = Array.isArray(ctrl?.value) ? [...ctrl!.value] : [];
    const i = actual.indexOf(codigo);
    if (i > -1) actual.splice(i, 1); else actual.push(codigo);
    ctrl?.setValue(actual);
    this.cdr.markForCheck();
  }

  // ══════════════════════════════════════════════════════════════════
  //  VALIDACIÓN
  // ══════════════════════════════════════════════════════════════════
  private readonly REGLAS: Record<string, { prueba: (v: string) => boolean; mensaje: string }> = {
    documento: {
      prueba: v => /^[Xx]?\d{5,15}$/.test(v.trim()),
      mensaje: 'El documento debe tener entre 5 y 15 números, sin puntos ni letras.',
    },
    celular: {
      prueba: v => /^3\d{9}$/.test(v.replace(/\D/g, '')),
      mensaje: 'El celular debe tener 10 números y empezar por 3. Ejemplo: 3001234567.',
    },
    empresa: {
      prueba: v => { const d = v.replace(/\D/g, ''); return /^3\d{9}$/.test(d) || /^60\d{8}$/.test(d); },
      mensaje: 'Escriba un celular que empiece por 3, o un fijo de 10 números que empiece por 60.',
    },
    nombre: {
      prueba: v => /^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ' -]+$/.test(v.trim()),
      mensaje: 'Escriba solo letras. No use números ni símbolos.',
    },
    email: {
      prueba: v => /^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$/.test(v.trim()),
      mensaje: 'Al correo le falta algo. Debe verse así: nombre@gmail.com.',
    },
    // RF-013: la parte de antes de la @ no admite arroba ni espacios.
    usuarioCorreo: {
      prueba: v => /^[A-Za-z0-9._%+-]{1,64}$/.test(v.trim()),
      mensaje: 'Acá va solo lo de antes de la @, sin espacios. Ejemplo: juan.perez',
    },
    dominioCorreo: {
      prueba: v => /^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(v.trim().replace(/^@/, '')),
      mensaje: 'Escriba el dominio sin la @. Ejemplo: miempresa.com.co',
    },
    // RF-011: con indicativo colombiano se exige el celular de siempre; con otro país, un
    // número internacional de 6 a 14 dígitos. La comprobación real vive en `revisar()`,
    // porque depende del indicativo elegido; esta solo descarta lo que no son dígitos.
    telefonoInternacional: {
      prueba: v => /^\d{6,14}$/.test(v.replace(/\D/g, '')),
      mensaje: 'Escriba solo los números del teléfono, sin el indicativo del país.',
    },
  };

  /**
   * Revisa un paso y devuelve los problemas EN LENGUAJE NATURAL, no nombres de control.
   * Además deja en `erroresCampo` el mensaje de cada campo puntual, para poder pintarlo
   * en rojo justo debajo de él: la lista de arriba dice QUÉ falta, el campo marcado dice DÓNDE.
   */
  private revisar(indice: number): string[] {
    const paso = this.pasos[indice];
    const fallas: string[] = [];
    for (const c of paso.campos) delete this.erroresCampo[c.name];

    if (paso.especial === 'autorizacion' && !this.habeas) {
      fallas.push('Debe autorizar el tratamiento de datos para continuar.');
    }

    for (const c of paso.campos) {
      if (!this.visible(c)) continue;
      const ctrl = this.form.get(c.name);
      const v = ctrl?.value;
      const vacio = Array.isArray(v) ? v.length === 0 : !String(v ?? '').trim();
      if (c.req && vacio) {
        this.erroresCampo[c.name] = 'Falta responder esta pregunta.';
        fallas.push(`Falta responder "${c.label}".`);
        continue;
      }
      if (vacio) continue;
      if (c.regla && !this.REGLAS[c.regla].prueba(String(v))) {
        this.erroresCampo[c.name] = this.REGLAS[c.regla].mensaje;
        fallas.push(`${c.label}: ${this.REGLAS[c.regla].mensaje}`);
      }
    }

    if (paso.clave === 'documento') {
      const a = String(this.form.get('numeroCedula')?.value || '').trim();
      const b = String(this.form.get('numeroCedula2')?.value || '').trim();
      if (a && b && a !== b) {
        this.erroresCampo['numeroCedula2'] = 'No coincide con el número que escribió arriba.';
        fallas.push('Los dos números de documento no coinciden.');
      }
    }

    if (paso.clave === 'nacimiento') {
      const nac = this.form.get('fechaNacimiento')?.value;
      const exp = this.form.get('fechaExpedicionCC')?.value;
      if (nac && this.edad !== null) {
        if (this.edad < 18) {
          this.erroresCampo['fechaNacimiento'] = `Con ${this.edad} años todavía no podemos recibir su postulación.`;
          fallas.push(`Con ${this.edad} años todavía no podemos recibir su postulación.`);
        } else if (!this.edadConfirmada) {
          this.erroresCampo['fechaNacimiento'] = 'Marque la casilla para confirmar que su edad está correcta.';
          fallas.push(`Confirme que su edad (${this.edad} años) está correcta.`);
        }
      }
      if (nac && exp && exp < nac) {
        this.erroresCampo['fechaExpedicionCC'] = 'No puede ser anterior a su nacimiento. Revise el año.';
        fallas.push('El documento no puede haberse expedido antes de que usted naciera. Revise el año.');
      }
      if (exp && exp > new Date().toISOString().substring(0, 10)) {
        this.erroresCampo['fechaExpedicionCC'] = 'No puede ser una fecha futura.';
        fallas.push('La fecha de expedición no puede ser futura.');
      }
    }

    // 25-nov-2026: dos referencias distintas no pueden tener el mismo teléfono (la ficha técnica
    // descarta la segunda). Se avisa en la que repite, bajo su campo.
    for (const c of paso.campos) {
      if (this.erroresCampo[c.name] || !this.visible(c)) continue;
      const otra = referenciaConMismoTelefono(this.form.getRawValue(), c.name);
      if (otra) {
        this.erroresCampo[c.name] = `Es el mismo número de ${otra}. Cada referencia debe tener su propio teléfono.`;
        fallas.push(`${c.label}: es el mismo número de ${otra}. Cada referencia debe tener su propio teléfono.`);
      }
    }

    // 25-nov-2026: nombre y apellido de cada referencia, de verdad (no «A», «MAMÁ», «NN» ni lo
    // mismo en las dos casillas). Vacío ya lo marca `req` arriba.
    for (const r of NOMBRES_REFERENCIA) {
      for (const parte of ['nombres', 'apellidos'] as const) {
        const c = paso.campos.find(x => x.name === r[parte]);
        if (!c || this.erroresCampo[c.name] || !this.visible(c)) continue;
        const problema = problemaNombreReferencia(this.form.get(c.name)?.value, parte)
          ?? (parte === 'apellidos' && apellidosRepitenNombres(this.form.get(r.nombres)?.value, this.form.get(c.name)?.value)
            ? 'Escribió lo mismo que en los nombres. Aquí van los apellidos.' : null);
        if (problema) {
          this.erroresCampo[c.name] = problema;
          fallas.push(`${c.label}: ${problema}`);
        }
      }
    }

    if (paso.clave === 'emergencia') {
      const tel = this.form.get('telefonoFamiliarEmergencia')?.value;
      if (tel && tel === this.form.get('numCelular')?.value) {
        this.erroresCampo['telefonoFamiliarEmergencia'] = 'Es su propio celular: debe ser el de otra persona.';
        fallas.push('El teléfono de emergencia no puede ser su propio celular: debe ser el de otra persona.');
      }
    }

    // RF-011: la forma del WhatsApp depende del país. Con +57 es el celular colombiano de
    // siempre; con otro indicativo se acepta un número internacional.
    if (paso.clave === 'residencia') {
      const ind = String(this.form.get('indicativoWha')?.value || '').trim();
      const wha = String(this.form.get('numWha')?.value || '').replace(/\D/g, '');
      if (wha) {
        if (ind === '57' && !/^3\d{9}$/.test(wha)) {
          this.erroresCampo['numWha'] = 'Con indicativo de Colombia el WhatsApp son 10 números que empiezan por 3.';
          fallas.push('El WhatsApp de Colombia debe tener 10 números y empezar por 3.');
        } else if (ind !== '57' && (wha.length < 6 || wha.length > 14)) {
          this.erroresCampo['numWha'] = 'El número internacional debe tener entre 6 y 14 dígitos, sin el indicativo.';
          fallas.push('El WhatsApp internacional debe tener entre 6 y 14 dígitos, sin el indicativo.');
        }
      }
    }

    // RF-020: cada captura obligatoria bloquea el avance EN SU PASO (la foto de perfil tras
    // el documento, la cédula en el suyo), no al final del formulario.
    //
    // En el PORTAL no se exige ninguna imagen: esa persona ya está registrada y sus
    // documentos están en la ficha. Pedírselos otra vez para poder corregir un teléfono
    // sería cerrarle la puerta a quien ya entró.
    if (!this.portal) {
      for (const c of this.capturasDelPaso(paso)) {
        if (c.req && !this.imagenes[c.clave]) fallas.push(`Falta la foto: ${c.titulo}.`);
      }
    }

    if (paso.especial === 'correo' && !this.portal && !this.correoConfirmado && !this.compNoDisponible) {
      fallas.push(this.comp
        ? 'Falta confirmar su correo: escriba el código que le enviamos o pulse el botón del correo.'
        : 'Falta confirmar su correo: pulse «Enviar código».');
    }

    if (this.esPasoDeHijos(paso)) {
      this.hijos.controls.forEach((g, i) => {
        // Solo lo que este paso pide: en «Hijos», la fecha de nacimiento (su edad); en «Datos de
        // sus hijos», el resto del detalle (20-nov-2026).
        const faltan = this.camposHijo
          .filter(c => this.mostrarHijo(c, i, paso) && g.get(c.name)?.invalid)
          .map(c => c.label);
        if (faltan.length) fallas.push(`Hijo ${i + 1}: falta ${faltan.join(', ')}.`);
        if (paso.especial !== 'hijosDetalle') return;   // el documento se pide en el detalle
        // 24-nov-2026: el número tiene que cuadrar con el tipo (NUIP de 10-11, PPT hasta 8, PEP 15…).
        const pDoc = this.docHijoProblema(i);
        if (pDoc) fallas.push(`Hijo ${i + 1}: ${pDoc}`);
        // 20-nov-2026: dos hijos con el mismo documento chocan con la llave única de ms-hr y
        // CADA guardado de la ficha vuelve con 409: la persona quedaba detenida en este paso.
        // Se avisa una sola vez, en el hijo que repite (el de número mayor).
        const otro = this.docHijoRepetidoCon(i);
        if (otro !== null && otro < i + 1) {
          fallas.push(`Hijo ${i + 1}: tiene el mismo número de documento que el hijo ${otro}. Cada hijo lleva el suyo.`);
        }
      });
    }

    return fallas;
  }

  // ══════════════════════════════════════════════════════════════════
  //  FOTOS Y DOCUMENTOS
  // ══════════════════════════════════════════════════════════════════
  /** dataURL de cada captura ya lista, por clave. */
  imagenes: Record<string, string> = {};
  /** Cámara abierta (clave de la captura) o null. */
  camaraDe: string | null = null;
  /**
   * La vista en vivo de la cámara FRONTAL se espeja, como un espejo real (pedido 4-nov: "la
   * cámara está en modo invertido [...] se hace difícil"). Es solo CSS: el fotograma que se
   * captura va SIN espejo, como toda foto de documento (igual que `captura-foto`).
   */
  espejoCamara = false;
  avisoCamara = '';
  /**
   * Documento: "Capturar" solo se habilita cuando la cédula encaja en el recuadro (bordes cerca
   * de la línea, ni muy lejos ni muy cerca) durante ~0,5 s. Ver `encuadre-documento.ts`.
   */
  encuadreOk = false;
  avisoEncuadre = '';
  private encuadreTimer: ReturnType<typeof setInterval> | null = null;
  private encuadreSeguidos = 0;
  private encuadreFallos = 0;
  private encuadreDesde = 0;
  private lienzoEncuadre: HTMLCanvasElement | null = null;
  private stream: MediaStream | null = null;

  /** Proporción real de la cédula colombiana: 85,6 × 54 mm. */
  private readonly RATIO_DOC = 85.6 / 54;

  // ── Foto de perfil: recorte a la cara, fondo blanco y verificación por IA (27-sep) ──
  private readonly fotoCarnet = inject(FotoCarnetService);
  /** Captura de la foto de perfil en revisión; null = sin revisión abierta. */
  revisionFoto: HTMLCanvasElement | HTMLImageElement | null = null;
  /** De dónde vino: "Volver a tomar" reabre la cámara solo si vino de la cámara. */
  private origenRevisionFoto: 'camara' | 'archivo' = 'camara';

  /** La captura de la foto de perfil pasa por la revisión; las del documento, no. */
  private esFotoPerfil(c: CapturaDef): boolean {
    return c.clave === 'foto';
  }

  /** Cédula ya escrita (la IA la guarda con la verificación). */
  get cedulaFoto(): string {
    return String(this.form.get('numeroCedula')?.value || '').trim();
  }

  private abrirRevisionFoto(fuente: HTMLCanvasElement | HTMLImageElement, origen: 'camara' | 'archivo'): void {
    this.origenRevisionFoto = origen;
    this.revisionFoto = fuente;
    this.cdr.markForCheck();
  }

  /**
   * La revisión aceptó la foto (IA conforme, o IA caída y se dejó pasar con aviso): entra por
   * el mismo punto que cualquier captura, así que se guarda y se sube (RF-021).
   */
  onFotoRevisada(ev: FotoAceptada): void {
    this.revisionFoto = null;
    const c = this.capturas.find(x => this.esFotoPerfil(x));
    if (c) this.aceptarImagen(c, ev.dataUrl);
    this.cdr.markForCheck();
  }

  onRepetirFoto(): void {
    this.revisionFoto = null;
    this.cdr.markForCheck();
    const c = this.capturas.find(x => this.esFotoPerfil(x));
    // Si vino de un archivo, los botones "Tomar foto" y "Subir archivo" quedan a la vista.
    if (c && this.origenRevisionFoto === 'camara') void this.abrirCamara(c);
  }

  onCancelarFoto(): void {
    this.revisionFoto = null;
    this.cdr.markForCheck();
  }

  capturaActual(): CapturaDef | undefined {
    return this.capturas.find(c => c.clave === this.camaraDe);
  }

  /** Las capturas de un grupo: foto de perfil ('foto'), cédula ('identidad') u hoja de vida ('final'). */
  capturasDe(grupo: CapturaDef['grupo']): CapturaDef[] {
    return this.capturas.filter(c => c.grupo === grupo);
  }

  /** Qué grupo de capturas pide cada paso especial; los demás pasos no piden ninguna. */
  private static readonly GRUPO_DEL_PASO: Record<string, CapturaDef['grupo']> = {
    foto: 'foto', identidad: 'identidad', documentos: 'final',
  };

  /**
   * Las capturas que pide un paso. La foto de perfil va justo después del número de
   * documento, la cédula en su propio paso (RF-020) y la hoja de vida al cierre.
   */
  capturasDelPaso(paso: PasoDef): CapturaDef[] {
    const grupo = FormVacanciesV2.GRUPO_DEL_PASO[paso.especial ?? ''];
    return grupo ? this.capturasDe(grupo) : [];
  }

  /**
   * RF-019 (simplificado 2026-11-04): a la cédula solo se le exige que se LEA — tamaño
   * suficiente, forma de documento y que no salga movida. Se quitaron la detección de rostro
   * y el filtro de "hoja blanca": rechazaban fotos buenas y no protegían de nada que la
   * oficina no vea al abrir el documento.
   *
   * <p>Devuelve el motivo del rechazo, o cadena vacía si pasa.
   */
  private async validarImagenCedula(dataUrl: string, c: CapturaDef): Promise<string> {
    if (!c.verificarCedula) return '';
    if (/^data:application\/pdf/.test(dataUrl)) {
      return 'El documento debe ser una FOTO, no un PDF. Tómele una foto a la cédula.';
    }
    const img = await this.cargarImagen(dataUrl).catch(() => null);
    if (!img) return '';
    if (Math.max(img.width, img.height) < 600) {
      return 'La imagen es muy pequeña para leer el documento. Acérquese y tome la foto de nuevo.';
    }
    const lado = Math.max(img.width, img.height) / Math.min(img.width, img.height);
    if (lado > 3) {
      return 'Esa imagen no tiene la forma de un documento. Encaje la cédula completa en el recuadro.';
    }
    const nitidez = this.nitidez(img);
    if (nitidez !== null && nitidez < FormVacanciesV2.NITIDEZ_MIN) {
      return 'La foto salió borrosa u oscura. Apoye el documento en una mesa con buena luz, quédese quieto y tómela de nuevo.';
    }
    return '';
  }

  /**
   * Varianza del laplaciano sobre la imagen reducida a 640 px de ancho: baja cuando la foto
   * está movida, desenfocada o muy oscura. Umbral medido el 2026-11-04 sobre 150 caras reales
   * (mediana 226, p5 37): 30 solo atrapa las claramente ilegibles.
   */
  private static readonly NITIDEZ_MIN = 30;

  private nitidez(img: HTMLImageElement): number | null {
    try {
      const W = 640, H = Math.max(3, Math.round(img.height * W / img.width));
      const l = document.createElement('canvas');
      l.width = W; l.height = H;
      const ctx = l.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, W, H);
      const d = ctx.getImageData(0, 0, W, H).data;
      const g = new Float32Array(W * H);
      for (let i = 0, p = 0; p < g.length; i += 4, p++) g[p] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      let s = 0, s2 = 0, n = 0;
      for (let y = 1; y < H - 1; y++) {
        for (let x = 1; x < W - 1; x++) {
          const p = y * W + x;
          const lap = g[p - W] + g[p + W] + g[p - 1] + g[p + 1] - 4 * g[p];
          s += lap; s2 += lap * lap; n++;
        }
      }
      if (!n) return null;
      const m = s / n;
      return s2 / n - m * m;
    } catch {
      return null;   // canvas contaminado o navegador restrictivo: no se bloquea por esto
    }
  }

  private cargarImagen(dataUrl: string): Promise<HTMLImageElement> {
    return new Promise((ok, mal) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => mal(new Error('no carga'));
      i.src = dataUrl;
    });
  }

  /**
   * RF-021: sube la captura EN CUANTO está lista, sin esperar al botón de enviar.
   *
   * <p>Antes las imágenes se subían dentro de `enviar()`: quien abandonaba en el último paso
   * dejaba una ficha sin cédula, que es justo el insumo que necesitan selección y afiliación.
   * Ahora se garantiza primero que el candidato exista —la biometría y gestión documental
   * exigen un dueño— y acto seguido se sube.
   *
   * <p>Un fallo no se le muestra como error ni bloquea nada: la imagen sigue en la página y el
   * envío final reintenta lo que no alcanzó a subir.
   */
  private async subirCaptura(c: CapturaDef): Promise<void> {
    const dataUrl = this.imagenes[c.clave];
    const doc = String(this.form.get('numeroCedula')?.value || '').trim();
    if (!dataUrl || !doc || !this.form.get('tipoDoc')?.value) return;
    if (this.subidas.has(c.clave)) return;

    const archivo = this.aArchivo(dataUrl, `${c.clave}_${doc}`);
    if (!archivo) return;

    this.estadoImagen[c.clave] = 'subiendo';
    this.cdr.markForCheck();
    try {
      // El candidato tiene que existir antes. Si la ficha de este documento ya se guardó no
      // hace falta otro upsert; si no, va por la cola, detrás de los guardados pendientes.
      if (this.fichaGuardada !== this.claveFicha(this.payloadUpsert())) {
        await this.upsertEnCola(() => this.payloadUpsert());
      }
      if (c.clave === 'foto') {
        await firstValueFrom(this.candidatoNewS.uploadFoto(doc, archivo));
      } else if (c.tipoDoc) {
        // ADR-010: número limpio + tipo de la persona (el servicio quita la x vieja).
        await firstValueFrom(this.documentS.guardarDocumentoPorTipo(c.titulo, doc, c.tipoDoc, archivo,
          this.form.get('tipoDoc')?.value));
      }
      this.subidas.add(c.clave);
      this.estadoImagen[c.clave] = 'guardado';
    } catch (e: any) {
      // ms-hr descartó la foto de perfil (no es foto de carné con fondo blanco): se quita
      // para que el paso vuelva a pedirla, en vez de reintentarla al enviar.
      if (c.clave === 'foto' && e?.status === 422 && e?.error?.codigo === 'FOTO_NO_VALIDA') {
        delete this.imagenes[c.clave];
        delete this.estadoImagen[c.clave];
        this.avisoCamara = String(e.error.detail || 'La foto no cumple las condiciones de una foto de carné. Tómela de nuevo.');
        this.cdr.markForCheck();
        return;
      }
      // ms-documents revisó la cara de la cédula con IA y no sirve (otra cara, no se lee, algo
      // tapa los datos, fotocopia…): no quedó guardada; se quita y se dice por qué.
      if (c.tipoDoc && e?.status === 422 && e?.error?.codigo === 'DOCUMENTO_NO_VALIDO') {
        const motivos: string[] = Array.isArray(e.error.motivos) ? e.error.motivos.filter((m: unknown) => !!m) : [];
        delete this.imagenes[c.clave];
        delete this.estadoImagen[c.clave];
        this.avisoCamara = `${c.titulo}: ${motivos.length ? motivos.join(' ') : String(e.error.detail || 'La foto no sirve.')} Tómela de nuevo.`;
        this.cdr.markForCheck();
        return;
      }
      this.estadoImagen[c.clave] = 'error';
    }
    this.cdr.markForCheck();
  }

  /**
   * Abre la cámara para una captura concreta.
   *
   * `facingMode` se pide como preferencia, no como exigencia: en un portátil sin cámara
   * trasera, exigir 'environment' hace que getUserMedia falle y la persona se queda sin
   * poder tomar la foto, cuando la cámara frontal le habría servido igual.
   */
  async abrirCamara(c: CapturaDef): Promise<void> {
    this.avisoCamara = '';
    this.cerrarCamara();
    // Foto de perfil: los modelos del recorte y del fondo blanco bajan mientras se acomoda.
    if (this.esFotoPerfil(c)) this.fotoCarnet.precargar();
    try {
      // Documento: se pide 4K. Con 1080 en un celular vertical la cédula quedaba en ~930 px
      // de ancho (129 de 150 caras medían 929×586) y la letra pequeña no se leía.
      const doc = c.guia === 'documento';
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: c.camara },
          width: { ideal: doc ? 3840 : 1920 }, height: { ideal: doc ? 2160 : 1080 },
        },
        audio: false,
      });
      if (doc) {
        // Enfoque continuo donde el navegador lo permita (Chrome Android); si no, se ignora.
        const pista: any = this.stream.getVideoTracks()[0];
        try { await pista?.applyConstraints?.({ advanced: [{ focusMode: 'continuous' }] }); } catch { /* sin soporte */ }
      }
      this.camaraDe = c.clave;
      // facingMode real de la pista; los portátiles no lo informan y su webcam es frontal.
      const real = this.stream.getVideoTracks()[0]?.getSettings?.().facingMode;
      this.espejoCamara = real ? real === 'user' : c.camara === 'user';
      this.cdr.markForCheck();
      setTimeout(() => {
        const v = document.getElementById('video-captura') as HTMLVideoElement | null;
        if (v && this.stream) { v.srcObject = this.stream; v.play().catch(() => { }); }
      }, 60);
      if (c.guia === 'documento') this.vigilarEncuadre();
    } catch {
      this.avisoCamara = 'No pudimos abrir la cámara. Revise el permiso del navegador, o suba la foto desde su galería.';
      this.cdr.markForCheck();
    }
  }

  cerrarCamara(): void {
    this.pararEncuadre();
    this.stream?.getTracks().forEach(t => t.stop());
    this.stream = null;
    this.camaraDe = null;
    this.cdr.markForCheck();
  }

  /**
   * Recorta EXACTAMENTE el marco que la persona ve encima del video: lo que quedó dentro del
   * óvalo o del recuadro es lo que se guarda. Eso es el "auto-encuadre": no hay que confiar
   * en que centre bien el documento, basta con que lo meta en el recuadro.
   */
  private marco(ancho: number, alto: number, guia: 'rostro' | 'documento') {
    if (guia === 'documento') {
      const w = ancho * 0.86;
      const h = w / this.RATIO_DOC;
      return { x: (ancho - w) / 2, y: (alto - h) / 2, w, h };
    }
    const h = alto * 0.82;
    const w = h * 0.78;               // óvalo vertical, proporción tipo foto de documento
    return { x: (ancho - w) / 2, y: (alto - h) / 2, w, h };
  }

  /**
   * El recuadro verde convertido a píxeles del video. El video se pinta con
   * `object-fit: cover` (escalado y recortado para llenar la pantalla), así que el 86 % del
   * video crudo que usaba `marco` NO era lo que la persona veía en el recuadro: en escritorio
   * se guardaba casi todo el cuadro y la cédula quedaba chiquita en el medio. Aquí se mide
   * el recuadro real en pantalla y se deshace el `cover`. `null` si no se puede medir.
   */
  private marcoEnPantalla(v: HTMLVideoElement): { x: number; y: number; w: number; h: number } | null {
    const g = this.guiaEnVideo(v);
    // Margen de 10 % alrededor del recuadro: así entran las cuatro esquinas aunque la tarjeta
    // sobresalga un poco (el encuadre admite hasta 8 % afuera), y el servidor (ms-documents)
    // recorta exacto al borde.
    if (!g) return null;
    const m = this.expandir(g, 0.10, v.videoWidth, v.videoHeight);
    return m.w > 50 && m.h > 50 ? m : null;
  }

  /** El recuadro verde en píxeles del video crudo (sin margen ni recorte a los límites). */
  private guiaEnVideo(v: HTMLVideoElement): { x: number; y: number; w: number; h: number } | null {
    const guia = document.querySelector('.camara .camara-guia') as HTMLElement | null;
    if (!guia || !v.videoWidth || !v.videoHeight) return null;
    const vr = v.getBoundingClientRect(), gr = guia.getBoundingClientRect();
    if (!vr.width || !vr.height || !gr.width || !gr.height) return null;
    const s = Math.max(vr.width / v.videoWidth, vr.height / v.videoHeight);
    const offX = vr.left + (vr.width - v.videoWidth * s) / 2;
    const offY = vr.top + (vr.height - v.videoHeight * s) / 2;
    const w = gr.width / s, h = gr.height / s;
    let x = (gr.left - offX) / s;
    const y = (gr.top - offY) / s;
    if (this.espejoCamara) x = v.videoWidth - x - w;   // la vista va espejada; el video no
    return { x, y, w, h };
  }

  /** Agranda el rectángulo una fracción de su tamaño por cada lado y lo ajusta al video. */
  private expandir(r: { x: number; y: number; w: number; h: number }, f: number, vw: number, vh: number) {
    const x = Math.max(0, r.x - r.w * f), y = Math.max(0, r.y - r.h * f);
    return { x, y, w: Math.min(vw, r.x + r.w * (1 + f)) - x, h: Math.min(vh, r.y + r.h * (1 + f)) - y };
  }

  private vigilarEncuadre(): void {
    this.pararEncuadre();
    this.encuadreOk = false;
    this.encuadreSeguidos = 0;
    this.encuadreFallos = 0;
    this.encuadreDesde = Date.now();
    this.avisoEncuadre = mensajeEncuadre(null, 0);
    this.encuadreTimer = setInterval(() => this.revisarEncuadre(), 250);
  }

  private pararEncuadre(): void {
    if (this.encuadreTimer) clearInterval(this.encuadreTimer);
    this.encuadreTimer = null;
    this.encuadreOk = false;
    this.avisoEncuadre = '';
  }

  /** Un cuadro del video: región del recuadro + 20 %, a 360 px de ancho (~10 ms). */
  private revisarEncuadre(): void {
    const v = document.getElementById('video-captura') as HTMLVideoElement | null;
    if (!v || !v.videoWidth) return;
    const g = this.guiaEnVideo(v);
    if (!g) return;
    const r = this.expandir(g, 0.2, v.videoWidth, v.videoHeight);
    const W = 360, H = Math.max(40, Math.round(W * r.h / r.w)), k = W / r.w;
    let e: Encuadre;
    try {
      const l = this.lienzoEncuadre ??= document.createElement('canvas');
      l.width = W; l.height = H;
      const ctx = l.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('sin 2d');
      ctx.drawImage(v, r.x, r.y, r.w, r.h, 0, 0, W, H);
      const d = ctx.getImageData(0, 0, W, H).data;
      const gris = new Float32Array(W * H);
      for (let i = 0, p = 0; p < gris.length; i += 4, p++) gris[p] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      e = evaluarEncuadre(gris, W, H, { x: (g.x - r.x) * k, y: (g.y - r.y) * k, w: g.w * k, h: g.h * k });
    } catch {
      // El navegador no deja leer el video: no se puede comprobar y no se bloquea a nadie por eso
      // (el servidor revisa la foto igual).
      this.pararEncuadre();
      this.encuadreOk = true;
      this.cdr.markForCheck();
      return;
    }
    if (e.ok) { this.encuadreSeguidos++; this.encuadreFallos = 0; }
    else if (++this.encuadreFallos >= 2) this.encuadreSeguidos = 0;   // un cuadro movido no apaga
    const ok = this.encuadreSeguidos >= 2;
    const msg = mensajeEncuadre(e, (Date.now() - this.encuadreDesde) / 1000);
    if (ok !== this.encuadreOk || msg !== this.avisoEncuadre) {
      if (ok && !this.encuadreOk) this.avisoCamara = '';   // el aviso de la foto anterior ya no aplica
      this.encuadreOk = ok;
      this.avisoEncuadre = msg;
      this.cdr.markForCheck();
    }
  }

  /** "Capturar" habilitado: rostro siempre; documento, solo con la cédula encajada. */
  puedeCapturar(): boolean {
    return this.capturaActual()?.guia !== 'documento' || this.encuadreOk;
  }

  async tomarFoto(): Promise<void> {
    const c = this.capturaActual();
    const v = document.getElementById('video-captura') as HTMLVideoElement | null;
    if (!c || !v || !v.videoWidth || !this.puedeCapturar()) return;

    // Foto de perfil: se congela el fotograma COMPLETO y la revisión recorta a la cara (3:4,
    // 600×800), pone el fondo blanco y la manda a verificar. El óvalo queda como guía.
    if (this.esFotoPerfil(c)) {
      const cuadro = document.createElement('canvas');
      cuadro.width = v.videoWidth;
      cuadro.height = v.videoHeight;
      cuadro.getContext('2d')!.drawImage(v, 0, 0, cuadro.width, cuadro.height);
      this.cerrarCamara();
      this.abrirRevisionFoto(cuadro, 'camara');
      return;
    }

    const m = (c.guia === 'documento' ? this.marcoEnPantalla(v) : null)
      ?? this.marco(v.videoWidth, v.videoHeight, c.guia);
    // Tope de 2400 px de lado: de sobra para leer la cédula sin mandar fotos de 5 MB.
    const k = Math.min(1, 2400 / Math.max(m.w, m.h));
    const lienzo = document.createElement('canvas');
    lienzo.width = Math.round(m.w * k);
    lienzo.height = Math.round(m.h * k);
    const ctx = lienzo.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(v, m.x, m.y, m.w, m.h, 0, 0, lienzo.width, lienzo.height);

    if (c.guia === 'rostro') {
      const hayCara = await this.hayRostro(lienzo);
      if (hayCara === false) {
        this.avisoCamara = 'No reconocimos una cara en el óvalo. Acérquese, busque más luz e intente de nuevo.';
        this.cdr.markForCheck();
        return;
      }
    }

    const dataUrl = lienzo.toDataURL('image/jpeg', c.guia === 'documento' ? 0.92 : 0.85);
    const motivo = await this.validarImagenCedula(dataUrl, c);
    if (motivo) { this.avisoCamara = motivo; this.cdr.markForCheck(); return; }

    this.cerrarCamara();
    this.aceptarImagen(c, dataUrl);
  }

  /**
   * Punto único por el que entra una imagen, venga de la cámara o de un archivo: la guarda
   * y la sube (RF-021). Tenerlo en un solo sitio evita que una de las
   * dos vías se quede sin subir, que es como estaba antes.
   */
  private aceptarImagen(c: CapturaDef, dataUrl: string): void {
    this.imagenes[c.clave] = dataUrl;
    this.subidas.delete(c.clave);          // imagen nueva: hay que volver a subirla
    this.estadoImagen[c.clave] = '';
    delete this.nombreGuardado[c.clave];
    delete this.enFichaSinVista[c.clave];
    this.archivosTraidos?.claves.delete(c.clave);   // ahora es suya: la sube ella
    this.cdr.markForCheck();
    void this.subirCaptura(c);
  }

  /**
   * Comprueba que hay una cara. Usa la API del navegador (`FaceDetector`) cuando existe —hoy
   * solo algunos Chrome— y devuelve `null` cuando no está disponible.
   *
   * `null` significa "no se pudo verificar", y en ese caso NO se bloquea la captura: preferir
   * dejar pasar una foto dudosa antes que impedirle postularse a alguien cuyo navegador no
   * trae la API.
   */
  private async hayRostro(lienzo: HTMLCanvasElement): Promise<boolean | null> {
    const FD = (window as any).FaceDetector;
    if (!FD) return null;
    try {
      const caras = await new FD({ fastMode: true, maxDetectedFaces: 1 }).detect(lienzo);
      return Array.isArray(caras) && caras.length > 0;
    } catch {
      return null;
    }
  }

  /** La otra vía: subir un archivo que la persona ya tenga. Sirve para todas las capturas. */
  subirArchivo(c: CapturaDef, ev: Event): void {
    const entrada = ev.target as HTMLInputElement;
    const archivo = entrada.files?.[0];
    if (entrada) entrada.value = '';   // permite volver a elegir el mismo archivo tras un rechazo
    if (!archivo) return;
    const esImagen = /^image\//.test(archivo.type);
    if (!esImagen && archivo.type !== 'application/pdf') {
      this.avisoCamara = 'Ese archivo no es una imagen ni un PDF.';
      this.cdr.markForCheck();
      return;
    }
    // RF-019: la cédula tiene que ser una foto. Un PDF no se puede comprobar y casi siempre
    // es otro documento (un contrato, una certificación) subido por equivocación.
    if (c.soloImagen && !esImagen) {
      this.avisoCamara = `"${c.titulo}" debe ser una FOTO (JPG o PNG), no un PDF.`;
      this.cdr.markForCheck();
      return;
    }
    // RNF-001: tope por archivo. Un vídeo o un PDF de 40 MB no entra por un formulario
    // público.
    if (archivo.size > FormVacanciesV2.MAX_MB_ARCHIVO * 1024 * 1024) {
      const mb = (archivo.size / (1024 * 1024)).toFixed(1);
      this.avisoCamara = `El archivo pesa ${mb} MB y el máximo son ${FormVacanciesV2.MAX_MB_ARCHIVO} MB.`;
      this.cdr.markForCheck();
      return;
    }
    if (!archivo.size) {
      this.avisoCamara = 'El archivo está vacío.';
      this.cdr.markForCheck();
      return;
    }
    this.avisoCamara = '';
    const lector = new FileReader();
    lector.onload = () => {
      // Las imágenes se reescalan para no mandar 8 MB desde un celular moderno; los PDF van tal cual.
      if (esImagen) this.reescalar(String(lector.result), c);
      else this.aceptarImagen(c, String(lector.result));
    };
    lector.readAsDataURL(archivo);
  }

  private reescalar(dataUrl: string, c: CapturaDef): void {
    const img = new Image();
    img.onload = async () => {
      // La cédula conserva más detalle (letra pequeña); el resto, 1600 px.
      const lado = c.verificarCedula ? 2400 : FormVacanciesV2.LADO_MAX_PX;
      const escala = Math.min(1, lado / Math.max(img.width, img.height));
      const lienzo = document.createElement('canvas');
      lienzo.width = Math.round(img.width * escala);
      lienzo.height = Math.round(img.height * escala);
      lienzo.getContext('2d')!.drawImage(img, 0, 0, lienzo.width, lienzo.height);
      // Foto de perfil subida desde la galería: mismo camino que la cámara (recorte a la
      // cara, fondo blanco y verificación por IA) antes de aceptarla.
      if (this.esFotoPerfil(c)) { this.abrirRevisionFoto(lienzo, 'archivo'); return; }
      const final = lienzo.toDataURL('image/jpeg', c.verificarCedula ? 0.92 : 0.85);
      const motivo = await this.validarImagenCedula(final, c);
      if (motivo) { this.avisoCamara = motivo; this.cdr.markForCheck(); return; }
      this.aceptarImagen(c, final);
    };
    img.onerror = () => {
      // Una foto de perfil que el navegador no puede abrir tampoco se puede recortar ni
      // verificar: mejor pedir otra que guardar algo ilegible.
      if (this.esFotoPerfil(c)) {
        this.avisoCamara = 'No pudimos abrir esa imagen. Pruebe con otra foto o tómela con la cámara.';
        this.cdr.markForCheck();
        return;
      }
      this.aceptarImagen(c, dataUrl);
    };
    img.src = dataUrl;
  }

  quitarImagen(clave: string): void {
    delete this.imagenes[clave];
    this.subidas.delete(clave);
    this.estadoImagen[clave] = '';
    delete this.nombreGuardado[clave];
    delete this.enFichaSinVista[clave];
    this.archivosTraidos?.claves.delete(clave);
    this.cdr.markForCheck();
  }

  // ══════════════════════════════════════════════════════════════════
  //  RIEL DE PASOS (scroll lateral)
  // ══════════════════════════════════════════════════════════════════
  /**
   * El riel de pasos se arrastra de lado a lado con el dedo o con el ratón. En el celular el
   * scroll táctil basta, pero en escritorio no hay forma de moverlo sin barra visible: con 16
   * pasos, los últimos quedaban cortados y nadie sabía que existían.
   *
   * `movio` distingue arrastrar de hacer clic: sin eso, soltar el ratón encima de un chip
   * después de arrastrar saltaba de paso sin querer.
   */
  private arrastre = { activo: false, inicioX: 0, inicioScroll: 0, movio: false };

  /** Se usa `pointer*` y no `mouse*`: cubre ratón, dedo y lápiz con el mismo código. */
  rielAbajo(ev: PointerEvent, riel: HTMLElement): void {
    this.arrastre = { activo: true, inicioX: ev.clientX, inicioScroll: riel.scrollLeft, movio: false };
    // Con captura el arrastre sigue vivo aunque el puntero se salga del riel. Sin ella, mover
    // rápido hacia arriba cortaba el gesto a media barra y el riel se quedaba a medio camino.
    try { riel.setPointerCapture(ev.pointerId); } catch { /* navegador sin soporte: da igual */ }
  }

  rielMover(ev: PointerEvent, riel: HTMLElement): void {
    if (!this.arrastre.activo) return;
    const d = ev.clientX - this.arrastre.inicioX;
    if (Math.abs(d) > 4) this.arrastre.movio = true;
    riel.scrollLeft = this.arrastre.inicioScroll - d;
  }

  rielSoltar(_riel?: HTMLElement): void {
    this.arrastre.activo = false;
    // `movio` se limpiaba SOLO dentro de `rielArrastro()`, o sea solo si el arrastre terminaba
    // justo encima de un chip. Al soltar en un hueco se quedaba en true y se tragaba el
    // siguiente clic bueno: la persona tocaba un paso y no pasaba nada. El `setTimeout(0)`
    // deja que el `click` que sigue al `pointerup` todavía lo vea —para no saltar de paso al
    // final de un arrastre— y lo limpia inmediatamente después.
    setTimeout(() => { this.arrastre.movio = false; }, 0);
  }

  /** Devuelve true si el clic viene de un arrastre y no debe cambiar de paso. */
  rielArrastro(): boolean {
    if (this.arrastre.movio) { this.arrastre.movio = false; return true; }
    return false;
  }

  /**
   * Flechas de los extremos. El arrastre sirve en el celular, pero en escritorio con 17 pasos
   * nadie adivina que la barra se puede mover: las flechas lo hacen explícito.
   */
  rielDesplazar(hacia: -1 | 1): void {
    // Se busca el riel aquí en vez de recibirlo por referencia de plantilla: es una sola
    // barra en toda la pantalla y así el botón no depende de que la referencia esté resuelta.
    const riel = document.querySelector('.riel') as HTMLElement | null;
    if (!riel) return;
    this.deslizar(riel, riel.scrollLeft + hacia * Math.round(riel.clientWidth * 0.7));
  }

  /**
   * Animación propia en vez de `behavior: 'smooth'`.
   *
   * El scroll suave del navegador se CANCELA en este riel y lo deja clavado en 0 —pasaba con
   * las flechas y con el centrado del paso activo—, así que se anima a mano: nunca falla y
   * además respeta a quien pidió menos movimiento en su sistema.
   */
  private deslizar(riel: HTMLElement, destino: number): void {
    const max = riel.scrollWidth - riel.clientWidth;
    const fin = Math.max(0, Math.min(destino, max));
    const ini = riel.scrollLeft;
    const dist = fin - ini;
    if (!dist) return;

    // Se salta la animación —y se salta al destino— cuando no tiene sentido animar:
    //  · la persona pidió menos movimiento en su sistema;
    //  · la pestaña está en segundo plano, donde requestAnimationFrame NO corre y el riel
    //    se quedaría a medio camino hasta que alguien volviera a mirarla.
    const reduce = typeof matchMedia !== 'undefined'
      && matchMedia('(prefers-reduced-motion: reduce)').matches;
    const oculta = typeof document !== 'undefined' && document.visibilityState === 'hidden';
    if (reduce || oculta) { riel.scrollLeft = fin; return; }

    const t0 = performance.now();
    const dur = 260;
    const paso = (t: number) => {
      const k = Math.min(1, (t - t0) / dur);
      riel.scrollLeft = ini + dist * (1 - Math.pow(1 - k, 3));   // easing suave al final
      if (k < 1) requestAnimationFrame(paso);
    };
    requestAnimationFrame(paso);
  }

  /** Deja el paso activo centrado, para que siempre se vea dónde va. */
  private centrarPaso(): void {
    if (typeof document === 'undefined') return;
    setTimeout(() => {
      const riel = document.querySelector('.riel') as HTMLElement | null;
      const chip = riel?.querySelectorAll('.paso-chip')[this.pasoActual] as HTMLElement | undefined;
      if (!riel || !chip) return;
      this.deslizar(riel, chip.offsetLeft - riel.clientWidth / 2 + chip.offsetWidth / 2);
    }, 60);
  }

  // ══════════════════════════════════════════════════════════════════
  //  CONFIRMACIÓN DEL CORREO
  // ══════════════════════════════════════════════════════════════════
  /** El correo que hay ahora en el formulario, como lo compara el backend. */
  get correoActual(): string {
    return String(this.form?.get('correo')?.value || '').trim().toLowerCase();
  }

  /** ¿El correo que hay ahora es el que la persona confirmó? Cambiarlo obliga a repetir. */
  get correoConfirmado(): boolean {
    return !!this.correoActual && this.correoVerificado === this.correoActual;
  }

  /** Al llegar al paso: si hace falta, se manda el código sin que tenga que pedirlo. */
  private alEntrarPasoCorreo(): void {
    this.compError = '';
    if (this.portal || this.correoConfirmado || this.compOcupado) return;
    const vigente = this.comp && this.comp.vigente && this.comp.correo.trim().toLowerCase() === this.correoActual;
    if (vigente) { this.iniciarSondeoCorreo(); return; }
    void this.enviarCodigoCorreo();
  }

  async enviarCodigoCorreo(): Promise<void> {
    const doc = String(this.form.get('numeroCedula')?.value || '').trim();
    const correo = this.correoActual;
    if (!doc || !correo) {
      this.compError = 'Primero escriba su número de documento y su correo en los pasos anteriores.';
      this.cdr.markForCheck();
      return;
    }
    if (this.compOcupado) return;
    if (this.compPideFechaPara !== correo) { this.compPideFecha = false; this.compSinCambio = false; }
    const fecha = String(this.form.get('fechaExpedicionCC')?.value || '').trim();
    if (this.compPideFecha && !fecha && !this.compSinCambio) {
      this.compError = 'Escriba la fecha de expedición de su documento: día, mes y año.';
      this.cdr.markForCheck();
      return;
    }
    // Hace menos de 60 s salió un código a este correo y el campo para escribirlo está a la vista:
    // otro anularía ése (24-nov-2026). Sin `comp` (se descartó la confirmación) sí se manda.
    if (this.comp && this.espera.restantes(this.claveCorreo) > 0) {
      this.iniciarSondeoCorreo();
      return;
    }
    this.compOcupado = true;
    this.compError = '';
    this.compCodigo = '';
    this.cdr.markForCheck();
    try {
      // El backend solo envía al correo que YA está guardado en la ficha: se guarda antes.
      // No basta con que la ficha exista: el correo se escribe en el paso anterior y su
      // guardado automático sale 800 ms DESPUÉS de entrar aquí, así que el código se pedía
      // con el correo viejo (o ninguno) en la ficha y el backend respondía «Todavía no
      // tenemos guardado ese correo» aunque estuviera bien escrito (107 veces el 05-nov).
      if (this.fichaGuardada !== this.claveFicha(this.payloadUpsert())
          || this.correoGuardado !== correo) {
        await this.upsertEnCola(() => this.payloadUpsert());
      }
      const cuerpo: any = { numero_documento: doc, correo };
      if (this.compSinCambio) cuerpo.sin_cambio = true;
      else if (this.compPideFecha) cuerpo.fecha_expedicion = fecha;
      const r: any = await firstValueFrom(this.http.post(`${this.urlComprobarCorreo}/enviar`, cuerpo));
      this.compPideFecha = false;
      this.comp = r;
      if (r?.confirmado) {
        // No hace falta código (ya tiene cuenta, o una prueba reciente): el paso sobra y se
        // sigue de largo. Con `trasCorreo` se vuelve adonde iba, aunque se llegara hacia atrás.
        this.marcarCorreoConfirmado(correo);
        if (this.pasos[this.pasoActual]?.especial === 'correo') {
          this.compOcupado = false;
          const adelante = this.avanzando || this.trasCorreo !== null;
          this.irA(this.pasoActual + (adelante ? 1 : -1));
          return;
        }
      } else {
        // Al reanudar (o al crear la cuenta) se llega aquí sin haberlo pedido: se dice por qué.
        const porque = this.trasCorreo !== null ? 'Antes de seguir donde iba, confirme su correo. ' : '';
        this.compMensaje = `${porque}Le enviamos un código de 6 números a ${r?.correo || correo}. `
          + 'Si no lo ve, revise la carpeta de spam o de correo no deseado.';
        this.iniciarEspera(this.claveCorreo);
        this.iniciarSondeoCorreo();
      }
    } catch (e: any) {
      const codigo = String(e?.error?.codigo || '');
      if (Number(e?.status) === 422 && codigo === 'FECHA_PARA_CAMBIAR_CORREO') {
        // 2026-12-01: otro correo confirmado. Con la fecha de expedición se cambia por el escrito.
        this.compPideFecha = true;
        this.compPideFechaPara = correo;
        this.compMensaje = String(e.error.mensaje || '');
        this.compError = '';
        // Ya la escribió antes (volvió a este paso): se manda sin pedirla otra vez.
        if (fecha) {
          this.compOcupado = false;
          return this.enviarCodigoCorreo();
        }
      } else if (Number(e?.status) === 422 && codigo.startsWith('FECHA_')) {
        this.compError = String(e.error.mensaje || 'Revise la fecha de expedición.');
      } else if ([401, 403, 404, 405].includes(Number(e?.status))) {
        this.compNoDisponible = true;
        this.compMensaje = 'La confirmación del correo no está disponible en este momento. Puede seguir.';
      } else if (this.avisoCorreoFicha && Number(e?.status) >= 400 && Number(e?.status) < 500) {
        // La ficha tiene OTRO correo confirmado y el guardado siguió sin el escrito (ver
        // `upsertEnCola`): «Todavía no tenemos guardado ese correo» no le diría por qué.
        this.compError = this.avisoCorreoFicha;
      } else {
        this.compError = e?.error?.mensaje
          || 'No pudimos enviar el código. Revise su conexión y pulse «Enviar código» otra vez.';
      }
    }
    this.compOcupado = false;
    this.cdr.markForCheck();
  }

  /** «Seguir sin cambiar el correo»: código al correo escrito, sin tocar el registro (2026-12-01). */
  seguirSinCambiarCorreo(): void {
    this.compSinCambio = true;
    this.compPideFechaPara = this.correoActual;
    this.compError = '';
    void this.enviarCodigoCorreo();
  }

  async verificarCodigoCorreo(seguir = false): Promise<void> {
    const codigo = this.compCodigo.replace(/\D/g, '');
    if (!this.comp) { void this.enviarCodigoCorreo(); return; }
    if (codigo.length !== 6) {
      this.compError = 'El código tiene 6 números.';
      this.cdr.markForCheck();
      return;
    }
    this.compOcupado = true;
    this.compError = '';
    this.cdr.markForCheck();
    try {
      const r: any = await firstValueFrom(this.http.post(
        `${this.urlComprobarCorreo}/${encodeURIComponent(this.comp.id)}/verificar`, { codigo }));
      this.comp = r;
      if (r?.confirmado) this.marcarCorreoConfirmado(String(r.correo || this.correoActual));
    } catch (e: any) {
      this.compError = e?.error?.mensaje || 'No pudimos comprobar el código. Intente otra vez.';
    }
    this.compOcupado = false;
    this.cdr.markForCheck();
    if (seguir && this.correoConfirmado && this.pasos[this.pasoActual]?.especial === 'correo') this.siguiente();
  }

  private marcarCorreoConfirmado(correo: string): void {
    this.correoVerificado = correo.trim().toLowerCase();
    this.compError = '';
    this.compMensaje = '';
    this.problemas = [];
    this.pararSondeoCorreo();
  }

  /** Por si pulsa el botón del correo en vez de escribir el código: se mira cada 5 s. */
  private iniciarSondeoCorreo(): void {
    this.pararSondeoCorreo();
    if (typeof window === 'undefined' || !this.comp) return;
    this.compSondeo = setInterval(() => {
      if (!this.comp || this.correoConfirmado || this.pasos[this.pasoActual]?.especial !== 'correo') {
        this.pararSondeoCorreo();
        return;
      }
      this.http.get<any>(`${this.urlComprobarCorreo}/${encodeURIComponent(this.comp.id)}`).subscribe({
        next: (r) => {
          if (r?.confirmado) { this.comp = r; this.marcarCorreoConfirmado(String(r.correo || this.correoActual)); this.cdr.markForCheck(); }
        },
        error: () => { /* un sondeo fallido no se muestra: el siguiente lo reintenta */ },
      });
    }, 5000);
  }

  private pararSondeoCorreo(): void {
    if (this.compSondeo) { clearInterval(this.compSondeo); this.compSondeo = null; }
  }

  /** Vuelve al paso de los datos personales para corregir el correo. */
  cambiarCorreo(): void {
    const i = this.pasos.findIndex(p => p.clave === 'personales');
    if (i >= 0) this.irA(i);
  }

  private get indicePasoCorreo(): number {
    return this.pasos.findIndex(p => p.especial === 'correo');
  }

  /**
   * Reanudar (ficha traída con el código) MÁS ALLÁ de «Confirme su
   * correo» sin haberlo confirmado en esta sesión: se pasa primero por ese paso. Si `/enviar`
   * dice que no hace falta, sigue solo hasta `paso`; si manda el código, se pide ahí. Así quien
   * no tiene cuenta no llega al hito de la cuenta, o al envío, sin el código que `/register` exige (11-08).
   */
  private reanudarEn(paso: number): void {
    const iCorreo = this.indicePasoCorreo;
    if (!this.portal && !this.compNoDisponible && iCorreo >= 0 && paso > iCorreo && !this.correoConfirmado) {
      this.trasCorreo = paso;   // antes de irA: el paso del correo lo lee al pedir el código
      this.irA(iCorreo);
      return;
    }
    this.irA(paso);
  }

  /**
   * `/register` dijo 403 `REGISTRO_REQUIERE_CODIGO`: la confirmación que había no le sirve (vieja,
   * o de un correo que no es el de la ficha). Se olvida y se lleva a «Confirme su correo», que
   * pide un código nuevo; al confirmarlo vuelve a `destino`, y el alta se reintenta (el hito o
   * el envío final, porque la cuenta queda en `fallo`).
   */
  confirmarCorreoParaCuenta(destino: number = this.pasoActual): void {
    const iCorreo = this.indicePasoCorreo;
    if (iCorreo < 0) return;
    this.correoVerificado = '';
    this.comp = null;
    this.compCodigo = '';
    this.compMensaje = '';
    this.enviado = false;
    this.trasCorreo = destino;
    this.irA(iCorreo);
  }

  ngOnDestroy(): void {
    this.pararSondeoCorreo();
    this.pararRelojEspera();
    this.pararEncuadre();
    if (this.temporizadorListas) clearTimeout(this.temporizadorListas);
  }

  // ══════════════════════════════════════════════════════════════════
  //  NAVEGACIÓN
  // ══════════════════════════════════════════════════════════════════
  irA(i: number): void {
    const avanza = i >= this.pasoActual;
    this.avanzando = avanza;
    // Se llegó al paso del correo desde otro sitio (reanudar, crear la cuenta, enviar): una vez
    // confirmado, «Siguiente» devuelve a la persona adonde iba en vez de al paso de al lado.
    if (avanza && this.trasCorreo !== null && this.correoConfirmado
        && this.pasos[this.pasoActual]?.especial === 'correo') {
      i = Math.max(i, this.trasCorreo);
    }
    // «Confirme su correo» se pide UNA vez: con el correo ya confirmado el paso sobra y se
    // salta en el sentido en que se iba (adelante o atrás). 04-nov-2026.
    if (this.pasos[i]?.especial === 'correo' && this.correoConfirmado && !this.portal) {
      i = avanza ? i + 1 : i - 1;
    }
    if (this.pasos[i]?.especial !== 'correo') this.trasCorreo = null;
    // 25-nov-2026 (pedido del usuario): fuera del portal no se pasa del hito. Con la primera parte
    // completa el formulario termina aquí (cuenta + pantalla final); si falta algo, se queda en el
    // último paso de la primera parte, donde «Siguiente» dice qué falta.
    if (this.soloPrimeraParte && avanza && i >= this.indiceHito) {
      if (this.pasosAnterioresCompletos(this.indiceHito)) { this.terminarPrimeraParte(); return; }
      i = this.indiceHito - 1;
    }
    // Una sección que no aplica (sin pareja, sin hijos…) no se muestra: se sigue a la próxima.
    while (i > 0 && i < this.pasos.length - 1 && !this.pasoAplica(i)) i += avanza ? 1 : -1;
    this.pasoActual = Math.max(0, Math.min(i, this.pasos.length - 1));
    this.maxPasoVisto = Math.max(this.maxPasoVisto, this.pasoActual);
    this.problemas = [];
    this.guardarEnServidor();
    // La foto o la cédula pudo subirla la oficina por el escáner mientras tanto (18-nov-2026).
    this.alEntrarPasoArchivos();
    // Al LLEGAR al hito de cuenta (Evaluación ocupacional desde el 17-nov-2026; antes, Tallas de
    // dotación) el acceso se crea aquí mismo, con su aviso en pantalla y su correo. Antes esperaba al envío final, y quien dejaba el
    // formulario a medias —la mayoría— nunca llegaba a tener con qué entrar a ver su proceso.
    // Con la cuenta se encolan los robots: desde el 11-nov-2026, solo con los pasos anteriores
    // completos. Normalmente ya lo están («Siguiente» no deja pasar un obligatorio vacío); lo que
    // esto frena es llegar al hito saltando con la barra de pasos en una ficha retomada.
    if (this.pasos[this.pasoActual]?.hito === 'cuenta' && this.pasosAnterioresCompletos(this.pasoActual)) {
      // 12-nov-2026: el aviso «Ya tenemos lo necesario para su entrevista» sale aquí y no tras
      // Experiencia: la Entrevista exige también Emergencia, Padres y Evaluación, y quien se iba
      // en el paso 13 creyendo que bastaba quedaba sin cuenta, sin robots y sin entrevista.
      // 17-nov-2026 (pedido del usuario): Emergencia y Padres pasaron a DESPUÉS de Tallas, y el hito
      // a Evaluación (paso 14), así que el aviso y la cuenta ya no esperan a ninguno de esos cuatro.
      // 20-nov-2026 (requerimiento de Selección): el aviso es «¡FELICITACIONES! YA ESTÁS LISTO PARA TU
      // ENTREVISTA.» y aquí empieza la SEGUNDA PARTE, que sigue hacia adelante: lo que faltó se
      // pide en secciones propias al final («Datos de su pareja», «Datos de sus hijos»…).
      this.listoParaContratacion = true;
      // 20-nov-2026 (pedido del usuario): la cuenta de tesoro.tuapo.co YA NO se crea aquí sino al
      // «Enviar» (`enviar` → `asegurarCuentaAcceso`): al crearla, el backend le manda a la persona
      // el correo con su usuario y contraseña, y eso debe esperar al final. Aquí siguen saliendo los
      // robots de antecedentes —para que estén listos para la entrevista— y la felicitación.
      // «Entrar con un código» no necesita la cuenta: ms-auth-admin busca la ficha en ms-hr.
      if (!this.portal) {
        this.pedirAntecedentes(
          String(this.form.get('numeroCedula')?.value || '').trim(),
          String(this.form.get('tipoDoc')?.value || '').trim());
      }
      this.felicitarPrimeraFase();
    }
    if (this.pasos[this.pasoActual]?.especial === 'correo') this.alEntrarPasoCorreo();
    else this.pararSondeoCorreo();
    this.centrarPaso();
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
    this.cdr.markForCheck();
  }

  /**
   * ¿Están respondidas todas las preguntas obligatorias (visibles) de los pasos anteriores a
   * `hasta`, incluidas las de cada hijo? Es la condición para crear la cuenta y encolar los robots
   * en el hito (Evaluación ocupacional desde el 17-nov-2026). Evaluación, Tallas, Emergencia y
   * Padres van desde entonces en el hito o después, así que ya no forman parte de esa condición.
   *
   * <p>Mira solo los DATOS, no las confirmaciones de la sesión (casilla de la edad, código del
   * correo, autorización): una ficha retomada con «¿Ya se registró antes?» trae los datos pero no
   * esas marcas, y no por eso le falta nada a la Entrevista. Las marcas las sigue exigiendo el
   * envío final, que pasa `revisar` por todos los pasos. Tampoco escribe `erroresCampo`.
   */
  private pasosAnterioresCompletos(hasta: number): boolean {
    for (let i = 0; i < hasta; i++) {
      if (!this.pasoConObligatoriosCompletos(i)) return false;
    }
    return true;
  }

  /** Un solo paso, con el mismo criterio que `pasosAnterioresCompletos`. */
  private pasoConObligatoriosCompletos(i: number): boolean {
    const paso = this.pasos[i];
    for (const c of paso?.campos ?? []) {
      if (!c.req || !this.visible(c)) continue;
      const v = this.form.get(c.name)?.value;
      if (Array.isArray(v) ? v.length === 0 : !String(v ?? '').trim()) return false;
    }
    if (this.esPasoDeHijos(paso)
        && this.hijos.controls.some((g, fila) =>
          this.camposHijo.some(c => this.mostrarHijo(c, fila, paso) && g.get(c.name)?.invalid))) {
      return false;
    }
    return true;
  }

  /**
   * ¿La sección `i` tiene algo que preguntar con lo ya respondido? (20-nov-2026) Las secciones de
   * la segunda parte con `saltarSiVacio` no aparecen si ninguna de sus preguntas aplica (soltero →
   * sin «Datos de su pareja»), y «Datos de sus hijos» solo con hijos. Las demás, siempre.
   */
  pasoAplica(i: number): boolean {
    const paso = this.pasos[i];
    if (!paso) return false;
    if (paso.especial === 'hijosDetalle') {
      const hijos = this.form?.get('hijos') as FormArray | null;
      return !!hijos && hijos.length > 0;
    }
    if (!paso.saltarSiVacio) return true;
    return (paso.campos ?? []).some(c => this.visible(c));
  }

  /** A dónde lleva «Siguiente» (+1) o «Atrás» (-1): salta las secciones que no aplican. */
  private destino(desde: number, sentido: 1 | -1): number {
    let i = desde + sentido;
    while (i > 0 && i < this.pasos.length - 1 && !this.pasoAplica(i)) i += sentido;
    return Math.max(0, Math.min(i, this.pasos.length - 1));
  }

  /**
   * Capturas sin las que la oficina no puede abrir la Entrevista (ms-hr `IdentidadRequisitos`:
   * cédula + foto; el correo ya lo exige su paso). Son opcionales en el formulario desde el
   * 11-04, así que se le dice a la persona cuáles le faltan en vez de dejar que se entere en la
   * oficina. Cuenta lo capturado en esta sesión y lo que ya estaba en la ficha (`subidas`).
   */
  get faltanParaEntrevista(): string[] {
    const nombres: Record<string, string> = {
      foto: 'su foto de perfil',
      cedula_frente: 'la cara 1 (frente) de su documento',
      cedula_reverso: 'la cara 2 (respaldo) de su documento',
    };
    return Object.keys(nombres)
      .filter(k => !this.imagenes[k] && !this.subidas.has(k))
      .map(k => nombres[k]);
  }

  /** Lleva al paso de la foto o al del documento, el primero al que le falte algo. */
  irAFaltantesEntrevista(): void {
    const falta = (k: string) => !this.imagenes[k] && !this.subidas.has(k);
    const clave = falta('foto') ? 'foto' : 'identidad';
    const i = this.pasos.findIndex(p => p.clave === clave);
    if (i >= 0) this.irA(i);
  }

  // ══════════════════════════════════════════════════════════════════
  //  LO QUE YA ESTÁ EN LA FICHA (aunque lo haya subido la oficina)
  // ══════════════════════════════════════════════════════════════════
  // Pedido 18-nov-2026: la oficina puede tomarle la foto de perfil o escanearle la cédula desde
  // el Escáner de documento (tesoro.tuapo.co/escaner-documento) mientras la persona llena esto.
  // Al refrescar la sección —al entrar al paso o con «Actualizar»— la persona tiene que verlo, y
  // el paso solo se marca con ✓ si de verdad está subido.

  /**
   * Clave de la sesión que CREÓ la ficha: ms-hr la manda en el primer guardado de un documento
   * que no existía (`clave_formulario`). Con ella, o con el token de «Entrar con un código», la
   * consulta trae las imágenes; sin ninguna de las dos solo dice si están: quien escribe la cédula
   * de una ficha que ya existía no probó ser su dueño. Solo en memoria, como todo desde el 18-nov.
   */
  private claveArchivos: { ficha: string; clave: string } | null = null;
  /** Capturas que están en la ficha pero sin imagen a la vista: el texto que va en su tarjeta. */
  enFichaSinVista: Record<string, string> = {};
  /** Grupo cuya ficha se está consultando ahora ('foto' | 'identidad'); null si ninguno. */
  refrescandoArchivos: 'foto' | 'identidad' | null = null;
  /** Resultado del último «Actualizar» de cada grupo, si hay algo que decir. */
  avisoArchivos: Record<string, string> = {};
  /** Capturas que puso `aplicarArchivos` y de qué ficha (`TIPO|número`). */
  private archivosTraidos: { ficha: string; claves: Set<string> } | null = null;

  /**
   * Si la persona corrigió el tipo o el número de documento, lo que se trajo de la ficha anterior
   * no es suyo: se quita, para que ni el ✓ del paso ni el envío final lo den por subido.
   */
  private olvidarArchivosDeOtraFicha(): void {
    const t = this.archivosTraidos;
    if (!t || t.ficha === this.fichaEnPantalla()) return;
    for (const k of t.claves) {
      delete this.imagenes[k];
      this.subidas.delete(k);
      delete this.estadoImagen[k];
      delete this.enFichaSinVista[k];
    }
    this.archivosTraidos = null;
  }

  /** Tipo y número en pantalla, en la misma forma que `claveFicha(payloadUpsert())`. */
  private fichaEnPantalla(): string {
    const tipo = String(this.form.get('tipoDoc')?.value ?? '').trim().toUpperCase();
    const doc = String(this.form.get('numeroCedula')?.value ?? '').trim();
    return `${tipo}|${doc}`;
  }

  /** ¿La captura ya quedó en la ficha? (subida en esta sesión, traída con el código o refrescada). */
  enFicha(clave: string): boolean {
    return this.subidas.has(clave);
  }

  /**
   * ¿Al paso le falta subir alguna de sus capturas? Solo la foto y el documento: son los que la
   * Entrevista exige (`faltanParaEntrevista`) y los que puede subir la oficina por el escáner. La
   * hoja de vida es opcional y su paso se marca como siempre.
   */
  pasoSinArchivo(i: number): boolean {
    const p = this.pasos[i];
    if (!p || (p.especial !== 'foto' && p.especial !== 'identidad')) return false;
    return this.capturasDelPaso(p).some(c => !this.enFicha(c.clave));
  }

  /** Lo que dice la bolita del riel: ✓ hecho, ! visitado pero sin archivo, o el número. */
  bolitaPaso(i: number): string {
    if (i >= this.maxPasoVisto || i === this.pasoActual) return String(i + 1);
    return this.pasoSinArchivo(i) ? '!' : '✓';
  }

  /** Consulta al ENTRAR a los pasos de foto y documento, si les falta algo. */
  private alEntrarPasoArchivos(): void {
    const esp = this.pasos[this.pasoActual]?.especial;
    if (esp !== 'foto' && esp !== 'identidad') return;
    if (this.capturasDe(esp).every(c => this.enFicha(c.clave))) return;
    void this.refrescarArchivos(esp);
  }

  /**
   * Trae de la ficha lo que ya tiene del grupo y lo pone en su tarjeta. `manual` = la persona
   * pulsó «Actualizar»: se le dice el resultado aunque no haya nada nuevo.
   */
  async refrescarArchivos(grupo: 'foto' | 'identidad', manual = false): Promise<void> {
    const tipoDoc = String(this.form.get('tipoDoc')?.value ?? '').trim();
    const doc = String(this.form.get('numeroCedula')?.value ?? '').trim();
    if (this.refrescandoArchivos) return;
    if (!tipoDoc || doc.length < 5) {
      if (manual) {
        this.avisoArchivos[grupo] = 'Primero escriba su número de documento.';
        this.cdr.markForCheck();
      }
      return;
    }
    const ficha = this.fichaEnPantalla();
    const clave = this.claveArchivos?.ficha === ficha ? this.claveArchivos.clave : null;

    this.refrescandoArchivos = grupo;
    this.avisoArchivos[grupo] = '';
    this.cdr.markForCheck();
    try {
      const r = await firstValueFrom(this.candidatoNewS.getArchivosFicha({
        tipoDoc, numeroDocumento: doc, grupo, token: this.tokenAcceso, clave,
      }));
      // Si cambió el documento mientras se consultaba, lo que llegó es de otra ficha.
      if (this.fichaEnPantalla() !== ficha || !r) return;
      const nuevas = this.aplicarArchivos(r, this.capturasDe(grupo), doc);
      if (manual && !nuevas) {
        const faltan = this.capturasDe(grupo).some(c => !this.enFicha(c.clave));
        this.avisoArchivos[grupo] = faltan
          ? 'Todavía no está en su ficha. Si se la están tomando en la oficina, espere un momento y vuelva a pulsar «Actualizar».'
          : 'Ya está todo en su ficha.';
      }
    } catch {
      if (manual) this.avisoArchivos[grupo] = 'No pudimos consultar su ficha. Revise la conexión e intente otra vez.';
    } finally {
      this.refrescandoArchivos = null;
      this.cdr.markForCheck();
    }
  }

  /**
   * Vuelca la respuesta de la ficha sobre las tarjetas. Devuelve cuántas cambiaron.
   *
   * <p>Lo que la persona capturó y no terminó de subir ('subiendo' o 'error') no se pisa: es lo
   * último que hizo y se sube al enviar. Lo demás lo manda la ficha: si la oficina la reemplazó,
   * se ve la nueva. Las imágenes solo se aceptan si la ficha que respondió es la de la pantalla.
   */
  private aplicarArchivos(r: ArchivosFicha, capturas: CapturaDef[], doc: string): number {
    const conImagen = !!r.con_imagenes && mismoNumeroDocumento(r.numero_documento, doc);
    const ficha = this.fichaEnPantalla();
    const traidos = this.archivosTraidos?.ficha === ficha ? this.archivosTraidos : { ficha, claves: new Set<string>() };
    this.archivosTraidos = traidos;
    let cambios = 0;
    for (const c of capturas) {
      const a = (r as unknown as Record<string, ArchivoFicha | undefined>)[c.clave];
      if (!a?.cargado) continue;
      const estado = this.estadoImagen[c.clave];
      if (estado === 'subiendo' || estado === 'error') continue;
      const url = conImagen && typeof a.file_url === 'string' && a.file_url.startsWith('data:image/') ? a.file_url : '';
      if (url) {
        if (this.imagenes[c.clave] !== url) { this.imagenes[c.clave] = url; cambios++; }
        delete this.enFichaSinVista[c.clave];
      } else if (!this.imagenes[c.clave] && !this.enFichaSinVista[c.clave]) {
        this.enFichaSinVista[c.clave] = conImagen
          ? 'Ya está en su ficha.'
          : 'Ya está en su ficha. Por seguridad solo la mostramos aquí si entra con su código.';
        cambios++;
      }
      if (!this.subidas.has(c.clave)) { this.subidas.add(c.clave); cambios++; }
      this.estadoImagen[c.clave] = 'guardado';
      traidos.claves.add(c.clave);
    }
    return cambios;
  }

  siguiente(): void {
    // En el paso de identificación "Siguiente" ES el botón del paso: hace la búsqueda en vez
    // de avanzar a ciegas. Tener dos botones que parecían lo mismo —"Continuar" dentro de la
    // tarjeta y "Siguiente" debajo— hacía que la gente pulsara el de abajo y se saltara la
    // búsqueda sin enterarse, que es justo lo que este paso existe para evitar.
    const paso = this.pasos[this.pasoActual];
    if (paso.especial === 'identificacion' && !this.idOcupado) {
      // En 'pregunta' busca; en 'aviso' la búsqueda ya se hizo y "Siguiente" es la salida
      // natural —seguir llenando—. Sin esta segunda rama la persona quedaba encerrada:
      // "Siguiente" repetía la búsqueda y volvía a mostrarle el mismo aviso.
      if (this.idFase === 'pregunta') { void this.continuar(); return; }
      // Correo de varias personas con un documento NUEVO escrito en el aviso: «Siguiente» manda el
      // código con ese documento, que es lo que la persona espera, en vez de saltarse la búsqueda.
      if (this.idFase === 'aviso' && this.idMotivo === 'ambiguo'
          && this.idDoc.trim() && this.idDoc.trim() !== this.idDocBuscado) { void this.continuar(); return; }
      if (this.idFase === 'aviso') { this.continuarSinCodigo(); return; }
    }

    // En el paso del correo, con el código ya escrito, "Siguiente" lo confirma y sigue.
    if (paso.especial === 'correo' && !this.correoConfirmado && /^\d{6}$/.test(this.compCodigo.trim())) {
      void this.verificarCodigoCorreo(true);
      return;
    }

    const fallas = this.revisar(this.pasoActual);
    if (fallas.length) { this.problemas = fallas; this.cdr.markForCheck(); return; }
    if (this.pasos[this.pasoActual].especial === 'identificacion') this.copiarIdentificacion();
    this.irA(this.destino(this.pasoActual, 1));
  }

  atras(): void { this.irA(this.destino(this.pasoActual, -1)); }

  get progreso(): number {
    // Fuera del portal el recorrido acaba en el hito: la barra se llena al llegar a él.
    const total = this.soloPrimeraParte ? this.indiceHito : this.pasos.length - 1;
    return Math.min(100, Math.round((this.pasoActual / Math.max(1, total)) * 100));
  }

  /**
   * 25-nov-2026: el formulario público solo llega hasta «listo para su entrevista»; la segunda
   * parte la llena la persona entrando a tesoro.tuapo.co (módulo Aspirante). El portal «Mis datos»
   * sigue mostrando todo.
   */
  get soloPrimeraParte(): boolean { return !this.portal && this.indiceHito > 0; }

  /** Posición del hito (Tallas): el primer paso de la segunda parte. -1 si el esquema no lo tiene. */
  get indiceHito(): number { return this.pasos.findIndex(p => p.hito === 'cuenta'); }

  /** El paso sale en la barra: fuera del portal, solo los de la primera parte. */
  enRecorrido(i: number): boolean { return !this.soloPrimeraParte || i < this.indiceHito; }

  // ══════════════════════════════════════════════════════════════════
  //  RESUMEN
  // ══════════════════════════════════════════════════════════════════
  resumen(): { paso: PasoDef; indice: number; filas: { label: string; valor: string }[] }[] {
    return this.pasos
      .map((paso, indice) => {
        const filas: { label: string; valor: string }[] = [];
        for (const c of paso.campos) {
          if (!this.visible(c)) continue;
          const texto = this.textoDe(c);
          if (texto) filas.push({ label: c.label, valor: texto });
        }
        if (paso.especial === 'hijos' && this.hijos.length) {
          this.hijos.controls.forEach((g, i) =>
            filas.push({
              label: `Hijo ${i + 1}`,
              valor: [g.get('nombresHijo')?.value, g.get('apellidosHijo')?.value]
                .filter(Boolean).join(' ') || '(sin nombre)',
            }));
        }
        return { paso, indice, filas };
      })
      .filter(b => b.filas.length);
  }

  /** Valor legible: para las listas muestra la etiqueta, no el código interno. */
  private textoDe(c: CampoDef): string {
    const v = this.form.get(c.name)?.value;
    if (v == null || v === '') return '';
    if (Array.isArray(v)) {
      if (!v.length) return '';
      const ops = this.opciones(c);
      return v.map(x => ops.find(o => o.codigo === x)?.descripcion ?? x).join(', ');
    }
    if (c.tipo === 'select' || c.tipo === 'si_no') {
      return this.opciones(c).find(o => o.codigo === v)?.descripcion ?? String(v);
    }
    return String(v);
  }

  // ══════════════════════════════════════════════════════════════════
  //  AUTOGUARDADO
  // ══════════════════════════════════════════════════════════════════
  /**
   * Guarda el avance EN LA BASE. Desde el 18-nov-2026 es el único guardado: el navegador ya no
   * guarda borrador, y quien sigue otro día (o desde otro teléfono) entra con «Entrar con un
   * código». `by-document-upsert` es idempotente por documento, así que llamarlo en cada paso
   * va completando la misma ficha.
   *
   * Solo arranca cuando ya hay número de documento: antes no hay contra qué identificar la
   * ficha, y crear una vacía ensuciaría la base con registros de gente que solo miró.
   */
  private guardarEnServidor(): void {
    const doc = String(this.form.get('numeroCedula')?.value || '').trim();
    if (doc.length < 5 || !this.form.get('tipoDoc')?.value) return;

    clearTimeout(this.tempServidor);
    this.tempServidor = setTimeout(() => {
      // Si ya hay uno esperando turno, ese sale con el formulario como esté entonces, que
      // incluye este cambio. Durante el envío final sobra: el envío lleva todo.
      if (this.autoguardadoEnCola || this.enviando || this.enviado) return;
      this.autoguardadoEnCola = true;
      this.estadoServidor = 'guardando';
      this.cdr.markForCheck();
      this.upsertEnCola(() => {
        this.autoguardadoEnCola = false;
        const p = this.payloadUpsert();
        p.formulario_paso = this.maxPasoVisto + 1;
        p.formulario_completo = 0;
        return p;
      }).then(
        () => { this.estadoServidor = 'guardado'; this.cdr.markForCheck(); },
        // Un fallo acá NO se le muestra como error: lo respondido sigue en la página, el próximo
        // paso lo vuelve a intentar y el envío lleva todo. Solo se marca para que se vea que no
        // está al día («Sin conexión — no cierre esta página»).
        () => { this.estadoServidor = 'error'; this.cdr.markForCheck(); },
      );
    }, 800);
  }
  private tempServidor: any = null;
  private autoguardadoEnCola = false;

  /**
   * Un `by-document-upsert` a la vez, en el orden en que se pidieron.
   *
   * <p>El formulario guarda al cambiar de paso, al capturar cada foto y al enviar, y antes
   * cada guardado salía por su lado. Con mala señal el celular los retenía y los soltaba
   * juntos (13 en el mismo milisegundo, 28-oct): chocaban en el servidor y el envío volvía
   * con "Error interno del servidor". Encadenados, cada uno sale cuando el anterior respondió.
   *
   * <p>`armar` se llama al SALIR, no al encolar: cada guardado lleva el formulario como está
   * en ese momento, no una copia vieja que pise lo que la persona escribió mientras esperaba.
   */
  private upsertEnCola(armar: () => any): Promise<any> {
    const vuelta = this.colaGuardado.then(async () => {
      const p = armar();
      const correoEnviado = this.correoActual;
      let r: any;
      let sinCorreo = false;
      try {
        try {
          // Con el token del código de acceso, ms-hr deja cambiar un correo ya confirmado.
          r = await firstValueFrom(this.candidateS.crearActualizarCandidato(p, this.tokenAcceso));
        } catch (e: any) {
          // 409 CORREO_CONFIRMADO (2026-11-08): la cédula ya tiene OTRO correo confirmado y ms-hr
          // no guardó NADA. 20-nov-2026 (pedido del usuario): el recuadro «No pudimos guardar sus
          // respuestas» confundía y se quitó. Ahora se vuelve a mandar lo mismo SIN el correo
          // (`email: null` = ms-hr no lo toca): se guarda todo lo demás y la ficha conserva su
          // correo confirmado. El motivo se guarda para el paso «Confirme su correo», que es el
          // único sitio donde se le explica (`enviarCodigoCorreo`).
          if (!(e?.status === 409 && e?.error?.codigo === 'CORREO_CONFIRMADO')) throw e;
          this.avisoCorreoFicha = String(e.error.mensaje || e.error.error || e.error.message || '').trim()
            || 'Esta cédula ya tiene otro correo confirmado. Escriba ese mismo correo para continuar.';
          if (!p?.contacto || typeof p.contacto !== 'object') throw e;
          sinCorreo = true;
          r = await firstValueFrom(this.candidateS.crearActualizarCandidato(
            { ...p, contacto: { ...p.contacto, email: null } }, this.tokenAcceso));
        }
      } catch (e: any) {
        if (e?.status === 409 && e?.error?.codigo !== 'CORREO_CONFIRMADO') {
          // 20-nov-2026: cualquier otro 409 es el «Conflicto de datos» genérico de ms-hr, una llave
          // única que choca. En la práctica, dos hijos con el mismo documento (uq_hijo_cand_doc):
          // cada guardado volvía con 409 y la persona veía «Sin conexión», que no era cierto.
          this.avisoConflicto = AVISO_DATO_REPETIDO;
          this.cdr.markForCheck();
        }
        throw e;
      }
      if (!sinCorreo) this.avisoCorreoFicha = '';
      this.avisoConflicto = '';
      this.fichaGuardada = this.claveFicha(p);
      // Sin correo no quedó guardado el que escribió: «Confirme su correo» vuelve a intentarlo.
      this.correoGuardado = sinCorreo ? null : correoEnviado;
      // Solo llega en el guardado que CREÓ la ficha (ms-hr, 18-nov-2026): con ella se ve la foto
      // y la cédula que la oficina suba por el escáner. Ver `refrescarArchivos`.
      if (typeof r?.clave_formulario === 'string' && r.clave_formulario) {
        this.claveArchivos = { ficha: this.claveFicha(p), clave: r.clave_formulario };
      }
      return r;
    });
    // La cola sigue aunque uno falle: el siguiente vuelve a mandar el formulario completo.
    this.colaGuardado = vuelta.catch(() => undefined);
    return vuelta;
  }
  private colaGuardado: Promise<unknown> = Promise.resolve();
  /**
   * Motivo del último 409 `CORREO_CONFIRMADO` (el resto se guardó sin el correo); '' cuando un
   * guardado pasó con su correo. No se pinta en los pasos: solo en «Confirme su correo».
   */
  avisoCorreoFicha = '';
  /**
   * Último 409 sin código propio (dato repetido); '' cuando el último guardado pasó. No se pinta
   * en los pasos (20-nov-2026): el hijo repetido ya se avisa bajo su campo y el envío lo explica.
   */
  avisoConflicto = '';

  /** Ficha que ya existe en el servidor (`tipo|documento`); null mientras ninguna. */
  private fichaGuardada: string | null = null;
  /** Correo (en minúsculas) que llevaba el último guardado que respondió bien. */
  private correoGuardado: string | null = null;

  private claveFicha(p: any): string {
    return `${p?.tipo_doc ?? ''}|${p?.numero_documento ?? ''}`;
  }

  /**
   * El paso `indice`, o uno anterior si alguno antes de él tiene un obligatorio sin responder.
   *
   * <p>Para el `formulario_paso` de la ficha («Entrar con un código»), que llega como NÚMERO de
   * paso: es un entero en ms-hr. Ese número pudo contarse con otro orden de pasos; así nadie aterriza más allá de un
   * paso que le falta. En el recorrido normal no cambia nada: «Siguiente» no deja pasar un
   * obligatorio vacío, así que todo lo anterior al paso guardado ya está respondido.
   */
  private pasoParaRetomar(indice: number): number {
    const hasta = Math.max(0, Math.min(indice, this.pasos.length - 1));
    for (let i = 0; i < hasta; i++) {
      if (!this.pasoConObligatoriosCompletos(i)) return i;
    }
    return hasta;
  }

  /**
   * Borra los borradores que las versiones anteriores dejaron en este equipo.
   *
   * <p>Desde el 18-nov-2026 no se retoma nada desde el navegador (ver `CLAVE_BORRADOR_VIEJA`):
   * lo guardado de antes ya no sirve para nada y son datos personales, con imágenes en base64.
   */
  private borrarBorradoresDelEquipo(): void {
    if (typeof localStorage === 'undefined') return;   // SSR
    try {
      const claves: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i) || '';
        if (k === FormVacanciesV2.CLAVE_BORRADOR_VIEJA || k.startsWith(FormVacanciesV2.PREFIJO_BORRADOR_VIEJO)) {
          claves.push(k);
        }
      }
      // Se recogen primero y se borran después: borrar mientras se recorre corre los índices.
      for (const k of claves) localStorage.removeItem(k);
    } catch { /* almacenamiento bloqueado por el navegador: no hay nada que borrar */ }
  }

  /**
   * Entrar con el código del correo: trae de la BASE lo que la persona ya tenía, venga del
   * dispositivo que venga.
   *
   * <p>Es la única forma de seguir un formulario a medias: desde el 18-nov-2026 no se retoma
   * nada guardado en el equipo. Sirve desde cualquier aparato, pero exige probar que el buzón
   * es suyo.
   */
  async entrarConCodigo(): Promise<void> {
    const { value: datos } = await Swal.fire({
      title: 'Entrar con un código',
      html:
        '<p style="font-size:14px;color:#5C6B63;margin:0 0 12px">' +
        'Le enviamos un código al correo que tiene registrado. Con el documento o el correo basta.</p>' +
        '<input id="sw-doc" class="swal2-input" placeholder="Número de documento" inputmode="numeric">' +
        '<input id="sw-mail" class="swal2-input" type="email" placeholder="Su correo electrónico">',
      focusConfirm: false,
      showCancelButton: true,
      confirmButtonText: 'Enviarme el código',
      cancelButtonText: 'Cancelar',
      preConfirm: () => ({
        doc: (document.getElementById('sw-doc') as HTMLInputElement)?.value?.trim(),
        correo: (document.getElementById('sw-mail') as HTMLInputElement)?.value?.trim(),
      }),
    });
    if (!datos || (!datos.doc && !datos.correo)) return;

    let registrado = false;
    let mensaje = '';
    let motivo = '';
    let destino = '';
    let fallo = false;
    const clave = this.claveAcceso(datos.doc || '', datos.correo || '');
    const falta = this.espera.restantes(clave);
    if (falta > 0) {
      // Hace menos de 60 s ya salió uno a estos datos: no se pide otro (anularía ése).
      registrado = true;
      mensaje = 'Hace un momento le enviamos un código; puede tardar hasta un minuto en llegar. '
        + `Podrá pedir otro en ${formatoEspera(falta)}.`;
    } else {
      try {
        const r = await firstValueFrom(
          this.candidatoNewS.solicitarCodigoAcceso(datos.doc || '', datos.correo || ''));
        registrado = !!r?.registrado;
        mensaje = r?.mensaje || '';
        motivo = r?.motivo || '';
        destino = r?.correo || '';
        if (registrado && !motivo) this.iniciarEspera(clave);
      } catch {
        // 23-nov-2026: un 500 o la red caída NO es «no encontramos a nadie» (así se le decía).
        fallo = true;
      }
    }

    if (fallo) {
      await Swal.fire({
        icon: 'warning',
        title: 'No pudimos enviar el código',
        text: 'Tuvimos un problema para enviarlo en este momento. Espere un momento e inténtelo otra vez.',
      });
      return;
    }

    if (!registrado) {
      await Swal.fire({
        icon: 'info',
        title: 'No pudimos enviar el código',
        text: mensaje || 'No encontramos a nadie con esos datos.',
      });
      return;
    }

    // Registrada, pero no salió código nuevo: se dice por qué en vez de pedir uno que no va a llegar.
    const aviso = avisoSinCodigoNuevo(motivo, destino);
    if (motivo === 'envio') {
      await Swal.fire({ icon: 'warning', title: 'No pudimos enviar el código', text: aviso });
      return;
    }
    if (motivo === 'limite') {
      const { isConfirmed } = await Swal.fire({
        icon: 'info',
        title: 'Ya le enviamos varios códigos',
        text: aviso,
        showCancelButton: true,
        confirmButtonText: 'Escribir el código',
        cancelButtonText: 'Cerrar',
      });
      if (!isConfirmed) return;
      mensaje = 'Escriba el código del ÚLTIMO correo que le llegó.';
    }

    const { value: codigo } = await Swal.fire({
      title: 'Escriba el código',
      html: `<p style="font-size:14px;color:#5C6B63;margin:0 0 8px">${mensaje}</p>` +
        `<p style="font-size:13px;color:#5C6B63;margin:0 0 12px">${AYUDA_ULTIMO_CODIGO}</p>` +
        '<input id="sw-cod" class="swal2-input" placeholder="000000" inputmode="numeric" maxlength="6">',
      focusConfirm: false,
      showCancelButton: true,
      confirmButtonText: 'Entrar',
      cancelButtonText: 'Cancelar',
      preConfirm: () => (document.getElementById('sw-cod') as HTMLInputElement)?.value?.trim(),
    });
    if (!codigo) return;

    let token = '';
    try {
      const r = await firstValueFrom(this.candidatoNewS.verificarCodigoAcceso(
        datos.doc || '', datos.correo || '', codigo));
      token = r.token_acceso;
      this.tokenAcceso = token;
    } catch {
      await Swal.fire({
        icon: 'info',
        title: 'No pudimos entrar',
        text: CODIGO_NO_SIRVE,
      });
      return;
    }

    try {
      // Con los archivos (caras del documento y foto): en el formulario se exigen para
      // avanzar. El portal no los pide, así que ahí no vale la pena bajarlos.
      const cand = await firstValueFrom(this.candidatoNewS.getPrefillPorToken(token, !this.portal));
      this.aplicarPrefill(cand);
      if (this.portal) {
        // En el portal se entra a revisar, no a retomar: se empieza por el principio y se
        // deja navegar por todos los pasos.
        this.maxPasoVisto = this.pasos.length - 1;
        this.irA(0);
      }
      this.cdr.markForCheck();
      await Swal.fire('Listo', this.portal
        ? 'Estos son sus datos. Cambie lo que haga falta y guarde.'
        : 'Recuperamos sus datos. Revise y actualice lo que haga falta.', 'success');
    } catch {
      // El código sirvió —el token se emitió— pero la ficha no se pudo traer. Culpar al
      // código sería mentir, y además ya está consumido: pedir otro no arreglaría nada.
      await Swal.fire({
        icon: 'warning',
        title: 'No pudimos traer sus datos',
        text: 'El código era correcto, pero la ficha no se pudo cargar en este momento. '
            + 'Inténtelo de nuevo en un rato o siga llenando el formulario.',
      });
    }
  }

  /** Vuelca la respuesta del prefill sobre los controles del formulario. */
  /**
   * Reparte lo que devuelve la precarga en las 147 preguntas.
   *
   * <p>Antes solo repintaba 39: el resto llegaba en el JSON y se tiraba. Quien volvía con su
   * código tenía que reescribir cónyuge, padres, experiencia, referencias, hijos y todos los
   * bloques de vivienda —más de la mitad del formulario— aunque el sistema ya los tuviera.
   * Ese desperdicio era justo lo que la precarga venía a evitar.
   */
  private aplicarPrefill(c: any): void {
    if (!c) return;
    const info = c.info_cc ?? {}, cont = c.contacto ?? {}, resi = c.residencia ?? {};
    const viv = c.vivienda ?? {}, f0 = (c.formaciones ?? [])[0] ?? {};
    const entr = c.entrevista ?? {}, expr = c.experiencia_resumen ?? {}, dot = c.dotacion ?? {};
    const evl = c.evaluacion ?? {}, x0 = (c.experiencias ?? [])[0] ?? {}, x1 = (c.experiencias ?? [])[1] ?? {};
    const cony = c.conyuge ?? {}, pad = c.padre ?? {}, mad = c.madre ?? {}, eme = c.emergencia ?? {};
    const rp = c.referencias_personales ?? [], rf = c.referencias_familiares ?? [];

    /**
     * Los campos de selección múltiple guardan un ARRAY, pero el envío los manda unidos por
     * comas. Si se devolviera el texto tal cual, el control quedaría con un string donde
     * espera lista y ninguna casilla saldría marcada.
     */
    /**
     * La base guarda los Sí/No como booleano, pero el control espera el código del catálogo
     * ('SI' / 'NO'). Sin esta traducción el desplegable volvía en blanco aunque el dato
     * estuviera guardado. `null` se deja vacío: no es un "no", es un "no contestó".
     */
    const sino = (b: any): string => (b === true ? 'SI' : b === false ? 'NO' : '');

    const lista = (v: any): string[] => {
      if (Array.isArray(v)) return v.map(x => String(x).trim()).filter(Boolean);
      return String(v ?? '').split(',').map(x => x.trim()).filter(Boolean);
    };

    /**
     * RF-033/040/045: reconstruye "nombres" y "apellidos" de una persona relacionada.
     * Prefiere los componentes que ya guarda la base; si la ficha es vieja y solo trae el
     * nombre completo, lo parte por la última palabra —el apellido— para no perder nada.
     */
    const nomAp = (o: any): { nombres: string; apellidos: string } => {
      const pn = String(o?.primer_nombre ?? '').trim();
      const sn = String(o?.segundo_nombre ?? '').trim();
      const pa = String(o?.primer_apellido ?? '').trim();
      const sa = String(o?.segundo_apellido ?? '').trim();
      if (pn || pa) {
        return {
          nombres: [pn, sn].filter(Boolean).join(' '),
          apellidos: [pa, sa].filter(Boolean).join(' '),
        };
      }
      const ap = String(o?.apellido ?? '').trim();
      const completo = String(o?.nombre ?? '').trim().replace(/\s+/g, ' ');
      if (ap) return { nombres: completo, apellidos: ap };
      if (!completo) return { nombres: '', apellidos: '' };
      const partes = completo.split(' ');
      if (partes.length === 1) return { nombres: completo, apellidos: '' };
      return { nombres: partes.slice(0, -1).join(' '), apellidos: partes[partes.length - 1] };
    };
    const nPad = nomAp(pad), nMad = nomAp(mad), nEme = nomAp(eme);
    const nRp = [nomAp(rp[0]), nomAp(rp[1])];
    const nRf = [nomAp(rf[0]), nomAp(rf[1])];

    // RF-011: el WhatsApp guardado puede traer indicativo pegado. 10 dígitos = Colombia.
    const whaCrudo = String(cont.whatsapp ?? '').replace(/\D/g, '');
    let whaInd = '57', whaNum = whaCrudo;
    if (whaCrudo.length > 10) {
      const ind = INDICATIVOS_PAIS.map(x => x.codigo).sort((a, b) => b.length - a.length)
        .find(x => whaCrudo.startsWith(x));
      if (ind) { whaInd = ind; whaNum = whaCrudo.substring(ind.length); }
    }

    this.form.patchValue({
      tipoDoc: c.tipo_doc, numeroCedula: c.numero_documento, numeroCedula2: c.numero_documento,
      pNombre: c.primer_nombre, sNombre: c.segundo_nombre,
      pApellido: c.primer_apellido, sApellido: c.segundo_apellido,
      genero: c.sexo, estadoCivil: this.estadoCivilNormalizado(c.estado_civil),
      rh: c.rh, lateralidad: c.zurdo_diestro,
      departamento: c.departamento, ciudad: c.municipio,
      correo: cont.email, numCelular: cont.celular,
      indicativoWha: whaInd, numWha: whaNum,
      fechaExpedicionCC: info.fecha_expedicion, fechaNacimiento: c.fecha_nacimiento,
      departamentoExpedicionCC: info.depto_expedicion, municipioExpedicionCC: info.mpio_expedicion,
      departamentoNacimiento: info.depto_nacimiento, municipioNacimiento: info.mpio_nacimiento,
      direccionResidencia: resi.direccion, zonaResidencia: resi.barrio,
      tiempoResidenciaZona: resi.hace_cuanto_vive,
      escolaridad: f0.nivel,
      // La misma fila de formación se reparte en una rama o en la otra según si la persona
      // sigue estudiando; es la lectura simétrica de cómo se guardó.
      nombreInstitucion: viv.estudia_actualmente ? '' : f0.institucion,
      anoFinalizacion: viv.estudia_actualmente ? '' : f0.anio_finalizacion,
      institucionActual: viv.estudia_actualmente ? f0.institucion : '',
      anoFinalizacionPrevisto: viv.estudia_actualmente ? f0.anio_finalizacion : '',
      queEstudiaActualmente: viv.estudia_actualmente ? f0.titulo_obtenido : '',
      tituloObtenido: viv.estudia_actualmente ? '' : f0.titulo_obtenido,
      // RF-017: con "Otros", el nivel superior viaja en estudios_extra. Se lleva a una opción de la
      // lista: un valor fuera de ella dejaba el select en blanco y el obligatorio por cumplido.
      nivelEducacionSuperior: f0.nivel === 'OTROS' ? nivelSuperiorDeEstudiosExtra(f0.estudios_extra) : '',
      tallaChaqueta: dot.chaqueta, tallaPantalon: dot.pantalon,
      tallaCamisa: dot.camisa, tallaCalzado: dot.calzado,
      numHijosDependientes: viv.num_hijos_dependen_economicamente,
      cuidadorHijos: viv.responsable_hijos,
      fuenteVacante: entr.como_se_entero, oficina: entr.oficina,
      tiempoExperiencia: expr.tiempo_experiencia_texto, empresas_laborado: expr.empresas_laborado,

      // ── Residencia, lo que faltaba ──────────────────────────────
      // RF-032: la anterior vuelve estructurada; `lugar_anterior` era el texto libre viejo y
      // se usa solo como respaldo cuando la ficha aún no tiene la dirección desglosada.
      departamentoAnterior: resi.residencia_anterior_departamento,
      municipioAnterior: resi.residencia_anterior_municipio,
      barrioAnterior: resi.residencia_anterior_barrio,
      direccionAnterior: resi.residencia_anterior_direccion,
      razonCambioResidencia: resi.razon_mudanza,
      zonasConocidas: resi.zonas_del_pais,

      // ── Vivienda y convivencia ──────────────────────────────────
      // La base guarda un booleano y el control espera el código del catálogo: sin traducir,
      // el desplegable volvía en blanco aunque la respuesta estuviera guardada.
      estudiaActualmente: sino(viv.estudia_actualmente),
      familiaSolo: viv.familia_un_solo_ingreso,
      caracteristicasVivienda: viv.caracteristicas_vivienda,
      numeroHabitaciones: viv.num_habitaciones,
      personasPorHabitacion: viv.personas_por_habitacion,

      // ── Evaluación ──────────────────────────────────────────────
      relacionFamiliar: evl.relacion_familiar,
      rendimiento: evl.rendimiento_laboral,
      porqueLofelicitarian: evl.porque_lo_felicitarian,
      malentendido: evl.malentendido,
      actividadesDi: evl.actividades_diarias,
      // `evaluacion.motivacion` es la columna propia; `entrevista.como_se_proyecta` es donde
      // se venía guardando y sigue sirviendo de respaldo para las fichas anteriores a V54.
      motivacion: evl.motivacion || entr.como_se_proyecta,
      expectativasOtro: viv.expectativas_otro,

      // ── Primera experiencia laboral ─────────────────────────────
      experienciaLaboral: expr.tiene_experiencia,
      nombreEmpresa1: x0.empresa,
      cargoEmpresa1: x0.cargo,
      direccionEmpresa1: x0.direccion,
      telefonosEmpresa1: x0.telefonos,
      departamentoEmpresa1: x0.departamento,
      municipioEmpresa1: x0.municipio,
      barrioEmpresa1: x0.barrio,
      nombreJefe1: x0.jefe_primer_nombre || x0.nombre_jefe,
      apellidoJefe1: x0.jefe_primer_apellido,
      cargoJefe1: x0.cargo_jefe,
      telefonoJefe1: x0.telefono_jefe,
      fechaRetiro1: x0.fecha_retiro,
      motivoRetiro1: x0.motivo_retiro,
      tiempoTrabajado1: x0.tiempo_trabajado,

      // ── Segunda experiencia (ficha técnica): se precarga para que un reenvío no la borre ──
      otraExperiencia: x1.empresa ? 'SI' : '',
      nombreEmpresa2: x1.empresa,
      cargoEmpresa2: x1.cargo,
      direccionEmpresa2: x1.direccion,
      telefonosEmpresa2: x1.telefonos,
      departamentoEmpresa2: x1.departamento,
      municipioEmpresa2: x1.municipio,
      barrioEmpresa2: x1.barrio,
      nombreJefe2: x1.jefe_primer_nombre || x1.nombre_jefe,
      apellidoJefe2: x1.jefe_primer_apellido,
      cargoJefe2: x1.cargo_jefe,
      telefonoJefe2: x1.telefono_jefe,
      fechaRetiro2: x1.fecha_retiro,
      motivoRetiro2: x1.motivo_retiro,
      tiempoTrabajado2: x1.tiempo_trabajado,

      // ── Cónyuge ─────────────────────────────────────────────────
      viveConyuge: cony.vive_con, nombresConyuge: cony.nombre, apellidosConyuge: cony.apellido,
      documentoIdentidadConyuge: cony.numero_de_documento, telefonoConyuge: cony.telefono,
      ocupacionConyuge: cony.ocupacion, direccionConyuge: cony.direccion, barrioConyuge: cony.barrio,
      departamentoConyuge: cony.departamento, municipioConyuge: cony.municipio,

      // ── Padre y madre ───────────────────────────────────────────
      elPadreVive: pad.vive_con, nombresPadre: nPad.nombres, apellidosPadre: nPad.apellidos,
      telefonoPadre: pad.telefono, ocupacionPadre: pad.ocupacion,
      direccionPadre: pad.direccion, barrioPadre: pad.barrio,
      departamentoPadre: pad.departamento, municipioPadre: pad.municipio,
      madreVive: mad.vive_con, nombresMadre: nMad.nombres, apellidosMadre: nMad.apellidos,
      telefonoMadre: mad.telefono, ocupacionMadre: mad.ocupacion,
      direccionMadre: mad.direccion, barrioMadre: mad.barrio,
      departamentoMadre: mad.departamento, municipioMadre: mad.municipio,

      // ── Contacto de emergencia ──────────────────────────────────
      nombresFamiliarEmergencia: nEme.nombres, apellidosFamiliarEmergencia: nEme.apellidos,
      parentescoFamiliarEmergencia: eme.parentesco,
      telefonoFamiliarEmergencia: eme.telefono, ocupacionFamiliar_Emergencia: eme.ocupacion,
      direccionFamiliarEmergencia: eme.direccion, barrioFamiliarEmergencia: eme.barrio,
      departamentoFamiliarEmergencia: eme.departamento, municipioFamiliarEmergencia: eme.municipio,

      // ── Referencias (dos personales y dos familiares) ───────────
      nombresReferenciaPersonal1: nRp[0].nombres, apellidosReferenciaPersonal1: nRp[0].apellidos,
      telefonoReferencia1: rp[0]?.telefono, ocupacionReferencia1: rp[0]?.ocupacion,
      tiempoConoceReferenciaPersonal1: rp[0]?.tiempo_conoce,
      parentescoReferenciaPersonal1: rp[0]?.parentesco,
      direccionReferenciaPersonal1: rp[0]?.direccion,
      departamentoReferenciaPersonal1: rp[0]?.departamento, municipioReferenciaPersonal1: rp[0]?.municipio,
      nombresReferenciaPersonal2: nRp[1].nombres, apellidosReferenciaPersonal2: nRp[1].apellidos,
      telefonoReferencia2: rp[1]?.telefono, ocupacionReferencia2: rp[1]?.ocupacion,
      tiempoConoceReferenciaPersonal2: rp[1]?.tiempo_conoce,
      parentescoReferenciaPersonal2: rp[1]?.parentesco,
      direccionReferenciaPersonal2: rp[1]?.direccion,
      departamentoReferenciaPersonal2: rp[1]?.departamento, municipioReferenciaPersonal2: rp[1]?.municipio,
      nombresReferenciaFamiliar1: nRf[0].nombres, apellidosReferenciaFamiliar1: nRf[0].apellidos,
      telefonoReferenciaFamiliar1: rf[0]?.telefono,
      parentescoReferenciaFamiliar1: rf[0]?.parentesco, ocupacionReferenciaFamiliar1: rf[0]?.ocupacion,
      tiempoConoceReferenciaFamiliar1: rf[0]?.tiempo_conoce,
      direccionReferenciaFamiliar1: rf[0]?.direccion,
      departamentoReferenciaFamiliar1: rf[0]?.departamento, municipioReferenciaFamiliar1: rf[0]?.municipio,
      nombresReferenciaFamiliar2: nRf[1].nombres, apellidosReferenciaFamiliar2: nRf[1].apellidos,
      telefonoReferenciaFamiliar2: rf[1]?.telefono,
      parentescoReferenciaFamiliar2: rf[1]?.parentesco, ocupacionReferenciaFamiliar2: rf[1]?.ocupacion,
      tiempoConoceReferenciaFamiliar2: rf[1]?.tiempo_conoce,
      direccionReferenciaFamiliar2: rf[1]?.direccion,
      departamentoReferenciaFamiliar2: rf[1]?.departamento, municipioReferenciaFamiliar2: rf[1]?.municipio,

      // ── Las 23 que antes no se guardaban (V51) ──────────────────
      preferenciaResidencia: resi.donde_le_gustaria_vivir,
      estaTrabajando: sino(expr.esta_trabajando),
      empresaActual: expr.empresa_actual,
      tipoTrabajo: expr.tipo_trabajo,
      tipoContrato: expr.tipo_contrato,
      trabajoAntes: sino(expr.trabajo_antes),
      solicitoAntes: sino(expr.solicito_antes),
      tieneVehiculo: sino(expr.tiene_vehiculo),
      licenciaConduccion: expr.licencia_conduccion,
      categoriaLicencia: expr.categoria_licencia,
      tipoVivienda2: viv.tipo_vivienda_alt,
      tieneHermanos: sino(viv.tiene_hermanos),
      numeroHermanos: viv.numero_hermanos,
      tieneParientes: sino(viv.tiene_parientes_empresa),
      nombrePariente: viv.nombre_pariente,
      practicaDeportes: sino(viv.practica_deportes),
      cualDeporte: viv.cual_deporte,
      aficiones: viv.aficiones,
      porqueRendimiento: evl.porque_rendimiento,
      experienciaSignificativa: evl.experiencia_significativa,
      billeteraTipo: cont.billetera_tipo,
      billeteraNumero: cont.billetera_numero,
      planDatos: sino(viv.plan_datos),

      // ── Selección múltiple: texto de vuelta a array ─────────────
      areaExperiencia: lista(expr.area_experiencia),
      laboresCultivo: lista(expr.labores_cultivo),
      laboresPoscosecha: lista(expr.labores_poscosecha),
      laboresMantenimiento: lista(expr.labores_mantenimiento),
      laboresSupervision: lista(expr.labores_supervision),
      conQuienViveChecks: lista(viv.personas_con_quien_convive),
      personas_a_cargo: lista(evl.personas_a_cargo),
      tiposViviendaChecks: lista(viv.tipo_vivienda),
      comodidadesChecks: lista(viv.servicios),
      expectativasVidaChecks: lista(viv.expectativas_de_vida),
    }, { emitEvent: false });
    // Ficha precargada con familiares sin tiempo (casi todas): que se vea «Toda la vida».
    this.tiempoFamiliarPorDefecto();

    // Las fechas se guardan como ISO pero se muestran en tres selectores: hay que repartirlas.
    for (const campo of ['fechaNacimiento', 'fechaExpedicionCC']) {
      const iso = String(this.form.get(campo)?.value || '');
      const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
      if (m) this.partes[campo] = { d: String(+m[3]), m: String(+m[2]), a: m[1] };
    }
    const nac = this.form.get('fechaNacimiento')?.value;
    if (nac) this.edad = this.calcularEdad(nac);

    const paso = Number(c.formulario_paso ?? 1) - 1;
    this.maxPasoVisto = Math.max(this.maxPasoVisto, Math.max(0, paso));
    this.refrescarCondicionales();
    // El título guardado (texto libre de antes) se lleva a lo que manda el grado.
    this.fijarTituloPorGrado();
    this.numHijosSincronizado = null;
    this.sincronizarHijos();

    // ── Hijos ────────────────────────────────────────────────────────────────
    // VA DESPUÉS de `sincronizarHijos()`, que ajusta el número de filas al valor de
    // "hijos que dependen económicamente". Si esto se hiciera antes, ese recorte borraría
    // los hijos recién traídos cuando ese número es menor que la cantidad registrada
    // —cosa normal: se puede tener tres hijos y que solo uno dependa de uno—.
    const hijos = Array.isArray(c.hijos) ? c.hijos : [];
    if (hijos.length) {
      this.hijos.clear();
      for (const h of hijos) {
        const n = nomAp(h);
        this.hijos.push(this.nuevoHijo({
          nombresHijo: n.nombres, apellidosHijo: n.apellidos,
          sexoHijo: h.sexo, fechaNacimientoHijo: h.fecha_nac,
          tipoDocHijo: h.tipo_documento, docIdentidadHijo: h.numero_de_documento,
          ocupacionHijo: h.ocupacion, cursoHijo: h.curso,
          viveConHijo: sino(h.vive_con_trabajador),
          discapacidadHijo: sino(h.tiene_discapacidad),
          cualDiscapacidadHijo: h.cual_discapacidad,
          hijastroHijo: sino(h.es_hijastro),
          custodiaHijo: h.custodia_legal,
          otroPadreNombre: h.otro_padre_nombre,
          otroPadreDocumento: h.otro_padre_documento,
          otroPadreEnCompania: sino(h.otro_padre_en_compania),
          nivelEducativoHijo: h.nivel_educativo,
          estudiaFundacionHijo: sino(h.estudia_fundacion),
        }));
      }
    }

    // ── Fotos y documentos que ya están en la ficha ─────────────────────────
    // Si ya se habían subido, se muestran como guardados en vez de pedirlos otra vez, y se
    // marcan como subidos para que el envío final no los duplique en gestión documental.
    // Con `cargado` pero sin imagen (un PDF, o gestión documental sin responder) igual
    // cuenta como guardado: lo que importa es que está en la ficha.
    const ident = c.documento_identidad ?? {}, bio = c.biometria ?? {};
    const guardadas: Record<string, any> = {
      cedula_frente: ident.frente, cedula_reverso: ident.reverso, foto: bio.foto,
      // La hoja de vida no viaja en bytes: el backend solo dice si está y cómo se llama.
      hoja_vida: c.hoja_vida_cargada ? { cargado: true, nombre: c.hoja_vida_nombre } : null,
    };
    for (const [clave, item] of Object.entries(guardadas)) {
      if (!item?.cargado || this.imagenes[clave]) continue;
      const url = String(item?.file_url ?? '');
      if (url.startsWith('data:image/')) this.imagenes[clave] = url;
      if (item.nombre) this.nombreGuardado[clave] = String(item.nombre);
      this.subidas.add(clave);
      this.estadoImagen[clave] = 'guardado';
    }

    this.repartirCorreo(String(cont.email ?? ''));   // RF-013
    // Ni la marca `correo_confirmado` de la ficha ni el código de «¿Ya se registró antes?» saltan
    // ya el paso «Confirme su correo» (2026-11-08): quien no tiene cuenta necesita un código
    // FRESCO para que `/register` la cree. Decide la respuesta de `/enviar`, que contesta
    // `confirmado` sin mandar nada cuando no hace falta (`enviarCodigoCorreo`).
    this.repartirDirecciones();                     // RF-009
    // `formulario_paso` es un número y pudo guardarse con el orden de pasos anterior al 17-nov:
    // no se retoma más allá de un paso con obligatorios sin responder (`pasoParaRetomar`).
    this.reanudarEn(this.pasoParaRetomar(Math.max(0, paso)));
    this.cdr.markForCheck();
  }

  /** ?oficina=FACA_PRIMERA deja la oficina puesta y bloqueada, como en el formulario viejo. */
  private aplicarOficinaDelEnlace(): void {
    if (this.general) return;   // el enlace único es el mismo para todas: siempre la elige el candidato
    if (this.oficinaBloqueada) return;
    const q = (this.route.snapshot.queryParamMap.get('oficina') || '').toUpperCase().trim();
    if (!q) return;
    // Solo oficinas que Selección ofrece: un enlace viejo con ?oficina=ANDES ya no la fija.
    const existe = (this.catalogos['OFICINAS'] || []).some(o =>
      o.codigo.toUpperCase() === q && this.clavesOficinaSeleccion.has(claveOficina(o.codigo)));
    if (!existe) return;   // una oficina inventada en la URL no debe bloquear el campo
    this.form.get('oficina')?.setValue(q, { emitEvent: false });
    this.oficinaBloqueada = true;
  }

  // ══════════════════════════════════════════════════════════════════
  //  ENVÍO
  // ══════════════════════════════════════════════════════════════════
  enviar(): void {
    // Un segundo toque mientras va el primero (o una pantalla rota que "toca" sola) no debe
    // mandar otro envío: el botón se deshabilita, pero solo cuando Angular vuelve a pintar.
    if (this.enviando) return;
    for (let i = 0; i < this.pasos.length; i++) {
      const fallas = this.revisar(i);
      if (fallas.length) {
        // Falta el correo: al confirmarlo (o si `/enviar` dice que no hace falta) vuelve aquí.
        if (this.pasos[i]?.especial === 'correo') this.trasCorreo = this.pasoActual;
        // El orden importa: `irA` limpia `problemas`, así que el mensaje se pone DESPUÉS.
        // Al revés, la persona aterrizaba en otro paso sin ninguna explicación de por qué.
        this.irA(i);
        this.problemas = fallas;
        this.cdr.markForCheck();
        return;
      }
    }

    this.enviando = true;
    this.problemas = [];
    // El autoguardado pendiente sobra: el envío lleva el formulario completo.
    clearTimeout(this.tempServidor);
    this.cdr.markForCheck();

    this.upsertEnCola(() => {
      // RF-049: `formulario_completo = 1` marca el envío final, y con él el backend exige la
      // evaluación ocupacional. El guardado por pasos sigue yendo sin esa marca, así que la
      // persistencia progresiva no se ve afectada.
      const p = this.payloadUpsert();
      p.formulario_paso = this.pasos.length;
      // En el portal la persona GUARDA cambios sobre una ficha que ya existe; marcarla como
      // recién finalizada sería mentir sobre el estado del preregistro.
      if (!this.portal) p.formulario_completo = 1;
      return p;
    }).then(
      () => {
        // Las imágenes van DESPUÉS del upsert: la biometría exige que el candidato ya exista.
        // Casi todas se subieron ya al capturarlas (RF-021); acá solo quedan los reintentos.
        this.subirImagenes();
        this.subirSoportesHijos();   // RF-048
        // 20-nov-2026: la cuenta se crea AQUÍ, al enviar (antes se creaba en el hito, Evaluación).
        // En silencio: sus datos de acceso los muestra la pantalla final.
        this.asegurarCuentaAcceso(false);
        this.enviando = false;
        this.enviado = true;
        this.cdr.markForCheck();
        if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
      },
      err => this.fallaEnvio(err),
    );
  }

  /**
   * Fin del formulario público (25-nov-2026, pedido del usuario): la persona quedó «lista para su
   * entrevista». Se guarda lo respondido, se suben las capturas pendientes, salen los robots de
   * antecedentes y se crea la cuenta de tesoro.tuapo.co (usuario = correo, contraseña = documento),
   * con su correo de bienvenida. La segunda parte la termina entrando a la plataforma.
   *
   * <p>NO marca `formulario_completo`: la ficha no está completa, y ms-hr exige con esa marca cosas
   * de la segunda parte. `formulario_paso` = la Evaluación (último paso de la primera parte), así
   * el pipeline lista como pendiente lo que falta. Se puede llamar otra vez (reintento tras
   * confirmar el correo): la cuenta solo se reintenta si quedó en `fallo`.
   */
  private terminarPrimeraParte(): void {
    if (this.enviando) return;
    this.enviando = true;
    this.problemas = [];
    clearTimeout(this.tempServidor);
    this.cdr.markForCheck();
    const doc = String(this.form.get('numeroCedula')?.value || '').trim();
    const tipoDoc = String(this.form.get('tipoDoc')?.value || '').trim();

    this.upsertEnCola(() => {
      const p = this.payloadUpsert();
      p.formulario_paso = Math.max(this.indiceHito, this.maxPasoVisto + 1);
      p.formulario_completo = 0;
      return p;
    }).then(
      () => {
        this.subirImagenes();
        this.subirSoportesHijos();
        this.pedirAntecedentes(doc, tipoDoc);
        this.asegurarCuentaAcceso(false);
        this.enviando = false;
        this.enviado = true;
        this.primeraParteTerminada = true;
        this.cdr.markForCheck();
        if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
      },
      err => this.fallaEnvio(err),
    );
  }

  /** El guardado final (envío o fin de la primera parte) no llegó: decir por qué y qué hacer. */
  private fallaEnvio(err: any): void {
    this.enviando = false;
    // Un 4xx trae un motivo que la persona puede corregir (p. ej. falta la evaluación).
    // Un 5xx o la falta de red no: "Error interno del servidor" no le dice qué hacer.
    // Un 409 sin código propio es un dato repetido (`avisoConflicto`): «Conflicto de datos»,
    // que es lo que trae el servidor, no le dice a la persona qué revisar.
    const motivo = err?.status === 409 && this.avisoConflicto
      ? this.avisoConflicto
      : err?.status >= 400 && err?.status < 500
        ? (err?.error?.mensaje || err?.error?.error || err?.error?.message) : null;
    // 20-nov-2026: desde el 18-nov el formulario no guarda borrador en el equipo, así que
    // ya no se puede prometer que «siguen guardadas en este dispositivo»: si cierra la
    // página, pierde lo que no alcanzó a llegar a la base.
    this.problemas = [
      motivo || 'No pudimos enviar el formulario. Revise su conexión e intente de nuevo.',
      'No cierre esta página: sus respuestas siguen aquí mientras la tenga abierta.',
    ];
    this.cdr.markForCheck();
  }

  /**
   * Crea la cuenta con la que el candidato entra a tesoro.tuapo.co.
   *
   * <p>Es el paso que le faltaba a este formulario: guardaba la ficha pero nunca creaba el
   * acceso, así que quien terminaba no tenía dónde entrar a ver su proceso. El formulario de
   * contratación sí lo hacía, y por eso las cuentas de candidato existentes vienen de allá.
   *
   * <p>Se dispara al ENVIAR el formulario (20-nov-2026, pedido del usuario). Del 11 al 20-nov se
   * creaba al llegar a "Evaluación ocupacional" (`hito: 'cuenta'`), pero el correo con los datos
   * de entrada lo manda el backend al registrar (`AuthService.register`) y no debe llegarle a la
   * persona antes de terminar. Los robots de antecedentes, que salían con la cuenta, siguen
   * saliendo en el hito (`irA` → `pedirAntecedentes`).
   *
   * <p>La clave inicial es el propio número de documento —regla de negocio que ya vive en
   * `AuthService`— y el rol lo pone el backend: siempre ASPIRANTE, nunca lo que mande el
   * formulario. Eso es deliberado: un formulario público no puede elegir su propio rol.
   *
   * <p>Si la cuenta ya existe el registro falla con 400, y eso NO es un error para la
   * persona: significa que ya se había registrado antes y su acceso es el de siempre.
   *
   * <p>Es IDEMPOTENTE: se llama desde el hito y otra vez al enviar, y solo reintenta si la
   * vez anterior no llegó a resolverse (`fallo`). Así un tropiezo de red en el paso 11 no
   * deja a la persona sin cuenta, y un alta correcta no se repite ni sobreescribe su estado.
   *
   * @param avisar si además hay que mostrarle el diálogo con sus datos de acceso.
   */
  private asegurarCuentaAcceso(avisar: boolean): void {
    // El portal es de quien YA entró con su código: ahí no se registra a nadie.
    if (this.portal) return;
    if (this.cuentaEnCurso) return;
    // Resuelta ('nueva' o 'existia') no se vuelve a pedir. 'fallo' sí se reintenta.
    if (this.cuenta && this.cuenta.estado !== 'fallo') { if (avisar) this.avisarCuenta(); return; }

    const doc = String(this.form.get('numeroCedula')?.value || '').trim();
    const correo = String(this.form.get('correo')?.value || '').trim();
    const tipoDoc = String(this.form.get('tipoDoc')?.value || '').trim();
    if (!doc || !correo || !tipoDoc) return;
    this.cuentaEnCurso = true;

    const may = (n: string) => String(this.form.get(n)?.value || '').toUpperCase().trim();
    const cuerpo = {
      numero_de_documento: doc.substring(0, 20),
      tipo_documento: tipoDoc.substring(0, 4),
      correo_electronico: correo.toUpperCase(),
      password: doc,
      nombres: [may('pNombre'), may('sNombre')].filter(Boolean).join(' ').substring(0, 64),
      apellidos: [may('pApellido'), may('sApellido')].filter(Boolean).join(' ').substring(0, 64),
      celular: String(this.form.get('numCelular')?.value || '') || null,
      estado_solicitudes: true,
    };

    const url = `${environment.apiUrl.replace(/\/$/, '')}/gestion_admin/auth/register/`;
    this.http.post(url, cuerpo).subscribe({
      // El usuario que se le muestra es su CORREO: es lo que la gente recuerda. El login del
      // backend acepta las dos formas —correo o documento— así que ninguna puerta se cierra.
      next: () => {
        this.cuentaEnCurso = false;
        this.cuenta = { usuario: correo, clave: doc, estado: 'nueva' };
        this.cdr.markForCheck();
        if (avisar) this.avisarCuenta();
        this.pedirAntecedentes(doc, tipoDoc);
      },
      // Solo el 400 significa "ya existe" —es el único caso que el backend rechaza por regla
      // de negocio—. Antes CUALQUIER fallo pintaba "usted ya tenía una cuenta": con la red
      // caída o un 500, la persona se iba convencida de tener un acceso que nunca se creó, y
      // acababa reclamándolo en la oficina. Un 0 (sin respuesta) o un 5xx son otra cosa y hay
      // que decirla.
      error: err => {
        // Guarda de propiedad de ms-auth-admin (2026-11-08): 403/503 con `codigo` REGISTRO_*.
        const codigo = String(err?.error?.codigo || '');
        if ((err?.status === 403 || err?.status === 503) && codigo.startsWith('REGISTRO_')) {
          this.cuentaEnCurso = false;
          this.registroRechazado(codigo, String(err.error.mensaje || err.error.message || '').trim(),
            doc, tipoDoc, correo, avisar);
          return;
        }
        // Un 400 con `errors` es validación de campos (no se creó nada), no «ya existe»: el
        // duplicado sale siempre con el mensaje genérico, sin `errors`.
        const validacion = !!(err?.error && typeof err.error === 'object' && err.error.errors);
        if (err?.status !== 400 || validacion) {
          this.cuentaEnCurso = false;
          this.cuenta = { usuario: correo, clave: doc, estado: 'fallo' };
          this.cdr.markForCheck();
          if (avisar) this.avisarCuenta();
          return;
        }
        // Que ya tuviera cuenta no dice nada de sus antecedentes: la persona que vuelve a
        // postularse meses después necesita la consulta igual que la que entra por primera vez.
        this.pedirAntecedentes(doc, tipoDoc);
        // `cuentaEnCurso` sigue en true hasta resolver: el sondeo y el código son asíncronos.
        void this.resolverCuentaExistente(doc, tipoDoc, correo, avisar);
      },
    });
  }

  /**
   * `/register` rechazó el alta por la guarda de propiedad (2026-11-08). Se muestra el `mensaje`
   * del backend tal cual:
   * - `REGISTRO_EN_OFICINA` (ficha sin correo, correos en conflicto…): ningún reintento lo arregla;
   *   queda `ajena` y la cuenta se crea en la oficina.
   * - `REGISTRO_REQUIERE_CODIGO`: falta probar el correo de la ficha con un código fresco. Queda
   *   `fallo` (el hito y el envío reintentan) y, con la persona delante, se le ofrece una vez ir a
   *   «Confirme su correo».
   * - `REGISTRO_NO_DISPONIBLE` (ms-hr caído): `fallo`, se reintenta solo.
   */
  private registroRechazado(codigo: string, mensaje: string, doc: string, tipoDoc: string,
                            correo: string, avisar: boolean): void {
    if (codigo === 'REGISTRO_EN_OFICINA') {
      this.cuenta = { usuario: '', clave: doc, estado: 'ajena', codigoRegistro: codigo,
        nota: mensaje || 'Para crear su cuenta de acceso acérquese a la oficina con su documento de identidad.' };
      this.pedirAntecedentes(doc, tipoDoc);
      this.cdr.markForCheck();
      if (avisar) this.avisarCuenta();
      return;
    }
    this.cuenta = { usuario: correo, clave: doc, estado: 'fallo', codigoRegistro: codigo,
      nota: mensaje || 'No pudimos crear su cuenta en este momento. Intente de nuevo en unos minutos.' };
    this.cdr.markForCheck();
    if (codigo === 'REGISTRO_REQUIERE_CODIGO' && avisar && !this.codigoCuentaOfrecido && this.indicePasoCorreo >= 0) {
      this.codigoCuentaOfrecido = true;
      const destino = this.pasoActual;
      void Swal.fire({
        icon: 'info',
        title: 'Confirme su correo para crear su cuenta',
        html:
          `<p style="font-size:14px;color:#5C6B63;margin:0;text-align:left">${this.escaparHtml(this.cuenta.nota || '')}</p>` +
          '<p style="font-size:13.5px;color:#5C6B63;margin:10px 0 0">Sus respuestas <b>sí se están guardando</b>.</p>',
        showCancelButton: true,
        confirmButtonText: 'Confirmar mi correo',
        cancelButtonText: 'Ahora no',
      }).then(r => {
        if (r?.isConfirmed) { this.confirmarCorreoParaCuenta(destino); this.cdr.markForCheck(); }
      });
    }
  }

  /**
   * El register respondió 400 (genérico anti-enumeración: el documento O el correo ya tienen
   * cuenta). Antes se pintaba siempre «Usuario: <el correo que acaba de escribir>», y ese correo
   * puede no ser de la cuenta: la persona se iba con un usuario que no le abre nada.
   *
   * <p>Se pregunta a `agregar-credenciales` SIN código, que no escribe nada y dice cuál es el
   * caso por su `motivo` (contrato de ms-auth-admin): "principal" (ese correo ya es su acceso),
   * "pertenece a otro", "no existe una cuenta" (el correo es de OTRA persona y este documento
   * no tiene cuenta), "otro tipo de documento", o `causa = CODIGO_REQUERIDO` (es su cuenta y el
   * correo se puede anexar si prueba que la cuenta es suya con el código que llega a su correo
   * registrado; 2026-11-07). El código solo se ofrece con la persona delante (`avisar`, en el
   * hito); en el envío final no salta ningún diálogo.
   */
  private async resolverCuentaExistente(doc: string, tipoDoc: string, correo: string, avisar: boolean): Promise<void> {
    const base = `${environment.apiUrl.replace(/\/$/, '')}/gestion_admin/auth/agregar-credenciales`;
    const correoMin = correo.trim().toLowerCase();
    const agregar = (codigo?: string) => this.agregarCredencial(base, doc, tipoDoc, correoMin, codigo);
    let cred: ResultadoCredencial;
    try {
      cred = await agregar();
      if (!cred.ok && cred.causa === 'CODIGO_REQUERIDO' && avisar) {
        cred = await anexarConCodigo(pasosCodigoConSwal({
          correo: correoMin,
          titulo: 'Usted ya tenía una cuenta',
          intro: '<p style="text-align:left;">Su documento ya tiene una cuenta en <b>tesoro.tuapo.co</b>.</p>',
          pedirCodigo: () => this.solicitarCodigoCredencial(base, doc, tipoDoc, correoMin),
          agregarConCodigo: (codigo) => agregar(codigo),
        }));
      }
    } catch {
      cred = { ok: false, red: true };
    }
    this.cuenta = cuentaExistente(doc, correo, cred);
    this.cuentaEnCurso = false;
    this.cdr.markForCheck();
    if (avisar) this.avisarCuenta();
  }

  /** agregar-credenciales; con `codigo` (STRING: como número se pierde el cero inicial) anexa. */
  private async agregarCredencial(base: string, doc: string, tipoDoc: string, correo: string, codigo?: string): Promise<ResultadoCredencial> {
    // La clave del correo anexado es el documento, igual que la de una cuenta nueva.
    const body: any = { numero_de_documento: doc, tipo_documento: tipoDoc, credenciales: [{ correo, password: doc, etiqueta: 'PERSONAL' }] };
    if (codigo) body.codigo = String(codigo);
    try {
      return leerAgregarCredenciales(await firstValueFrom(this.http.post(`${base}/`, body)));
    } catch (e: any) {
      const status = Number(e?.status ?? 0);
      return { ok: false, red: !status || status >= 500 };
    }
  }

  /** Pide el código que autoriza anexar `correo`; llega al correo PRINCIPAL de la cuenta. */
  private async solicitarCodigoCredencial(base: string, doc: string, tipoDoc: string, correo: string): Promise<SolicitudCodigo> {
    try {
      const res = await firstValueFrom(this.http.post(`${base}/codigo/`, { numero_de_documento: doc, tipo_documento: tipoDoc, correo }));
      return leerSolicitudCodigo(res, 200);
    } catch (e: any) {
      // 429 (límite por IP) y 400 (correo mal formado) traen {motivo, mensaje} en el cuerpo.
      return leerSolicitudCodigo(e?.error, Number(e?.status ?? 0));
    }
  }

  /**
   * Arranca la consulta de antecedentes en el momento en que la persona obtiene su cuenta.
   *
   * <p>Hasta ahora la fila del robot solo nacía cuando alguien de la oficina buscaba a la
   * persona o pulsaba "Forzar antecedentes": quien llenaba el formulario desde su casa
   * llegaba a la sede sin una sola fuente consultada, y las ocho consultas —que tardan— se
   * arrancaban con ella delante. El paso de la cuenta es el punto natural para empezar: ya
   * entregó documento, nombres y correo, que es todo lo que la flota necesita.
   *
   * <p>Va suelta a propósito: si falla, el formulario NO se entera. Un antecedente que no se
   * encoló se recupera con el botón de la oficina; un formulario que se cae por esto, no.
   * `asegurar-estado-robot` es idempotente y aplica su propia regla de frescura (15 días),
   * así que repetir la llamada no duplica trabajo ni reabre consultas recientes.
   */
  private pedirAntecedentes(doc: string, tipoDoc: string, reintento = false): void {
    if (this.antecedentesPedidos || !doc) return;

    const url = `${environment.apiUrl.replace(/\/$/, '')}/gestion_contratacion/candidatos/asegurar-estado-robot/`;
    this.http.post<{ action?: string }>(url, { tipo_doc: tipoDoc, numero_documento: doc }).subscribe({
      next: r => {
        // El guardado del candidato viaja en paralelo con el alta de la cuenta. Si el alta
        // gana la carrera, ms-hr responde `skipped_no_candidato` —se niega a crear filas de
        // robot huérfanas— y no encola nada. Un único reintento tardío cubre esa ventana sin
        // convertir esto en un bucle contra la cola.
        if (r?.action === 'skipped_no_candidato' && !reintento) {
          setTimeout(() => this.pedirAntecedentes(doc, tipoDoc, true), 5000);
          return;
        }
        this.antecedentesPedidos = true;
      },
      error: err => console.warn('[antecedentes] no se pudo encolar', err?.status, err?.error),
    });
  }

  /** Texto a HTML seguro: el correo lo teclea la persona y acaba dentro del `html` del diálogo. */
  private escaparHtml(t: string): string {
    return t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /**
   * Diálogo con los datos de acceso, en el momento en que la cuenta se crea.
   *
   * <p>Se muestra UNA vez por sesión —de ahí `cuentaAvisada`—: es un aviso, no un recordatorio
   * que salte cada vez que la persona pasa por el paso 11. Lo que queda a la vista mientras
   * sigue llenando es la bandera de la tarjeta, y al final la pantalla de credenciales.
   *
   * <p>Un `fallo` no se anuncia: no se le puede prometer una cuenta que no se creó. El envío
   * final reintenta el alta y, si vuelve a fallar, la pantalla final lo dice con todas sus letras.
   */
  private avisarCuenta(): void {
    if (this.cuentaAvisada || !this.cuenta || this.cuenta.estado === 'fallo') return;
    this.cuentaAvisada = true;

    const nota = this.cuenta.nota
      ? `<p style="font-size:13.5px;color:#92400E;margin:10px 0 0;text-align:left">${this.escaparHtml(this.cuenta.nota)}</p>`
      : '';

    // El documento o el correo son de OTRA cuenta: no hay acceso que prometer.
    if (this.cuenta.estado === 'ajena') {
      Swal.fire({
        icon: 'warning',
        title: 'No pudimos crear su cuenta',
        html:
          '<p style="font-size:14px;color:#5C6B63;margin:0">Sus respuestas <b>sí se están guardando</b>.</p>' +
          nota +
          '<p style="font-size:13.5px;color:#5C6B63;margin:10px 0 0">' +
          '<b>Siga llenando el formulario:</b> falta poco y sus respuestas se guardan solas.</p>',
        confirmButtonText: 'Entendido, seguir',
      });
      return;
    }

    const usuario = this.escaparHtml(this.cuenta.usuario);
    const clave = this.escaparHtml(this.cuenta.clave);
    const nueva = this.cuenta.estado === 'nueva';
    const agregado = !!this.cuenta.correoAgregado;
    // La clave se muestra solo cuando ES el documento: cuenta nueva o correo recién agregado.
    const conClave = nueva || agregado;

    const datos =
      '<div style="text-align:left;background:#F3F7F4;border:1px solid #D6E3DA;border-radius:10px;' +
      'padding:12px 14px;margin:12px 0;font-size:14px;line-height:1.7">' +
      `<div><span style="color:#5C6B63">Usuario:</span> <b>${usuario}</b></div>` +
      (conClave ? `<div><span style="color:#5C6B63">Contraseña (solo la primera vez):</span> <b>${clave}</b></div>` : '') +
      '</div>';

    Swal.fire({
      icon: 'success',
      title: nueva ? '¡Su cuenta quedó creada!' : 'Usted ya tenía una cuenta',
      html:
        '<p style="font-size:14px;color:#5C6B63;margin:0">' +
        (nueva
          ? 'Con estos datos entra a <b>tesoro.tuapo.co</b> a revisar y completar sus datos.'
          : agregado
            ? 'Agregamos este correo a su cuenta de <b>tesoro.tuapo.co</b>.'
            : 'Su acceso a <b>tesoro.tuapo.co</b> es el de siempre.') +
        '</p>' +
        datos +
        '<p style="font-size:13.5px;color:#5C6B63;margin:0">' +
        (nueva
          ? 'También le mandamos estos datos a su correo. La primera vez que entre le vamos a ' +
            'pedir que cree una contraseña suya, porque la que le dimos la puede saber ' +
            'cualquiera que conozca su cédula. Después de crearla, <b>su cédula ya no sirve ' +
            'como contraseña</b>: entre siempre con la nueva.'
          : agregado
            ? 'Con este correo la contraseña es su número de documento solo la primera vez: le ' +
              'pediremos crear una contraseña suya. Con su documento sigue ' +
              'entrando con la contraseña de siempre.'
            : 'Entre con la contraseña que ya venía usando.') +
        '</p>' +
        nota +
        '<p style="font-size:13.5px;color:#5C6B63;margin:10px 0 0">' +
        '<b>Siga llenando el formulario:</b> falta poco y sus respuestas se guardan solas.</p>',
      confirmButtonText: 'Entendido, seguir',
    });
  }
  /**
   * Felicitación de la primera fase (20-nov-2026, requerimiento de Selección + pedido del usuario).
   *
   * <p>Sale UNA vez, al llegar al aviso de entrevista con la primera parte completa. NO muestra la
   * cuenta de tesoro.tuapo.co: el usuario y la contraseña se ven al final, tras «Enviar». Invita a
   * terminar el formulario dejando claro que sin esos datos no se puede contratar, sin prometer que
   * la persona vaya a ser contratada.
   */
  private felicitarPrimeraFase(): void {
    if (this.felicitado || this.portal) return;
    this.felicitado = true;
    void Swal.fire({
      icon: 'success',
      title: MENSAJE_LISTO_ENTREVISTA,
      html:
        '<p style="font-size:15px;color:#1F2A24;margin:0 0 12px">'
        + 'Con lo que respondió, la oficina ya puede llamarlo a entrevista.</p>'
        + '<div style="text-align:left;background:#F1F9E2;border-radius:10px;padding:12px 14px;'
        + 'margin:0 0 12px;font-size:14.5px;line-height:1.55;color:#1F2A24">'
        + '<b>Ahora termine de llenar el formulario.</b> Si en el proceso de selección usted resulta '
        + 'elegido(a), estos datos son necesarios para su contratación: <b>sin ellos no podremos '
        + 'contratarlo(a)</b>.</div>'
        + '<p style="font-size:13.5px;color:#5C6B63;margin:0">'
        + 'Completarlos no garantiza que vaya a ser contratado(a), pero sí evita demoras si lo eligen. '
        + 'Sus respuestas se guardan solas: puede seguir ahora o volver después: escriba su documento en «¿Ya se registró antes?» y le enviamos un código al correo.</p>',
      confirmButtonText: 'Seguir llenando el formulario',
    });
  }
  /** Ya salió la felicitación de la primera fase en esta sesión. */
  private felicitado = false;
  /** Texto pedido por Selección al completar la primera fase; lo usa la plantilla. */
  readonly MENSAJE_LISTO_ENTREVISTA = MENSAJE_LISTO_ENTREVISTA;

  /**
   * Traduce las respuestas planas al payload ANIDADO de `by-document-upsert`.
   *
   * El formulario viejo enviaba las 138 respuestas a `subirParte2`, que —mirando su código—
   * solo persiste una Entrevista con cuatro campos (oficina, como_se_entero,
   * fincas_que_ha_trabajado, labores_especificas) e IGNORA todo lo demás. Es decir: se le
   * pedía a la persona llenar una hoja de vida completa y casi nada quedaba guardado.
   * `by-document-upsert` sí escribe todas las secciones, y además crea al candidato si no
   * existe (subirParte2 responde 404 "candidato no existe" cuando no hay preregistro).
   */
  private payloadUpsert(): any {
    const v = (n: string) => {
      const x = this.form.get(n)?.value;
      if (Array.isArray(x)) return x.join(', ');
      return String(x ?? '').trim();
    };
    const may = (n: string) => v(n).toUpperCase();
    /**
     * Quita del bloque las respuestas en blanco, para no pisar con vacío lo que ya está
     * guardado. `borrables` es la excepción: son campos condicionados cuyo vacío SÍ
     * significa algo —«ya no aplica»— y tienen que viajar para que el backend los limpie.
     *
     * <p>Sin esa excepción quedaba un valor huérfano: quien marcaba «Otro», escribía su
     * expectativa y luego la cambiaba por «Viajar», veía el campo desaparecer de la
     * pantalla, pero el texto seguía en la base porque la clave nunca llegaba y el
     * `containsKey` del backend no se cumplía nunca.
     */
    const soloLlenas = (o: any, borrables: string[] = []) => {
      const out: any = {};
      for (const [k, val] of Object.entries(o)) {
        if (borrables.includes(k)) { out[k] = val ?? ''; continue; }
        if (val === null || val === undefined) continue;
        if (typeof val === 'string' && !val.trim()) continue;
        if (Array.isArray(val) && !val.length) continue;
        out[k] = val;
      }
      return out;
    };
    /**
     * RF-033/040/045: parte "PEDRO JOSE" en primer y segundo nombre. La primera palabra es
     * el primero y el resto el segundo: es la convención que ya usan las columnas de
     * candidato, y así una persona con nombre compuesto no pierde la mitad.
     */
    const partir = (texto: string): [string, string] => {
      const t = texto.trim().replace(/\s+/g, ' ');
      if (!t) return ['', ''];
      const i = t.indexOf(' ');
      return i === -1 ? [t, ''] : [t.substring(0, i), t.substring(i + 1)];
    };
    /**
     * Bloque de familiar / referencia. Recibe los nombres de los controles de nombres y
     * apellidos y devuelve, además del texto completo que consumen los lectores de siempre,
     * los cuatro componentes que pide el RF-040.
     */
    const conNombre = (campoNombres: string, campoApellidos: string, resto: any) => {
      const nombres = may(campoNombres);
      const apellidos = may(campoApellidos);
      const [pn, sn] = partir(nombres);
      const [pa, sa] = partir(apellidos);
      const completo = [nombres, apellidos].filter(Boolean).join(' ');
      const o = soloLlenas({
        nombre: completo, apellido: apellidos,
        primer_nombre: pn, segundo_nombre: sn,
        primer_apellido: pa, segundo_apellido: sa,
        ...resto,
      });
      return Object.keys(o).length ? o : null;
    };

    // RF-011: con indicativo colombiano viaja el número de 10 dígitos de siempre —es lo que
    // esperan los lectores y las plantillas—; con otro país se antepone el indicativo, porque
    // sin él ese número no sirve para llamar.
    const indicativo = v('indicativoWha').replace(/\D/g, '');
    const whaDigitos = v('numWha').replace(/\D/g, '');
    const whatsapp = !whaDigitos ? '' : (indicativo && indicativo !== '57' ? indicativo + whaDigitos : whaDigitos);

    const p: any = {
      // RF-025: este formulario deja al candidato listo para el paso siguiente del pipeline.
      formulario_paso: 1,
      oficina: may('oficina'),
      tipo_doc: may('tipoDoc'),
      numero_documento: v('numeroCedula'),

      primer_nombre: may('pNombre'),
      segundo_nombre: may('sNombre'),
      primer_apellido: may('pApellido'),
      segundo_apellido: may('sApellido'),
      sexo: may('genero'),
      fecha_nacimiento: v('fechaNacimiento'),
      estado_civil: may('estadoCivil'),
      rh: may('rh'),
      zurdo_diestro: may('lateralidad'),
      departamento: may('departamento'),
      municipio: may('ciudad'),

      contacto: soloLlenas({
        email: v('correo'), celular: v('numCelular'), whatsapp,
        billetera_tipo: may('billeteraTipo'), billetera_numero: v('billeteraNumero'),
      }),

      info_cc: soloLlenas({
        fecha_expedicion: v('fechaExpedicionCC'),
        depto_expedicion: may('departamentoExpedicionCC'),
        mpio_expedicion: may('municipioExpedicionCC'),
        depto_nacimiento: may('departamentoNacimiento'),
        mpio_nacimiento: may('municipioNacimiento'),
      }),

      residencia: soloLlenas({
        direccion: may('direccionResidencia'),
        barrio: may('zonaResidencia'),
        hace_cuanto_vive: may('tiempoResidenciaZona'),
        // Compatibilidad: `lugar_anterior` era el texto libre de antes y lo siguen leyendo
        // TesoroApp y los reportes. Se llena con el municipio + dirección ya estructurados.
        lugar_anterior: [may('municipioAnterior'), may('departamentoAnterior')].filter(Boolean).join(', '),
        razon_mudanza: may('razonCambioResidencia'),
        zonas_del_pais: may('zonasConocidas'),
        donde_le_gustaria_vivir: may('preferenciaResidencia'),
        // RF-032: la residencia anterior, estructurada.
        residencia_anterior_departamento: may('departamentoAnterior'),
        residencia_anterior_municipio: may('municipioAnterior'),
        residencia_anterior_barrio: may('barrioAnterior'),
        residencia_anterior_direccion: may('direccionAnterior'),
      }, ['residencia_anterior_departamento', 'residencia_anterior_municipio',
        'residencia_anterior_barrio', 'residencia_anterior_direccion']),

      vivienda: soloLlenas({
        estudia_actualmente: v('estudiaActualmente'),
        familia_un_solo_ingreso: v('familiaSolo'),
        caracteristicas_vivienda: may('caracteristicasVivienda'),
        tipo_vivienda: may('tiposViviendaChecks'),
        servicios: may('comodidadesChecks'),
        num_habitaciones: v('numeroHabitaciones'),
        personas_por_habitacion: v('personasPorHabitacion'),
        num_hijos_dependen_economicamente: v('numHijosDependientes'),
        responsable_hijos: may('cuidadorHijos'),
        personas_con_quien_convive: may('conQuienViveChecks'),
        expectativas_de_vida: may('expectativasVidaChecks'),
        // Preguntas del paso "hogar" que antes se pedían y no se guardaban (V51).
        tipo_vivienda_alt: may('tipoVivienda2'),
        tiene_hermanos: v('tieneHermanos'),
        numero_hermanos: v('numeroHermanos'),
        tiene_parientes_empresa: v('tieneParientes'),
        nombre_pariente: may('nombrePariente'),
        practica_deportes: v('practicaDeportes'),
        cual_deporte: may('cualDeporte'),
        aficiones: may('aficiones'),
        expectativas_otro: may('expectativasOtro'),
        plan_datos: v('planDatos'),
      }, ['expectativas_otro']),

      entrevistas: [soloLlenas({
        oficina: may('oficina'),
        como_se_entero: may('fuenteVacante'),
        como_se_proyecta: may('motivacion'),
      })],

      // RF-049: las ocho respuestas de la evaluación ocupacional. El backend rechaza el
      // envío final si falta alguna de las cinco que gatea `by-document-upsert`.
      evaluacion: soloLlenas({
        relacion_familiar: may('relacionFamiliar'),
        rendimiento_laboral: may('rendimiento'),
        porque_lo_felicitarian: may('porqueLofelicitarian'),
        malentendido: may('malentendido'),
        actividades_diarias: may('actividadesDi'),
        personas_a_cargo: may('personas_a_cargo'),
        porque_rendimiento: may('porqueRendimiento'),
        experiencia_significativa: may('experienciaSignificativa'),
        // La motivación va a `evaluacion.motivacion`, que es su columna. Se sigue mandando
        // además en `entrevistas.como_se_proyecta` (abajo) porque es de donde la leen hoy
        // TesoroApp y los reportes; quitarla de ahí los dejaría en blanco.
        motivacion: may('motivacion'),
      }),

      dotacion: soloLlenas({
        chaqueta: v('tallaChaqueta'), pantalon: v('tallaPantalon'),
        camisa: v('tallaCamisa'), calzado: v('tallaCalzado'),
      }),

      experiencia_resumen: soloLlenas({
        tiene_experiencia: v('experienciaLaboral'),
        // V54: el área va sola en su columna y cada lista de labores en la suya. Antes las
        // cinco se pegaban en `area_experiencia` (varchar 255): la cadena se truncaba y, al
        // recuperar la ficha, volvía entera al control del área —cuyo catálogo solo conoce 9
        // de los 42 códigos—, así que las demás desaparecían de la pantalla y se perdían de
        // la base en el guardado siguiente.
        area_experiencia: may('areaExperiencia'),
        labores_cultivo: may('laboresCultivo'),
        labores_poscosecha: may('laboresPoscosecha'),
        labores_mantenimiento: may('laboresMantenimiento'),
        labores_supervision: may('laboresSupervision'),
        tiempo_experiencia_texto: may('tiempoExperiencia'),
        empresas_laborado: may('empresas_laborado'),
        // Trabajo actual y conducción, del paso "experiencia" (V51).
        esta_trabajando: v('estaTrabajando'),
        empresa_actual: may('empresaActual'),
        tipo_trabajo: may('tipoTrabajo'),
        tipo_contrato: may('tipoContrato'),
        trabajo_antes: v('trabajoAntes'),
        solicito_antes: v('solicitoAntes'),
        tiene_vehiculo: v('tieneVehiculo'),
        licencia_conduccion: may('licenciaConduccion'),
        categoria_licencia: may('categoriaLicencia'),
      }),
    };

    if (v('escolaridad')) {
      // RF-017: con "Otros" la formación es de educación superior: el nivel alcanzado va en
      // `estudios_extra` y la carrera en `titulo_obtenido`. Con un grado de colegio se
      // guardan el título y la institución de siempre.
      //
      // Y según la persona estudie hoy o ya no, las tres respuestas salen de una rama o de
      // la otra hacia las MISMAS columnas: la formación es una sola fila y
      // `vivienda.estudia_actualmente` es lo que dice si está en curso o cerrada.
      const otros = v('escolaridad') === 'OTROS';
      const estudiando = v('estudiaActualmente') === 'SI';
      p.formaciones = [soloLlenas({
        nivel: may('escolaridad'),
        institucion: estudiando ? may('institucionActual') : may('nombreInstitucion'),
        // RF-017: la carrera es lo que estudia o lo que estudió, según la rama; no hay campo
        // aparte porque sería la misma pregunta hecha dos veces en la misma pantalla.
        // 2026-11-28: con un grado de colegio el título lo pone el grado, no lo que haya en el control.
        titulo_obtenido: estudiando
          ? may('queEstudiaActualmente')
          : (tituloFijoDelGrado(v('escolaridad'))?.codigo ?? may('tituloObtenido')),
        anio_finalizacion: estudiando ? v('anoFinalizacionPrevisto') : v('anoFinalizacion'),
        estudios_extra: otros ? may('nivelEducacionSuperior') : '',
      })];
    }

    // RF-043/044: los datos de la empresa y los de la referenciación viajan separados.
    // Ficha técnica (2026-10-22): también la duración y una SEGUNDA experiencia. ms-hr
    // reemplaza la lista pero cada empresa que vuelve conserva lo que aquí no se pregunta
    // (labores, datos que agregó la entrevista).
    const experiencia = (n: 1 | 2) => {
      const [jn] = partir(may(`nombreJefe${n}`));
      const [ja] = partir(may(`apellidoJefe${n}`));
      return soloLlenas({
        empresa: may(`nombreEmpresa${n}`),
        cargo: may(`cargoEmpresa${n}`),
        direccion: may(`direccionEmpresa${n}`),
        departamento: may(`departamentoEmpresa${n}`),
        municipio: may(`municipioEmpresa${n}`),
        barrio: may(`barrioEmpresa${n}`),
        telefonos: v(`telefonosEmpresa${n}`),
        nombre_jefe: [may(`nombreJefe${n}`), may(`apellidoJefe${n}`)].filter(Boolean).join(' '),
        jefe_primer_nombre: jn,
        jefe_primer_apellido: ja,
        cargo_jefe: may(`cargoJefe${n}`),
        telefono_jefe: v(`telefonoJefe${n}`),
        fecha_retiro: v(`fechaRetiro${n}`),
        motivo_retiro: may(`motivoRetiro${n}`),
        tiempo_trabajado: may(`tiempoTrabajado${n}`),
      });
    };
    if (v('nombreEmpresa1')) {
      p.experiencias = [experiencia(1)];
      if (v('otraExperiencia') === 'SI' && v('nombreEmpresa2')) p.experiencias.push(experiencia(2));
    }

    const cony = conNombre('nombresConyuge', 'apellidosConyuge', {
      numero_de_documento: v('documentoIdentidadConyuge'), vive_con: may('viveConyuge'),
      direccion: may('direccionConyuge'), barrio: may('barrioConyuge'),
      departamento: may('departamentoConyuge'), municipio: may('municipioConyuge'),
      telefono: v('telefonoConyuge'), ocupacion: may('ocupacionConyuge'),
    });
    if (cony) p.conyuge = cony;

    const padre = conNombre('nombresPadre', 'apellidosPadre', {
      vive_con: may('elPadreVive'), ocupacion: may('ocupacionPadre'),
      direccion: may('direccionPadre'), barrio: may('barrioPadre'),
      departamento: may('departamentoPadre'), municipio: may('municipioPadre'),
      telefono: v('telefonoPadre'),
    });
    if (padre) p.padre = padre;

    const madre = conNombre('nombresMadre', 'apellidosMadre', {
      vive_con: may('madreVive'), ocupacion: may('ocupacionMadre'),
      direccion: may('direccionMadre'), barrio: may('barrioMadre'),
      departamento: may('departamentoMadre'), municipio: may('municipioMadre'),
      telefono: v('telefonoMadre'),
    });
    if (madre) p.madre = madre;

    // RF-033/034/035: contacto de emergencia con nombre y apellido propios y su ubicación.
    const emer = conNombre('nombresFamiliarEmergencia', 'apellidosFamiliarEmergencia', {
      parentesco: may('parentescoFamiliarEmergencia'),
      direccion: may('direccionFamiliarEmergencia'), barrio: may('barrioFamiliarEmergencia'),
      departamento: may('departamentoFamiliarEmergencia'), municipio: may('municipioFamiliarEmergencia'),
      telefono: v('telefonoFamiliarEmergencia'), ocupacion: may('ocupacionFamiliar_Emergencia'),
    });
    if (emer) p.emergencia = emer;

    p.referencias_personales = [1, 2]
      .map(i => conNombre(`nombresReferenciaPersonal${i}`, `apellidosReferenciaPersonal${i}`, {
        telefono: v(`telefonoReferencia${i}`),
        ocupacion: may(`ocupacionReferencia${i}`),
        tiempo_conoce: may(`tiempoConoceReferenciaPersonal${i}`),
        parentesco: may(`parentescoReferenciaPersonal${i}`),
        direccion: may(`direccionReferenciaPersonal${i}`),
        departamento: may(`departamentoReferenciaPersonal${i}`),
        municipio: may(`municipioReferenciaPersonal${i}`),
      }))
      .filter(Boolean);

    p.referencias_familiares = [1, 2]
      .map(i => conNombre(`nombresReferenciaFamiliar${i}`, `apellidosReferenciaFamiliar${i}`, {
        telefono: v(`telefonoReferenciaFamiliar${i}`),
        parentesco: may(`parentescoReferenciaFamiliar${i}`),
        tiempo_conoce: may(`tiempoConoceReferenciaFamiliar${i}`) || FormVacanciesV2.TIEMPO_FAMILIAR_DEFECTO,
        ocupacion: may(`ocupacionReferenciaFamiliar${i}`),
        direccion: may(`direccionReferenciaFamiliar${i}`),
        departamento: may(`departamentoReferenciaFamiliar${i}`),
        municipio: may(`municipioReferenciaFamiliar${i}`),
      }))
      .filter(Boolean);

    // 25-nov-2026: con una referencia a medio escribir (sin apellido, sin nombre o con relleno) esa
    // lista no se manda y la ficha conserva lo que tenía: el autoguardado dejaba referencias con
    // solo el nombre. Quitar solo la incompleta tampoco sirve: ms-hr reemplaza la lista entera y
    // la borraría.
    const refValores = this.form.getRawValue();
    if ([0, 1].some(i => referenciaAMedias(refValores, i))) delete p.referencias_personales;
    if ([2, 3].some(i => referenciaAMedias(refValores, i))) delete p.referencias_familiares;

    // RF-045/046: cada hijo con nombres y apellidos propios y su tipo de documento.
    const hijos = this.hijos.getRawValue()
      .map((h: any) => {
        const nombres = String(h.nombresHijo ?? '').toUpperCase().trim();
        const apellidos = String(h.apellidosHijo ?? '').toUpperCase().trim();
        const [pn, sn] = partir(nombres);
        const [pa, sa] = partir(apellidos);
        return soloLlenas({
          nombre: [nombres, apellidos].filter(Boolean).join(' '),
          primer_nombre: pn, segundo_nombre: sn,
          primer_apellido: pa, segundo_apellido: sa,
          sexo: String(h.sexoHijo ?? '').toUpperCase().trim(),
          fecha_nac: String(h.fechaNacimientoHijo ?? '').trim(),
          tipo_documento: String(h.tipoDocHijo ?? '').toUpperCase().trim(),
          numero_de_documento: String(h.docIdentidadHijo ?? '').trim(),
          ocupacion: String(h.ocupacionHijo ?? '').toUpperCase().trim(),
          curso: String(h.cursoHijo ?? '').toUpperCase().trim(),
          vive_con_trabajador: String(h.viveConHijo ?? '').trim(),
          tiene_discapacidad: String(h.discapacidadHijo ?? '').trim(),
          cual_discapacidad: String(h.cualDiscapacidadHijo ?? '').toUpperCase().trim(),
          es_hijastro: String(h.hijastroHijo ?? '').trim(),
          custodia_legal: String(h.custodiaHijo ?? '').toUpperCase().trim(),
          otro_padre_nombre: String(h.otroPadreNombre ?? '').toUpperCase().trim(),
          otro_padre_documento: String(h.otroPadreDocumento ?? '').trim(),
          otro_padre_en_compania: String(h.otroPadreEnCompania ?? '').trim(),
          nivel_educativo: String(h.nivelEducativoHijo ?? '').toUpperCase().trim(),
          estudia_fundacion: String(h.estudiaFundacionHijo ?? '').trim(),
        });
      })
      .filter((o: any) => Object.keys(o).length);
    if (hijos.length) p.hijos = hijos;

    return p;
  }

  /**
   * Sube la foto de perfil a biometría y los documentos a gestión documental.
   *
   * Va en segundo plano y NO bloquea la pantalla de éxito: el formulario —que es lo que
   * define si la persona quedó postulada— ya se guardó. Si una imagen falla, es preferible
   * pedírsela después que decirle que todo se perdió y que empiece de cero.
   */
  private subirImagenes(): void {
    const doc = String(this.form.get('numeroCedula')?.value || '').trim();
    if (!doc) return;

    for (const c of this.capturas) {
      const dataUrl = this.imagenes[c.clave];
      if (!dataUrl) continue;
      if (this.subidas.has(c.clave)) continue;   // RF-021: ya se subió al capturarla
      const archivo = this.aArchivo(dataUrl, `${c.clave}_${doc}`);
      if (!archivo) continue;

      if (c.clave === 'foto') {
        this.candidatoNewS.uploadFoto(doc, archivo)
          .subscribe({ next: () => this.subidas.add(c.clave), error: () => { } });
      } else if (c.tipoDoc) {
        this.documentS.guardarDocumentoPorTipo(c.titulo, doc, c.tipoDoc, archivo, this.form.get('tipoDoc')?.value)
          .subscribe({ next: () => this.subidas.add(c.clave), error: () => { } });
      }
    }
  }

  private aArchivo(dataUrl: string, nombre: string): File | null {
    const m = /^data:([^;]+);base64,(.*)$/.exec(dataUrl);
    if (!m) return null;
    const bin = atob(m[2]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const ext = m[1] === 'application/pdf' ? 'pdf' : 'jpg';
    return new File([bytes], `${nombre}.${ext}`, { type: m[1] });
  }

  /** Para que la plantilla no tenga que reconstruir listas en cada ciclo. */
  porCodigo = (_: number, o: Opcion) => o.codigo;
  porNombre = (_: number, c: CampoDef) => c.name;
}
