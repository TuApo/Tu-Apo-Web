import { Inject, Injectable, PLATFORM_ID } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { HttpClient, HttpParams } from '@angular/common/http';
import { environment } from '../../../../environments/environment';
import { Observable, throwError } from 'rxjs';
import { catchError } from 'rxjs/operators';

/** Tipos de carga biométrica soportados por el backend */
type TipoBio = 'firma' | 'huella' | 'foto';

/** Estructura de un documento devuelto por gestión documental */
export interface DocumentInfo {
  id: number;
  title: string;
  owner_id: string;
  contract_number: string | null;
  type: number;
  type_name?: string;
  tags?: number[] | string[];
  file?: string;      // URL interna
  file_url?: string;  // URL pública
  content?: string;
  uploaded_at?: string;
}

/** Respuesta típica de biometría (puede venir objeto o array) */
export interface BiometriaResponse {
  firma?: DocumentInfo | DocumentInfo[] | null;
  huella?: DocumentInfo | DocumentInfo[] | null;
  foto?: DocumentInfo | DocumentInfo[] | null;
  created_at?: string;
  updated_at?: string;
}

/** Filtros para listar biometría */
export interface ListOptions {
  page?: number;
  page_size?: number;
  ordering?: string;     // ej: "-uploaded_at"
  search?: string;       // ej: cédula
}

/**
 * Cuerpo de solicitar-otp / verificar-otp (ms-auth-admin).
 *
 * <p>23-nov-2026: ms-auth-admin lee el JSON en snake_case (`tuapo.json.snake-case`), así que el
 * `numeroDocumento` que se mandaba llegaba NULO: se buscaba solo por el correo. Con un correo que
 * estaba en dos fichas salía «Ese correo lo usan varias personas» aunque se escribiera el documento,
 * y con solo el documento respondía 400. Va `numero_documento`; `numeroDocumento` se deja por si
 * algún día el servicio vuelve a camelCase (Jackson ignora la clave que no conoce).
 */
export function cuerpoAcceso(numeroDocumento: string, correo: string): Record<string, string> {
  const doc = (numeroDocumento ?? '').trim();
  return { numero_documento: doc, numeroDocumento: doc, correo: (correo ?? '').trim() };
}

/** Servicio de candidato/biometría */
@Injectable({ providedIn: 'root' })
export class CandidatoNewS {
  private apiUrl = environment.apiUrl + '/gestion_contratacion';
  private readonly isBrowser: boolean;

  constructor(
    private http: HttpClient,
    @Inject(PLATFORM_ID) platformId: Object
  ) {
    this.isBrowser = isPlatformBrowser(platformId);
  }

  // =========================================================
  // Helpers
  // =========================================================
  /** compone la URL base + path sin dobles barras */
  private url(path: string): string {
    const base = String(this.apiUrl || '').replace(/\/+$/, '');
    const p = String(path || '').replace(/^\/+/, '');
    return `${base}/${p}`;
  }

  /** operador de manejo de errores para usar en .pipe(this.handle$()) */
  private handle$<T>() {
    return (source: Observable<T>) =>
      source.pipe(
        catchError((err: any) => {
          // Centraliza logging/transformación de errores
          return throwError(() => err);
        })
      );
  }

  // =========================================================
  // BIOMETRÍA (multipart)
  // =========================================================
  /** Upload genérico por tipo (FIRMA | HUELLA | FOTO) */
  uploadBiometria(
    tipo: TipoBio,
    numero_documento: string | number,
    file: File
  ): Observable<DocumentInfo> {
    const fd = new FormData();
    fd.append('numero_documento', String(numero_documento));
    fd.append('file', file);

    // POST /biometria/upload/{tipo}
    return this.http
      .post<DocumentInfo>(this.url(`biometria/upload/${tipo}/`), fd)
      .pipe(this.handle$());
  }

  /** Upload firma con datos de consentimiento biométrico (Ley 1581/2012) */
  uploadFirma(
    numero_documento: string | number,
    file: File,
    consentimiento?: { hash: string; version: string; timestamp: string; userAgent: string }
  ): Observable<DocumentInfo> {
    const fd = new FormData();
    fd.append('numero_documento', String(numero_documento));
    fd.append('file', file);
    if (consentimiento) {
      fd.append('consentimiento_hash', consentimiento.hash);
      fd.append('consentimiento_version', consentimiento.version);
      fd.append('consentimiento_timestamp', consentimiento.timestamp);
      fd.append('consentimiento_user_agent', consentimiento.userAgent);
    }
    return this.http
      .post<DocumentInfo>(this.url('biometria/upload/firma/'), fd)
      .pipe(this.handle$());
  }
  uploadHuella(numero_documento: string | number, file: File) {
    return this.uploadBiometria('huella', numero_documento, file);
  }
  uploadFoto(numero_documento: string | number, file: File) {
    return this.uploadBiometria('foto', numero_documento, file);
  }

  /** Obtiene la biometría de un candidato por cédula */
  getBiometriaPorCedula(numero_documento: string | number) {
    const safe = encodeURIComponent(String(numero_documento));
    // GET /biometria/<cedula>/
    return this.http
      .get<BiometriaResponse>(this.url(`biometria/${safe}/`))
      .pipe(this.handle$());
  }

  /** Lista biometría (opcionalmente con search=cedula, paginación, etc.) */
  listBiometria(opts?: ListOptions) {
    let params = new HttpParams();
    if (opts?.search) params = params.set('search', String(opts.search));
    if (opts?.page) params = params.set('page', String(opts.page));
    if (opts?.page_size) params = params.set('page_size', String(opts.page_size));
    if (opts?.ordering) params = params.set('ordering', String(opts.ordering));

    // Dependiendo de tu API, puede devolver array o paginado {results, count,...}
    return this.http
      .get<DocumentInfo[] | { results: DocumentInfo[]; count: number }>(
        this.url('biometria'),
        { params }
      )
      .pipe(this.handle$());
  }

  // =========================================================
  // CANDIDATO
  // =========================================================
  /**
   * GET /candidatos/prefill-by-document — la vía ANÓNIMA para los formularios públicos.
   *
   * Exige documento + fecha de expedición: la fecha es el segundo factor de titularidad,
   * y sin ella el backend responde 404 sin distinguir "no existe" de "no coincide" (no
   * deja enumerar cédulas registradas).
   *
   * `incluirBiometria` trae firma/foto/huella como data: URI dentro de la misma respuesta.
   * Pedirla solo cuando se vaya a pintar la imagen — una huella ronda los 300 KB.
   */
  getPrefillPorDocumento(
    tipoDoc: string,
    numeroDocumento: string,
    fechaExpedicion: string,
    incluirBiometria = false
  ) {
    let params = new HttpParams()
      .set('tipo_doc', (tipoDoc ?? '').trim())
      .set('numero_documento', (numeroDocumento ?? '').trim())
      .set('fecha_expedicion', (fechaExpedicion ?? '').trim());
    if (incluirBiometria) params = params.set('incluir_biometria', '1');

    return this.http
      .get<any>(this.url('candidatos/prefill-by-document/'), { params })
      .pipe(this.handle$());
  }

  // =========================================================
  // ACCESO POR CÓDIGO AL CORREO
  // =========================================================
  /**
   * Pide un código de acceso al correo registrado del candidato.
   *
   * `registrado` dice si el par (documento, correo) corresponde a alguien ya registrado, y es
   * lo que permite resolver el paso con un solo botón. `enviado` es distinto: se puede estar
   * registrado sin que salga código nuevo (ya se mandaron tres, o falló el envío); en ese caso
   * el anterior sigue sirviendo.
   */
  solicitarCodigoAcceso(numeroDocumento: string, correo: string) {
    return this.http.post<{
      enviado: boolean; registrado: boolean; mensaje: string;
      /** Solo si `registrado`: buzón (enmascarado) al que salió el código. */
      correo?: string;
      /**
       * Por qué no salió código: 'no_existe' | 'ambiguo' | 'sin_correo' | 'limite' | 'envio'.
       * Se ramifica sobre ESTO y no sobre `mensaje`: la frase la puede reescribir cualquiera.
       */
      motivo?: string;
      /** Cuando se encontró a la persona: "Su inscripción fue hace 2 años. Le invitamos…". */
      invitacion?: string;
      /** Antigüedad gruesa ("3 meses", "2 años"); no viene si la fecha no es fiable. */
      inscrito_hace?: string;
      formulario_completo?: boolean;
    }>(
      `${environment.apiUrl}/api/v1/auth/candidato/solicitar-otp`,
      cuerpoAcceso(numeroDocumento, correo),
    );
  }

  /** Canjea el código por un token de acceso. 401 si no sirve, sin decir por qué. */
  verificarCodigoAcceso(numeroDocumento: string, correo: string, codigo: string) {
    return this.http.post<{ ok: boolean; token_acceso: string; candidato_id: number; minutos_validez: number }>(
      `${environment.apiUrl}/api/v1/auth/candidato/verificar-otp`,
      { ...cuerpoAcceso(numeroDocumento, correo), codigo: (codigo ?? '').trim() },
    );
  }

  /**
   * Precarga con el token de acceso. Devuelve la MISMA forma que `getPrefillPorDocumento`
   * —el backend comparte la proyección— así que se aplica con el mismo mapeo.
   */
  getPrefillPorToken(token: string, incluirBiometria = false) {
    let params = new HttpParams().set('token', (token ?? '').trim());
    if (incluirBiometria) params = params.set('incluir_biometria', '1');
    return this.http
      .get<any>(this.url('candidatos/prefill-by-token/'), { params })
      .pipe(this.handle$());
  }

  /**
   * GET /candidatos/prefill-by-token/archivos — foto de perfil, caras del documento y hoja de vida
   * que la ficha YA tiene, aunque las haya subido la oficina (Escáner de documento, 18-nov-2026).
   *
   * Con `token` (código al correo) o `clave` (la sesión del formulario que creó la ficha) trae
   * las imágenes (`con_imagenes: true`); solo con el documento dice si están, sin imagen.
   * `grupo` baja solo las del paso: 'foto' | 'identidad'.
   */
  getArchivosFicha(q: {
    tipoDoc: string; numeroDocumento: string; grupo: 'foto' | 'identidad';
    token?: string | null; clave?: string | null;
  }) {
    let params = new HttpParams()
      .set('tipo_doc', (q.tipoDoc ?? '').trim())
      .set('numero_documento', (q.numeroDocumento ?? '').trim())
      .set('grupo', q.grupo);
    if (q.token) params = params.set('token', q.token.trim());
    if (q.clave) params = params.set('clave', q.clave.trim());
    return this.http
      .get<ArchivosFicha>(this.url('candidatos/prefill-by-token/archivos/'), { params })
      .pipe(this.handle$());
  }
}

/** Respuesta de `getArchivosFicha`. `file_url` y `document_id` solo con `con_imagenes`. */
export interface ArchivoFicha { cargado: boolean; document_id: number | null; file_url: string | null; }
export interface ArchivosFicha {
  con_imagenes: boolean;
  tipo_doc?: string;
  numero_documento?: string;
  foto: ArchivoFicha;
  cedula_frente: ArchivoFicha;
  cedula_reverso: ArchivoFicha;
  hoja_vida: { cargado: boolean; nombre: string | null };
}
