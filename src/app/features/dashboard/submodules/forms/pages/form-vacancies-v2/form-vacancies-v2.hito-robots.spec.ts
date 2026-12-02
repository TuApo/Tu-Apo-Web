/**
 * Hito (robots de antecedentes + aviso de entrevista), 11-nov-2026: los robots se encolan solo si
 * los pasos anteriores tienen respondidos sus obligatorios. Desde el 20-nov-2026 la cuenta ya no se
 * crea en el hito sino al «Enviar».
 *
 * Los pasos de abajo son de MENTIRA: prueban el mecanismo, no el orden real. Desde el 17-nov-2026
 * el hito real es Evaluación ocupacional (paso 14, antes de Tallas) y Emergencia y Padres van
 * después de Tallas (ver `form-vacancies-v2.esquema.spec.ts`).
 *
 * Sin TestBed, como `form-vacancies-v2.registro.spec.ts`: `Object.create(prototype)` y a mano
 * solo lo que usa `irA`.
 *
 * 25-nov-2026 (pedido del usuario): fuera del portal el formulario TERMINA en el hito
 * (`terminarPrimeraParte`: guarda, robots, cuenta y pantalla final). `altas` cuenta esos finales;
 * con un obligatorio anterior vacío no termina y se queda en el último paso de la primera parte.
 */
import { FormArray, FormControl, FormGroup } from '@angular/forms';

import { FormVacanciesV2 } from './form-vacancies-v2';
import { CAMPOS_HIJO } from './form-vacancies-v2.esquema';

describe('FormVacanciesV2: el hito de Tallas exige los pasos anteriores completos (11-11)', () => {
  // 0 emergencia (barrio obligatorio), 1 padres (barrio obligatorio con «Sí»), 2 hijos, 3 Tallas.
  const PASOS: any[] = [
    { clave: 'emergencia', campos: [{ name: 'barrioFamiliarEmergencia', label: 'Barrio', tipo: 'texto', req: true }] },
    {
      clave: 'padres', campos: [
        { name: 'elPadreVive', label: '¿Papá?', tipo: 'si_no', req: true },
        { name: 'barrioPadre', label: 'Barrio del papá', tipo: 'texto', req: true, siCampo: 'elPadreVive', siValor: ['SI'] },
      ],
    },
    {
      clave: 'hijos', especial: 'hijos', campos: [
        { name: 'numHijosDependientes', label: 'Hijos', tipo: 'select', req: true },
        { name: 'cuidadorHijos', label: 'Quién los cuida', tipo: 'select', req: true, siCampo: 'numHijosDependientes', siValor: ['@MAYOR_QUE_CERO'] },
      ],
    },
    { clave: 'tallas', hito: 'cuenta', campos: [] },
  ];

  let c: any;
  let altas: number;

  function hijo(nombres: string): FormGroup {
    const g = new FormGroup<Record<string, FormControl>>({});
    for (const campo of CAMPOS_HIJO) g.addControl(campo.name, new FormControl(''));
    g.get('nombresHijo')!.setValue(nombres);
    return g;
  }

  beforeEach(() => {
    altas = 0;
    c = Object.create(FormVacanciesV2.prototype);
    for (const m of ['guardarEnServidor', 'centrarPaso', 'pararSondeoCorreo', 'alEntrarPasoCorreo', 'alEntrarPasoArchivos']) {
      c[m] = () => {};
    }
    // 20-nov-2026: la cuenta ya no se crea en el hito sino al «Enviar». Lo que sale en el hito son
    // los robots de antecedentes (y la felicitación): `altas` cuenta esas salidas, y crear la
    // cuenta al navegar es un error.
    c.terminarPrimeraParte = () => { altas++; };
    c.pedirAntecedentes = () => {};
    c.felicitarPrimeraFase = () => {};
    c.asegurarCuentaAcceso = () => { throw new Error('la cuenta la crea terminarPrimeraParte, no irA'); };
    c.cdr = { markForCheck: () => {} };
    c.portal = false;
    c.trasCorreo = null;
    c.pasos = PASOS;
    c.pasoActual = 2;
    c.maxPasoVisto = 3;
    c.problemas = [];
    c.imagenes = {};
    c.subidas = new Set<string>();
    c.listoParaContratacion = false;
    c.camposHijo = CAMPOS_HIJO;
    c.form = new FormGroup({
      barrioFamiliarEmergencia: new FormControl('LA ESPERANZA'),
      elPadreVive: new FormControl('SI'),
      barrioPadre: new FormControl('CENTRO'),
      numHijosDependientes: new FormControl('0'),
      cuidadorHijos: new FormControl(''),
      // `hijos` es un getter del componente sobre este control.
      hijos: new FormArray<FormGroup>([]),
    });
  });

  it('con todo respondido, llegar al hito termina el formulario (no se muestra Tallas)', () => {
    c.irA(3);
    expect(c.pasoActual).toBe(2);
    expect(altas).toBe(1);
  });

  it('un barrio obligatorio vacío en un paso anterior no deja terminar: se queda antes del hito', () => {
    c.form.get('barrioPadre').setValue('');
    c.irA(3);
    expect(c.pasoActual).toBe(2);
    expect(altas).toBe(0);
  });

  it('en «Mis datos» (portal) el hito es un paso más: se muestra y no termina nada', () => {
    c.portal = true;
    c.irA(3);
    expect(c.pasoActual).toBe(3);
    expect(altas).toBe(0);
    expect(c.listoParaContratacion).toBe(true);
  });

  it('la barra de pasos solo muestra la primera parte fuera del portal', () => {
    expect([0, 1, 2, 3].map(i => c.enRecorrido(i))).toEqual([true, true, true, false]);
    c.portal = true;
    expect([0, 1, 2, 3].map(i => c.enRecorrido(i))).toEqual([true, true, true, true]);
  });

  it('un obligatorio oculto por su condición no frena (papá «No» → sin barrio)', () => {
    c.form.get('elPadreVive').setValue('NO');
    c.form.get('barrioPadre').setValue('');
    c.irA(3);
    expect(altas).toBe(1);
  });

  it('con hijos, «¿Quién los cuida?» vacío frena los robots', () => {
    c.form.get('numHijosDependientes').setValue('1');
    c.irA(3);
    expect(altas).toBe(0);

    c.form.get('cuidadorHijos').setValue('ABUELA');
    c.irA(3);
    expect(altas).toBe(1);
  });

  // 20-nov-2026: antes del aviso, de cada hijo solo se pide la fecha de nacimiento (su edad); el
  // resto del detalle (apellidos, sexo, ocupación…) es de la segunda parte y no frena la cuenta.
  const requerido = (ctrl: any) => (ctrl.value ? null : { required: true });
  it('una fila de hijo sin fecha de nacimiento frena los robots', () => {
    const g = hijo('ANA');
    g.get('fechaNacimientoHijo')!.setValidators([requerido]);
    g.get('fechaNacimientoHijo')!.updateValueAndValidity();
    c.form.get('hijos').push(g);
    c.irA(3);
    expect(altas).toBe(0);
  });

  it('un dato de segunda parte del hijo vacío (apellidos) NO frena los robots', () => {
    const g = hijo('ANA');
    g.get('fechaNacimientoHijo')!.setValue('2018-05-01');
    g.get('apellidosHijo')!.setValidators([requerido]);
    g.get('apellidosHijo')!.updateValueAndValidity();
    c.form.get('hijos').push(g);
    c.irA(3);
    expect(altas).toBe(1);
  });

  it('pasar por un paso que no es el hito no encola los robots', () => {
    c.irA(1);
    expect(c.pasoActual).toBe(1);
    expect(altas).toBe(0);
  });

  // 12-nov-2026: el aviso sale en Tallas, no tras Experiencia. 25-nov-2026: fuera del portal el
  // aviso es la pantalla final (`terminarPrimeraParte`).
  it('el fin de la primera parte llega con Tallas, no antes', () => {
    c.irA(1);
    expect(altas).toBe(0);
    c.irA(3);
    expect(altas).toBe(1);
  });

  it('con un obligatorio anterior vacío no sale el aviso de entrevista', () => {
    c.form.get('barrioFamiliarEmergencia').setValue('');
    c.irA(3);
    expect(c.listoParaContratacion).toBe(false);
  });

  it('faltanParaEntrevista: lista foto y caras del documento que no se han capturado ni estaban en la ficha', () => {
    expect(c.faltanParaEntrevista.length).toBe(3);
    c.imagenes = { foto: 'data:image/png;base64,x' };
    c.subidas = new Set(['cedula_frente']);
    expect(c.faltanParaEntrevista).toEqual(['la cara 2 (respaldo) de su documento']);
    c.subidas.add('cedula_reverso');
    expect(c.faltanParaEntrevista).toEqual([]);
  });
});
