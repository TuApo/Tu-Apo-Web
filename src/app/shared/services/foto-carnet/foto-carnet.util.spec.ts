import {
  ALTURA_OJOS,
  CABEZA_POR_CAJA,
  FRACCION_CABEZA,
  HOLGURA_ARRIBA_CON_FONDO_BLANCO,
  RATIO_CARNET,
  RECHAZOS_PARA_CONSEJOS,
  alfaDesdeFondo,
  consejosPorRechazo,
  brilloMedio,
  coberturaPersona,
  componerSobreBlanco,
  escalarMascara,
  evaluarCalidad,
  interpretarVerificacion,
  luminancia,
  mascaraCreible,
  medirCalidad,
  rampa,
  recorteAlRostro,
  recorteCentrado,
  rectEnRecorte,
  suavizarMascara,
  varianzaLaplaciano,
} from './foto-carnet.util';

/** Imagen RGBA de un solo gris. */
function plana(ancho: number, alto: number, gris: number): Uint8ClampedArray {
  const d = new Uint8ClampedArray(ancho * alto * 4);
  for (let i = 0; i < d.length; i += 4) { d[i] = d[i + 1] = d[i + 2] = gris; d[i + 3] = 255; }
  return d;
}

/** Tablero de ajedrez de casillas de `lado` píxeles: muchos bordes = muy nítido. */
function tablero(ancho: number, alto: number, lado: number): Uint8ClampedArray {
  const d = new Uint8ClampedArray(ancho * alto * 4);
  for (let y = 0; y < alto; y++) {
    for (let x = 0; x < ancho; x++) {
      const v = (Math.floor(x / lado) + Math.floor(y / lado)) % 2 ? 230 : 30;
      const p = (y * ancho + x) * 4;
      d[p] = d[p + 1] = d[p + 2] = v; d[p + 3] = 255;
    }
  }
  return d;
}

describe('foto-carnet.util', () => {

  describe('recorteCentrado', () => {
    it('en un cuadro apaisado usa todo el alto y centra', () => {
      const r = recorteCentrado(1280, 720);
      expect(r.h).toBe(720);
      expect(r.w).toBe(540);
      expect(r.x).toBe(370);
      expect(r.y).toBe(0);
    });

    it('en un cuadro muy vertical usa todo el ancho', () => {
      const r = recorteCentrado(600, 1600);
      expect(r.w).toBe(600);
      expect(r.h).toBe(800);
      expect(r.y).toBe(400);
    });
  });

  describe('recorteAlRostro', () => {
    const caja = { x: 860, y: 400, w: 200, h: 200 };
    const ojos: [{ x: number; y: number }, { x: number; y: number }] = [{ x: 915, y: 480 }, { x: 1005, y: 480 }];

    it('respeta 3:4, la cabeza al ~58 % y los ojos al ~40 % del alto', () => {
      const r = recorteAlRostro({ caja, ojos }, 1920, 1080);
      expect(r.ajustado).toBeFalse();
      expect(r.w / r.h).toBeCloseTo(RATIO_CARNET, 2);
      // Alto esperado: caja · 1,6 / 0,58
      expect(r.h).toBeCloseTo((200 * CABEZA_POR_CAJA) / FRACCION_CABEZA, -1);
      // Ojos a 40 % desde arriba y centrados en horizontal.
      expect((480 - r.y) / r.h).toBeCloseTo(ALTURA_OJOS, 2);
      expect(r.x + r.w / 2).toBeCloseTo(960, -1);
      expect(r.fraccionRostro).toBeCloseTo(FRACCION_CABEZA / CABEZA_POR_CAJA, 2);
    });

    it('sin ojos, se guía por la caja', () => {
      const r = recorteAlRostro({ caja }, 1920, 1080);
      expect(r.x + r.w / 2).toBeCloseTo(960, -1);
      expect(r.w / r.h).toBeCloseTo(RATIO_CARNET, 2);
    });

    it('persona muy cerca: encoge el recorte para que quepa y lo marca', () => {
      const grande = { x: 400, y: 100, w: 500, h: 520 };
      const r = recorteAlRostro({ caja: grande }, 1280, 720);
      expect(r.ajustado).toBeTrue();
      expect(r.h).toBeLessThanOrEqual(720);
      expect(r.y).toBeGreaterThanOrEqual(0);
      expect(r.y + r.h).toBeLessThanOrEqual(720);
      expect(r.w / r.h).toBeCloseTo(RATIO_CARNET, 2);
    });

    it('con fondo blanco deja salir el recorte por arriba (lo de arriba es fondo) sin llamarlo ajuste', () => {
      const cabezaArriba = { caja: { x: 500, y: 65, w: 150, h: 150 }, ojos: [{ x: 540, y: 110 }, { x: 610, y: 110 }] as [{ x: number; y: number }, { x: number; y: number }] };
      const con = recorteAlRostro(cabezaArriba, 1280, 720, { holguraArriba: HOLGURA_ARRIBA_CON_FONDO_BLANCO });
      expect(con.y).toBeLessThan(0);
      expect((110 - con.y) / con.h).toBeCloseTo(ALTURA_OJOS, 2);
      expect(con.ajustado).toBeFalse();

      // Sin fondo blanco no se inventa borde: se corre hacia abajo y se marca.
      const sin = recorteAlRostro(cabezaArriba, 1280, 720);
      expect(sin.y).toBe(0);
      expect(sin.ajustado).toBeTrue();
    });

    it('la holgura de arriba tiene tope', () => {
      const r = recorteAlRostro({ caja: { x: 500, y: 0, w: 150, h: 150 }, ojos: [{ x: 540, y: 20 }, { x: 610, y: 20 }] },
        1280, 720, { holguraArriba: 0.15 });
      expect(r.y).toBe(Math.round(-0.15 * r.h));
      expect(r.ajustado).toBeTrue();
    });

    it('cara pegada al borde: corre el recorte hacia adentro sin salirse', () => {
      const r = recorteAlRostro({ caja: { x: 10, y: 300, w: 120, h: 120 } }, 1280, 720);
      expect(r.ajustado).toBeTrue();
      expect(r.x).toBe(0);
      expect(r.x + r.w).toBeLessThanOrEqual(1280);
    });
  });

  it('rectEnRecorte lleva la caja al sistema de la foto de salida', () => {
    const r = rectEnRecorte({ x: 150, y: 250, w: 100, h: 100 }, { x: 100, y: 200, w: 300, h: 400 }, 600, 800);
    expect(r).toEqual({ x: 100, y: 100, w: 200, h: 200 });
  });

  describe('calidad', () => {
    it('una imagen plana no tiene nitidez y su brillo es su gris', () => {
      const img = plana(40, 40, 120);
      const lum = luminancia(img, 40, 40);
      expect(brilloMedio(lum, 40, 40)).toBeCloseTo(120, 3);
      expect(varianzaLaplaciano(lum, 40, 40)).toBeCloseTo(0, 5);
    });

    it('un tablero fino es mucho más nítido que uno grueso', () => {
      const fino = medirCalidad(tablero(60, 60, 2), 60, 60);
      const grueso = medirCalidad(tablero(60, 60, 20), 60, 60);
      expect(fino.nitidez).toBeGreaterThan(grueso.nitidez * 5);
    });

    it('la región limita el cálculo', () => {
      const img = plana(20, 20, 0);
      // Cuadro blanco en la esquina superior izquierda.
      for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) {
        const p = (y * 20 + x) * 4; img[p] = img[p + 1] = img[p + 2] = 250;
      }
      const lum = luminancia(img, 20, 20);
      expect(brilloMedio(lum, 20, 20, { x: 0, y: 0, w: 10, h: 10 })).toBeCloseTo(250, 3);
      expect(brilloMedio(lum, 20, 20, { x: 10, y: 10, w: 10, h: 10 })).toBeCloseTo(0, 3);
    });

    it('evaluarCalidad avisa oscuridad, exceso de luz y foto movida', () => {
      expect(evaluarCalidad({ brillo: 40, nitidez: 200 }).length).toBe(1);
      expect(evaluarCalidad({ brillo: 240, nitidez: 200 })[0]).toContain('demasiada luz');
      expect(evaluarCalidad({ brillo: 130, nitidez: 5 })[0]).toContain('borrosa');
      expect(evaluarCalidad({ brillo: 130, nitidez: 200 })).toEqual([]);
    });
  });

  describe('fondo blanco', () => {
    it('rampa: fondo, borde y persona', () => {
      expect(rampa(0.1)).toBe(0);
      expect(rampa(0.5)).toBeCloseTo(0.5, 5);
      expect(rampa(0.9)).toBe(1);
    });

    it('alfa = 1 - fondo, con la rampa aplicada', () => {
      const a = alfaDesdeFondo([1, 0, 0.5]);
      expect(a[0]).toBe(0);
      expect(a[1]).toBe(1);
      expect(a[2]).toBeCloseTo(0.5, 5);
    });

    it('componerSobreBlanco pinta de blanco el fondo y deja intacta a la persona', () => {
      const img = plana(2, 1, 40);
      componerSobreBlanco(img, [0, 1]);
      expect(Array.from(img.slice(0, 4))).toEqual([255, 255, 255, 255]);
      expect(Array.from(img.slice(4, 8))).toEqual([40, 40, 40, 255]);
    });

    it('componerSobreBlanco mezcla en el borde', () => {
      const img = plana(1, 1, 55);
      componerSobreBlanco(img, [0.5]);
      expect(img[0]).toBe(155);
    });

    it('escalarMascara conserva un valor constante y respeta el tamaño', () => {
      const m = escalarMascara(new Float32Array(4 * 4).fill(0.7), 4, 4, 6, 8);
      expect(m.length).toBe(48);
      m.forEach((v) => expect(v).toBeCloseTo(0.7, 5));
    });

    it('escalarMascara interpola entre dos columnas', () => {
      const m = escalarMascara([0, 1, 0, 1], 2, 2, 4, 2);
      expect(m[0]).toBe(0);
      expect(m[3]).toBe(1);
      expect(m[1]).toBeGreaterThan(0);
      expect(m[1]).toBeLessThan(1);
    });

    it('suavizarMascara no cambia una máscara plana y ablanda un escalón', () => {
      const plano = suavizarMascara(new Float32Array(25).fill(1), 5, 5, 1);
      plano.forEach((v) => expect(v).toBeCloseTo(1, 5));
      const escalon = new Float32Array([0, 0, 1, 1, 0, 0, 1, 1]);
      const s = suavizarMascara(escalon, 4, 2, 1);
      expect(s[1]).toBeGreaterThan(0);
      expect(s[2]).toBeLessThan(1);
    });

    it('cobertura y credibilidad de la máscara', () => {
      expect(coberturaPersona([1, 0, 1, 0])).toBe(0.5);
      expect(mascaraCreible(0.5)).toBeTrue();
      expect(mascaraCreible(0.02)).toBeFalse();
      expect(mascaraCreible(0.99)).toBeFalse();
    });
  });

  describe('consejosPorRechazo', () => {
    it('da un consejo concreto por cada comprobación en falso', () => {
      const c = consejosPorRechazo({ checks: { sin_gafas_oscuras_ni_gorra: false, iluminacion: false, de_frente: true }, motivos: [] });
      expect(c.length).toBe(2);
      expect(c[0]).toContain('gorra');
      expect(c[1]).toContain('luz');
    });

    it('también lee las palabras de los motivos de la IA', () => {
      const c = consejosPorRechazo({ checks: {}, motivos: ['La persona está de perfil', 'Imagen muy oscura'] });
      expect(c.join(' ')).toContain('Mire de frente');
      expect(c.join(' ')).toContain('Busque más luz');
    });

    it('no repite si el check y el motivo dicen lo mismo, y sin datos no inventa', () => {
      expect(consejosPorRechazo({ checks: { sin_gafas_oscuras_ni_gorra: false }, motivos: ['Tiene gorra'] }).length).toBe(1);
      expect(consejosPorRechazo({ checks: {}, motivos: [] })).toEqual([]);
      expect(consejosPorRechazo(null)).toEqual([]);
    });

    it('se muestran desde el segundo rechazo seguido', () => {
      expect(RECHAZOS_PARA_CONSEJOS).toBe(2);
    });
  });

  describe('interpretarVerificacion', () => {
    it('apta solo con disponible=true y apta=true', () => {
      const r = interpretarVerificacion(200, { disponible: true, apta: true, puntaje: 92, motivos: [], checks: {}, modelo: 'x' });
      expect(r.estado).toBe('apta');
      expect(r.puntaje).toBe(92);
      expect(r.modelo).toBe('x');
    });

    it('no apta: usa los motivos de la IA', () => {
      const r = interpretarVerificacion(200, { disponible: true, apta: false, motivos: ['Tiene gorra'], checks: {} });
      expect(r.estado).toBe('no_apta');
      expect(r.motivos).toEqual(['Tiene gorra']);
    });

    it('no apta sin motivos: los deduce de los checks en falso', () => {
      const r = interpretarVerificacion(200, {
        disponible: true, apta: false, motivos: [],
        checks: { un_rostro: true, ojos_abiertos: false, fondo_blanco: false },
      });
      expect(r.estado).toBe('no_apta');
      expect(r.motivos.length).toBe(2);
      expect(r.motivos.join(' ')).toContain('ojos');
    });

    it('no apta sin motivos ni checks: da un motivo genérico', () => {
      const r = interpretarVerificacion(200, { disponible: true, apta: false });
      expect(r.motivos.length).toBe(1);
    });

    it('IA no disponible o apta=null: sin verificar (deja continuar)', () => {
      expect(interpretarVerificacion(200, { disponible: false, apta: null }).estado).toBe('sin_verificar');
      expect(interpretarVerificacion(200, { disponible: true, apta: null }).estado).toBe('sin_verificar');
    });

    it('429: espera y reintenta', () => {
      expect(interpretarVerificacion(429, null).estado).toBe('espera');
    });

    it('cualquier otro fallo (0, 401, 404, 413, 500, cuerpo raro): sin verificar', () => {
      for (const s of [0, 401, 404, 413, 500, 503]) {
        expect(interpretarVerificacion(s, { disponible: true, apta: true }).estado).toBe('sin_verificar');
      }
      expect(interpretarVerificacion(200, 'hola').estado).toBe('sin_verificar');
      expect(interpretarVerificacion(200, null).estado).toBe('sin_verificar');
    });
  });
});
