import { cuerpoAcceso } from './candidato-new-s';

describe('cuerpoAcceso (23-11): solicitar/verificar código en ms-auth-admin', () => {
  it('manda el documento en snake_case, que es como lo lee ms-auth-admin', () => {
    const c = cuerpoAcceso(' 1063146796 ', ' ana@gmail.com ');
    expect(c['numero_documento']).toBe('1063146796');
    expect(c['correo']).toBe('ana@gmail.com');
  });

  it('conserva numeroDocumento por compatibilidad', () => {
    expect(cuerpoAcceso('123', '')['numeroDocumento']).toBe('123');
  });

  it('nulos quedan vacíos', () => {
    const c = cuerpoAcceso(null as any, undefined as any);
    expect(c['numero_documento']).toBe('');
    expect(c['correo']).toBe('');
  });
});
