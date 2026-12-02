/**
 * Prueba de propiedad para anexar un correo de acceso desde el formulario PÚBLICO.
 *
 * Desde 2026-11-07 `POST /gestion_admin/auth/agregar-credenciales/` (ms-auth-admin) no escribe
 * nada sin `codigo`: un número de 6 dígitos que llega al correo PRINCIPAL de la cuenta (nunca al
 * que se quiere anexar). Antes bastaba la cédula para colgarle un login a una cuenta ajena.
 *
 *   1. agregar-credenciales sin código → `rechazadas[0].causa = "CODIGO_REQUERIDO"`.
 *   2. POST .../agregar-credenciales/codigo/ {numero_de_documento, tipo_documento, correo}
 *      → {enviado, correo (principal enmascarado), motivo, vence_en_minutos, mensaje}.
 *   3. agregar-credenciales otra vez con `codigo` como STRING (si va como número se pierde el
 *      cero inicial). Errado o vencido → `causa = "CODIGO_INVALIDO"`.
 *
 * Aquí vive la parte que no depende de Angular (leer respuestas, normalizar el código y el orden
 * de los pasos) para poder probarla sin DOM. Los modales los pone `pasosCodigoConSwal`.
 *
 * COPIA IDÉNTICA en Tu-Alianza-Web (`features/auth/registro/credencial-codigo.util.ts`): si
 * cambia una, cambia la otra.
 */
import Swal from 'sweetalert2';

/** `CodigoPropiedadCuentaService.MAX_INTENTOS`: con el 5.º fallo el backend anula el código. */
export const MAX_INTENTOS_CODIGO = 5;
/** `CodigoPropiedadCuentaService.DURACION_MINUTOS`, por si la respuesta no lo trae. */
const VENCE_POR_DEFECTO_MIN = 10;
/** Freno contra un bucle de UI; el backend corta antes (3 envíos cada 15 min). */
const MAX_VUELTAS = 15;

export interface ResultadoCredencial {
  ok: boolean;
  /**
   * `motivo` del backend. Sus frases son contrato con el formulario: se buscan "principal",
   * "pertenece a otro", "no existe una cuenta" y "otro tipo de documento".
   */
  rechazo?: string;
  /** `CODIGO_REQUERIDO` | `CODIGO_INVALIDO` cuando falta o falla el código. */
  causa?: string;
  /** No hubo respuesta útil (sin conexión, 5xx, petición encolada sin red). */
  red?: boolean;
  /** La persona no terminó la verificación: dijo «Ahora no», canceló o el código no salió. */
  sinVerificar?: boolean;
  /** Texto para el usuario cuando no se pudo verificar (límite de envíos, envío fallido…). */
  aviso?: string;
  /** Correo principal enmascarado (m***o@gmail.com) si el backend lo dio al pedir el código. */
  correoRegistrado?: string;
}

export interface SolicitudCodigo {
  enviado: boolean;
  /** Correo PRINCIPAL enmascarado al que salió (o habría salido) el código. */
  correo?: string;
  /** '' si salió; si no: limite | envio | no_disponible | no_requerido | correo | datos | red. */
  motivo: string;
  mensaje: string;
  venceEnMinutos: number;
}

export type RespuestaCodigo =
  | { accion: 'confirmar'; codigo: string }
  | { accion: 'reenviar' }
  | { accion: 'cancelar' };

/** Lo que la UI tiene que saber hacer; `anexarConCodigo` decide el orden. */
export interface PasosCodigo {
  /** «Le enviaremos un código a su correo registrado»: true si acepta. */
  ofrecer(): Promise<boolean>;
  pedirCodigo(): Promise<SolicitudCodigo>;
  /** Pide los 6 dígitos. `error` viene del intento anterior ('' en el primero). */
  escribirCodigo(solicitud: SolicitudCodigo, error: string): Promise<RespuestaCodigo>;
  agregarConCodigo(codigo: string): Promise<ResultadoCredencial>;
  /** Indicador de espera mientras viaja una petición (opcional). */
  esperando?(texto: string): void;
}

/** Lee la respuesta 200 de agregar-credenciales (con o sin código). */
export function leerAgregarCredenciales(res: any): ResultadoCredencial {
  if (res?.offline === true) return { ok: false, red: true };
  const agregadas = Array.isArray(res?.agregadas) ? res.agregadas : [];
  const rechazadas = Array.isArray(res?.rechazadas) ? res.rechazadas : [];
  if (agregadas.length > 0) return { ok: true };
  if (rechazadas.length > 0) {
    const r = rechazadas[0] || {};
    const causa = String(r.causa ?? '').trim().toUpperCase();
    return causa
      ? { ok: false, rechazo: String(r.motivo ?? ''), causa }
      : { ok: false, rechazo: String(r.motivo ?? '') };
  }
  if (res?.requiere_codigo === true) return { ok: false, causa: 'CODIGO_REQUERIDO' };
  return { ok: false };
}

const MENSAJES_CODIGO: Record<string, string> = {
  limite: 'Ya pedimos varios códigos para esta cuenta hace un momento. Espere unos minutos o comuníquese con la oficina.',
  envio: 'No pudimos enviar el código en este momento. Intente de nuevo en unos minutos.',
  red: 'No hay conexión con el servidor. Revise su internet e intente de nuevo.',
  correo: 'Revise el correo que quiere agregar: no tiene la forma nombre@dominio.com.',
  datos: 'Faltan su número de documento o el correo que quiere agregar.',
  no_requerido: 'Ese correo ya es el de su cuenta: no hace falta agregarlo.',
  no_disponible: 'No es posible agregar correos a esta cuenta desde el formulario. Comuníquese con la oficina con su documento.',
};

function motivoPorEstado(status: number): string {
  if (!status || status === 504) return 'red';
  if (status === 429) return 'limite';
  if (status >= 500) return 'envio';
  // 404: el backend todavía no tiene el endpoint; 4xx sin cuerpo: nada que hacer desde aquí.
  return 'no_disponible';
}

/**
 * Lee la respuesta de POST .../agregar-credenciales/codigo/. Sirve para el 200 y para el cuerpo
 * de un error (400 `correo`, 429 `limite` por IP); `status` 0 = sin conexión.
 */
export function leerSolicitudCodigo(body: any, status = 200): SolicitudCodigo {
  const b = body && typeof body === 'object' && body.offline !== true ? body : null;
  if (!b) status = body?.offline === true ? 0 : status;
  const enviado = b?.enviado === true && status >= 200 && status < 300;
  const motivoCuerpo = String(b?.motivo ?? '').trim().toLowerCase();
  const motivo = enviado ? '' : (motivoCuerpo || motivoPorEstado(status));
  const correo = typeof b?.correo === 'string' && b.correo.trim() ? b.correo.trim() : undefined;
  const vence = Number(b?.vence_en_minutos);
  const mensajeCuerpo = typeof b?.mensaje === 'string' ? b.mensaje.trim() : '';
  return {
    enviado,
    correo,
    motivo,
    mensaje: mensajeCuerpo || (enviado ? '' : (MENSAJES_CODIGO[motivo] || MENSAJES_CODIGO['no_disponible'])),
    venceEnMinutos: Number.isFinite(vence) && vence > 0 ? vence : VENCE_POR_DEFECTO_MIN,
  };
}

/** Los 6 dígitos como STRING (con el cero inicial), o null. Acepta "123 456" y "123-456". */
export function normalizarCodigo(v: unknown): string | null {
  const s = String(v ?? '').trim();
  if (!/^[\d\s-]+$/.test(s)) return null;
  const d = s.replace(/\D/g, '');
  return d.length === 6 ? d : null;
}

/**
 * Ofrece el código, lo manda, pide los 6 dígitos y reintenta agregar-credenciales con él.
 * Se llama SOLO tras un primer intento sin código que respondió `CODIGO_REQUERIDO`.
 *
 * Nunca lanza: devuelve el resultado para que el llamador elija el aviso final. Un código errado
 * vuelve a pedir los dígitos con el error a la vista; un rechazo que no es del código (p. ej.
 * "pertenece a otro") se devuelve tal cual para que caiga en su rama de siempre.
 */
export async function anexarConCodigo(p: PasosCodigo): Promise<ResultadoCredencial> {
  if (!(await p.ofrecer())) {
    return { ok: false, causa: 'CODIGO_REQUERIDO', sinVerificar: true, aviso: '' };
  }
  let solicitud: SolicitudCodigo | null = null;
  let intentos = 0;
  let error = '';
  for (let vuelta = 0; vuelta < MAX_VUELTAS; vuelta++) {
    if (!solicitud) {
      p.esperando?.('Enviando el código...');
      const s = await p.pedirCodigo();
      if (!s.enviado) {
        // El backend dice que ese correo YA es el principal: misma rama que "principal".
        if (s.motivo === 'no_requerido') return { ok: false, rechazo: 'Ese correo ya es su acceso principal.' };
        return { ok: false, causa: 'CODIGO_REQUERIDO', sinVerificar: true, aviso: s.mensaje, correoRegistrado: s.correo };
      }
      solicitud = s;
      intentos = 0;
      error = '';
    }
    const r = await p.escribirCodigo(solicitud, error);
    if (r.accion === 'cancelar') {
      return { ok: false, causa: 'CODIGO_REQUERIDO', sinVerificar: true, aviso: '', correoRegistrado: solicitud.correo };
    }
    if (r.accion === 'reenviar') {
      // Pedir otro anula el anterior en el backend: solo vale el último.
      solicitud = null;
      continue;
    }
    p.esperando?.('Verificando el código...');
    const res = await p.agregarConCodigo(r.codigo);
    if (res.ok) return { ...res, correoRegistrado: solicitud.correo };
    if (res.red) {
      error = 'No pudimos comunicarnos con el servidor. Revise su conexión e intente de nuevo.';
      continue;
    }
    if (res.causa === 'CODIGO_INVALIDO' || res.causa === 'CODIGO_REQUERIDO') {
      intentos++;
      error = intentos >= MAX_INTENTOS_CODIGO
        ? 'Ese código ya no sirve: se agotaron los intentos. Pida uno nuevo con «Enviar otro código».'
        : 'El código no es correcto o ya venció. Revíselo o pida uno nuevo.';
      continue;
    }
    return { ...res, correoRegistrado: solicitud.correo };
  }
  return { ok: false, causa: 'CODIGO_REQUERIDO', sinVerificar: true, aviso: '', correoRegistrado: solicitud?.correo };
}

function esc(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/**
 * Modales de SweetAlert2 para `anexarConCodigo`. Las peticiones van FUERA de los modales (entre
 * uno y otro), no en `preConfirm`: así ningún interceptor que abra su propio Swal (cargando,
 * toasts de error) puede tumbar un modal a medio esperar.
 */
export function pasosCodigoConSwal(o: {
  /** Correo que se quiere anexar (se muestra tal cual, escapado). */
  correo: string;
  titulo?: string;
  /** HTML ya escapado que va antes de la explicación del código. */
  intro?: string;
  pedirCodigo: () => Promise<SolicitudCodigo>;
  agregarConCodigo: (codigo: string) => Promise<ResultadoCredencial>;
}): PasosCodigo {
  const correo = esc(String(o.correo || '').trim().toLowerCase());
  return {
    async ofrecer() {
      const r = await Swal.fire({
        icon: 'info',
        title: o.titulo || 'Confirme que la cuenta es suya',
        html: `${o.intro || ''}
               <p style="text-align:left;">Podemos agregar <b>${correo}</b> como correo de acceso adicional de su cuenta.</p>
               <p style="text-align:left;">Para confirmar que la cuenta es suya, <b>le enviaremos un código a su correo registrado</b> (el que ya tiene su cuenta, no el nuevo).</p>`,
        showCancelButton: true,
        confirmButtonText: 'Enviar código',
        cancelButtonText: 'Ahora no',
        confirmButtonColor: '#111827',
        allowOutsideClick: false,
        width: 520,
      });
      return r.isConfirmed === true;
    },
    pedirCodigo: o.pedirCodigo,
    agregarConCodigo: o.agregarConCodigo,
    async escribirCodigo(s, error) {
      const destino = s.correo ? `<b>${esc(s.correo)}</b>, el correo con el que ya está registrada su cuenta` : 'su correo registrado';
      const r = await Swal.fire({
        icon: 'info',
        title: 'Escriba el código',
        html: `<p style="text-align:left;margin:0 0 8px 0;">Le enviamos un código de 6 dígitos a ${destino}.</p>
               <p style="text-align:left;font-size:13px;color:#6b7280;margin:0;">Vence en ${esc(s.venceEnMinutos)} minutos. Si no lo ve, revise la carpeta de correo no deseado (spam). Se agregará <b>${correo}</b>.</p>`,
        input: 'text',
        inputPlaceholder: '6 dígitos',
        inputAttributes: {
          inputmode: 'numeric',
          autocomplete: 'one-time-code',
          maxlength: '9',
          autocapitalize: 'off',
          'aria-label': 'Código de 6 dígitos',
        },
        inputValidator: (v: string) => (normalizarCodigo(v) ? null : 'Escriba los 6 dígitos del código.'),
        showDenyButton: true,
        denyButtonText: 'Enviar otro código',
        showCancelButton: true,
        cancelButtonText: 'Ahora no',
        confirmButtonText: 'Confirmar',
        confirmButtonColor: '#111827',
        allowOutsideClick: false,
        width: 500,
        didOpen: () => { if (error) Swal.showValidationMessage(error); },
      });
      if (r.isConfirmed) {
        const codigo = normalizarCodigo(r.value);
        return codigo ? { accion: 'confirmar', codigo } : { accion: 'cancelar' };
      }
      if (r.isDenied) return { accion: 'reenviar' };
      return { accion: 'cancelar' };
    },
    esperando(texto: string) {
      void Swal.fire({
        title: texto,
        allowOutsideClick: false,
        allowEscapeKey: false,
        showConfirmButton: false,
        didOpen: () => Swal.showLoading(),
      });
    },
  };
}
