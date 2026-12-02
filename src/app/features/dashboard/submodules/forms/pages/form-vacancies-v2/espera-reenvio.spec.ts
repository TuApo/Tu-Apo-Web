import { EsperaReenvio, ESPERA_REENVIO_S, formatoEspera } from './espera-reenvio';

describe('EsperaReenvio (60 s entre códigos)', () => {
  it('sin envío previo no hay espera', () => {
    const e = new EsperaReenvio();
    expect(e.restantes('a')).toBe(0);
    expect(e.algunaActiva()).toBeFalse();
  });

  it('tras marcar faltan 60 s y van bajando hasta 0', () => {
    const e = new EsperaReenvio();
    const t0 = 1_000_000;
    e.marcar('a', t0);
    expect(ESPERA_REENVIO_S).toBe(60);
    expect(e.restantes('a', t0)).toBe(60);
    expect(e.restantes('a', t0 + 15_000)).toBe(45);
    expect(e.restantes('a', t0 + 59_100)).toBe(1);
    expect(e.algunaActiva(t0 + 30_000)).toBeTrue();
    expect(e.restantes('a', t0 + 60_000)).toBe(0);
    expect(e.algunaActiva(t0 + 60_000)).toBeFalse();
  });

  it('la espera es por destino: otro correo sale enseguida', () => {
    const e = new EsperaReenvio();
    e.marcar(EsperaReenvio.clave('123', 'A@Correo.com '), 0);
    expect(e.restantes(EsperaReenvio.clave('123', 'a@correo.com'), 1000)).toBe(59);
    expect(e.restantes(EsperaReenvio.clave('123', 'otro@correo.com'), 1000)).toBe(0);
  });

  it('olvidar quita la espera', () => {
    const e = new EsperaReenvio();
    e.marcar('a', 0);
    e.olvidar('a');
    expect(e.restantes('a', 1)).toBe(0);
  });

  it('formato m:ss', () => {
    expect(formatoEspera(60)).toBe('1:00');
    expect(formatoEspera(45)).toBe('0:45');
    expect(formatoEspera(5)).toBe('0:05');
    expect(formatoEspera(0)).toBe('0:00');
  });
});
