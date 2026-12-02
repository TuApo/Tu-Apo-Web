/**
 * Esquema del formulario público de vacantes (versión 2).
 *
 * El formulario viejo tenía las 138 preguntas escritas a mano en una plantilla de 1.475
 * líneas con 40 niveles de anidamiento: agregar un campo obligaba a bucear en ella, y las
 * listas de opciones vivían cableadas en TypeScript, así que cambiar "AMIGO" por "VECINO"
 * exigía recompilar y desplegar.
 *
 * Acá las preguntas son DATOS: cada una declara su tipo, su ayuda, su validación y —cuando
 * es una lista— el CÓDIGO DE CATÁLOGO que se lee de Parametrización. La plantilla es un
 * renderizador genérico. Consecuencias prácticas:
 *   - agregar o mover una pregunta es editar este archivo, no la plantilla;
 *   - cambiar las opciones de una lista NO requiere tocar el código: se hace desde el
 *     módulo de Parametrización y queda auditado ahí (created_at/updated_at/activo).
 *
 * Los `name` son EXACTAMENTE los del formulario raíz: el payload que se envía no cambia,
 * así que el backend y los reportes siguen viendo lo mismo. Los campos añadidos por los
 * RF-009..RF-049 se mapean sobre columnas que `by-document-upsert` YA acepta (las mismas
 * que usa el formulario de contratación), así que tampoco hubo migración de base.
 */

export type TipoCampo =
  | 'texto' | 'textarea' | 'tel' | 'email' | 'numero'
  | 'select' | 'multi' | 'si_no' | 'fecha3' | 'depto' | 'municipio'
  /** RF-009/036: dirección guiada (vía + números + complemento), no texto libre. */
  | 'direccion';

export interface CampoDef {
  name: string;
  label: string;
  tipo: TipoCampo;
  /** Código de catálogo en Parametrización. Es la única fuente de las opciones. */
  cat?: string;
  /** Lista fija: solo para respuestas que no son parametrizables (Sí/No). */
  fijas?: { codigo: string; descripcion: string }[];
  ayuda?: string;
  req?: boolean;
  regla?: 'cedula' | 'celular' | 'nombre' | 'email' | 'empresa' | 'documento'
        | 'usuarioCorreo' | 'dominioCorreo' | 'telefonoInternacional';
  maxlength?: number;
  /** Para `depto`: nombre del campo municipio que alimenta. */
  alimenta?: string;
  /** Se muestra solo si otro campo tiene alguno de estos valores. */
  siCampo?: string;
  siValor?: string[];
  /**
   * Como `siValor`, pero para campos `multi`: se cumple si el ARRAY del campo disparador
   * contiene alguno de estos códigos. `siValor` compara el valor convertido a texto, que en
   * un multi es "A,B,C" y no casa nunca.
   */
  siContiene?: string[];
  /**
   * RF-031: se muestra solo si el campo disparador YA tiene respuesta y esa respuesta NO
   * está en la lista. Sirve para "todo lo que no sea 'toda la vida'", que con `siValor`
   * obligaría a enumerar el catálogo entero y a tocarlo cada vez que se añade una opción.
   */
  siNoValor?: string[];
  /** Ocupa la fila completa en escritorio. */
  ancho?: 'completo';
  /**
   * Solo en CAMPOS_HIJO: 2 = se pide en «Datos de sus hijos» (segunda parte, después del aviso de
   * entrevista); sin marca = en el paso «Hijos» de la primera parte (hoy, solo la fecha de nacimiento).
   * 20-nov-2026.
   */
  fase?: 2;
  /**
   * Bloquea pegar, soltar y autocompletar. Solo para los dos campos del documento: una
   * cédula mal tecleada y confirmada con Ctrl+V es una ficha que no se puede volver a
   * encontrar.
   */
  sinPegar?: boolean;
}

export interface PasoDef {
  clave: string;
  titulo: string;
  ayuda?: string;
  campos: CampoDef[];
  /** Pasos con comportamiento propio que el renderizador genérico no cubre. */
  especial?: 'autorizacion' | 'identificacion' | 'foto' | 'identidad' | 'correo' | 'hijos' | 'hijosDetalle' | 'hermanos' | 'documentos' | 'revisar';
  /**
   * La sección no aparece (ni en la barra ni al avanzar) si, con lo ya respondido, ninguna de sus
   * preguntas aplica. Para las secciones de la segunda parte (20-nov-2026).
   */
  saltarSiVacio?: boolean;
  /**
   * Puntos del recorrido con consecuencia propia:
   *  - 'cuenta': al LLEGAR a este paso (con los anteriores completos) termina la PRIMERA PARTE:
   *    sale «¡FELICITACIONES! YA ESTÁS LISTO PARA TU ENTREVISTA.», se encolan los robots de
   *    antecedentes y empieza la segunda parte. El nombre es histórico: hasta el 20-nov-2026 aquí
   *    también se creaba la cuenta de tesoro.tuapo.co; desde entonces se crea al «Enviar».
   */
  hito?: 'cuenta';
}

const SI_NO = [
  { codigo: 'SI', descripcion: 'Sí' },
  { codigo: 'NO', descripcion: 'No' },
];

/**
 * Nivel educativo del hijo (ficha técnica, req. 13). Lista fija porque aún no hay catálogo en
 * Parametrización; mismos códigos que la entrevista de TesoroApp (sin tildes: el guardado las quita).
 */
const NIVELES_EDUCATIVOS_HIJO = ['PREESCOLAR', 'PRIMARIA', 'SECUNDARIA', 'TECNICO O TECNOLOGO', 'UNIVERSITARIO', 'NINGUNO']
  .map(codigo => ({ codigo, descripcion: codigo.charAt(0) + codigo.slice(1).toLowerCase() }));


/**
 * RF-013: dominios de correo más usados por los candidatos. Es una lista fija a propósito
 * —no un catálogo— porque no es una regla de negocio que Parametrización deba mantener:
 * son los buzones que existen en el mundo. "Otro" abre un campo para escribirlo.
 */
export const DOMINIOS_CORREO = [
  { codigo: 'gmail.com', descripcion: 'gmail.com' },
  { codigo: 'hotmail.com', descripcion: 'hotmail.com' },
  { codigo: 'hotmail.es', descripcion: 'hotmail.es' },
  { codigo: 'outlook.com', descripcion: 'outlook.com' },
  { codigo: 'outlook.es', descripcion: 'outlook.es' },
  { codigo: 'yahoo.com', descripcion: 'yahoo.com' },
  { codigo: 'yahoo.es', descripcion: 'yahoo.es' },
  { codigo: 'live.com', descripcion: 'live.com' },
  { codigo: 'icloud.com', descripcion: 'icloud.com' },
  { codigo: 'OTRO', descripcion: 'Otro (lo escribo yo)' },
];

/**
 * RF-011: indicativo de país del WhatsApp. Colombia por defecto —es el caso del 99 % de los
 * candidatos— y con él la validación sigue siendo la de celular colombiano; con cualquier
 * otro indicativo se acepta un número internacional de 6 a 14 dígitos.
 */
export const INDICATIVOS_PAIS = [
  { codigo: '57', descripcion: 'Colombia (+57)' },
  { codigo: '58', descripcion: 'Venezuela (+58)' },
  { codigo: '593', descripcion: 'Ecuador (+593)' },
  { codigo: '51', descripcion: 'Perú (+51)' },
  { codigo: '55', descripcion: 'Brasil (+55)' },
  { codigo: '56', descripcion: 'Chile (+56)' },
  { codigo: '54', descripcion: 'Argentina (+54)' },
  { codigo: '52', descripcion: 'México (+52)' },
  { codigo: '507', descripcion: 'Panamá (+507)' },
  { codigo: '506', descripcion: 'Costa Rica (+506)' },
  { codigo: '1', descripcion: 'Estados Unidos / Canadá (+1)' },
  { codigo: '34', descripcion: 'España (+34)' },
];

/**
 * RF-009: vías de una dirección colombiana. Las cuatro últimas no llevan la numeración
 * "# 12-30" —una vereda o un kilómetro no tienen placa—, así que el widget cambia de forma
 * y pide una sola descripción.
 */
export const VIAS_DIRECCION = [
  { codigo: 'CALLE', descripcion: 'Calle' },
  { codigo: 'CARRERA', descripcion: 'Carrera' },
  { codigo: 'DIAGONAL', descripcion: 'Diagonal' },
  { codigo: 'TRANSVERSAL', descripcion: 'Transversal' },
  { codigo: 'AVENIDA', descripcion: 'Avenida' },
  { codigo: 'AVENIDA CALLE', descripcion: 'Avenida Calle' },
  { codigo: 'AVENIDA CARRERA', descripcion: 'Avenida Carrera' },
  { codigo: 'CIRCUNVALAR', descripcion: 'Circunvalar' },
  { codigo: 'MANZANA', descripcion: 'Manzana' },
  { codigo: 'VEREDA', descripcion: 'Vereda' },
  { codigo: 'KILÓMETRO', descripcion: 'Kilómetro' },
  { codigo: 'OTRA', descripcion: 'Otra' },
];

/** Vías sin numeración de placa: se piden con un solo campo de descripción. */
export const VIAS_SIN_NUMERO = ['VEREDA', 'KILÓMETRO', 'OTRA'];

/**
 * RF-014/015/016: el GRADO se guarda con el código del catálogo
 * CATALOGO_NIVELES_ESCOLARIDAD ('1'..'11', 'SIN ESTUDIOS', 'OTROS') —que es lo que
 * consumen la base y los reportes— pero se MUESTRA con el nombre que usa la gente.
 * "Sin estudio" va primero y "Otros" de último.
 */
export const GRADO_LABEL: Record<string, string> = {
  'SIN ESTUDIOS': 'Sin estudio',
  '1': 'Primero', '2': 'Segundo', '3': 'Tercero', '4': 'Cuarto', '5': 'Quinto',
  '6': 'Sexto', '7': 'Séptimo', '8': 'Octavo', '9': 'Noveno', '10': 'Décimo',
  '11': 'Undécimo', 'OTROS': 'Otros (estudios después del colegio)',
};

export const GRADO_ORDEN = [
  'SIN ESTUDIOS', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', 'OTROS',
];

/** RF-017: niveles de educación superior; aparecen al elegir "Otros" en el grado. */
export const NIVELES_SUPERIORES = [
  { codigo: 'TÉCNICO', descripcion: 'Técnico' },
  { codigo: 'TECNÓLOGO', descripcion: 'Tecnólogo' },
  { codigo: 'PROFESIONAL', descripcion: 'Profesional' },
  { codigo: 'ESPECIALIZACIÓN', descripcion: 'Especialización' },
  { codigo: 'MAESTRÍA', descripcion: 'Maestría' },
  { codigo: 'DOCTORADO', descripcion: 'Doctorado' },
  { codigo: 'CURSO / DIPLOMADO', descripcion: 'Curso / Diplomado' },
  { codigo: 'CERTIFICACIÓN', descripcion: 'Certificación' },
  { codigo: 'OTRO', descripcion: 'Otro' },
];

/**
 * «Título obtenido» sale del GRADO (pedido de Selección, 2026-11-28). Era texto libre y la ficha
 * técnica, la social y Minerva imprimían lo que la persona escribiera. Es el ÚLTIMO título que ya
 * obtuvo, no el del grado que eligió (corrección del usuario, 11-28 tarde):
 *   - de primero a quinto: «TRANSICIÓN», fijo (lo último terminado es el preescolar);
 *   - de sexto a undécimo: «PRIMARIA», fijo (también con undécimo, así lo pidió el usuario);
 *   - con «Otros» (estudió después del colegio): se elige de TITULOS_COLOMBIA, que empieza por
 *     «Bachiller»; sin texto libre;
 *   - con «Sin estudio» no se pregunta. Sin nota de ayuda bajo el campo (pedido del usuario).
 * Solo aplica a quien YA no estudia: quien estudia hoy responde «¿Qué está estudiando?», que va a
 * la misma columna `titulo_obtenido`.
 */
export const TITULO_TRANSICION = { codigo: 'TRANSICIÓN', descripcion: 'Transición' };
export const TITULO_PRIMARIA = { codigo: 'PRIMARIA', descripcion: 'Primaria' };

/** Títulos que se otorgan en Colombia (media, formación para el trabajo, SENA y educación superior). */
export const TITULOS_COLOMBIA = [
  { codigo: 'BACHILLER', descripcion: 'Bachiller' },
  { codigo: 'BACHILLER TÉCNICO', descripcion: 'Bachiller técnico (comercial, agropecuario, industrial…)' },
  { codigo: 'NORMALISTA SUPERIOR', descripcion: 'Normalista superior' },
  { codigo: 'OPERARIO', descripcion: 'Operario (SENA)' },
  { codigo: 'AUXILIAR', descripcion: 'Auxiliar (SENA o instituto)' },
  { codigo: 'TÉCNICO LABORAL', descripcion: 'Técnico laboral (SENA o instituto)' },
  { codigo: 'TÉCNICO PROFESIONAL', descripcion: 'Técnico profesional (institución de educación superior)' },
  { codigo: 'TECNÓLOGO', descripcion: 'Tecnólogo' },
  { codigo: 'PROFESIONAL UNIVERSITARIO', descripcion: 'Profesional universitario' },
  { codigo: 'LICENCIADO', descripcion: 'Licenciado (docente)' },
  { codigo: 'ESPECIALISTA', descripcion: 'Especialista (especialización)' },
  { codigo: 'MAGÍSTER', descripcion: 'Magíster (maestría)' },
  { codigo: 'DOCTOR', descripcion: 'Doctor (doctorado)' },
];

const sinTildes = (x: unknown) =>
  String(x ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();

/** El título que impone el grado (1-5 → Transición, 6-11 → Primaria), o null si no lo impone. */
export function tituloFijoDelGrado(grado: unknown): { codigo: string; descripcion: string } | null {
  const g = String(grado ?? '').trim();
  if (!/^\d{1,2}$/.test(g)) return null;
  const n = Number(g);
  if (n >= 1 && n <= 5) return TITULO_TRANSICION;
  if (n >= 6 && n <= 11) return TITULO_PRIMARIA;
  return null;
}

/** ¿Con este grado se pregunta el título? Con un grado de colegio o con «Otros»; con «Sin estudio», no. */
export function gradoPideTitulo(grado: unknown): boolean {
  return !!tituloFijoDelGrado(grado) || sinTildes(grado) === 'OTROS';
}

/**
 * Un título guardado -> la opción de TITULOS_COLOMBIA que le toca, o '' si no es ninguna. La
 * Entrevista de TesoroApp guarda sin tildes ("TECNOLOGO"); el texto libre de antes («técnico en
 * sistemas») no es una opción y queda para volver a elegir.
 */
export function tituloDeLista(v: unknown): string {
  const t = sinTildes(v) === 'BACHILLER ACADEMICO' ? 'BACHILLER' : sinTildes(v);   // opción de la primera versión
  if (!t) return '';
  return TITULOS_COLOMBIA.find(o => sinTildes(o.codigo) === t || sinTildes(o.descripcion) === t)?.codigo ?? '';
}

/**
 * `estudios_extra` guardado -> la opción de NIVELES_SUPERIORES que le toca, o '' si no casa con
 * ninguna. La Entrevista de TesoroApp guarda sin tildes ("TECNOLOGO") y el formulario viejo dejaba
 * varias marcas ("NINGUNA,TÉCNICO"): precargado tal cual, el select se veía vacío pero el control
 * tenía valor, así que el "obligatorio con Otros" se daba por cumplido sin una opción elegida.
 */
export function nivelSuperiorDeEstudiosExtra(v: unknown): string {
  const plano = (x: unknown) =>
    String(x ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
  for (const pieza of String(v ?? '').split(',')) {
    const op = NIVELES_SUPERIORES.find(n => plano(n.codigo) === plano(pieza));
    if (op) return op.codigo;
  }
  return '';
}

/**
 * Mensaje al completar la PRIMERA FASE (20-nov-2026, requerimiento de Selección): los datos que
 * necesita para pasar a entrevista son los obligatorios de los pasos anteriores al hito
 * (`hito: 'cuenta'`, que desde el 20-nov-2026 vuelve a ser Tallas: el aviso sale después de la
 * Evaluación ocupacional). Texto literal del requerimiento.
 */
export const MENSAJE_LISTO_ENTREVISTA = '¡FELICITACIONES! YA ESTÁS LISTO PARA TU ENTREVISTA.';

/** Respuesta de "¿hace cuánto vive en la zona?" que hace innecesaria la anterior (RF-031). */
export const VIVE_DE_TODA_LA_VIDA = ['TODO LA VIDA', 'TODA LA VIDA'];

export const PASOS: PasoDef[] = [
  // ─────────────────────────────────────────────────────────────────────────
  {
    clave: 'autorizacion',
    titulo: 'Autorización de datos',
    ayuda: 'Lea y acepte para poder continuar.',
    especial: 'autorizacion',
    campos: [
      {
        name: 'fuenteVacante', label: '¿Cómo se enteró de la vacante?', tipo: 'select',
        cat: 'CATALOGO_MARKETING', req: true, ancho: 'completo',
      },
      {
        name: 'oficina', label: '¿Cuál oficina le queda más cerca?', tipo: 'select',
        cat: 'OFICINAS', req: true, ancho: 'completo',
        ayuda: 'Es la oficina donde se va a presentar. Elija la que le quede más cómoda para ir.',
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  {
    clave: 'identificacion',
    titulo: '¿Ya se registró antes?',
    ayuda: 'Si ya nos dejó sus datos, los traemos y no los vuelve a escribir.',
    especial: 'identificacion',
    // Sin campos propios: el documento y el correo que se tecleen aquí se copian a los
    // controles que ya existen en "Sus datos personales". Duplicarlos como controles
    // nuevos obligaría a mantener dos fuentes de la misma respuesta.
    campos: [],
  },

  // ─────────────────────────────────────────────────────────────────────────
  // El documento va solo y de primero: es la llave de la ficha y lo que necesita la foto
  // de perfil —el paso siguiente— para guardarse en el momento (RF-021).
  {
    clave: 'documento',
    titulo: 'Su número de documento',
    ayuda: 'Escríbalo igual a como aparece en el documento, sin puntos ni espacios.',
    campos: [
      { name: 'tipoDoc', label: 'Tipo de documento', tipo: 'select', cat: 'TIPOS_IDENTIFICACION', req: true },
      {
        name: 'numeroCedula', label: 'Número de documento', tipo: 'tel', req: true,
        regla: 'documento', maxlength: 15, ayuda: 'Solo números, sin puntos ni espacios.',
        sinPegar: true,
      },
      {
        name: 'numeroCedula2', label: 'Confirme el número de documento', tipo: 'tel', req: true,
        maxlength: 15, sinPegar: true, ayuda: 'Escríbalo otra vez. No se puede pegar.',
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  // La foto de perfil es dato de primera: vivía al cierre y quien abandonaba a mitad dejaba
  // una ficha sin cara. Aquí ya hay documento, así que se sube apenas se captura.
  {
    clave: 'foto',
    titulo: 'Su foto',
    ayuda: 'De frente y con la cara despejada. La necesitamos para su entrevista. Puede tomarla con la cámara o subir una que ya tenga.',
    especial: 'foto',
    campos: [],
  },

  // ─────────────────────────────────────────────────────────────────────────
  {
    clave: 'personales',
    titulo: 'Sus datos personales',
    ayuda: 'Escríbalos igual a como aparecen en el documento.',
    campos: [
      { name: 'pApellido', label: 'Primer apellido', tipo: 'texto', req: true, regla: 'nombre' },
      { name: 'sApellido', label: 'Segundo apellido', tipo: 'texto', regla: 'nombre', ayuda: 'Déjelo vacío si no tiene.' },
      { name: 'pNombre', label: 'Primer nombre', tipo: 'texto', req: true, regla: 'nombre' },
      { name: 'sNombre', label: 'Segundo nombre', tipo: 'texto', regla: 'nombre' },
      { name: 'genero', label: 'Sexo', tipo: 'select', cat: 'SEXO', req: true },
      {
        name: 'rh', label: 'Tipo de sangre (RH)', tipo: 'select', cat: 'RH', req: true,
        ayuda: 'Si no lo sabe, se confirma en el examen médico.',
      },
      // RF-013: el correo se pide partido. El usuario NO admite "@": si se escribe, se
      // quita y se avisa en pantalla, que es justo el error que más fichas dejaba sin
      // buzón al que mandar la citación.
      {
        name: 'correoUsuario', label: 'Correo · lo que va ANTES de la @', tipo: 'texto', req: true,
        regla: 'usuarioCorreo', maxlength: 64,
        ayuda: 'Solo su usuario. Ejemplo: si su correo es juan.perez@gmail.com, escriba juan.perez',
      },
      {
        name: 'correoDominio', label: 'Correo · lo que va DESPUÉS de la @', tipo: 'select',
        fijas: DOMINIOS_CORREO, req: true,
        ayuda: 'Si no tiene correo, use el de un familiar: ahí llegan las citaciones.',
      },
      {
        name: 'correoDominioOtro', label: 'Escriba el dominio', tipo: 'texto', req: true,
        regla: 'dominioCorreo', maxlength: 64, siCampo: 'correoDominio', siValor: ['OTRO'],
        ayuda: 'Sin la @. Ejemplo: miempresa.com.co',
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  // Confirmación del correo (2026-11-04): OBLIGATORIA. Al entrar se le envía un código al
  // correo que acaba de escribir; sin escribirlo (o sin pulsar el botón del correo) no avanza.
  // Es a donde le llegan la citación y sus datos de acceso: un correo mal escrito es una
  // persona a la que no hay cómo avisarle. No se pide si entró con el código de acceso que le
  // llegó a ese mismo correo, ni si ya lo había confirmado antes.
  {
    clave: 'correo',
    titulo: 'Confirme su correo',
    ayuda: 'Le enviamos un código de 6 números. Escríbalo aquí o pulse el botón del correo.',
    especial: 'correo',
    campos: [],
  },

  // ─────────────────────────────────────────────────────────────────────────
  // RF-020: la cédula se pide ACÁ, al principio, y bloquea el avance. Antes vivía en
  // el paso 17 y se podía recorrer casi todo el formulario sin haberla cargado; como es el
  // insumo de selección y afiliación, quien abandonaba dejaba una ficha inservible.
  {
    clave: 'identidad',
    titulo: 'Foto de su documento',
    ayuda: 'Las dos caras, con buena luz y sin reflejos. Sin ellas no podemos hacerle la entrevista: si no lo tiene a mano, siga y súbalas antes de ir a la oficina.',
    especial: 'identidad',
    campos: [],
  },

  // ─────────────────────────────────────────────────────────────────────────
  {
    clave: 'nacimiento',
    titulo: 'Dónde nació y dónde sacó el documento',
    ayuda: 'Elija primero el departamento y después el municipio.',
    campos: [
      { name: 'departamentoNacimiento', label: 'Departamento donde nació', tipo: 'depto', alimenta: 'municipioNacimiento', req: true },
      { name: 'municipioNacimiento', label: 'Municipio donde nació', tipo: 'municipio', req: true },
      { name: 'fechaNacimiento', label: 'Fecha de nacimiento', tipo: 'fecha3', req: true, ancho: 'completo' },
      { name: 'departamentoExpedicionCC', label: 'Departamento de expedición', tipo: 'depto', alimenta: 'municipioExpedicionCC', req: true },
      { name: 'municipioExpedicionCC', label: 'Municipio de expedición', tipo: 'municipio', req: true },
      {
        name: 'fechaExpedicionCC', label: 'Fecha de expedición del documento', tipo: 'fecha3', req: true,
        ancho: 'completo', ayuda: 'Está en el respaldo del documento.',
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  {
    clave: 'residencia',
    titulo: 'Dónde vive y cómo lo ubicamos',
    ayuda: 'Necesitamos poder llamarlo para la citación.',
    campos: [
      { name: 'departamento', label: 'Departamento donde vive', tipo: 'depto', alimenta: 'ciudad', req: true },
      { name: 'ciudad', label: 'Municipio donde vive', tipo: 'municipio', req: true },
      {
        name: 'direccionResidencia', label: 'Dirección de residencia', tipo: 'direccion', req: true,
        ancho: 'completo',
        // La dirección que sirve es la del recibo, no la que la persona recuerda: es la que
        // encuentra el mensajero y la que cuadra con la ruta.
        ayuda: 'Escríbala como aparece en su recibo de servicio público (luz, agua o gas).',
      },
      { name: 'zonaResidencia', label: '¿En qué barrio o vereda vive?', tipo: 'texto', req: true },
      {
        name: 'tiempoResidenciaZona', label: '¿Hace cuánto vive en la zona?', tipo: 'select',
        cat: 'HACE_CUENTO_ZONA', req: true,
        ayuda: 'Si siempre ha vivido ahí, elija "toda la vida" y no le pedimos la dirección anterior.',
      },
      { name: 'numCelular', label: 'Número de celular', tipo: 'tel', req: true, regla: 'celular', maxlength: 10, ayuda: '10 números que empiezan por 3.' },
      // Casi siempre el WhatsApp es el mismo celular. Preguntarlo evita teclear dos veces
      // diez dígitos —y evita la errata que deja la citación sin llegar—.
      {
        name: 'whatsappIgualCelular', label: '¿Su WhatsApp es ese mismo número?', tipo: 'si_no',
        fijas: SI_NO, req: true, ancho: 'completo',
      },
      // RF-011: el WhatsApp lleva indicativo de país. Con +57 se valida como celular
      // colombiano; con cualquier otro, como número internacional.
      {
        name: 'indicativoWha', label: 'WhatsApp · país', tipo: 'select', fijas: INDICATIVOS_PAIS,
        req: true, siCampo: 'whatsappIgualCelular', siValor: ['NO'],
      },
      {
        name: 'numWha', label: 'Número de WhatsApp', tipo: 'tel', req: true,
        regla: 'telefonoInternacional', maxlength: 14,
        siCampo: 'whatsappIgualCelular', siValor: ['NO'],
        ayuda: 'Sin el indicativo: ese va en la lista de al lado.',
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  // El título NO cambia aunque el paso ya pregunte más que el estado civil: ms-hr
  // (EstadoFormularioServiceTest) compara clave y título de cada paso con este esquema, y los lee
  // con una expresión que espera `titulo:` en la línea justo debajo de `clave:` (sin comentarios).
  {
    clave: 'pareja',
    titulo: 'Estado civil',
    ayuda: 'Cuéntenos con quién vive. Si vive en pareja, le pedimos unos datos más.',
    campos: [
      // Catálogo ESTADOS_CIVILES, no ESTADO_CIVIL: son dos meta tablas distintas para lo
      // mismo. La segunda solo tiene tres valores (SOLTERO / CASADO / UNION_LIBRE) y su
      // vocabulario largo no lo reconoce el resto del sistema —`CruceMapper` descarta en
      // silencio lo que no sean los códigos de dos letras—. Esta es la que ya usan el 90 %
      // del histórico, el cruce, TesoroApp y el formulario de contratación.
      { name: 'estadoCivil', label: 'Estado civil', tipo: 'select', cat: 'ESTADOS_CIVILES', req: true, ancho: 'completo' },
      // 20-nov-2026 (requerimiento de Selección: datos para pasar a entrevista): «¿Con quién vive?»
      // y «¿Cómo considera su relación familiar?» son de la primera fase, así que van ANTES del
      // hito (Evaluación). Vivían en «Su hogar» (paso 20) y en «Evaluación ocupacional» (paso 14).
      // Mismos `name`: el payload no cambia.
      { name: 'conQuienViveChecks', label: '¿Con quién vive?', tipo: 'multi', cat: 'CATALOGO_CON_QUIEN_VIVE', req: true, ancho: 'completo' },
      { name: 'relacionFamiliar', label: '¿Cómo es su relación familiar?', tipo: 'select', cat: 'RELACION_FAMILIAR', req: true, ancho: 'completo' },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  {
    clave: 'hijos',
    titulo: 'Hijos',
    ayuda: 'Si no tiene hijos que dependan de usted, elija 0.',
    especial: 'hijos',
    campos: [
      { name: 'numHijosDependientes', label: '¿Cuántos hijos dependen de usted?', tipo: 'select', cat: 'NUMERO_HIJOS', req: true, ancho: 'completo' },
      // 11-nov-2026: obligatorio con hijos. La Entrevista lo exige («Quién los cuida») y, si
      // llegaba vacío, la entrevista no quedaba como realizada hasta preguntarlo en la oficina.
      { name: 'cuidadorHijos', label: '¿Quién los cuida mientras usted trabaja?', tipo: 'select', cat: 'CUIDADOR_HIJOS', req: true, siCampo: 'numHijosDependientes', siValor: ['@MAYOR_QUE_CERO'], ancho: 'completo' },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  {
    clave: 'estudios',
    titulo: 'Estudios',
    ayuda: 'Cuéntenos hasta dónde estudió.',
    campos: [
      // RF-014/015/016: la pregunta es por el GRADO, con nombres legibles y "Sin estudio"
      // de primero. El valor que se guarda sigue siendo el código del catálogo.
      {
        name: 'escolaridad', label: 'Grado(s) de escolaridad', tipo: 'select', cat: '@GRADOS',
        req: true, ancho: 'completo',
        ayuda: 'El último grado que aprobó. Si estudió después del colegio, elija "Otros".',
      },

      { name: 'estudiaActualmente', label: '¿Estudia actualmente?', tipo: 'si_no', fijas: SI_NO, req: true, ancho: 'completo' },

      // 20-nov-2026: el detalle (qué estudia o qué título tiene, dónde y en qué año, y el nivel
      // superior si eligió «Otros») se pide en «Detalle de sus estudios», en la segunda parte.
      // Sigue colgando de "¿Estudia actualmente?" y del grado, que se responden aquí.
      // Las seis van a las MISMAS columnas (`titulo_obtenido`, `institucion`,
      // `anio_finalizacion`): la formación es una sola fila y `estudia_actualmente` es lo
      // que dice si está en curso o cerrada.


      // RF-038: "Estudios adicionales" se retiró. Clasificaba con el MISMO catálogo que el
      // grado, así que era la misma pregunta hecha dos veces en la misma pantalla.
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  {
    clave: 'experiencia',
    titulo: 'Experiencia laboral',
    ayuda: 'Cuéntenos qué sabe hacer en flores. Si nunca ha trabajado formalmente, elija "No".',
    // 12-nov-2026: este paso ya NO es el hito de «Ya tenemos lo necesario». Desde el 17-nov-2026
    // el aviso (con la cuenta y los robots) sale al llegar al paso siguiente, Evaluación.
    campos: [
      { name: 'experienciaLaboral', label: '¿Tiene experiencia laboral?', tipo: 'si_no', fijas: SI_NO, req: true, ancho: 'completo' },
      // 20-nov-2026 (requerimiento de Selección: datos para pasar a entrevista): de cada empresa son
      // OBLIGATORIOS nombre, cargo, tiempo laborado, fecha y motivo de retiro, y van de primeros.
      // Lo demás de la empresa (teléfono, ubicación, jefe), las labores y si trabaja hoy se piden en
      // «Detalle de su experiencia», en la segunda parte.
      { name: 'nombreEmpresa1', label: 'Última empresa donde trabajó', tipo: 'texto', req: true, siCampo: 'experienciaLaboral', siValor: ['SI'] },
      // RF-043: el cargo del CANDIDATO, distinto del cargo del jefe.
      { name: 'cargoEmpresa1', label: 'Labor o cargo que desempeñaba USTED', tipo: 'texto', req: true, siCampo: 'experienciaLaboral', siValor: ['SI'] },
      // Ficha técnica, req. 17 (2026-10-22): la duración de cada experiencia.
      { name: 'tiempoTrabajado1', label: '¿Cuánto tiempo trabajó ahí?', tipo: 'texto', maxlength: 50, req: true, siCampo: 'experienciaLaboral', siValor: ['SI'], ayuda: 'Ejemplo: 1 año 6 meses.' },
      { name: 'fechaRetiro1', label: 'Fecha de retiro', tipo: 'fecha3', req: true, siCampo: 'experienciaLaboral', siValor: ['SI'], ancho: 'completo' },
      { name: 'motivoRetiro1', label: 'Motivo del retiro', tipo: 'select', cat: 'CATALOGO_MOTIVOS_RETIRO', req: true, siCampo: 'experienciaLaboral', siValor: ['SI'] },
      // Ficha técnica, req. 14 (2026-10-22): la ficha imprime los DOS últimos trabajos. La segunda
      // cuelga de su propio "sí", que a su vez solo se ve con experiencia: al ocultarse el "sí" se
      // vacía y arrastra a los de abajo (`refrescarCondicionales` recorre en este orden).
      { name: 'otraExperiencia', label: '¿Trabajó en otra empresa antes de esa?', tipo: 'si_no', fijas: SI_NO, siCampo: 'experienciaLaboral', siValor: ['SI'], ancho: 'completo' },
      // 20-nov-2026: los mismos cinco datos obligatorios que la primera empresa, si dijo que sí.
      { name: 'nombreEmpresa2', label: 'Empresa anterior', tipo: 'texto', req: true, siCampo: 'otraExperiencia', siValor: ['SI'] },
      { name: 'cargoEmpresa2', label: 'Labor o cargo que desempeñaba USTED', tipo: 'texto', req: true, siCampo: 'otraExperiencia', siValor: ['SI'] },
      { name: 'tiempoTrabajado2', label: '¿Cuánto tiempo trabajó ahí?', tipo: 'texto', maxlength: 50, req: true, siCampo: 'otraExperiencia', siValor: ['SI'], ayuda: 'Ejemplo: 8 meses.' },
      { name: 'fechaRetiro2', label: 'Fecha de retiro', tipo: 'fecha3', req: true, siCampo: 'otraExperiencia', siValor: ['SI'], ancho: 'completo' },
      { name: 'motivoRetiro2', label: 'Motivo del retiro', tipo: 'select', cat: 'CATALOGO_MOTIVOS_RETIRO', req: true, siCampo: 'otraExperiencia', siValor: ['SI'] },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  // RF-049: la evaluación ocupacional dejó de ser opcional. Es un paso propio y TODAS sus
  // preguntas son obligatorias; el backend además rechaza el envío final si alguna de las
  // cinco que gatea `by-document-upsert` llega vacía.
  //
  // "Rendimiento" y su justificación se trajeron acá desde el paso de experiencia: allá
  // colgaban de "¿tiene experiencia laboral?", así que quien contestaba "No" no las veía
  // —y el envío final habría chocado contra esa misma validación del backend—.
  {
    clave: 'evaluacion',
    titulo: 'Evaluación ocupacional',
    // 20-nov-2026 (pedido del usuario): el aviso «¡Felicitaciones! Ya estás listo para tu entrevista»
    // y los robots salen DESPUÉS de este paso (el hito volvió a Tallas): la evaluación es lo último
    // de la primera parte. El envío final también la exige (ms-hr rechaza `formulario_completo` sin ella).
    ayuda: 'Es lo último antes de su entrevista. Responda con sus palabras: no hay respuestas malas.',
    campos: [
      // «¿Cómo es su relación familiar?» se pasó a «Estado civil» el 20-nov-2026: es de la
      // primera fase (antes del hito).
      { name: 'rendimiento', label: '¿Cómo considera su desempeño en el trabajo?', tipo: 'select', cat: 'DESEMPENO', req: true },
      { name: 'porqueRendimiento', label: '¿Por qué se da esa calificación?', tipo: 'texto', req: true },
      { name: 'porqueLofelicitarian', label: '¿Por qué motivos lo han felicitado?', tipo: 'textarea', req: true, ancho: 'completo' },
      { name: 'malentendido', label: '¿Ha tenido alguna situación conflictiva en un trabajo?', tipo: 'textarea', req: true, ancho: 'completo', ayuda: 'Si nunca ha tenido una, escríbalo así.' },
      { name: 'actividadesDi', label: '¿Está dispuesto a realizar actividades diferentes al cargo?', tipo: 'si_no', fijas: SI_NO, req: true },
      { name: 'motivacion', label: '¿Cuál es su motivación para trabajar?', tipo: 'textarea', req: true, ancho: 'completo' },
      { name: 'experienciaSignificativa', label: 'Mencione una experiencia significativa en su trabajo', tipo: 'textarea', req: true, ancho: 'completo' },
      { name: 'expectativasVidaChecks', label: '¿Cuáles son sus expectativas de vida?', tipo: 'multi', cat: 'EXPECTATIVAS_VIDA', req: true, ancho: 'completo' },
      {
        name: 'expectativasOtro', label: '¿Cuál otra?', tipo: 'texto', req: true, ancho: 'completo',
        siCampo: 'expectativasVidaChecks', siContiene: ['OTRO'],
      },
      { name: 'practicaDeportes', label: '¿Practica algún deporte?', tipo: 'si_no', fijas: SI_NO },
      { name: 'cualDeporte', label: '¿Cuál deporte?', tipo: 'texto', siCampo: 'practicaDeportes', siValor: ['SI'] },
      { name: 'aficiones', label: 'Aficiones o pasatiempos', tipo: 'texto', ancho: 'completo' },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  {
    clave: 'tallas',
    titulo: 'Tallas de dotación',
    ayuda: 'Las tallas se muestran según el sexo que registró.',
    // Hito (20-nov-2026, pedido del usuario): al LLEGAR aquí con todo lo anterior completo
    // —Evaluación incluida— termina la primera parte: sale «¡FELICITACIONES! YA ESTÁS LISTO PARA TU
    // ENTREVISTA.» y se encolan los robots de antecedentes (`irA` → `pasosAnterioresCompletos`; quien
    // llega saltando con la barra de pasos los recibe al completar). Del 17 al 20-nov el hito estuvo
    // en Evaluación; la cuenta de tesoro.tuapo.co ya no se crea aquí sino al «Enviar».
    hito: 'cuenta',
    campos: [
      { name: 'tallaChaqueta', label: 'Talla de chaqueta', tipo: 'select', cat: '@TALLA_CHAQUETA', req: true },
      { name: 'tallaPantalon', label: 'Talla de pantalón', tipo: 'select', cat: '@TALLA_PANTALON', req: true },
      { name: 'tallaCamisa', label: 'Talla de camisa', tipo: 'select', cat: '@TALLA_CAMISA', req: true },
      // Por sexo, como las prendas (DOTACION_TALLA): TALLAS_CALZADO no tiene 34, 38, 43 ni 45,
      // y quien calza 38 tenía que elegir otra talla (2026-11-04).
      { name: 'tallaCalzado', label: 'Talla de calzado', tipo: 'select', cat: '@TALLA_CALZADO', req: true },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  // 17-nov-2026 (pedido del usuario): Emergencia y Padres van JUSTO DESPUÉS de Tallas, y la cuenta
  // (`hito: 'cuenta'` → POST /auth/register) y los robots salen antes, al llegar a Evaluación
  // ocupacional. Deshace en parte lo del 11-nov, que las había puesto antes para que la cuenta
  // saliera con el barrio del contacto y de los padres ya respondido: ahora esos datos se piden
  // después. Un borrador o una ficha guardados con el orden anterior no retoman por número a
  // ciegas (`pasosDelBorrador`, `pasoParaRetomar`).
  {
    clave: 'emergencia',
    titulo: 'A quién llamamos en una emergencia',
    ayuda: 'Debe ser otra persona, no usted mismo.',
    campos: [
      // RF-033: nombre y apellido separados.
      { name: 'nombresFamiliarEmergencia', label: 'Nombres del contacto', tipo: 'texto', req: true, regla: 'nombre' },
      { name: 'apellidosFamiliarEmergencia', label: 'Apellidos del contacto', tipo: 'texto', req: true, regla: 'nombre' },
      { name: 'parentescoFamiliarEmergencia', label: '¿Qué es suyo?', tipo: 'select', cat: 'PARENTESCOS_FAMILIARES', req: true },
      { name: 'telefonoFamiliarEmergencia', label: 'Teléfono', tipo: 'tel', req: true, regla: 'celular', maxlength: 10 },
      { name: 'ocupacionFamiliar_Emergencia', label: '¿A qué se dedica?', tipo: 'select', req: true, cat: 'OCUPACIONES' },
      // RF-035: ubicación estructurada. RF-034: la etiqueta dice de quién es la dirección.
      { name: 'departamentoFamiliarEmergencia', label: 'Departamento donde vive el contacto', tipo: 'depto', req: true, alimenta: 'municipioFamiliarEmergencia' },
      { name: 'municipioFamiliarEmergencia', label: 'Municipio donde vive el contacto', tipo: 'municipio', req: true },
      // 10-nov-2026: obligatorio, como el resto de barrios de la familia (ficha social, «Barrio/Municipio»).
      { name: 'barrioFamiliarEmergencia', label: 'Barrio o vereda del contacto', tipo: 'texto', req: true },
      { name: 'direccionFamiliarEmergencia', label: 'Dirección de RESIDENCIA del contacto', tipo: 'direccion', req: true, ancho: 'completo', ayuda: 'La dirección de su casa, no la del trabajo.' },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  {
    clave: 'padres',
    titulo: 'Datos de sus padres',
    ayuda: 'Si no los conoce o ya fallecieron, elija "No".',
    campos: [
      { name: 'elPadreVive', label: '¿Conoce o vive su papá?', tipo: 'si_no', fijas: SI_NO, req: true, ancho: 'completo' },
      // RF-040: nombre y apellido en campos propios. Un solo "nombre" se llenaba a medias
      // —unos escribían solo el nombre de pila, otros el apellido— y luego no había cómo
      // buscar a esa persona.
      { name: 'nombresPadre', label: 'Nombres del papá', tipo: 'texto', req: true, regla: 'nombre', siCampo: 'elPadreVive', siValor: ['SI'] },
      { name: 'apellidosPadre', label: 'Apellidos del papá', tipo: 'texto', req: true, regla: 'nombre', siCampo: 'elPadreVive', siValor: ['SI'] },
      { name: 'telefonoPadre', label: 'Teléfono del papá', tipo: 'tel', req: true, regla: 'celular', maxlength: 10, siCampo: 'elPadreVive', siValor: ['SI'] },
      { name: 'ocupacionPadre', label: '¿A qué se dedica?', tipo: 'select', req: true, cat: 'OCUPACIONES', siCampo: 'elPadreVive', siValor: ['SI'] },
      { name: 'departamentoPadre', label: 'Departamento del papá', tipo: 'depto', req: true, alimenta: 'municipioPadre', siCampo: 'elPadreVive', siValor: ['SI'] },
      { name: 'municipioPadre', label: 'Municipio del papá', tipo: 'municipio', req: true, siCampo: 'elPadreVive', siValor: ['SI'] },
      // 10-nov-2026: obligatorio cuando conoce o vive el papá (ficha técnica, «Barrio/Municipio»).
      { name: 'barrioPadre', label: 'Barrio o vereda del papá', tipo: 'texto', req: true, siCampo: 'elPadreVive', siValor: ['SI'] },
      { name: 'direccionPadre', label: 'Dirección de residencia del papá', tipo: 'direccion', req: true, siCampo: 'elPadreVive', siValor: ['SI'], ancho: 'completo' },

      { name: 'madreVive', label: '¿Conoce o vive su mamá?', tipo: 'si_no', fijas: SI_NO, req: true, ancho: 'completo' },
      { name: 'nombresMadre', label: 'Nombres de la mamá', tipo: 'texto', req: true, regla: 'nombre', siCampo: 'madreVive', siValor: ['SI'] },
      { name: 'apellidosMadre', label: 'Apellidos de la mamá', tipo: 'texto', req: true, regla: 'nombre', siCampo: 'madreVive', siValor: ['SI'] },
      { name: 'telefonoMadre', label: 'Teléfono de la mamá', tipo: 'tel', req: true, regla: 'celular', maxlength: 10, siCampo: 'madreVive', siValor: ['SI'] },
      { name: 'ocupacionMadre', label: '¿A qué se dedica?', tipo: 'select', req: true, cat: 'OCUPACIONES', siCampo: 'madreVive', siValor: ['SI'] },
      { name: 'departamentoMadre', label: 'Departamento de la mamá', tipo: 'depto', req: true, alimenta: 'municipioMadre', siCampo: 'madreVive', siValor: ['SI'] },
      { name: 'municipioMadre', label: 'Municipio de la mamá', tipo: 'municipio', req: true, siCampo: 'madreVive', siValor: ['SI'] },
      // 10-nov-2026: obligatorio cuando conoce o vive la mamá (ficha técnica, «Barrio/Municipio»).
      { name: 'barrioMadre', label: 'Barrio o vereda de la mamá', tipo: 'texto', req: true, siCampo: 'madreVive', siValor: ['SI'] },
      { name: 'direccionMadre', label: 'Dirección de residencia de la mamá', tipo: 'direccion', req: true, siCampo: 'madreVive', siValor: ['SI'], ancho: 'completo' },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  {
    clave: 'ref_personales',
    titulo: 'Referencias personales',
    ayuda: 'Dos personas que lo conozcan y no sean de su familia.',
    campos: [
      // RF-040: nombres y apellidos separados también en las referencias.
      { name: 'nombresReferenciaPersonal1', label: 'Referencia 1 · nombres', tipo: 'texto', req: true, regla: 'nombre' },
      { name: 'apellidosReferenciaPersonal1', label: 'Referencia 1 · apellidos', tipo: 'texto', req: true, regla: 'nombre' },
      { name: 'telefonoReferencia1', label: 'Referencia 1 · teléfono', tipo: 'tel', req: true, regla: 'celular', maxlength: 10 },
      { name: 'tiempoConoceReferenciaPersonal1', label: 'Referencia 1 · ¿hace cuánto la conoce?', tipo: 'select', req: true, cat: 'HACE_CUANTO_CONOCE' },
      // Ficha técnica, req. 15: la relación con la referencia (amigo, vecino, compadre…).
      { name: 'parentescoReferenciaPersonal1', label: 'Referencia 1 · ¿qué relación tiene con usted?', tipo: 'select', cat: 'PARENTESCOS_FAMILIARES', req: true },
      { name: 'ocupacionReferencia1', label: 'Referencia 1 · ¿a qué se dedica?', tipo: 'select', req: true, cat: 'OCUPACIONES' },
      { name: 'departamentoReferenciaPersonal1', label: 'Referencia 1 · departamento', tipo: 'depto', alimenta: 'municipioReferenciaPersonal1' },
      { name: 'municipioReferenciaPersonal1', label: 'Referencia 1 · municipio', tipo: 'municipio' },
      { name: 'direccionReferenciaPersonal1', label: 'Referencia 1 · dirección de residencia', tipo: 'direccion', ancho: 'completo' },

      { name: 'nombresReferenciaPersonal2', label: 'Referencia 2 · nombres', tipo: 'texto', req: true, regla: 'nombre' },
      { name: 'apellidosReferenciaPersonal2', label: 'Referencia 2 · apellidos', tipo: 'texto', req: true, regla: 'nombre' },
      { name: 'telefonoReferencia2', label: 'Referencia 2 · teléfono', tipo: 'tel', req: true, regla: 'celular', maxlength: 10 },
      { name: 'tiempoConoceReferenciaPersonal2', label: 'Referencia 2 · ¿hace cuánto la conoce?', tipo: 'select', req: true, cat: 'HACE_CUANTO_CONOCE' },
      // Ficha técnica, req. 15: la relación con la referencia (amigo, vecino, compadre…).
      { name: 'parentescoReferenciaPersonal2', label: 'Referencia 2 · ¿qué relación tiene con usted?', tipo: 'select', cat: 'PARENTESCOS_FAMILIARES', req: true },
      { name: 'ocupacionReferencia2', label: 'Referencia 2 · ¿a qué se dedica?', tipo: 'select', req: true, cat: 'OCUPACIONES' },
      { name: 'departamentoReferenciaPersonal2', label: 'Referencia 2 · departamento', tipo: 'depto', alimenta: 'municipioReferenciaPersonal2' },
      { name: 'municipioReferenciaPersonal2', label: 'Referencia 2 · municipio', tipo: 'municipio' },
      { name: 'direccionReferenciaPersonal2', label: 'Referencia 2 · dirección de residencia', tipo: 'direccion', ancho: 'completo' },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  {
    clave: 'ref_familiares',
    titulo: 'Referencias familiares',
    ayuda: 'Dos familiares que podamos llamar.',
    campos: [
      // Todos los datos de los dos familiares son obligatorios (pedido de Selección, 2026-10).
      // Salvo la dirección de residencia: ninguna dirección de referencia es obligatoria (2026-11-04).
      // Una ficha precargada con datos viejos incompletos queda marcada en rojo al revisar el paso.
      { name: 'nombresReferenciaFamiliar1', label: 'Familiar 1 · nombres', tipo: 'texto', req: true, regla: 'nombre' },
      { name: 'apellidosReferenciaFamiliar1', label: 'Familiar 1 · apellidos', tipo: 'texto', req: true, regla: 'nombre' },
      { name: 'telefonoReferenciaFamiliar1', label: 'Familiar 1 · celular', tipo: 'tel', req: true, regla: 'celular', maxlength: 10 },
      { name: 'parentescoReferenciaFamiliar1', label: 'Familiar 1 · parentesco', tipo: 'select', cat: 'PARENTESCOS_FAMILIARES', req: true },
      // Ficha técnica, req. 16, y referenciación. Obligatorio desde el 23-nov-2026; con el nombre
      // puesto se llena solo con «Toda la vida» (tiempoFamiliarPorDefecto).
      { name: 'tiempoConoceReferenciaFamiliar1', label: 'Familiar 1 · ¿hace cuánto lo conoce?', tipo: 'select', req: true, cat: 'HACE_CUANTO_CONOCE' },
      { name: 'ocupacionReferenciaFamiliar1', label: 'Familiar 1 · ¿a qué se dedica?', tipo: 'select', cat: 'OCUPACIONES', req: true },
      { name: 'departamentoReferenciaFamiliar1', label: 'Familiar 1 · departamento', tipo: 'depto', alimenta: 'municipioReferenciaFamiliar1', req: true },
      { name: 'municipioReferenciaFamiliar1', label: 'Familiar 1 · municipio', tipo: 'municipio', req: true },
      { name: 'direccionReferenciaFamiliar1', label: 'Familiar 1 · dirección de residencia', tipo: 'direccion', ancho: 'completo' },

      { name: 'nombresReferenciaFamiliar2', label: 'Familiar 2 · nombres', tipo: 'texto', req: true, regla: 'nombre' },
      { name: 'apellidosReferenciaFamiliar2', label: 'Familiar 2 · apellidos', tipo: 'texto', req: true, regla: 'nombre' },
      { name: 'telefonoReferenciaFamiliar2', label: 'Familiar 2 · celular', tipo: 'tel', req: true, regla: 'celular', maxlength: 10 },
      { name: 'parentescoReferenciaFamiliar2', label: 'Familiar 2 · parentesco', tipo: 'select', cat: 'PARENTESCOS_FAMILIARES', req: true },
      // Ficha técnica, req. 16, y referenciación. Obligatorio desde el 23-nov-2026; con el nombre
      // puesto se llena solo con «Toda la vida» (tiempoFamiliarPorDefecto).
      { name: 'tiempoConoceReferenciaFamiliar2', label: 'Familiar 2 · ¿hace cuánto lo conoce?', tipo: 'select', req: true, cat: 'HACE_CUANTO_CONOCE' },
      { name: 'ocupacionReferenciaFamiliar2', label: 'Familiar 2 · ¿a qué se dedica?', tipo: 'select', cat: 'OCUPACIONES', req: true },
      { name: 'departamentoReferenciaFamiliar2', label: 'Familiar 2 · departamento', tipo: 'depto', alimenta: 'municipioReferenciaFamiliar2', req: true },
      { name: 'municipioReferenciaFamiliar2', label: 'Familiar 2 · municipio', tipo: 'municipio', req: true },
      { name: 'direccionReferenciaFamiliar2', label: 'Familiar 2 · dirección de residencia', tipo: 'direccion', ancho: 'completo' },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  {
    clave: 'hogar',
    titulo: 'Su hogar',
    ayuda: 'Para conocer su situación en casa.',
    campos: [
      // «¿Con quién vive?» se pasó a «Estado civil» el 20-nov-2026: es de la primera fase.
      { name: 'familiaSolo', label: '¿La familia vive de un solo ingreso?', tipo: 'si_no', req: true, fijas: SI_NO },
      { name: 'personas_a_cargo', label: 'Personas a cargo', tipo: 'multi', cat: 'CATALOGO_PERSONAS_ACARGO' },
      { name: 'tipoVivienda2', label: 'Tenencia de la vivienda', tipo: 'select', req: true, cat: 'CATALOGO_TENENCIA' },
      { name: 'tiposViviendaChecks', label: 'Tipo de vivienda', tipo: 'multi', req: true, cat: 'CATALOGO_TIPOS_VIVIENDA' },
      { name: 'caracteristicasVivienda', label: 'Características de la vivienda', tipo: 'select', req: true, cat: 'CATALOGO_CARACTERISTICAS_VIVIENDA' },
      { name: 'comodidadesChecks', label: 'Servicios con los que cuenta', tipo: 'multi', req: true, cat: 'CATALOGO_SERVICIOS' },
      { name: 'numeroHabitaciones', label: 'Número de habitaciones', tipo: 'numero', req: true },
      { name: 'personasPorHabitacion', label: 'Personas por habitación', tipo: 'numero', req: true },
      { name: 'tieneHermanos', label: '¿Tiene hermanos?', tipo: 'si_no', fijas: SI_NO },
      { name: 'numeroHermanos', label: '¿Cuántos hermanos?', tipo: 'numero', siCampo: 'tieneHermanos', siValor: ['SI'] },
      { name: 'tieneParientes', label: '¿Tiene parientes trabajando en la empresa?', tipo: 'si_no', fijas: SI_NO },
      { name: 'nombrePariente', label: '¿Cuál pariente?', tipo: 'texto', siCampo: 'tieneParientes', siValor: ['SI'] },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  // SEGUNDA PARTE (20-nov-2026, pedido del usuario). Lo que el requerimiento de Selección no pide
  // para pasar a entrevista se pregunta aquí, en secciones propias, DESPUÉS del aviso
  // «¡Felicitaciones!» y coherente con lo ya respondido: la pareja solo si vive en pareja, un
  // bloque por cada hijo que dijo tener, la residencia anterior solo si no vive ahí de toda la vida.
  // `saltarSiVacio`: la sección no aparece si con esas respuestas no tiene nada que preguntar.
  // Van después de «Su hogar» para no mover los pasos 1-20: ms-hr (EstadoFormularioService)
  // evalúa foto (4), identidad (7) e hijos (11) por posición. Mismos `name`: el payload no cambia.
  {
    clave: 'pareja_detalle',
    titulo: 'Datos de su pareja',
    ayuda: 'Cuéntenos de la persona con quien vive en pareja.',
    saltarSiVacio: true,
    campos: [
      { name: 'viveConyuge', label: '¿Vive con su pareja?', tipo: 'si_no', req: true, fijas: SI_NO, siCampo: 'estadoCivil', siValor: ['CASADO', 'UNION_LIBRE', 'CA', 'UL'] },
      { name: 'nombresConyuge', label: 'Nombres de la pareja', tipo: 'texto', req: true, regla: 'nombre', siCampo: 'estadoCivil', siValor: ['CASADO', 'UNION_LIBRE', 'CA', 'UL'] },
      { name: 'apellidosConyuge', label: 'Apellidos de la pareja', tipo: 'texto', req: true, regla: 'nombre', siCampo: 'estadoCivil', siValor: ['CASADO', 'UNION_LIBRE', 'CA', 'UL'] },
      { name: 'documentoIdentidadConyuge', label: 'Documento de la pareja', tipo: 'tel', req: true, maxlength: 15, siCampo: 'estadoCivil', siValor: ['CASADO', 'UNION_LIBRE', 'CA', 'UL'] },
      { name: 'telefonoConyuge', label: 'Teléfono de la pareja', tipo: 'tel', req: true, regla: 'celular', maxlength: 10, siCampo: 'estadoCivil', siValor: ['CASADO', 'UNION_LIBRE', 'CA', 'UL'] },
      { name: 'ocupacionConyuge', label: '¿A qué se dedica?', tipo: 'select', req: true, cat: 'OCUPACIONES', siCampo: 'estadoCivil', siValor: ['CASADO', 'UNION_LIBRE', 'CA', 'UL'] },
      { name: 'departamentoConyuge', label: 'Departamento de la pareja', tipo: 'depto', req: true, alimenta: 'municipioConyuge', siCampo: 'estadoCivil', siValor: ['CASADO', 'UNION_LIBRE', 'CA', 'UL'] },
      { name: 'municipioConyuge', label: 'Municipio de la pareja', tipo: 'municipio', req: true, siCampo: 'estadoCivil', siValor: ['CASADO', 'UNION_LIBRE', 'CA', 'UL'] },
      { name: 'barrioConyuge', label: 'Barrio o vereda de la pareja', tipo: 'texto', req: true, siCampo: 'estadoCivil', siValor: ['CASADO', 'UNION_LIBRE', 'CA', 'UL'] },
      { name: 'direccionConyuge', label: 'Dirección de residencia de la pareja', tipo: 'direccion', req: true, siCampo: 'estadoCivil', siValor: ['CASADO', 'UNION_LIBRE', 'CA', 'UL'], ancho: 'completo' },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  {
    clave: 'hijos_detalle',
    titulo: 'Datos de sus hijos',
    ayuda: 'Complete los datos de cada uno de los hijos que nos contó.',
    especial: 'hijosDetalle',
    campos: [
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  {
    clave: 'residencia_anterior',
    titulo: 'Dónde vivía antes',
    ayuda: 'Como no ha vivido siempre en la zona, cuéntenos dónde vivía antes.',
    saltarSiVacio: true,
    campos: [
      {
        name: 'departamentoAnterior', label: 'Departamento donde vivía antes', tipo: 'depto',
        alimenta: 'municipioAnterior', siCampo: 'tiempoResidenciaZona', siNoValor: VIVE_DE_TODA_LA_VIDA, req: true,
      },
      {
        name: 'municipioAnterior', label: 'Municipio donde vivía antes', tipo: 'municipio',
        siCampo: 'tiempoResidenciaZona', siNoValor: VIVE_DE_TODA_LA_VIDA, req: true,
      },
      {
        name: 'barrioAnterior', label: 'Barrio o vereda donde vivía antes', tipo: 'texto',
        siCampo: 'tiempoResidenciaZona', siNoValor: VIVE_DE_TODA_LA_VIDA, req: true,
      },
      {
        name: 'direccionAnterior', label: 'Dirección donde vivía antes', tipo: 'direccion', ancho: 'completo',
        siCampo: 'tiempoResidenciaZona', siNoValor: VIVE_DE_TODA_LA_VIDA, req: true,
      },
      {
        name: 'razonCambioResidencia', label: '¿Por qué se cambió?', tipo: 'texto',
        siCampo: 'tiempoResidenciaZona', siNoValor: VIVE_DE_TODA_LA_VIDA,
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  {
    clave: 'estudios_detalle',
    titulo: 'Detalle de sus estudios',
    ayuda: 'Cuéntenos un poco más de sus estudios.',
    saltarSiVacio: true,
    campos: [
      {
        name: 'nivelEducacionSuperior', label: 'Nivel de educación superior', tipo: 'select',
        fijas: NIVELES_SUPERIORES, req: true, siCampo: 'escolaridad', siValor: ['OTROS'],
      },
      {
        name: 'queEstudiaActualmente', label: '¿Qué está estudiando?', tipo: 'texto', req: true,
        siCampo: 'estudiaActualmente', siValor: ['SI'],
        ayuda: 'Ejemplo: Técnico en producción agrícola, o el grado que está cursando.',
      },
      {
        name: 'institucionActual', label: '¿En qué colegio o institución?', tipo: 'texto', req: true,
        siCampo: 'estudiaActualmente', siValor: ['SI'],
      },
      {
        name: 'anoFinalizacionPrevisto', label: '¿En qué año termina?', tipo: 'select',
        cat: '@ANIOS_ADELANTE', siCampo: 'estudiaActualmente', siValor: ['SI'],
      },
      // 2026-11-28: ya no es texto libre. '@TITULOS' resuelve las opciones con el grado
      // (`tituloFijoDelGrado` / TITULOS_COLOMBIA): con un grado de colegio queda fijo y bloqueado;
      // con «Otros», lista obligatoria; con «Sin estudio» no se ve (`gradoPideTitulo`). Sin ayuda.
      {
        name: 'tituloObtenido', label: 'Título obtenido', tipo: 'select', cat: '@TITULOS', req: true,
        siCampo: 'estudiaActualmente', siValor: ['NO'],
      },
      {
        name: 'nombreInstitucion', label: 'Nombre del colegio o institución', tipo: 'texto',
        siCampo: 'estudiaActualmente', siValor: ['NO'],
      },
      {
        name: 'anoFinalizacion', label: 'Año en que terminó', tipo: 'select', cat: '@ANIOS',
        siCampo: 'estudiaActualmente', siValor: ['NO'],
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  {
    clave: 'experiencia_detalle',
    titulo: 'Detalle de su experiencia',
    ayuda: 'Datos de contacto de las empresas donde trabajó y lo que sabe hacer.',
    saltarSiVacio: true,
    campos: [
      { name: 'telefonosEmpresa1', label: 'Última empresa · teléfono', tipo: 'tel', req: true, regla: 'empresa', maxlength: 10, siCampo: 'experienciaLaboral', siValor: ['SI'], ayuda: 'Fijo: empieza por 60. Celular: empieza por 3.' },
      { name: 'departamentoEmpresa1', label: 'Última empresa · departamento', tipo: 'depto', alimenta: 'municipioEmpresa1', siCampo: 'experienciaLaboral', siValor: ['SI'] },
      { name: 'municipioEmpresa1', label: 'Última empresa · municipio', tipo: 'municipio', siCampo: 'experienciaLaboral', siValor: ['SI'] },
      { name: 'barrioEmpresa1', label: 'Última empresa · barrio o vereda', tipo: 'texto', siCampo: 'experienciaLaboral', siValor: ['SI'] },
      { name: 'direccionEmpresa1', label: 'Última empresa · dirección', tipo: 'direccion', req: true, siCampo: 'experienciaLaboral', siValor: ['SI'], ancho: 'completo' },
      { name: 'nombreJefe1', label: 'Última empresa · nombres del jefe inmediato', tipo: 'texto', req: true, regla: 'nombre', siCampo: 'experienciaLaboral', siValor: ['SI'] },
      { name: 'apellidoJefe1', label: 'Última empresa · apellidos del jefe inmediato', tipo: 'texto', req: true, regla: 'nombre', siCampo: 'experienciaLaboral', siValor: ['SI'] },
      { name: 'cargoJefe1', label: 'Última empresa · cargo del jefe', tipo: 'texto', siCampo: 'experienciaLaboral', siValor: ['SI'] },
      { name: 'telefonoJefe1', label: 'Última empresa · teléfono del jefe', tipo: 'tel', regla: 'empresa', maxlength: 10, siCampo: 'experienciaLaboral', siValor: ['SI'], ayuda: 'El número donde podamos hablar con él, no el de la empresa.' },
      { name: 'telefonosEmpresa2', label: 'Empresa anterior · teléfono', tipo: 'tel', req: true, regla: 'empresa', maxlength: 10, siCampo: 'otraExperiencia', siValor: ['SI'], ayuda: 'Fijo: empieza por 60. Celular: empieza por 3.' },
      { name: 'departamentoEmpresa2', label: 'Empresa anterior · departamento', tipo: 'depto', alimenta: 'municipioEmpresa2', siCampo: 'otraExperiencia', siValor: ['SI'] },
      { name: 'municipioEmpresa2', label: 'Empresa anterior · municipio', tipo: 'municipio', siCampo: 'otraExperiencia', siValor: ['SI'] },
      { name: 'barrioEmpresa2', label: 'Empresa anterior · barrio o vereda', tipo: 'texto', siCampo: 'otraExperiencia', siValor: ['SI'] },
      { name: 'direccionEmpresa2', label: 'Empresa anterior · dirección', tipo: 'direccion', req: true, siCampo: 'otraExperiencia', siValor: ['SI'], ancho: 'completo' },
      { name: 'nombreJefe2', label: 'Empresa anterior · nombres del jefe inmediato', tipo: 'texto', req: true, regla: 'nombre', siCampo: 'otraExperiencia', siValor: ['SI'] },
      { name: 'apellidoJefe2', label: 'Empresa anterior · apellidos del jefe inmediato', tipo: 'texto', req: true, regla: 'nombre', siCampo: 'otraExperiencia', siValor: ['SI'] },
      { name: 'cargoJefe2', label: 'Empresa anterior · cargo del jefe', tipo: 'texto', siCampo: 'otraExperiencia', siValor: ['SI'] },
      { name: 'telefonoJefe2', label: 'Empresa anterior · teléfono del jefe', tipo: 'tel', regla: 'empresa', maxlength: 10, siCampo: 'otraExperiencia', siValor: ['SI'] },
      { name: 'areaExperiencia', label: '¿En qué área tiene experiencia?', tipo: 'multi', cat: 'AREAS_EXPERIENCIA', siCampo: 'experienciaLaboral', siValor: ['SI'], ancho: 'completo', req: true },
      { name: 'laboresCultivo', label: 'Labores de cultivo que sabe hacer', tipo: 'multi', cat: 'LABORES_CULTIVO', siCampo: 'experienciaLaboral', siValor: ['SI'] },
      { name: 'laboresPoscosecha', label: 'Labores de poscosecha que sabe hacer', tipo: 'multi', cat: 'LABORES_POSCOSECHA', siCampo: 'experienciaLaboral', siValor: ['SI'] },
      { name: 'laboresMantenimiento', label: 'Labores de mantenimiento que sabe hacer', tipo: 'multi', cat: 'LABORES_MANTENIMIENTO', siCampo: 'experienciaLaboral', siValor: ['SI'] },
      { name: 'laboresSupervision', label: 'Labores de supervisión que sabe hacer', tipo: 'multi', cat: 'LABORES_SUPERVISION', siCampo: 'experienciaLaboral', siValor: ['SI'] },
      { name: 'tiempoExperiencia', label: 'Tiempo total de experiencia', tipo: 'select', cat: 'TIEMPO_EXPERIENCIA', siCampo: 'experienciaLaboral', siValor: ['SI'] },
      { name: 'empresas_laborado', label: 'Otras empresas de flores donde trabajó', tipo: 'texto', req: true, siCampo: 'experienciaLaboral', siValor: ['SI'], ancho: 'completo', ayuda: 'Sepárelas con comas.' },
      { name: 'estaTrabajando', label: '¿Está trabajando actualmente?', tipo: 'si_no', fijas: SI_NO, ancho: 'completo' },
      { name: 'empresaActual', label: 'Empresa actual', tipo: 'texto', siCampo: 'estaTrabajando', siValor: ['SI'] },
      { name: 'tipoTrabajo', label: '¿Empleado o independiente?', tipo: 'select', cat: 'TIPO_TRABAJO', siCampo: 'estaTrabajando', siValor: ['SI'] },
      { name: 'tipoContrato', label: 'Tipo de contrato', tipo: 'select', cat: 'TIPOS_CONTRATOS', siCampo: 'estaTrabajando', siValor: ['SI'] },
      { name: 'trabajoAntes', label: '¿Trabajó antes con nosotros?', tipo: 'si_no', fijas: SI_NO },
      { name: 'solicitoAntes', label: '¿Solicitó empleo antes con nosotros?', tipo: 'si_no', fijas: SI_NO },
      { name: 'tieneVehiculo', label: '¿Tiene vehículo?', tipo: 'si_no', fijas: SI_NO },
      { name: 'licenciaConduccion', label: 'Licencia de conducción N°', tipo: 'texto', siCampo: 'tieneVehiculo', siValor: ['SI'] },
      { name: 'categoriaLicencia', label: 'Categoría de la licencia', tipo: 'texto', siCampo: 'tieneVehiculo', siValor: ['SI'] },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  {
    clave: 'otros_datos',
    titulo: 'Otros datos suyos',
    ayuda: 'Unas últimas preguntas sobre usted.',
    campos: [
      { name: 'lateralidad', label: '¿Es diestro o zurdo?', tipo: 'select', cat: 'DOMINANCIA_MANUAL', req: true },
      {
        name: 'planDatos', label: '¿Tiene plan de datos en el celular?', tipo: 'si_no', req: true, fijas: SI_NO,
        ancho: 'completo',
        ayuda: 'Nos dice si podemos mandarle la citación por WhatsApp o si toca llamarlo.',
      },
      { name: 'zonasConocidas', label: '¿Qué zonas del país conoce?', tipo: 'texto' },
      { name: 'preferenciaResidencia', label: '¿Dónde le gustaría vivir?', tipo: 'texto' },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  {
    clave: 'documentos',
    titulo: 'Su hoja de vida',
    ayuda: 'Es opcional. Si la tiene, súbala o tómele una foto con buena luz.',
    especial: 'documentos',
    campos: [],
  },

  // ─────────────────────────────────────────────────────────────────────────
  {
    clave: 'revisar',
    titulo: 'Revise y envíe',
    ayuda: 'Verifique que todo esté bien. Puede corregir cualquier paso.',
    especial: 'revisar',
    campos: [
      { name: 'billeteraTipo', label: '¿Tiene billetera digital?', tipo: 'select', cat: 'BILLETERA', ayuda: 'Sirve para pagos y auxilios.' },
      { name: 'billeteraNumero', label: 'Número de la billetera', tipo: 'tel', regla: 'celular', maxlength: 10, siCampo: 'billeteraTipo', siValor: ['DAVIPLATA', 'NEQUI', 'OTRA'] },
    ],
  },
];

/**
 * Tipo de documento de un HIJO (catálogo TIPOS_DOC_DEPENDIENTE, 24-nov-2026).
 *
 * La lista es la de SISPRO/BDUA/PILA para afiliar beneficiarios a la EPS y a la caja (Circular
 * Externa 024 de 2019 de MinSalud, tablas 1 a 3; Resolución 572 de 2022 para el PPT). El código que
 * se GUARDA es el del sistema: «PPT» y «PEP» (como en TIPOS_IDENTIFICACION del titular, ms-templates
 * y los robots); en SISPRO son «PT» y «PE» (va en `codigo_sispro` del catálogo).
 *
 * `patron` se prueba sobre el número sin espacios al principio ni al final y en MAYÚSCULAS. Las
 * longitudes de RC y TI son las del NUIP; las de PPT (1 a 8 dígitos) salen de la Resolución 572 de
 * 2022; la del PEP (15 dígitos) es la del permiso de Migración Colombia. Para pasaporte, SC, CD,
 * DE, CN, MS y AS la norma no fija un formato único: se acepta alfanumérico de largo razonable.
 */
export interface ReglaDocHijo {
  patron: RegExp;
  mensaje: string;
  /** Solo números: el celular puede mostrar el teclado numérico. */
  numerico: boolean;
}

export const REGLAS_DOC_HIJO: Readonly<Record<string, ReglaDocHijo>> = {
  RC: { patron: /^\d{10,11}$/, numerico: true, mensaje: 'El registro civil (NUIP) tiene 10 u 11 números, sin puntos ni letras.' },
  TI: { patron: /^\d{10,11}$/, numerico: true, mensaje: 'La tarjeta de identidad tiene 10 u 11 números, sin puntos ni letras.' },
  CC: { patron: /^\d{6,10}$/, numerico: true, mensaje: 'La cédula tiene entre 6 y 10 números, sin puntos ni letras.' },
  PPT: { patron: /^\d{4,8}$/, numerico: true, mensaje: 'El PPT tiene hasta 8 números, sin puntos ni letras.' },
  PEP: { patron: /^\d{15}$/, numerico: true, mensaje: 'El PEP tiene 15 números, sin puntos ni letras.' },
  CE: { patron: /^\d{3,7}$/, numerico: true, mensaje: 'La cédula de extranjería tiene hasta 7 números, sin puntos ni letras.' },
  PA: { patron: /^[A-Z0-9]{5,16}$/, numerico: false, mensaje: 'El pasaporte lleva entre 5 y 16 letras o números, sin espacios ni guiones.' },
  SC: { patron: /^[A-Z0-9]{4,16}$/, numerico: false, mensaje: 'El salvoconducto lleva entre 4 y 16 letras o números, sin espacios ni guiones.' },
  CD: { patron: /^[A-Z0-9]{4,16}$/, numerico: false, mensaje: 'El carné diplomático lleva entre 4 y 16 letras o números, sin espacios ni guiones.' },
  DE: { patron: /^[A-Z0-9]{3,20}$/, numerico: false, mensaje: 'El documento extranjero lleva entre 3 y 20 letras o números, sin espacios ni guiones.' },
  CN: { patron: /^[A-Z0-9]{6,15}$/, numerico: false, mensaje: 'Escriba el número del certificado de nacido vivo (6 a 15 letras o números).' },
  // MS/AS: el número lo compone la entidad (ICBF, EPS, INPEC…): Circular 024 de 2019, tabla 3.
  MS: { patron: /^[A-Z0-9]{4,12}$/, numerico: false, mensaje: 'Escriba el número que le asignó el ICBF, la EPS o la entidad (4 a 12 letras o números).' },
  AS: { patron: /^[A-Z0-9]{4,12}$/, numerico: false, mensaje: 'Escriba el número que le asignó la EPS o la entidad (4 a 12 letras o números).' },
};

/** Ayuda bajo «Tipo de documento» del hijo: ¿qué documento tiene su hijo? */
export const AYUDA_TIPO_DOC_HIJO =
  'Menor de 7 años: registro civil. De 7 a 17: tarjeta de identidad. De 18 en adelante: cédula. '
  + 'Si es venezolano: PPT (o PEP si aún no tiene PPT). Otros extranjeros: cédula de extranjería o pasaporte.';

/** Código del tipo como lo guarda el sistema: «c.c» → «CC», «p.p.t» → «PPT». */
function claveTipoDocHijo(tipo: unknown): string {
  return String(tipo ?? '').toUpperCase().replace(/[^A-Z]/g, '');
}

/**
 * Qué está mal en el número de documento de un hijo según su tipo, o null si está bien. Con el
 * número vacío o un tipo que no está en la lista (datos viejos) no opina: lo obligatorio lo dice
 * `req` y un tipo desconocido no se adivina.
 */
export function problemaDocumentoHijo(tipo: unknown, numero: unknown): string | null {
  const n = String(numero ?? '').trim().toUpperCase();
  if (!n) return null;
  const regla = REGLAS_DOC_HIJO[claveTipoDocHijo(tipo)];
  if (!regla) return null;
  return regla.patron.test(n) ? null : regla.mensaje;
}

/** `inputmode` del número del hijo: teclado numérico salvo los documentos que llevan letras. */
export function inputmodeDocHijo(tipo: unknown): 'numeric' | 'text' {
  const regla = REGLAS_DOC_HIJO[claveTipoDocHijo(tipo)];
  return !regla || regla.numerico ? 'numeric' : 'text';
}

/**
 * Campos del bloque repetible de hijos (paso especial).
 *
 * RF-045: nombres y apellidos en campos propios. RF-046: tipo de documento además del
 * número. RF-047: la ocupación se filtra por la edad que sale de la fecha de nacimiento.
 */
export const CAMPOS_HIJO: CampoDef[] = [
  { name: 'nombresHijo', fase: 2, label: 'Nombres', tipo: 'texto', req: true, regla: 'nombre' },
  { name: 'apellidosHijo', fase: 2, label: 'Apellidos', tipo: 'texto', req: true, regla: 'nombre' },
  { name: 'sexoHijo', fase: 2, label: 'Sexo', tipo: 'select', cat: 'SEXO', req: true },
  { name: 'fechaNacimientoHijo', label: 'Fecha de nacimiento', tipo: 'fecha3', req: true, ancho: 'completo' },
  // 24-nov-2026: TIPOS_DOC_DEPENDIENTE trae la lista de SISPRO/BDUA (RC, TI, CC, PPT, PEP, CE, PA,
  // SC, CD, DE, CN, MS, AS). El número se valida según el tipo: `problemaDocumentoHijo`.
  { name: 'tipoDocHijo', fase: 2, label: 'Tipo de documento', tipo: 'select', req: true, cat: 'TIPOS_DOC_DEPENDIENTE', ayuda: AYUDA_TIPO_DOC_HIJO },
  // Texto y no `tel`: pasaporte, salvoconducto, carné diplomático y documento extranjero llevan
  // letras, y el teclado numérico del celular no deja escribirlas (ver `inputmodeDocHijo`).
  { name: 'docIdentidadHijo', fase: 2, label: 'Número de documento', tipo: 'texto', req: true, maxlength: 20 },
  { name: 'ocupacionHijo', fase: 2, label: '¿Estudia o trabaja?', tipo: 'select', cat: '@OCUPACION_HIJO', req: true },
  // Solo obligatorio si el hijo estudia — la regla vive en el componente.
  { name: 'cursoHijo', fase: 2, label: 'Curso', tipo: 'texto' },
  // Ficha técnica, req. 13 (ms-hr V76).
  { name: 'nivelEducativoHijo', fase: 2, label: 'Nivel educativo', tipo: 'select', req: true, fijas: NIVELES_EDUCATIVOS_HIJO },
  { name: 'estudiaFundacionHijo', fase: 2, label: '¿Estudia en la Fundación Fernando Borrero Caicedo?', tipo: 'select', req: true, fijas: SI_NO },
  // Detalle del dependiente. Desde el 23-nov-2026 es obligatorio todo lo que llena la ficha
  // técnica o la ficha social (pedido del usuario: «todo dato que se requiera en algún documento
  // debe ser obligatorio»), incluido el otro padre o madre; la custodia trae «No aplica» para
  // quien no tiene sentencia.
  // Los que cuelgan de un "Sí" solo aparecen cuando ese "Sí" está puesto.
  { name: 'viveConHijo', fase: 2, label: '¿Vive con usted?', tipo: 'select', req: true, fijas: SI_NO },
  { name: 'discapacidadHijo', fase: 2, label: '¿Tiene alguna discapacidad?', tipo: 'select', req: true, fijas: SI_NO },
  {
    name: 'cualDiscapacidadHijo', fase: 2, label: '¿Cuál discapacidad?', tipo: 'texto',
    siCampo: 'discapacidadHijo', siValor: ['SI'], ancho: 'completo',
  },
  { name: 'hijastroHijo', fase: 2, label: '¿Es hijastro(a)?', tipo: 'select', req: true, fijas: SI_NO },
  { name: 'custodiaHijo', fase: 2, label: '¿Quién tiene la custodia?', tipo: 'select', req: true, cat: 'CUSTODIA_HIJO' },
  { name: 'otroPadreNombre', fase: 2, label: 'Nombre del otro padre o madre', tipo: 'texto', req: true, regla: 'nombre', ancho: 'completo' },
  { name: 'otroPadreDocumento', fase: 2, label: 'Documento del otro padre o madre', tipo: 'tel', req: true, maxlength: 15 },
  {
    name: 'otroPadreEnCompania', fase: 2, label: '¿El otro padre o madre trabaja en la compañía?',
    tipo: 'select', req: true, fijas: SI_NO,
  },
];

/**
 * Fotos y documentos que se piden.
 *
 * `guia` decide el marco que se dibuja encima de la cámara y por dónde se recorta:
 *  - 'rostro'    → óvalo centrado; además se intenta confirmar que hay una cara.
 *  - 'documento' → rectángulo con la proporción real de la cédula colombiana
 *                  (85,6 × 54 mm ≈ 1,585), para que la foto salga encuadrada sola.
 *
 * `grupo` decide EN QUÉ PASO se pide: la foto de perfil justo después del número de
 * documento ('foto'); la cédula en su propio paso, bloqueando (RF-020, 'identidad'); la
 * hoja de vida al cierre ('final').
 *
 * Todas admiten las dos vías: tomar la foto o subir un archivo que ya se tenga.
 */
export interface CapturaDef {
  clave: string;
  titulo: string;
  ayuda: string;
  guia: 'rostro' | 'documento';
  camara: 'user' | 'environment';
  grupo: 'foto' | 'identidad' | 'final';
  /** typeName en gestión documental. La foto de perfil va por biometría, no lleva tipo. */
  tipoDoc?: string;
  req: boolean;
  icono: string;
  /** RF-019: se comprueba que la imagen sea plausiblemente una cédula antes de aceptarla. */
  verificarCedula?: boolean;
  /** RF-019/021: no se admite PDF; una cédula es una foto, y así se puede verificar. */
  soloImagen?: boolean;
  /** RF-023: se dibujan los ejemplos de foto correcta e incorrecta. */
  ejemplos?: boolean;
}

// 2026-11-04: ninguna captura es obligatoria (pedido del usuario). Se piden en su paso y se
// guardan apenas se toman, pero quien no las tenga a mano avanza y envía igual; al volver a
// entrar con su código, las que ya subió aparecen como guardadas.
export const CAPTURAS: CapturaDef[] = [
  {
    clave: 'cedula_frente', titulo: 'Documento — cara 1 (frente)', icono: '🪪',
    ayuda: 'El lado de la foto y el número. Póngalo sobre una mesa, con buena luz, y que llene el recuadro.',
    guia: 'documento', camara: 'environment', grupo: 'identidad',
    tipoDoc: 'DOCUMENTO_IDENTIDAD_FRENTE', req: false, verificarCedula: true, soloImagen: true,
  },
  {
    clave: 'cedula_reverso', titulo: 'Documento — cara 2 (respaldo)', icono: '🪪',
    ayuda: 'El lado de las huellas y la fecha de expedición. Igual: sobre una mesa, que llene el recuadro.',
    guia: 'documento', camara: 'environment', grupo: 'identidad',
    tipoDoc: 'DOCUMENTO_IDENTIDAD_REVERSO', req: false, verificarCedula: true, soloImagen: true,
  },
  {
    clave: 'foto', titulo: 'Foto de perfil', icono: '🙂',
    ayuda: 'Aléjese hasta que TODA su cabeza quepa en el óvalo y se vean los hombros. De frente, sin gorra ni gafas oscuras.',
    guia: 'rostro', camara: 'user', grupo: 'foto', req: false, soloImagen: true, ejemplos: true,
  },
  {
    clave: 'hoja_vida', titulo: 'Hoja de vida (opcional)', icono: '📄',
    ayuda: 'Si tiene una hoja de vida impresa o en el teléfono, súbala o tómele una foto.',
    guia: 'documento', camara: 'environment', grupo: 'final',
    tipoDoc: 'HOJA_DE_VIDA_M', req: false,
  },
];
