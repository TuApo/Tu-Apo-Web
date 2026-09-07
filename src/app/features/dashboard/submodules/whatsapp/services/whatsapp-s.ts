import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../../../../environments/environment';

/* ── Modelos ──────────────────────────────────────────────────────────────── */

/**
 * Estados de un envío.
 *
 * No existe ENTREGADO ni LEÍDO, y no es que falten: la granja son teléfonos
 * Android con la app oficial manejados por ADB, y los checks de WhatsApp viven en
 * su base cifrada. ENVIADO es el estado terminal de éxito y RESPONDIO es el único
 * acuse real que se puede tener.
 */
export type EstadoEnvio =
  | 'PENDIENTE' | 'RECLAMADO' | 'ENVIADO' | 'RESPONDIO'
  | 'FALLIDO' | 'SIN_WHATSAPP' | 'NUMERO_INVALIDO'
  | 'VENCIDO' | 'CANCELADO' | 'OMITIDO_OPTOUT';

export type EstadoCampana =
  | 'BORRADOR' | 'PROGRAMADA' | 'EN_CURSO' | 'PAUSADA' | 'FINALIZADA' | 'CANCELADA';

export interface Campana {
  id: string;
  nombre: string;
  estado: EstadoCampana;
  empresa: string;
  cuerpo: string;
  texto_baja: string;
  vence_horas: number;
  max_intentos: number;
  afinidad_linea: boolean;
  grupo_id: string | null;
  duplicada_de: string | null;
  planificada_en: string | null;
  iniciada_en: string | null;
  finalizada_en: string | null;
  created_at: string;
}

export interface CrearCampana {
  nombre: string;
  cuerpo: string;
  empresa: string;
  texto_baja?: string;
  vence_horas?: number;
  afinidad_linea?: boolean;
}

export interface ResumenCampana {
  id: string;
  nombre: string;
  estado: string;
  empresa: string;
  total: number;
  por_estado: Record<string, number>;
}

export interface FiltroAudiencia {
  dimensiones?: Record<string, string[]>;
  solo_contrato_activo?: boolean;
  solo_con_ingreso?: boolean;
  ingreso_desde?: string | null;
  ingreso_hasta?: string | null;
  incluir_sin_telefono?: boolean;
}

export interface DimensionDisponible { clave: string; etiqueta: string; }
export interface ValorDimension { valor: string; personas: number; con_telefono: number; }

export interface PersonaAudiencia {
  documento: string;
  nombre_completo: string;
  telefono: string;
  finca: string | null;
  empresa_usuaria: string | null;
  cargo: string | null;
  fecha_ingreso: string | null;
}

/** Los cuatro números de la vista previa son distintos y conviene no confundirlos. */
export interface PreviaGrupo {
  total: number;
  con_telefono: number;
  sin_telefono: number;
  ya_dados_de_baja: number;
  destinatarios_efectivos: number;
  muestra: PersonaAudiencia[];
}

export interface Grupo {
  id: string;
  nombre: string;
  descripcion: string | null;
  filtro: FiltroAudiencia;
  ultimo_total: number | null;
  ultimo_con_telefono: number | null;
  ultima_resolucion_en: string | null;
  creado_por: string | null;
  created_at: string;
}

export interface PlanificarResultado {
  planificados: number;
  omitidos_por_baja: number;
  omitidos_por_telefono_invalido: number;
  omitidos_por_variable_faltante: number;
  duplicados: number;
  avisos: string[];
}

export interface RespuestaHistorico {
  texto: string | null;
  truncado: boolean;
  tipo: string;
  requiere_revision: boolean;
  recibido_en: string;
}

export interface LineaHistorico {
  envio_id: string;
  campana_id: string;
  campana: string | null;
  documento: string | null;
  destino: string;
  estado: EstadoEnvio;
  motivo: string | null;
  detalle: string | null;
  intento: number;
  linea_id: string | null;
  texto: string;
  enviado_en: string | null;
  respondio_en: string | null;
  created_at: string;
  respuestas: RespuestaHistorico[];
}

export interface HistoricoPersona {
  documento: string | null;
  destino: string | null;
  total_envios: number;
  dado_de_baja: boolean;
  envios: LineaHistorico[];
}

export interface EstadoCola {
  disponibles: number;
  reclamados_con_lease_vivo: number;
  pendientes_total: number;
  entrega_habilitada: boolean;
  en_ventana_horaria: boolean;
  lineas_aptas: number;
  por_campana: { campana_id: string; nombre: string; disponibles: number }[];
}

export interface LineaFlota {
  linea_id: string;
  numero: string | null;
  estado: string;
  paquete: string | null;
  version_app: string | null;
  apta: boolean;
  no_apta_motivo: string | null;
  enviados_ultima_hora: number;
  visto_en: string;
  detalle: string | null;
}

export interface Flota {
  total: number;
  aptas: number;
  con_paquete_no_oficial: number;
  paquetes_permitidos: string[];
  lineas: LineaFlota[];
}

export interface Baja {
  destino: string;
  motivo: string | null;
  origen: string;
  created_at: string;
}

/* ── Cliente ──────────────────────────────────────────────────────────────── */

/**
 * Cliente HTTP del módulo de WhatsApp.
 *
 * Todo lo de aquí va con JWT de usuario. La granja habla por otras cuatro rutas
 * con su propia credencial (`X-Bot-Token`) y esas no se tocan desde el navegador.
 */
@Injectable({ providedIn: 'root' })
export class WhatsappS {
  private http = inject(HttpClient);
  private base = `${environment.apiUrl}/api/v1/whatsapp`;

  private headers(): HttpHeaders {
    const raw = localStorage.getItem('key');
    const jwt = JSON.parse(raw || '{}').jwt;
    if (!jwt) throw new Error('No se encontró la sesión; vuelve a iniciar sesión');
    return new HttpHeaders().set('Authorization', jwt);
  }

  private get<T>(ruta: string, params?: HttpParams): Promise<T> {
    return firstValueFrom(this.http.get<T>(`${this.base}${ruta}`, { headers: this.headers(), params }));
  }
  private post<T>(ruta: string, cuerpo?: unknown, params?: HttpParams): Promise<T> {
    return firstValueFrom(
      this.http.post<T>(`${this.base}${ruta}`, cuerpo ?? {}, { headers: this.headers(), params }));
  }
  private del<T>(ruta: string): Promise<T> {
    return firstValueFrom(this.http.delete<T>(`${this.base}${ruta}`, { headers: this.headers() }));
  }

  /* ── Campañas ── */

  campanas(): Promise<Campana[]> { return this.get('/campanas'); }
  crearCampana(c: CrearCampana): Promise<Campana> { return this.post('/campanas', c); }
  resumenCampana(id: string): Promise<ResumenCampana> { return this.get(`/campanas/${id}/resumen`); }

  planificarDesdeGrupo(campanaId: string, grupoId: string): Promise<PlanificarResultado> {
    return this.post(`/campanas/${campanaId}/planificar-desde-grupo/${grupoId}`);
  }
  planificarDesdeCampana(campanaId: string, origenId: string): Promise<PlanificarResultado> {
    return this.post(`/campanas/${campanaId}/planificar-desde-campana/${origenId}`);
  }
  /** Deja una copia en BORRADOR: replicar casi nunca es "lo mismo otra vez". */
  duplicar(id: string, nombre?: string): Promise<Campana> {
    const params = nombre ? new HttpParams().set('nombre', nombre) : undefined;
    return this.post(`/campanas/${id}/duplicar`, {}, params);
  }
  arrancar(id: string): Promise<Campana> { return this.post(`/campanas/${id}/arrancar`); }
  pausar(id: string): Promise<Campana>   { return this.post(`/campanas/${id}/pausar`); }
  cancelar(id: string): Promise<Campana> { return this.post(`/campanas/${id}/cancelar`); }

  /* ── Grupos ── */

  dimensiones(): Promise<DimensionDisponible[]> { return this.get('/grupos/dimensiones'); }
  valoresDe(clave: string, filtro: FiltroAudiencia): Promise<ValorDimension[]> {
    return this.post(`/grupos/dimensiones/${clave}/valores`, filtro);
  }
  previsualizar(filtro: FiltroAudiencia): Promise<PreviaGrupo> {
    return this.post('/grupos/previsualizar', filtro);
  }
  grupos(): Promise<Grupo[]> { return this.get('/grupos'); }
  crearGrupo(g: { nombre: string; descripcion?: string; filtro: FiltroAudiencia }): Promise<Grupo> {
    return this.post('/grupos', g);
  }
  borrarGrupo(id: string): Promise<unknown> { return this.del(`/grupos/${id}`); }
  previsualizarGrupo(id: string): Promise<PreviaGrupo> {
    return this.post(`/grupos/${id}/previsualizar`);
  }

  /* ── Histórico ── */

  historicoCampana(id: string, estado?: string): Promise<LineaHistorico[]> {
    let p = new HttpParams();
    if (estado) p = p.set('estado', estado);
    return this.get(`/historico/campanas/${id}`, p);
  }
  historicoPersona(documento?: string, telefono?: string): Promise<HistoricoPersona> {
    let p = new HttpParams();
    if (documento) p = p.set('documento', documento);
    if (telefono) p = p.set('telefono', telefono);
    return this.get('/historico/persona', p);
  }
  pendientesRevision(): Promise<RespuestaHistorico[]> {
    return this.get('/historico/pendientes-revision');
  }

  /* ── Operación ── */

  estadoCola(): Promise<EstadoCola> { return this.get('/campanas/cola'); }
  flota(): Promise<Flota> { return this.get('/lineas'); }
  bajas(): Promise<Baja[]> { return this.get('/bajas'); }
  crearBaja(telefono: string, motivo: string): Promise<unknown> {
    return this.post('/bajas', { telefono, motivo });
  }
}
