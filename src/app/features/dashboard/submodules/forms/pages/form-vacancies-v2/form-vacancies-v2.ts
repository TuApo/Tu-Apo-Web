import { ChangeDetectorRef, Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { FormArray, FormControl, FormGroup, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { Meta, Title } from '@angular/platform-browser';
import { firstValueFrom } from 'rxjs';
import Swal from 'sweetalert2';

import { CandidateS } from '../../../../../../shared/services/candidate-s/candidate-s';
import { ParametrizacionS } from '../../services/parametrizacion/parametrizacion-s';
import { CandidatoNewS } from '../../../../../../shared/services/candidato-new/candidato-new-s';
import { DocumentManagementS } from '../../../../../../shared/services/document-management-s/document-management-s';
import { environment } from '../../../../../../../environments/environment';
import {
  CAMPOS_HIJO, CampoDef, CAPTURAS, CapturaDef, DOMINIOS_CORREO, GRADO_LABEL, GRADO_ORDEN,
  INDICATIVOS_PAIS, PASOS, PasoDef, VIAS_DIRECCION, VIAS_SIN_NUMERO,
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
  imports: [CommonModule, FormsModule, ReactiveFormsModule],
  templateUrl: './form-vacancies-v2.html',
  styleUrl: './form-vacancies-v2.css',
})
export class FormVacanciesV2 implements OnInit {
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
  /** RF-048: soporte documental de cada hijo, por índice de fila. Opcional. */
  soportesHijo: Record<number, { file: File; nombre: string }> = {};
  private soportesHijoSubidos = new Set<number>();

  form!: FormGroup;
  pasoActual = 0;
  maxPasoVisto = 0;
  enviando = false;
  enviado = false;
  problemas: string[] = [];
  /** Error concreto de cada campo, para pintarlo DEBAJO del campo y no solo en la lista de arriba. */
  erroresCampo: Record<string, string> = {};
  guardadoVisible = false;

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
  cuenta: { usuario: string; clave: string; estado: 'nueva' | 'existia' | 'fallo' } | null = null;
  /** Registro en vuelo: el alta es asíncrona y `irA` puede dispararse dos veces seguidas. */
  private cuentaEnCurso = false;
  /** El diálogo con los datos de acceso ya se mostró; no se repite en cada paso. */
  private cuentaAvisada = false;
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
  /** Buzón (enmascarado) al que salió el código. NO se guarda el nombre: ver el controller. */
  idCorreoDestino = '';
  idOcupado = false;
  idError = '';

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

    this.idOcupado = true;
    this.cdr.markForCheck();

    let registrado = false;
    try {
      const r = await firstValueFrom(this.candidatoNewS.solicitarCodigoAcceso(doc, correo));
      registrado = !!r?.registrado;
      this.idCorreoDestino = r?.correo || '';
      this.idAviso = r?.mensaje || '';
      this.idMotivo = r?.motivo || '';
    } catch {
      // Si el servicio no responde no se puede saber, y dejar a la persona atascada sería lo
      // peor: se sigue como primera vez. Lo que ya estuviera registrado se recupera después
      // con "Entrar con un código" o desde la oficina.
      registrado = false;
      this.idMotivo = '';
    }

    this.idOcupado = false;

    // Registrada y con código en camino (o uno anterior todavía vivo): a escribirlo.
    if (registrado) {
      this.idFase = 'codigo';
      this.cdr.markForCheck();
      return;
    }

    // La encontramos pero no hay forma de mandarle código. No es un error suyo ni un
    // "no existe": se le explica y se le dan salidas.
    if (this.idMotivo === 'sin_correo' || this.idMotivo === 'ambiguo' || this.idMotivo === 'limite') {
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
        this.idError = 'El código no es correcto o ya venció. Puede pedir uno nuevo.';
        this.idOcupado = false;
        this.cdr.markForCheck();
        return;
      }
    }

    // ── 2. La precarga ──────────────────────────────────────────────
    try {
      const cand = await firstValueFrom(this.candidatoNewS.getPrefillPorToken(token));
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

  /** Volver a pedir el código (por si se equivocó de correo). */
  volverAPreguntar(): void {
    this.idFase = 'pregunta';
    this.idCodigo = '';
    this.idError = '';
    this.idAviso = '';
    this.idMotivo = '';
    this.idCorreoDestino = '';
    // Otro documento u otro correo = otra persona: el token anterior no vale para ella.
    this.tokenAcceso = null;
    this.cdr.markForCheck();
  }

  /** En el portal, todo está cerrado hasta que el código del correo abre la puerta. */
  get portalAbierto(): boolean { return !this.portal || !!this.tokenAcceso; }

  /**
   * Borradores de ESTE dispositivo, uno por persona.
   *
   * <p>Antes era una sola clave: el segundo que llenaba el formulario en el mismo equipo
   * pisaba el borrador del primero. En una oficina con un computador compartido eso es lo
   * normal, no la excepción, así que se indexan por documento.
   *
   * <p>Sigue siendo LOCAL: lo que hay aquí es lo que se tecleó en este aparato y nada más.
   * Traer lo de otro dispositivo es lo que hace "Entrar con un código".
   */
  private readonly CLAVE = 'formVacantesV2';
  private readonly PREFIJO = 'formVacantesV2:';
  /** Documento bajo el que se está guardando. Vacío = todavía no lo ha escrito. */
  private claveActual = '';
  private guardadoActivo = false;
  private tempGuardado: any = null;

  /** Meses para los selectores de fecha de 3 partes. */
  readonly MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio',
    'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

  /**
   * RNF-001 · política de almacenamiento de imágenes y documentos del preregistro.
   *
   * Un candidato sube hasta cuatro archivos desde un celular que hace fotos de 8-12 MB, y
   * una parte grande de los preregistros nunca se termina. Las tres cotas de abajo son la
   * política: sin ellas, los registros incompletos se comen el disco y el borrador del
   * navegador revienta la cuota en silencio.
   *
   *  - `MAX_MB_ARCHIVO`: tope de lo que se acepta subir.
   *  - `LADO_MAX_PX` + calidad 0,85: toda imagen se reescala ANTES de salir del navegador,
   *    así lo que se guarda ronda los 200-400 KB en vez de varios MB.
   *  - `DIAS_BORRADOR`: los borradores locales caducan; al abrir el formulario se barren los
   *    que pasaron de esa edad, con sus imágenes en base64 dentro.
   *
   * La retención de lo que YA está en gestión documental no se decide acá: la gobierna
   * ms-documents, que es donde vive el archivo definitivo.
   */
  private static readonly MAX_MB_ARCHIVO = 8;
  private static readonly LADO_MAX_PX = 1600;
  private static readonly DIAS_BORRADOR = 30;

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
      this.pasos = PASOS.filter(p => p.especial !== 'identificacion');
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
    this.recuperarBorrador();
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
    const codigos = new Set<string>();
    for (const p of this.pasos) for (const c of p.campos) if (c.cat && !c.cat.startsWith('@')) codigos.add(c.cat);
    for (const c of this.camposHijo) if (c.cat && !c.cat.startsWith('@')) codigos.add(c.cat);
    codigos.add('DOTACION_TALLA');              // alimenta las tallas por sexo + prenda
    codigos.add('CATALOGO_NIVELES_ESCOLARIDAD'); // RF-014/016: detrás de '@GRADOS'
    codigos.add('OCUPACIONES');                  // RF-047: detrás de '@OCUPACION_HIJO'

    this.parametrizacionS.bulkValores([...codigos], true).subscribe(resp => {
      const results: any = resp?.results ?? {};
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
    return this.catalogos[c.cat] || [];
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
    const propias = this.crudoDotacion
      .filter(d => (!sexo || d.sexo === sexo) && d.tipo_prenda === prenda)
      .sort((a, b) => (a.orden || 0) - (b.orden || 0))
      .map(d => ({ codigo: String(d.talla), descripcion: String(d.talla) }));
    // Sin sexo elegido todavía, o si alguien borró el catálogo por prenda, se cae a la lista
    // general en vez de dejar el campo vacío sin explicación.
    return propias.length ? propias : (this.catalogos['TALLA_ROPA'] || []);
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
    this.guardar();
    this.cdr.markForCheck();
  }

  // ══════════════════════════════════════════════════════════════════
  //  CONDICIONALES
  // ══════════════════════════════════════════════════════════════════
  /** ¿Se ve este campo con los valores actuales? */
  visible(c: CampoDef): boolean {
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
      this.sincronizarHijos();
      this.componerCorreo();   // RF-013: `correo` es derivado de usuario + dominio
      this.copiarWhatsappDelCelular();
      this.guardar();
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
      this.documentS.guardarDocumentoPorTipo(d.nombre, doc, 'SOPORTE_HIJO', d.file)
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
    } else if (p.num1 && p.num2 && p.num3) {
      texto = `${limpio(p.via)} ${limpio(p.num1)} # ${limpio(p.num2)}-${limpio(p.num3)}`;
      if (p.comp) texto += ` ${limpio(p.comp)}`;
    } else {
      // Todavía a medias: no se compone nada, para que el campo siga contando como vacío y
      // el paso no se dé por bueno con media dirección.
      texto = '';
    }
    this.form.get(campo)?.setValue(texto);
    this.guardar();
    this.cdr.markForCheck();
  }

  /**
   * Deshace una dirección ya compuesta para volver a mostrarla en sus partes. Se usa al
   * recuperar un borrador o traer la ficha con el código del correo: sin esto, la persona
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
    const m = /^(\S+)\s*#\s*(\S+?)\s*-\s*(\S+)\s*(.*)$/.exec(resto);
    if (m) {
      this.partesDir[campo] = { via, num1: m[1], num2: m[2], num3: m[3], comp: (m[4] || '').trim(), libre: '' };
    } else {
      this.partesDir[campo] = { via, num1: '', num2: '', num3: '', comp: '', libre: resto };
    }
  }

  /** Reparte todas las direcciones del formulario (tras precarga o borrador). */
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
    this.guardar();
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

    if (paso.clave === 'personales') {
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

    // RF-020: la cédula bloquea el avance en su propio paso, no al final del formulario.
    //
    // En el PORTAL no se exige ninguna imagen: esa persona ya está registrada y sus
    // documentos están en la ficha. Pedírselos otra vez para poder corregir un teléfono
    // sería cerrarle la puerta a quien ya entró.
    if (paso.especial === 'identidad' && !this.portal) {
      for (const c of this.capturasDe('identidad')) {
        if (c.req && !this.imagenes[c.clave]) fallas.push(`Falta la foto: ${c.titulo}.`);
      }
    }

    if (paso.especial === 'documentos' && !this.portal) {
      for (const c of this.capturasDe('final')) {
        if (c.req && !this.imagenes[c.clave]) fallas.push(`Falta la foto: ${c.titulo}.`);
      }
    }

    if (paso.especial === 'hijos') {
      this.hijos.controls.forEach((g, i) => {
        const faltan = this.camposHijo
          .filter(c => g.get(c.name)?.invalid)
          .map(c => c.label);
        if (faltan.length) fallas.push(`Hijo ${i + 1}: falta ${faltan.join(', ')}.`);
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
  avisoCamara = '';
  private stream: MediaStream | null = null;

  /** Proporción real de la cédula colombiana: 85,6 × 54 mm. */
  private readonly RATIO_DOC = 85.6 / 54;

  capturaActual(): CapturaDef | undefined {
    return this.capturas.find(c => c.clave === this.camaraDe);
  }

  /** RF-020: las capturas de un paso. La cédula va en el paso 3; foto y hoja de vida al cierre. */
  capturasDe(grupo: 'identidad' | 'final'): CapturaDef[] {
    return this.capturas.filter(c => c.grupo === grupo);
  }

  /**
   * RF-019: comprueba que la imagen sea plausiblemente una cédula y no otro documento.
   *
   * <p>Sin OCR —montar reconocimiento de texto en un formulario público anónimo es abrir un
   * servicio de CPU a internet— pero con las cuatro comprobaciones que atrapan lo que de
   * verdad llega mal: el PDF de un contrato, la captura de pantalla de un chat, la foto de
   * una hoja impresa y la imagen tan pequeña que no se lee.
   *
   * <p>Devuelve el motivo del rechazo, o cadena vacía si pasa. Ante la duda deja pasar: es
   * peor dejar a alguien sin poder postularse que aceptarle una foto regular que la oficina
   * puede volver a pedir.
   */
  private async validarImagenCedula(dataUrl: string, c: CapturaDef): Promise<string> {
    if (!c.verificarCedula) return '';
    if (/^data:application\/pdf/.test(dataUrl)) {
      return 'El documento debe ser una FOTO, no un PDF. Tómele una foto a la cédula.';
    }
    const img = await this.cargarImagen(dataUrl).catch(() => null);
    if (!img) return '';
    if (Math.max(img.width, img.height) < 500) {
      return 'La imagen es muy pequeña para leer el documento. Acérquese y tome la foto de nuevo.';
    }
    const lado = Math.max(img.width, img.height) / Math.min(img.width, img.height);
    if (lado > 3) {
      return 'Esa imagen no tiene la forma de un documento. Encaje la cédula completa en el recuadro.';
    }
    const m = this.medirImagen(img);
    if (m === null) return '';
    // Una hoja escaneada o una captura de pantalla es casi toda blanca y sin color; una foto
    // de la cédula tiene el fondo impreso, la foto de la persona y el color del entorno.
    if (m.blanco > 0.80 && m.saturacion < 0.10) {
      return 'Eso parece una hoja escaneada o una captura de pantalla, no la cédula. Tómele una foto al documento.';
    }
    // El frente de la cédula lleva una cara. Si el navegador sabe buscarla y no la encuentra,
    // casi siempre es que subieron el respaldo o un papel distinto.
    if (c.clave === 'cedula_frente') {
      const hay = await this.hayRostroEn(img);
      if (hay === false) {
        return 'No vemos la foto del titular. Esta debe ser la cara de la cédula donde está la foto y el número.';
      }
    }
    return '';
  }

  private cargarImagen(dataUrl: string): Promise<HTMLImageElement> {
    return new Promise((ok, mal) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => mal(new Error('no carga'));
      i.src = dataUrl;
    });
  }

  /** Proporción de píxeles casi blancos y saturación media, sobre una muestra reducida. */
  private medirImagen(img: HTMLImageElement): { blanco: number; saturacion: number } | null {
    try {
      const lado = 96;
      const l = document.createElement('canvas');
      l.width = lado; l.height = lado;
      const ctx = l.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, lado, lado);
      const d = ctx.getImageData(0, 0, lado, lado).data;
      let blancos = 0, sat = 0, n = 0;
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i], g = d[i + 1], b = d[i + 2];
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        if (max > 235 && max - min < 18) blancos++;
        sat += max === 0 ? 0 : (max - min) / max;
        n++;
      }
      return n ? { blanco: blancos / n, saturacion: sat / n } : null;
    } catch {
      return null;   // canvas contaminado o navegador restrictivo: no se bloquea por esto
    }
  }

  /** Igual que `hayRostro`, pero sobre una imagen ya cargada. `null` = no se pudo verificar. */
  private async hayRostroEn(img: HTMLImageElement): Promise<boolean | null> {
    const FD = (window as any).FaceDetector;
    if (!FD) return null;
    try {
      const caras = await new FD({ fastMode: true, maxDetectedFaces: 1 }).detect(img);
      return Array.isArray(caras) && caras.length > 0;
    } catch {
      return null;
    }
  }

  /**
   * RF-021: sube la captura EN CUANTO está lista, sin esperar al botón de enviar.
   *
   * <p>Antes las imágenes se subían dentro de `enviar()`: quien abandonaba en el último paso
   * dejaba una ficha sin cédula, que es justo el insumo que necesitan selección y afiliación.
   * Ahora se garantiza primero que el candidato exista —la biometría y gestión documental
   * exigen un dueño— y acto seguido se sube.
   *
   * <p>Un fallo no se le muestra como error ni bloquea nada: queda el borrador local y el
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
      // El candidato tiene que existir antes: `by-document-upsert` es idempotente, así que
      // llamarlo de más no duplica nada.
      await firstValueFrom(this.candidateS.crearActualizarCandidato(this.payloadUpsert()));
      if (c.clave === 'foto') {
        await firstValueFrom(this.candidatoNewS.uploadFoto(doc, archivo));
      } else if (c.tipoDoc) {
        await firstValueFrom(this.documentS.guardarDocumentoPorTipo(c.titulo, doc, c.tipoDoc, archivo));
      }
      this.subidas.add(c.clave);
      this.estadoImagen[c.clave] = 'guardado';
    } catch {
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
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: c.camara }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      });
      this.camaraDe = c.clave;
      this.cdr.markForCheck();
      setTimeout(() => {
        const v = document.getElementById('video-captura') as HTMLVideoElement | null;
        if (v && this.stream) { v.srcObject = this.stream; v.play().catch(() => { }); }
      }, 60);
    } catch {
      this.avisoCamara = 'No pudimos abrir la cámara. Revise el permiso del navegador, o suba la foto desde su galería.';
      this.cdr.markForCheck();
    }
  }

  cerrarCamara(): void {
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

  async tomarFoto(): Promise<void> {
    const c = this.capturaActual();
    const v = document.getElementById('video-captura') as HTMLVideoElement | null;
    if (!c || !v || !v.videoWidth) return;

    const m = this.marco(v.videoWidth, v.videoHeight, c.guia);
    const lienzo = document.createElement('canvas');
    lienzo.width = Math.round(m.w);
    lienzo.height = Math.round(m.h);
    lienzo.getContext('2d')!.drawImage(v, m.x, m.y, m.w, m.h, 0, 0, lienzo.width, lienzo.height);

    if (c.guia === 'rostro') {
      const hayCara = await this.hayRostro(lienzo);
      if (hayCara === false) {
        this.avisoCamara = 'No reconocimos una cara en el óvalo. Acérquese, busque más luz e intente de nuevo.';
        this.cdr.markForCheck();
        return;
      }
    }

    const dataUrl = lienzo.toDataURL('image/jpeg', 0.85);
    const motivo = await this.validarImagenCedula(dataUrl, c);
    if (motivo) { this.avisoCamara = motivo; this.cdr.markForCheck(); return; }

    this.cerrarCamara();
    this.aceptarImagen(c, dataUrl);
  }

  /**
   * Punto único por el que entra una imagen, venga de la cámara o de un archivo: la guarda,
   * refresca el borrador y la sube (RF-021). Tenerlo en un solo sitio evita que una de las
   * dos vías se quede sin subir, que es como estaba antes.
   */
  private aceptarImagen(c: CapturaDef, dataUrl: string): void {
    this.imagenes[c.clave] = dataUrl;
    this.subidas.delete(c.clave);          // imagen nueva: hay que volver a subirla
    this.estadoImagen[c.clave] = '';
    this.guardar();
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
    // público; el borrador del navegador tampoco lo aguantaría.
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
      const lado = FormVacanciesV2.LADO_MAX_PX;
      const escala = Math.min(1, lado / Math.max(img.width, img.height));
      const lienzo = document.createElement('canvas');
      lienzo.width = Math.round(img.width * escala);
      lienzo.height = Math.round(img.height * escala);
      lienzo.getContext('2d')!.drawImage(img, 0, 0, lienzo.width, lienzo.height);
      const final = lienzo.toDataURL('image/jpeg', 0.85);
      const motivo = await this.validarImagenCedula(final, c);
      if (motivo) { this.avisoCamara = motivo; this.cdr.markForCheck(); return; }
      this.aceptarImagen(c, final);
    };
    img.onerror = () => this.aceptarImagen(c, dataUrl);
    img.src = dataUrl;
  }

  quitarImagen(clave: string): void {
    delete this.imagenes[clave];
    this.subidas.delete(clave);
    this.estadoImagen[clave] = '';
    this.guardar();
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
  //  NAVEGACIÓN
  // ══════════════════════════════════════════════════════════════════
  irA(i: number): void {
    this.pasoActual = Math.max(0, Math.min(i, this.pasos.length - 1));
    this.maxPasoVisto = Math.max(this.maxPasoVisto, this.pasoActual);
    this.problemas = [];
    this.guardar();
    this.guardarEnServidor();
    // Al LLEGAR al hito de cuenta (Tallas de dotación) el acceso se crea aquí mismo, con su
    // aviso en pantalla y su correo. Antes esperaba al envío final, y quien dejaba el
    // formulario a medias —la mayoría— nunca llegaba a tener con qué entrar a ver su proceso.
    if (this.pasos[this.pasoActual]?.hito === 'cuenta') this.asegurarCuentaAcceso(true);
    this.centrarPaso();
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
    this.cdr.markForCheck();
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
      if (this.idFase === 'aviso') { this.continuarSinCodigo(); return; }
    }

    const fallas = this.revisar(this.pasoActual);
    if (fallas.length) { this.problemas = fallas; this.cdr.markForCheck(); return; }
    if (this.pasos[this.pasoActual].especial === 'identificacion') this.copiarIdentificacion();
    // Si el paso que se acaba de aprobar es el hito, de aquí en adelante la persona ya
    // tiene lo suficiente para contratación aunque no termine el resto del formulario.
    if (this.pasos[this.pasoActual].hito === 'contratacion') this.listoParaContratacion = true;
    this.irA(this.pasoActual + 1);
  }

  atras(): void { this.irA(this.pasoActual - 1); }

  get progreso(): number {
    return Math.round((this.pasoActual / (this.pasos.length - 1)) * 100);
  }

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
  private guardar(): void {
    if (!this.guardadoActivo || typeof localStorage === 'undefined') return;
    clearTimeout(this.tempGuardado);
    this.tempGuardado = setTimeout(() => {
      try {
        // El documento puede aparecer a mitad del llenado: en cuanto se sabe, el borrador
        // se muda a su propia clave y deja de compartir sitio con el de otra persona.
        const clave = this.claveDelBorrador();
        if (this.claveActual && this.claveActual !== clave) {
          try { localStorage.removeItem(this.claveActual); } catch { /* nada */ }
        }
        this.claveActual = clave;

        localStorage.setItem(clave, JSON.stringify({
          datos: this.form.getRawValue(),
          partes: this.partes,
          partesDir: this.partesDir,
          imagenes: this.imagenes,
          paso: this.pasoActual,
          max: this.maxPasoVisto,
          habeas: this.habeas,
          edadConfirmada: this.edadConfirmada,
          ts: Date.now(),
          // Para poder listar los borradores sin abrir cada uno entero.
          etiqueta: this.etiquetaBorrador(),
          documento: String(this.form.get('numeroCedula')?.value || '').trim(),
        }));
        this.guardadoVisible = true;
        this.cdr.markForCheck();
        setTimeout(() => { this.guardadoVisible = false; this.cdr.markForCheck(); }, 1200);
      } catch { /* cuota llena: no vale la pena molestar a la persona con esto */ }
    }, 600);
  }

  /**
   * Guarda el avance EN LA BASE, no solo en el navegador.
   *
   * El borrador de `localStorage` solo sirve en el mismo dispositivo y se pierde si la
   * persona limpia el navegador o cambia de teléfono —que es justo lo que pasa cuando llena
   * el formulario desde un locutorio o el celular de un familiar—. `by-document-upsert` es
   * idempotente por documento, así que llamarlo en cada paso va completando la misma ficha.
   *
   * Solo arranca cuando ya hay número de documento: antes no hay contra qué identificar la
   * ficha, y crear una vacía ensuciaría la base con registros de gente que solo miró.
   */
  private guardarEnServidor(): void {
    const doc = String(this.form.get('numeroCedula')?.value || '').trim();
    if (doc.length < 5 || !this.form.get('tipoDoc')?.value) return;

    clearTimeout(this.tempServidor);
    this.tempServidor = setTimeout(() => {
      this.estadoServidor = 'guardando';
      this.cdr.markForCheck();
      const p = this.payloadUpsert();
      p.formulario_paso = this.maxPasoVisto + 1;
      p.formulario_completo = 0;
      this.candidateS.crearActualizarCandidato(p).subscribe({
        next: () => { this.estadoServidor = 'guardado'; this.cdr.markForCheck(); },
        // Un fallo acá NO se le muestra como error: el borrador local sigue intacto y la
        // persona puede seguir llenando. Solo se marca para que se vea que no está al día.
        error: () => { this.estadoServidor = 'error'; this.cdr.markForCheck(); },
      });
    }, 800);
  }
  private tempServidor: any = null;

  /** Clave del borrador actual: por documento si ya se sabe, o la genérica mientras no. */
  private claveDelBorrador(): string {
    const doc = String(this.form.get('numeroCedula')?.value || '').trim().toUpperCase();
    return doc ? this.PREFIJO + doc : this.CLAVE;
  }

  /** Nombre para la lista. Si todavía no hay nombre, el documento; si tampoco, algo neutro. */
  private etiquetaBorrador(): string {
    const v = (n: string) => String(this.form.get(n)?.value || '').trim();
    const nom = [v('pNombre'), v('pApellido')].filter(Boolean).join(' ');
    return nom || v('numeroCedula') || 'Formulario sin nombre';
  }

  /**
   * Los borradores guardados EN ESTE dispositivo, del más reciente al más viejo.
   *
   * <p>Recorre `localStorage` en vez de mantener un índice aparte: un índice se desincroniza
   * en cuanto el navegador borra una clave por cuota o alguien limpia datos del sitio, y
   * entonces la lista promete formularios que ya no existen.
   */
  private borradoresGuardados(): {
    clave: string; etiqueta: string; documento: string; paso: number; llenos: number; ts: number;
  }[] {
    if (typeof localStorage === 'undefined') return [];
    const out: any[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const clave = localStorage.key(i) || '';
      if (clave !== this.CLAVE && !clave.startsWith(this.PREFIJO)) continue;
      let g: any = null;
      try { g = JSON.parse(localStorage.getItem(clave) || 'null'); } catch { continue; }
      const llenos = g?.datos
        ? Object.values(g.datos).filter((v: any) => Array.isArray(v) ? v.length : String(v ?? '').trim()).length
        : 0;
      if (!g || llenos < 2) continue;   // dos respuestas sueltas no son un formulario a medias
      out.push({
        clave,
        etiqueta: g.etiqueta || g.documento || 'Formulario sin nombre',
        documento: g.documento || '',
        paso: g.paso || 0,
        llenos,
        ts: g.ts || 0,
      });
    }
    return out.sort((a, b) => b.ts - a.ts);
  }

  /** Carga un borrador concreto en el formulario. */
  private aplicarBorrador(g: any): void {
    this.form.patchValue(g.datos || {}, { emitEvent: false });
    this.partes = g.partes || {};
    this.partesDir = g.partesDir || {};
    this.imagenes = g.imagenes || {};
    this.habeas = !!g.habeas;
    this.edadConfirmada = !!g.edadConfirmada;
    this.maxPasoVisto = g.max || 0;
    this.numHijosSincronizado = null;
    this.sincronizarHijos();
    this.form.patchValue({ hijos: (g.datos || {}).hijos || [] }, { emitEvent: false });
    const nac = this.form.get('fechaNacimiento')?.value;
    if (nac) this.edad = this.calcularEdad(nac);
    this.componerCorreo();
    this.repartirDirecciones();
    this.refrescarCondicionales();
    this.irA(g.paso || 0);
  }

  /**
   * RNF-001: barre los borradores locales que pasaron de `DIAS_BORRADOR`.
   *
   * Cada borrador carga sus imágenes en base64, así que dos o tres olvidados en el
   * computador de una oficina llenan la cuota del navegador y, a partir de ahí, el
   * autoguardado deja de funcionar sin que nadie se entere.
   */
  private purgarBorradoresViejos(): void {
    if (typeof localStorage === 'undefined') return;
    const limite = Date.now() - FormVacanciesV2.DIAS_BORRADOR * 24 * 60 * 60 * 1000;
    for (const b of this.borradoresGuardados()) {
      if (b.ts && b.ts < limite) {
        try { localStorage.removeItem(b.clave); } catch { /* nada */ }
      }
    }
  }

  private recuperarBorrador(): void {
    if (typeof localStorage === 'undefined') { this.guardadoActivo = true; return; }
    this.purgarBorradoresViejos();   // RNF-001
    // Se ofrece el MÁS RECIENTE. Los demás quedan en "Retomar mi formulario": preguntar por
    // cada uno al abrir sería un interrogatorio en un equipo compartido de oficina.
    const lista = this.borradoresGuardados();
    if (!lista.length) { this.guardadoActivo = true; return; }
    const cabecera = lista[0];

    let g: any = null;
    try { g = JSON.parse(localStorage.getItem(cabecera.clave) || 'null'); } catch { /* corrupto */ }
    if (!g) { this.guardadoActivo = true; return; }
    this.claveActual = cabecera.clave;
    const llenos = cabecera.llenos;
    const otros = lista.length - 1;

    const cuando = new Date(g.ts || Date.now()).toLocaleString('es-CO',
      { dateStyle: 'short', timeStyle: 'short' });

    Swal.fire({
      title: 'Tenía un formulario a medias',
      html: `<b>${cabecera.etiqueta}</b>: guardado el ${cuando}, paso ${(g.paso || 0) + 1} de ` +
        `${this.pasos.length}, ${llenos} respuestas.` +
        (otros > 0
          ? `<br><br><small>En este equipo hay ${otros} formulario${otros === 1 ? '' : 's'} más. ` +
            `Los ve todos en "Retomar mi formulario".</small>`
          : ''),
      icon: 'question',
      showCancelButton: true,
      confirmButtonText: 'Continuar donde iba',
      cancelButtonText: 'Empezar de nuevo',
    }).then(r => {
      if (r.isConfirmed) {
        this.aplicarBorrador(g);
      } else {
        // Solo se borra ESE, no los demás del equipo: "empezar de nuevo" es una decisión
        // sobre el formulario propio, no sobre el de quien usó el computador antes.
        try { localStorage.removeItem(cabecera.clave); } catch { /* nada */ }
        this.claveActual = '';
      }
      this.guardadoActivo = true;
      this.aplicarOficinaDelEnlace();
      this.cdr.markForCheck();
    });
  }

  /**
   * Entrar con el código del correo: trae de la BASE lo que la persona ya tenía, venga del
   * dispositivo que venga.
   *
   * <p>Es la pareja de {@link #retomar}: aquélla mira solo este equipo, ésta cruza aparatos
   * pero exige probar que el buzón es suyo.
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
    try {
      const r = await firstValueFrom(
        this.candidatoNewS.solicitarCodigoAcceso(datos.doc || '', datos.correo || ''));
      registrado = !!r?.registrado;
      mensaje = r?.mensaje || '';
    } catch {
      mensaje = '';
    }

    if (!registrado) {
      await Swal.fire({
        icon: 'info',
        title: 'No pudimos enviar el código',
        text: mensaje || 'No encontramos a nadie con esos datos.',
      });
      return;
    }

    const { value: codigo } = await Swal.fire({
      title: 'Escriba el código',
      html: `<p style="font-size:14px;color:#5C6B63;margin:0 0 12px">${mensaje}</p>` +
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
        text: 'El código no es correcto o ya venció. Puede pedir uno nuevo.',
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

  /**
   * Retomar un formulario de ESTE dispositivo.
   *
   * <p>Lista los borradores guardados en este equipo —uno por persona— y deja elegir cuál
   * seguir. No consulta la base: lo que hay aquí es lo que se tecleó en este aparato. Traer
   * lo de otro dispositivo es lo que hace "Entrar con un código", que exige probar el correo.
   *
   * <p>Ese límite es la funcionalidad, no una carencia: si esta lista trajera formularios de
   * cualquier sitio, un computador de oficina se convertiría en una ventana abierta a los
   * datos de todo el que pasó por ahí.
   */
  async retomar(): Promise<void> {
    const lista = this.borradoresGuardados();

    if (!lista.length) {
      await Swal.fire({
        icon: 'info',
        title: 'No hay formularios guardados aquí',
        html: 'En este equipo no hay nada a medias.<br><br>' +
          'Si empezó en otro teléfono o computador, use <b>"Entrar con un código"</b>: ' +
          'le mandamos uno a su correo y traemos sus datos.',
      });
      return;
    }

    const opciones: Record<string, string> = {};
    for (const b of lista) {
      const cuando = new Date(b.ts || Date.now())
        .toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short' });
      opciones[b.clave] = `${b.etiqueta} — paso ${b.paso + 1} de ${this.pasos.length} · ${cuando}`;
    }

    const { value: clave } = await Swal.fire({
      title: 'Formularios guardados en este equipo',
      input: 'radio',
      inputOptions: opciones,
      // Preseleccionado el más reciente: en la inmensa mayoría de los casos es el suyo.
      inputValue: lista[0].clave,
      html: '<p style="font-size:13px;color:#5C6B63;margin:0 0 6px">' +
        'Solo aparecen los de este dispositivo. Elija el suyo para seguir donde iba.</p>',
      showCancelButton: true,
      confirmButtonText: 'Continuar con éste',
      cancelButtonText: 'Cancelar',
      // SweetAlert pinta los radios EN FILA. Con tres nombres largos eso deja tres columnas
      // apretadas en un celular, imposibles de leer y de acertar con el dedo. Se apilan aquí
      // y no en `styles.css` porque el diálogo se monta fuera del componente: una regla con
      // `::ng-deep` acabaría aplicándose a todos los Swal de la aplicación.
      didOpen: (el) => {
        const radios = el.querySelector('.swal2-radio') as HTMLElement | null;
        if (!radios) return;
        radios.style.display = 'flex';
        radios.style.flexDirection = 'column';
        radios.style.alignItems = 'flex-start';
        radios.style.gap = '12px';
        radios.style.textAlign = 'left';
        radios.querySelectorAll('label').forEach(l => {
          const lab = l as HTMLElement;
          lab.style.display = 'flex';
          lab.style.alignItems = 'center';
          lab.style.gap = '8px';
          lab.style.margin = '0';
          lab.style.fontSize = '14px';
        });
      },
    });
    if (!clave) return;

    let g: any = null;
    try { g = JSON.parse(localStorage.getItem(String(clave)) || 'null'); } catch { /* corrupto */ }
    if (!g) {
      await Swal.fire('No se pudo abrir', 'Ese formulario ya no está en este equipo.', 'info');
      return;
    }

    this.claveActual = String(clave);
    this.aplicarBorrador(g);
    this.cdr.markForCheck();
    await Swal.fire('Listo', 'Siga donde iba.', 'success');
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
    const evl = c.evaluacion ?? {}, x0 = (c.experiencias ?? [])[0] ?? {};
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
      // RF-017: con "Otros", el nivel superior viaja en estudios_extra.
      nivelEducacionSuperior: f0.nivel === 'OTROS' ? f0.estudios_extra : '',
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
      direccionReferenciaPersonal1: rp[0]?.direccion,
      departamentoReferenciaPersonal1: rp[0]?.departamento, municipioReferenciaPersonal1: rp[0]?.municipio,
      nombresReferenciaPersonal2: nRp[1].nombres, apellidosReferenciaPersonal2: nRp[1].apellidos,
      telefonoReferencia2: rp[1]?.telefono, ocupacionReferencia2: rp[1]?.ocupacion,
      tiempoConoceReferenciaPersonal2: rp[1]?.tiempo_conoce,
      direccionReferenciaPersonal2: rp[1]?.direccion,
      departamentoReferenciaPersonal2: rp[1]?.departamento, municipioReferenciaPersonal2: rp[1]?.municipio,
      nombresReferenciaFamiliar1: nRf[0].nombres, apellidosReferenciaFamiliar1: nRf[0].apellidos,
      telefonoReferenciaFamiliar1: rf[0]?.telefono,
      parentescoReferenciaFamiliar1: rf[0]?.parentesco, ocupacionReferenciaFamiliar1: rf[0]?.ocupacion,
      direccionReferenciaFamiliar1: rf[0]?.direccion,
      departamentoReferenciaFamiliar1: rf[0]?.departamento, municipioReferenciaFamiliar1: rf[0]?.municipio,
      nombresReferenciaFamiliar2: nRf[1].nombres, apellidosReferenciaFamiliar2: nRf[1].apellidos,
      telefonoReferenciaFamiliar2: rf[1]?.telefono,
      parentescoReferenciaFamiliar2: rf[1]?.parentesco, ocupacionReferenciaFamiliar2: rf[1]?.ocupacion,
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
        }));
      }
    }

    // ── Fotos que ya están en la ficha ──────────────────────────────────────
    // Las caras del documento y la foto de perfil se exigen para avanzar. Si ya se habían
    // subido, se muestran como guardadas en vez de pedirlas otra vez; y se marcan como
    // subidas para que el envío final no las duplique en gestión documental.
    const ident = c.documento_identidad ?? {}, bio = c.biometria ?? {};
    const guardadas: Record<string, any> = {
      cedula_frente: ident.frente, cedula_reverso: ident.reverso, foto: bio.foto,
    };
    for (const [clave, item] of Object.entries(guardadas)) {
      const url = String(item?.file_url ?? '');
      if (!url.startsWith('data:image/') || this.imagenes[clave]) continue;
      this.imagenes[clave] = url;
      this.subidas.add(clave);
      this.estadoImagen[clave] = 'guardado';
    }

    this.repartirCorreo(String(cont.email ?? ''));   // RF-013
    this.repartirDirecciones();                     // RF-009
    this.irA(Math.max(0, paso));
    this.cdr.markForCheck();
  }

  /** ?oficina=FACA_PRIMERA deja la oficina puesta y bloqueada, como en el formulario viejo. */
  private aplicarOficinaDelEnlace(): void {
    if (this.general) return;   // el enlace único es el mismo para todas: siempre la elige el candidato
    const q = (this.route.snapshot.queryParamMap.get('oficina') || '').toUpperCase().trim();
    if (!q) return;
    const existe = (this.catalogos['OFICINAS'] || []).some(o => o.codigo.toUpperCase() === q);
    if (!existe) return;   // una oficina inventada en la URL no debe bloquear el campo
    this.form.get('oficina')?.setValue(q, { emitEvent: false });
    this.oficinaBloqueada = true;
  }

  // ══════════════════════════════════════════════════════════════════
  //  ENVÍO
  // ══════════════════════════════════════════════════════════════════
  enviar(): void {
    for (let i = 0; i < this.pasos.length; i++) {
      const fallas = this.revisar(i);
      if (fallas.length) {
        // El orden importa: `irA` limpia `problemas`, así que el mensaje se pone DESPUÉS.
        // Al revés, la persona aterrizaba en otro paso sin ninguna explicación de por qué.
        this.irA(i);
        this.problemas = fallas;
        this.cdr.markForCheck();
        return;
      }
    }

    this.enviando = true;
    this.cdr.markForCheck();

    // RF-049: `formulario_completo = 1` marca el envío final, y con él el backend exige la
    // evaluación ocupacional. El guardado por pasos sigue yendo sin esa marca, así que la
    // persistencia progresiva no se ve afectada.
    const p = this.payloadUpsert();
    p.formulario_paso = this.pasos.length;
    // En el portal la persona GUARDA cambios sobre una ficha que ya existe; marcarla como
    // recién finalizada sería mentir sobre el estado del preregistro.
    if (!this.portal) p.formulario_completo = 1;

    this.candidateS.crearActualizarCandidato(p).subscribe({
      next: () => {
        // Las imágenes van DESPUÉS del upsert: la biometría exige que el candidato ya exista.
        // Casi todas se subieron ya al capturarlas (RF-021); acá solo quedan los reintentos.
        this.subirImagenes();
        this.subirSoportesHijos();   // RF-048
        // Normalmente ya está creada desde el hito de Tallas; esto solo cubre a quien saltó
        // ese paso (ficha recuperada) o a quien la primera llamada le falló por red.
        this.asegurarCuentaAcceso(false);
        this.enviando = false;
        this.enviado = true;
        try { localStorage.removeItem(this.CLAVE); } catch { /* nada */ }
        this.cdr.markForCheck();
        if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
      },
      error: err => {
        this.enviando = false;
        this.problemas = [
          err?.error?.error || err?.error?.message ||
          'No pudimos enviar el formulario. Revise su conexión e intente de nuevo.',
          'Sus respuestas siguen guardadas en este dispositivo.',
        ];
        this.cdr.markForCheck();
      },
    });
  }

  /**
   * Crea la cuenta con la que el candidato entra a tesoro.tuapo.co.
   *
   * <p>Es el paso que le faltaba a este formulario: guardaba la ficha pero nunca creaba el
   * acceso, así que quien terminaba no tenía dónde entrar a ver su proceso. El formulario de
   * contratación sí lo hacía, y por eso las cuentas de candidato existentes vienen de allá.
   *
   * <p>Se dispara al LLEGAR al paso "Tallas de dotación" (`hito: 'cuenta'`), no al enviar:
   * para entonces ya están el documento, el correo y el nombre, que es todo lo que el alta
   * necesita, y la persona se lleva su acceso aunque no termine el resto del formulario. El
   * correo con los datos de entrada lo manda el backend al registrar (`AuthService.register`).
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
      },
      // Solo el 400 significa "ya existe" —es el único caso que el backend rechaza por regla
      // de negocio—. Antes CUALQUIER fallo pintaba "usted ya tenía una cuenta": con la red
      // caída o un 500, la persona se iba convencida de tener un acceso que nunca se creó, y
      // acababa reclamándolo en la oficina. Un 0 (sin respuesta) o un 5xx son otra cosa y hay
      // que decirla.
      error: err => {
        this.cuentaEnCurso = false;
        this.cuenta = {
          usuario: correo, clave: doc,
          estado: err?.status === 400 ? 'existia' : 'fallo',
        };
        this.cdr.markForCheck();
        if (avisar) this.avisarCuenta();
      },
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

    const usuario = this.escaparHtml(this.cuenta.usuario);
    const clave = this.escaparHtml(this.cuenta.clave);
    const nueva = this.cuenta.estado === 'nueva';

    const datos =
      '<div style="text-align:left;background:#F3F7F4;border:1px solid #D6E3DA;border-radius:10px;' +
      'padding:12px 14px;margin:12px 0;font-size:14px;line-height:1.7">' +
      `<div><span style="color:#5C6B63">Usuario:</span> <b>${usuario}</b></div>` +
      (nueva ? `<div><span style="color:#5C6B63">Contraseña:</span> <b>${clave}</b></div>` : '') +
      '</div>';

    Swal.fire({
      icon: 'success',
      title: nueva ? '¡Su cuenta quedó creada!' : 'Usted ya tenía una cuenta',
      html:
        '<p style="font-size:14px;color:#5C6B63;margin:0">' +
        (nueva
          ? 'Con estos datos entra a <b>tesoro.tuapo.co</b> a ver cómo va su proceso.'
          : 'Su acceso a <b>tesoro.tuapo.co</b> es el de siempre.') +
        '</p>' +
        datos +
        '<p style="font-size:13.5px;color:#5C6B63;margin:0">' +
        (nueva
          ? 'También le mandamos estos datos a su correo. La primera vez que entre le vamos a ' +
            'pedir que cree una contraseña suya, porque la que le dimos la puede saber ' +
            'cualquiera que conozca su cédula.'
          : 'Entre con la contraseña que ya venía usando.') +
        '</p>' +
        '<p style="font-size:13.5px;color:#5C6B63;margin:10px 0 0">' +
        '<b>Siga llenando el formulario:</b> falta poco y sus respuestas se guardan solas.</p>',
      confirmButtonText: 'Entendido, seguir',
    });
  }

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
      }, ['residencia_anterior_departamento', 'residencia_anterior_municipio']),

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
        titulo_obtenido: estudiando ? may('queEstudiaActualmente') : may('tituloObtenido'),
        anio_finalizacion: estudiando ? v('anoFinalizacionPrevisto') : v('anoFinalizacion'),
        estudios_extra: otros ? may('nivelEducacionSuperior') : '',
      })];
    }

    if (v('nombreEmpresa1')) {
      // RF-043/044: los datos de la empresa y los de la referenciación viajan separados.
      const [jn] = partir(may('nombreJefe1'));
      const [ja] = partir(may('apellidoJefe1'));
      p.experiencias = [soloLlenas({
        empresa: may('nombreEmpresa1'),
        cargo: may('cargoEmpresa1'),
        direccion: may('direccionEmpresa1'),
        departamento: may('departamentoEmpresa1'),
        municipio: may('municipioEmpresa1'),
        barrio: may('barrioEmpresa1'),
        telefonos: v('telefonosEmpresa1'),
        nombre_jefe: [may('nombreJefe1'), may('apellidoJefe1')].filter(Boolean).join(' '),
        jefe_primer_nombre: jn,
        jefe_primer_apellido: ja,
        cargo_jefe: may('cargoJefe1'),
        telefono_jefe: v('telefonoJefe1'),
        fecha_retiro: v('fechaRetiro1'),
        motivo_retiro: may('motivoRetiro1'),
      })];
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
        direccion: may(`direccionReferenciaPersonal${i}`),
        departamento: may(`departamentoReferenciaPersonal${i}`),
        municipio: may(`municipioReferenciaPersonal${i}`),
      }))
      .filter(Boolean);

    p.referencias_familiares = [1, 2]
      .map(i => conNombre(`nombresReferenciaFamiliar${i}`, `apellidosReferenciaFamiliar${i}`, {
        telefono: v(`telefonoReferenciaFamiliar${i}`),
        parentesco: may(`parentescoReferenciaFamiliar${i}`),
        ocupacion: may(`ocupacionReferenciaFamiliar${i}`),
        direccion: may(`direccionReferenciaFamiliar${i}`),
        departamento: may(`departamentoReferenciaFamiliar${i}`),
        municipio: may(`municipioReferenciaFamiliar${i}`),
      }))
      .filter(Boolean);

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
        this.documentS.guardarDocumentoPorTipo(c.titulo, doc, c.tipoDoc, archivo)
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
