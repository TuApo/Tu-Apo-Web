import { AYUDA_ULTIMO_CODIGO, CODIGO_NO_SIRVE, avisoCorreoCompartido, avisoSinCodigoNuevo } from './codigo-acceso';

describe('codigo-acceso (23-11): textos cuando no sale código nuevo', () => {
  it('con el tope de códigos dice que no se manda otro y que use el último', () => {
    const t = avisoSinCodigoNuevo('limite', 'j***@gmail.com');
    expect(t).toContain('j***@gmail.com');
    expect(t).toContain('no podemos mandar otro');
    expect(t).toContain('15 minutos');
  });

  it('si falló el envío no promete un código', () => {
    const t = avisoSinCodigoNuevo('envio', '');
    expect(t).toContain('No pudimos enviar el código a su correo');
    expect(t).not.toContain('escríbalo');
  });

  it('otros motivos no traen aviso', () => {
    expect(avisoSinCodigoNuevo('', 'x')).toBe('');
    expect(avisoSinCodigoNuevo('no_existe', 'x')).toBe('');
  });

  it('las ayudas hablan del último correo', () => {
    expect(AYUDA_ULTIMO_CODIGO).toContain('ÚLTIMO');
    expect(CODIGO_NO_SIRVE).toContain('último correo');
  });
});

describe('codigo-acceso (23-11): correo de varias personas', () => {
  it('sin documento pide el documento y promete el código', () => {
    const t = avisoCorreoCompartido('');
    expect(t).toContain('Escriba su número de documento');
    expect(t).toContain('código');
  });

  it('con un documento que no está en base no se lo vuelve a pedir: dice que no lo encontró', () => {
    const t = avisoCorreoCompartido(' 999 ');
    expect(t).toContain('No encontramos el número 999');
  });
});
