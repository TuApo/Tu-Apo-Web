/**
 * Contrato del carrusel del home (ms-marketing, GET /api/v1/marketing/carrusel).
 *
 * Copia de la parte de lectura del mismo archivo de TesoroApp: las dos apps pintan los
 * mismos banners y el backend decide cuáles le tocan a cada una por la "superficie"
 * (TESORO o TUAPO_WEB). Si cambia el contrato, cambia en los dos lados.
 */

export type Orientacion = 'HORIZONTAL' | 'VERTICAL';
export type TipoMedio = 'IMAGEN' | 'VIDEO';
export type Diseno = 'TEXTO_IZQUIERDA' | 'TEXTO_CENTRO' | 'FRANJA_INFERIOR' | 'TARJETA_LATERAL' | 'SOLO_MEDIA';
export type DestinoTipo = 'NINGUNO' | 'DETALLE' | 'RUTA_INTERNA' | 'FORMULARIO' | 'URL_EXTERNA';
export type TipoInteraccion = 'VISTA' | 'CLIC' | 'DESCARTE';

export interface MedioBanner {
  id: string;
  /** Relativa a apiUrl y firmada: va tal cual a un <img> o <video>. */
  url: string;
  tipo: TipoMedio;
  mime: string;
  ancho: number;
  alto: number;
  duracion_ms?: number | null;
  tamano_bytes?: number | null;
}

export interface DestinoBanner {
  tipo: DestinoTipo;
  valor?: string | null;
  nueva_pestana?: boolean;
}

export interface BannerItem {
  id: string;
  titulo?: string | null;
  subtitulo?: string | null;
  descripcion?: string | null;
  etiqueta?: string | null;
  cta_texto?: string | null;
  texto_alternativo?: string | null;
  diseno: Diseno;
  color_fondo: string;
  color_texto: string;
  color_acento: string;
  oscurecer: number;
  icono?: string | null;
  tipo_comunicado?: string | null;
  destino: DestinoBanner;
  duracion_segundos: number;
  descartable: boolean;
  horizontal: MedioBanner | null;
  vertical: MedioBanner | null;
  evento?: string | null;
  evento_nombre?: string | null;
}
