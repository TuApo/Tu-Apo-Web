import { HttpErrorResponse } from '@angular/common/http';

/**
 * Traduce un fallo a algo que se pueda leer y accionar.
 *
 * Decir siempre "error de conexión" desorienta a quien tiene internet perfectamente
 * y está viendo otra cosa. El backend manda `{ok:false, detail:"..."}` en los 400 y
 * ese texto suele ser exactamente lo que hay que arreglar.
 */
export function explicarError(err: unknown): string {
  if (err instanceof HttpErrorResponse) {
    const detalle = err.error?.detail;
    if (detalle) return detalle;
    if (err.status === 0) return 'No se pudo contactar el servidor. Revisa tu conexión.';
    if (err.status === 401) return 'Tu sesión venció. Vuelve a iniciar sesión.';
    if (err.status === 403) return 'No tienes permiso para esta acción.';
    // 502 es el fallo de ms-hr, que se distingue a propósito de un 500 propio.
    if (err.status === 502) return 'El módulo de contratación no respondió. Inténtalo en un momento.';
    return `El servidor respondió ${err.status}.`;
  }
  return err instanceof Error ? err.message : 'Ocurrió un error inesperado.';
}

export function claseEstadoCampana(estado: string): string {
  switch (estado) {
    case 'EN_CURSO':   return 'e-progreso';
    case 'FINALIZADA': return 'e-ok';
    case 'PAUSADA':    return 'e-alerta';
    case 'CANCELADA':  return 'e-malo';
    default:           return 'e-espera';   // BORRADOR, PROGRAMADA
  }
}

export function claseEstadoEnvio(estado: string): string {
  switch (estado) {
    case 'RESPONDIO': case 'ENVIADO':               return 'e-ok';
    case 'RECLAMADO':                               return 'e-progreso';
    case 'PENDIENTE':                               return 'e-espera';
    case 'SIN_WHATSAPP': case 'NUMERO_INVALIDO':    return 'e-alerta';
    case 'FALLIDO': case 'VENCIDO':                 return 'e-malo';
    default:                                        return 'e-espera';
  }
}

/**
 * Estados de envío dichos en palabras.
 *
 * `ENVIADO` se explica sin prometer entrega: la granja son teléfonos con la app
 * oficial manejados por ADB y no hay checks. Poner "Entregado" aquí sería mentir.
 */
export const ETIQUETA_ENVIO: Record<string, string> = {
  PENDIENTE:       'En cola',
  RECLAMADO:       'Enviándose',
  ENVIADO:         'Enviado',
  RESPONDIO:       'Contestó',
  FALLIDO:         'Falló',
  SIN_WHATSAPP:    'Sin WhatsApp',
  NUMERO_INVALIDO: 'Número inválido',
  VENCIDO:         'Venció sin salir',
  CANCELADO:       'Cancelado',
  OMITIDO_OPTOUT:  'Pidió la baja'
};

/** Motivos que reporta la granja, en español. */
export const ETIQUETA_MOTIVO: Record<string, string> = {
  SIN_WHATSAPP:      'el número no tiene WhatsApp',
  NUMERO_INVALIDO:   'número mal formado',
  BUS_ADB:           'congestión de la granja (se reintenta)',
  LINEA_CAIDA:       'la línea se cayó (se reintenta)',
  TECNICO:           'fallo técnico (se reintenta)',
  VENCIDO_EN_COLA:   'venció esperando turno',
  VENCIDO_EN_GRANJA: 'venció en la granja',
  CAMPANA_CANCELADA: 'se canceló la campaña',
  BAJA_SOLICITADA:   'la persona pidió la baja'
};

export const ETIQUETA_LINEA_NO_APTA: Record<string, string> = {
  paquete_no_oficial:  'WhatsApp modificado (no se le entrega trabajo)',
  heartbeat_vencido:   'sin señal de la granja',
  linea_baneado:       'número bloqueado por WhatsApp',
  linea_desconectado:  'teléfono desconectado',
  linea_qr_pendiente:  'sesión sin vincular',
  linea_limitado:      'limitada por WhatsApp'
};
