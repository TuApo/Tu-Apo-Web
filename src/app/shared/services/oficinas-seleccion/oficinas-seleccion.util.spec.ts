import {
  FUERA_DE_SELECCION,
  OFICINAS_RESPALDO,
  OpcionesOficina,
  claveOficina,
  conservarOficinaActual,
  nombresOficinasSeleccion,
} from './oficinas-seleccion.util';

describe('oficinas-seleccion.util', () => {

  it('el respaldo no trae ANDES ni MONTE_VERDE', () => {
    const claves = OFICINAS_RESPALDO.map(claveOficina);
    expect(claves).not.toContain('ANDES');
    expect(claves).not.toContain('MONTEVERDE');
    expect(OFICINAS_RESPALDO.length).toBe(17);
  });

  it('claveOficina ignora tildes, guiones bajos, espacios y mayúsculas', () => {
    expect(claveOficina('Monte Verde')).toBe('MONTEVERDE');
    expect(claveOficina('MONTE_VERDE')).toBe(claveOficina(FUERA_DE_SELECCION[1]));
    expect(claveOficina('fontibón')).toBe('FONTIBON');
    expect(claveOficina(null)).toBe('');
  });

  describe('nombresOficinasSeleccion', () => {
    it('toma los nombres de la respuesta de /sedes/public, ordenados y sin repetir', () => {
      const r = nombresOficinasSeleccion([
        { id: '2', nombre: 'SUBA', opera_seleccion: true },
        { id: '1', nombre: 'BOSA' },
        { id: '3', nombre: 'suba' },
      ]);
      expect(r).toEqual(['BOSA', 'SUBA']);
    });

    it('descarta ANDES y MONTE_VERDE aunque un backend viejo las devuelva', () => {
      const r = nombresOficinasSeleccion([{ nombre: 'ANDES' }, { nombre: 'MONTE_VERDE' }, { nombre: 'FUNZA' }]);
      expect(r).toEqual(['FUNZA']);
    });

    it('descarta PRINCIPAL (sin rango de contratos) y las marcadas fuera de Selección o inactivas', () => {
      const r = nombresOficinasSeleccion([
        { nombre: 'PRINCIPAL' },
        { nombre: 'ROSAL', opera_seleccion: 0 },
        { nombre: 'USME', activa: false },
        { nombre: 'MADRID', opera_seleccion: 1 },
      ]);
      expect(r).toEqual(['MADRID']);
    });

    it('acepta la forma paginada y aguanta basura', () => {
      expect(nombresOficinasSeleccion({ results: [{ nombre: 'VIRTUAL' }] })).toEqual(['VIRTUAL']);
      expect(nombresOficinasSeleccion(null)).toEqual([]);
      expect(nombresOficinasSeleccion('x')).toEqual([]);
      expect(nombresOficinasSeleccion([null, 3, { nombre: '  ' }])).toEqual([]);
    });
  });

  describe('conservarOficinaActual', () => {
    const base = ['BOSA', 'SUBA'];

    it('agrega al final el valor de un registro viejo que ya no se ofrece', () => {
      expect(conservarOficinaActual(base, 'ANDES')).toEqual(['BOSA', 'SUBA', 'ANDES']);
    });

    it('no duplica si ya está (aunque cambie la forma de escribirlo) y devuelve la misma lista', () => {
      expect(conservarOficinaActual(base, 'suba')).toBe(base);
      expect(conservarOficinaActual(base, '')).toBe(base);
      expect(conservarOficinaActual(base, null)).toBe(base);
    });
  });

  describe('OpcionesOficina', () => {
    it('memoiza: misma entrada, mismo arreglo', () => {
      const o = new OpcionesOficina(['BOSA']);
      const a = o.para('ANDES');
      expect(o.para('ANDES')).toBe(a);
      expect(a).toEqual(['BOSA', 'ANDES']);
      expect(o.para('')).toEqual(['BOSA']);
    });

    it('fijarBase cambia la lista e ignora una vacía', () => {
      const o = new OpcionesOficina();
      expect(o.para('')).toContain('FACA_PRIMERA');
      o.fijarBase(['FUNZA', 'MADRID']);
      expect(o.para('')).toEqual(['FUNZA', 'MADRID']);
      o.fijarBase([]);
      expect(o.para('')).toEqual(['FUNZA', 'MADRID']);
    });
  });
});
