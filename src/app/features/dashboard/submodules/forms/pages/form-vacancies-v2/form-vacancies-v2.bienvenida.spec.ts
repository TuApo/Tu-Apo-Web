/**
 * Portada de bienvenida (20-nov-2026): sale al abrir el formulario, se va con «Comenzar» y no
 * aparece en «Mis datos», a quien entró con su código ni fuera del primer paso.
 * Sin TestBed, como los demás specs del formulario.
 */
import { FormVacanciesV2 } from './form-vacancies-v2';

describe('FormVacanciesV2: portada de bienvenida (20-11)', () => {
  function crear(extra: Record<string, unknown> = {}) {
    const c: any = Object.create(FormVacanciesV2.prototype);
    Object.assign(c, {
      bienvenida: true, portal: false, tokenAcceso: null, enviado: false, pasoActual: 0,
      cdr: { markForCheck: () => {} },
    }, extra);
    return c;
  }

  it('sale al abrir el formulario', () => {
    expect(crear().mostrarBienvenida).toBeTrue();
  });

  it('«Comenzar» la quita', () => {
    const c = crear();
    c.comenzar();
    expect(c.bienvenida).toBeFalse();
    expect(c.mostrarBienvenida).toBeFalse();
  });

  it('no sale en «Mis datos», con código, ya enviado ni fuera del primer paso', () => {
    expect(crear({ portal: true }).mostrarBienvenida).toBeFalse();
    expect(crear({ tokenAcceso: 'tok' }).mostrarBienvenida).toBeFalse();
    expect(crear({ enviado: true }).mostrarBienvenida).toBeFalse();
    expect(crear({ pasoActual: 5 }).mostrarBienvenida).toBeFalse();
  });
});
