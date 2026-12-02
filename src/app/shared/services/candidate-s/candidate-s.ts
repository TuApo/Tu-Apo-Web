import { Inject, Injectable, PLATFORM_ID } from '@angular/core';
import { environment } from '../../../../environments/environment';
import { Observable } from 'rxjs/internal/Observable';
import { HttpClient } from '@angular/common/http';
import { map, catchError } from 'rxjs';

export interface UploadFotoResponse {
  ok: boolean;
  id: number;
}

@Injectable({
  providedIn: 'root'
})
export class CandidateS {
  private apiUrl = environment.apiUrl;

  constructor(private http: HttpClient, @Inject(PLATFORM_ID) private platformId: Object) { }

  private handleError(error: any): Observable<never> {
    throw error;
  }

  // Buscar en contratacion por cedula para sacar los numeros
  public buscarEncontratacion(cedula: any): Observable<any> {
    return this.http.get(`${this.apiUrl}/contratacion/traerNombreCompletoCandidatoSin/${cedula}`, {}).pipe(
      map((response: any) => response),
      catchError(this.handleError)
    );
  }

  /**
   * Precarga (Modelo A) del candidato para el formulario público. Requiere el
   * segundo factor `fechaExpedicion` (YYYY-MM-DD) como prueba de titularidad.
   * El backend devuelve una proyección MINIMIZADA (sin PII de terceros) o 404 si
   * no hay match. No transforma el error: el llamador trata 404 como "sin datos".
   */
  getPrefillByDocumento(tipoDoc: string, numeroDocumento: string, fechaExpedicion: string): Observable<any> {
    const params: any = {
      tipo_doc: tipoDoc,
      numero_documento: numeroDocumento,
      fecha_expedicion: fechaExpedicion,
    };
    return this.http.get(`${this.apiUrl}/gestion_contratacion/candidatos/prefill-by-document/`, { params });
  }

  // validar-correo-cedula/
  public validarCorreoCedula(correo: string, cedula: string): Observable<any> {
    const params = { cedula, correo };  // Asegurarse de que están en el orden correcto

    // En el backend Java este endpoint vive bajo /gestion_contratacion.
    return this.http.get(`${this.apiUrl}/gestion_contratacion/validar-correo-cedula/`, { params }).pipe(
      map((response: any) => response),
      catchError(this.handleError)
    );
  }

  // --- Guardar Información Personal ---
  public guardarInfoPersonal(data: any): Observable<any> {
    return this.http.post(`${this.apiUrl}/entrevista/info-personal/`, data, {}).pipe(
      map((response: any) => response),
      catchError(this.handleError)
    );
  }

  formulario_vacantes(datos: any): Observable<any> {
    // En el backend Java vive bajo /gestion_contratacion.
    const url = `${this.apiUrl}/gestion_contratacion/subirParte2`;
    // El endpoint Java lee `cedula`; varios llamadores mandan numeroCedula.
    const body: any = { ...datos };
    if (body.cedula == null) body.cedula = body.numeroCedula ?? body.numero_documento ?? null;
    return this.http.post(url, body);
  }

  // Crear o actualizar candidato
  private toUpperDeep(value: any): any {
    if (value === null || value === undefined) return value;

    // Files / Blobs
    if (typeof File !== 'undefined' && value instanceof File) return value;
    if (typeof Blob !== 'undefined' && value instanceof Blob) return value;

    // Date
    if (value instanceof Date) return value;

    // Array
    if (Array.isArray(value)) {
      return value.map(v => this.toUpperDeep(v));
    }

    // Object
    if (typeof value === 'object') {
      const out: any = {};
      for (const [k, v] of Object.entries(value)) {
        out[k] = this.toUpperDeep(v);
      }
      return out;
    }

    // String
    if (typeof value === 'string') {
      const s = value.trim();

      // no tocar emails / urls
      const looksLikeEmail = s.includes('@');
      const looksLikeUrl = /^https?:\/\//i.test(s);

      if (looksLikeEmail || looksLikeUrl) return value;

      return s.toUpperCase();
    }

    // number/boolean/etc
    return value;
  }

  /**
   * Crear o actualizar candidato desde el pre-registro público.
   *
   * Apunta a `by-document-upsert`, NO al viejo `POST /gestion_contratacion/candidatos`.
   * Ese era un CRUD crudo (`candidatos.save(@RequestBody Candidato)`) y por eso no está
   * —ni puede estar— en la lista anónima del gateway: recibe la entidad entera, así que
   * cualquiera podría mandar un `id` y sobrescribir la ficha de otra persona, o escribir
   * `origen_dato` y los campos de migración. Además Jackson solo deserializaba lo que
   * calza en la entidad `Candidato`, de modo que el barrio, el celular, los hijos, la
   * experiencia y la oficina que el candidato tecleaba se descartaban en silencio.
   *
   * `by-document-upsert` es el endpoint hecho para esto: público, transaccional,
   * idempotente por documento y con todas las secciones del formulario. Espera el payload
   * ANIDADO (contacto / residencia / info_cc / vivienda / formaciones / entrevistas /
   * experiencia_resumen), que arma `aPayloadUpsert` en el pre-registro.
   *
   * `tokenAcceso` (el del código de «¿Ya se registró antes?») va FUERA de `toUpperDeep`: es un
   * UUID y en mayúsculas dejaría de ser el mismo. ms-hr lo exige para cambiar un correo ya
   * confirmado (409 `CORREO_CONFIRMADO` sin él) y lo quita del cuerpo antes del controlador.
   */
  crearActualizarCandidato(data: any, tokenAcceso?: string | null): Observable<any> {
    const payload = this.toUpperDeep(data);
    if (tokenAcceso) payload.token_acceso = tokenAcceso;
    return this.http.post<any>(
      `${this.apiUrl}/gestion_contratacion/candidatos/by-document-upsert/`,
      payload
    );
  }

  subirFirmaBase64(pk: number | string, firmaBase64: string): Observable<UploadFotoResponse> {
    // En el backend Java vive bajo /gestion_contratacion.
    const url = `${this.apiUrl}/gestion_contratacion/candidatos/${pk}/firma-solicitante/`;
    const body = { firma_base64: firmaBase64 };
    // Sin headers explícitos: HttpClient envía JSON por defecto
    return this.http.post<UploadFotoResponse>(url, body);
  }
}
