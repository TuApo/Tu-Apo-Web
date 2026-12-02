import { cuentaExistente } from './cuenta-acceso';

describe('cuentaExistente (qué usuario se muestra si ya había cuenta)', () => {
  const DOC = '1023456789';
  const CORREO = 'NUEVO@GMAIL.COM';

  it('correo agregado con el código → usuario = ese correo, clave = documento', () => {
    expect(cuentaExistente(DOC, CORREO, { ok: true }))
      .toEqual({ usuario: 'nuevo@gmail.com', clave: DOC, estado: 'existia', correoAgregado: true });
  });

  it('"principal": el correo ya es su acceso → usuario = correo, sin clave nueva', () => {
    const c = cuentaExistente(DOC, CORREO, { ok: false, rechazo: 'Ese correo ya es su acceso principal.' });
    expect(c.usuario).toBe('nuevo@gmail.com');
    expect(c.estado).toBe('existia');
    expect(c.correoAgregado).toBeUndefined();
  });

  it('sin verificar («Ahora no»): usuario = documento, nunca el correo tecleado', () => {
    const c = cuentaExistente(DOC, CORREO, { ok: false, causa: 'CODIGO_REQUERIDO', sinVerificar: true, aviso: '' });
    expect(c.usuario).toBe(DOC);
    expect(c.estado).toBe('existia');
    expect(c.nota).toContain('No agregamos nuevo@gmail.com');
  });

  it('sin verificar con correo registrado y aviso del backend: los dos van en la nota', () => {
    const c = cuentaExistente(DOC, CORREO, {
      ok: false, causa: 'CODIGO_REQUERIDO', sinVerificar: true,
      correoRegistrado: 'm***o@gmail.com', aviso: 'Ya pedimos varios códigos.',
    });
    expect(c.usuario).toBe(DOC);
    expect(c.nota).toContain('m***o@gmail.com');
    expect(c.nota).toContain('Ya pedimos varios códigos.');
  });

  it('código requerido en el envío final (sin diálogo): usuario = documento, sin nota', () => {
    expect(cuentaExistente(DOC, CORREO, { ok: false, causa: 'CODIGO_REQUERIDO', rechazo: 'Para agregar este correo...' }))
      .toEqual({ usuario: DOC, clave: DOC, estado: 'existia' });
  });

  it('"pertenece a otro": tiene cuenta, el correo es de otra → usuario = documento con nota', () => {
    const c = cuentaExistente(DOC, CORREO, { ok: false, rechazo: 'El correo pertenece a otro usuario.' });
    expect(c.usuario).toBe(DOC);
    expect(c.estado).toBe('existia');
    expect(c.nota).toContain('otra cuenta');
  });

  it('"no existe una cuenta": el documento no tiene cuenta y el correo es de otra → ajena', () => {
    const c = cuentaExistente(DOC, CORREO, { ok: false, rechazo: 'No existe una cuenta con ese documento.' });
    expect(c.estado).toBe('ajena');
    expect(c.usuario).toBe('');
    expect(c.nota).toContain('nuevo@gmail.com');
  });

  it('"otro tipo de documento" → ajena, sin usuario', () => {
    const c = cuentaExistente(DOC, CORREO, { ok: false, rechazo: 'El número está registrado con otro tipo de documento. Verifique...' });
    expect(c.estado).toBe('ajena');
    expect(c.usuario).toBe('');
    expect(c.nota).toContain('otro tipo de documento');
  });

  it('cuenta que no admite el formulario o sin red → usuario = documento', () => {
    expect(cuentaExistente(DOC, CORREO, { ok: false, rechazo: 'Esta cuenta no admite credenciales desde el formulario público.' }).usuario).toBe(DOC);
    expect(cuentaExistente(DOC, CORREO, { ok: false, red: true }).usuario).toBe(DOC);
  });
});
