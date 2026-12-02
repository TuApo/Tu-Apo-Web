/**
 * Textos de «Entrar con un código» / «¿Ya se registró antes?» (23-nov-2026).
 *
 * <p>ms-auth-admin manda como mucho 3 códigos por correo cada 15 minutos y cada código nuevo anula
 * el anterior. Antes, al tocar el tope, el formulario igual pedía «Escriba el código» y la persona
 * esperaba un correo que no iba a salir; y quien pedía otro porque el primero tardaba escribía el
 * del primer correo y le salía «no es correcto».
 */

/** Ayuda bajo el campo del código. */
export const AYUDA_ULTIMO_CODIGO =
  'Use el código del ÚLTIMO correo que le llegó: cada vez que pide uno nuevo, el anterior deja de servir. '
  + 'Si no lo ve, revise la carpeta de spam o correo no deseado.';

/** El código no sirvió (mal escrito, vencido o reemplazado por uno más nuevo). */
export const CODIGO_NO_SIRVE =
  'El código no es correcto o ya venció. Si pidió varios, use el del último correo que le llegó. '
  + 'También puede pedir uno nuevo.';

/**
 * «¿Ya se registró antes?» con un correo que usan varias personas (motivo `ambiguo`). ms-hr solo
 * responde así si no hubo documento, o si el que se escribió no está en base: en ese caso decirle
 * «necesitamos su número de documento» era pedirle lo que ya había escrito.
 */
export function avisoCorreoCompartido(documentoEscrito: string): string {
  const doc = (documentoEscrito || '').trim();
  if (doc) {
    return `No encontramos el número ${doc} en nuestras inscripciones, y ese correo lo usan varias personas. `
      + 'Revise el número y pulse «Enviarme el código». Si está bien escrito, es su primera inscripción con '
      + 'ese número: siga llenando el formulario.';
  }
  return 'Ese correo lo usan varias personas. Escriba su número de documento y le enviamos el código al '
    + 'correo de su inscripción.';
}

/**
 * Por qué no salió un código nuevo a una persona que SÍ está registrada (`motivo` de solicitar-otp).
 * '' si el motivo no es de los que dejan sin código.
 */
export function avisoSinCodigoNuevo(motivo: string, correoEnmascarado: string): string {
  const a = correoEnmascarado ? ` a ${correoEnmascarado}` : ' a su correo';
  if (motivo === 'limite') {
    return `En los últimos minutos le enviamos varios códigos${a}. Por seguridad no podemos mandar otro `
      + 'todavía. Si tiene el último que le llegó (revise también spam), escríbalo; si no, espere 15 minutos '
      + 'y pida uno nuevo.';
  }
  if (motivo === 'envio') {
    return `No pudimos enviar el código${a}. Puede seguir llenando el formulario; si ese correo está mal `
      + 'escrito, la oficina lo corrige.';
  }
  return '';
}
