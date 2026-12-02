/**
 * Qué cuenta de acceso se le muestra a la persona cuando el register dice «ya existe».
 *
 * Función pura para poder probarla sin el componente (como `encuadre-documento.ts`). Ver
 * `FormVacanciesV2.resolverCuentaExistente` y `shared/services/credencial-codigo`.
 */
import { ResultadoCredencial } from '../../../../../../shared/services/credencial-codigo/credencial-codigo.util';

export type EstadoCuenta = 'nueva' | 'existia' | 'fallo' | 'ajena';

export interface CuentaAcceso {
  /** Con qué entra: su correo (cuenta nueva, o correo que ya era suyo) o su número de documento. */
  usuario: string;
  /** Solo se pinta cuando la clave es el documento (cuenta nueva o correo recién agregado). */
  clave: string;
  /**
   * `existia`: ya tenía cuenta. `ajena`: el documento o el correo son de OTRA cuenta y no se
   * creó ninguna para esta persona. `fallo`: no se pudo hablar con el servidor de cuentas.
   */
  estado: EstadoCuenta;
  /** Se le agregó el correo del formulario (con el código): entra con él y su documento. */
  correoAgregado?: boolean;
  /** Explicación corta en TEXTO PLANO; se escapa al pintarla. */
  nota?: string;
  /** `codigo` del 403/503 de `/register` (REGISTRO_*), si el alta lo rechazó la guarda de propiedad. */
  codigoRegistro?: string;
}

/**
 * Traduce la respuesta de agregar-credenciales (con o sin código) a la cuenta que se muestra.
 * Los textos de `motivo` son contrato con ms-auth-admin: "principal", "pertenece a otro",
 * "no existe una cuenta" y "otro tipo de documento".
 *
 * El login acepta el correo principal, un correo agregado o el número de documento TAL CUAL
 * (sin la letra C/P del formulario viejo), así que cuando el correo del formulario no le sirve
 * el usuario que se muestra es el documento.
 */
export function cuentaExistente(doc: string, correo: string, cred: ResultadoCredencial): CuentaAcceso {
  const correoMin = String(correo || '').trim().toLowerCase();
  const motivo = cred.rechazo || '';

  if (cred.ok) return { usuario: correoMin, clave: doc, estado: 'existia', correoAgregado: true };
  // Ese correo ya es el principal de su cuenta: entra con él y la clave de siempre.
  if (/principal/i.test(motivo)) return { usuario: correoMin, clave: doc, estado: 'existia' };
  if (/otro tipo de documento/i.test(motivo)) {
    return {
      usuario: '', clave: '', estado: 'ajena',
      nota: 'Su número de documento ya está registrado con otro tipo de documento, así que no pudimos '
        + 'crearle la cuenta. Revise que eligió bien el tipo al inicio; si está bien, pregunte en su oficina.',
    };
  }
  // Este documento NO tiene cuenta: lo que chocó en el register fue el correo, que es de otra.
  if (/no existe una cuenta/i.test(motivo)) {
    return {
      usuario: '', clave: '', estado: 'ajena',
      nota: `El correo ${correoMin} ya está registrado con otro documento, así que no pudimos crearle `
        + 'la cuenta. Pregunte en su oficina con su número de documento.',
    };
  }

  let nota = '';
  if (/pertenece a otro/i.test(motivo)) {
    nota = `El correo ${correoMin} está registrado en otra cuenta, así que no lo agregamos a la suya.`;
  } else if (cred.sinVerificar) {
    nota = [
      `No agregamos ${correoMin} a su cuenta.`,
      cred.correoRegistrado ? `El correo de su cuenta es ${cred.correoRegistrado}.` : '',
      cred.aviso || '',
    ].filter(Boolean).join(' ');
  }
  return nota
    ? { usuario: doc, clave: doc, estado: 'existia', nota }
    : { usuario: doc, clave: doc, estado: 'existia' };
}
