import { Inject, Injectable, PLATFORM_ID } from '@angular/core';
import { Observable } from 'rxjs/internal/Observable';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../../../environments/environment';
import { numeroDocumental, tipoDeclarado } from '../../utils/identidad-documental';

@Injectable({
  providedIn: 'root'
})
export class DocumentManagementS {
  private apiUrl = environment.apiUrl;

  constructor(private http: HttpClient, @Inject(PLATFORM_ID) private platformId: Object) { }

  private handleError(error: any): Observable<never> {
    throw error;
  }

  // Método para subida.
  // ADR-010: el titular es (tipo, número). `owner_id` va SIN la x vieja de los extranjeros y el tipo
  // de la PERSONA (CC/PPT/CE…) en `tipo_documento`; sin él, ms-documents lo toma de la ficha.
  guardarDocumento(
    title: any,
    owner_id: string,
    type: number,
    file: File,
    contract_number?: string,
    tipo_documento?: string | null
  ): Observable<any> {
    const formData = new FormData();
    formData.append('title', title);
    formData.append('owner_id', numeroDocumental(owner_id));
    const tipo = tipoDeclarado(owner_id, tipo_documento);
    if (tipo) formData.append('tipo_documento', tipo);
    formData.append('type', type.toString());
    formData.append('file', file);
    if (contract_number) {
      formData.append('contract_number', contract_number);
    }
    return this.http.post(`${this.apiUrl}/gestion_documental/documentosPruebas/`, formData);
  }

  /**
   * RF-048: subida asociando por NOMBRE de tipo (typeName) en vez de id numérico. La usa el
   * soporte del hijo/dependiente (owner_id = documento del hijo, typeName = SOPORTE_HIJO). El
   * backend resuelve/crea el tipo por nombre. Misma ruta pública anónima que la hoja de vida.
   */
  guardarDocumentoPorTipo(
    title: string,
    owner_id: string,
    typeName: string,
    file: File,
    tipo_documento?: string | null
  ): Observable<any> {
    const formData = new FormData();
    formData.append('title', title);
    formData.append('owner_id', numeroDocumental(owner_id));
    const tipo = tipoDeclarado(owner_id, tipo_documento);
    if (tipo) formData.append('tipo_documento', tipo);
    formData.append('typeName', typeName);
    formData.append('file', file);
    return this.http.post(`${this.apiUrl}/gestion_documental/documentosPruebas/`, formData);
  }

  // Método para obtener documentos de un usuario
  getDocuments(cedula: string, type?: number, contract_number?: string, tipo_documento?: string | null): Observable<any> {
    let params = new URLSearchParams();
    params.set('cedula', numeroDocumental(cedula));
    const tipo = tipoDeclarado(cedula, tipo_documento);
    if (tipo) params.set('tipo_documento', tipo);
    if (type !== undefined && type !== null) {
      params.set('type', type.toString());
    }
    if (contract_number) {
      params.set('contract_number', contract_number);
    }
    const query = params.toString();
    return this.http.get(`${this.apiUrl}/gestion_documental/documentos/?${query}`);
  }
}
