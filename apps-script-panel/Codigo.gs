/**
 * Panel docente — Evaluaciones Web.
 * App web solo para el dueño, servida con HtmlService. Habla con la página por google.script.run.
 * Lee y escribe la hoja "Evaluaciones - Resultados"; su ID se guarda en las propiedades del script.
 * Este archivo no contiene preguntas ni el ID de la hoja.
 */

const PROP_HOJA = 'ID_HOJA';
const PESTANAS = ['examenes', 'preguntas', 'intentos', 'resultados'];
const COLUMNAS_INTENTOS = ['clave', 'token', 'examen_id', 'apellido', 'nombre', 'curso', 'estado', 'creado', 'actualizado', 'salidas', 'datos'];
const COLUMNAS_RESULTADOS = ['apellido', 'nombre', 'curso', 'codigo'];
const ESPERA_CANDADO_MS = 20000;

function doGet() {
  return HtmlService.createHtmlOutputFromFile('panel')
    .setTitle('Panel docente')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// ───────────────────────── Configuración ─────────────────────────

// ¿Ya está guardado el ID de la hoja y se puede abrir?
function configuracion() {
  const id = PropertiesService.getScriptProperties().getProperty(PROP_HOJA);
  if (!id) return { configurada: false };
  try {
    const libro = SpreadsheetApp.openById(id);
    return { configurada: true, hoja: libro.getName() };
  } catch (err) {
    return { configurada: false, mensaje: 'No se pudo abrir la hoja guardada. Pegá de nuevo su URL.' };
  }
}

// Recibe la URL o el ID de la hoja, verifica que tenga las pestañas y lo guarda.
function guardarHoja(texto) {
  const t = texto_(texto);
  const enUrl = t.match(/\/d\/([a-zA-Z0-9_-]{20,})/);
  const id = enUrl ? enUrl[1] : (/^[a-zA-Z0-9_-]{20,}$/.test(t) ? t : '');
  if (!id) return { ok: false, mensaje: 'Eso no parece una URL ni un ID de hoja de cálculo.' };

  let libro;
  try {
    libro = SpreadsheetApp.openById(id);
  } catch (err) {
    return { ok: false, mensaje: 'No se pudo abrir la hoja. Revisá que la URL sea correcta y que la hoja sea de esta cuenta.' };
  }
  const faltan = PESTANAS.filter(n => !libro.getSheetByName(n));
  if (faltan.length) {
    return { ok: false, mensaje: 'A la hoja le faltan las pestañas: ' + faltan.join(', ') + '. ¿Es "Evaluaciones - Resultados"?' };
  }
  PropertiesService.getScriptProperties().setProperty(PROP_HOJA, id);
  return { ok: true, hoja: libro.getName() };
}

// ───────────────────────── Exámenes ─────────────────────────

const COLUMNAS_EXAMENES = ['id', 'materia', 'titulo', 'cursos', 'pin', 'inicio', 'fin', 'max_salidas', 'mostrar_nota', 'activo'];
// `codigo` (opcional) no va en esta lista: sin esa columna, todo sigue andando.
const COLUMNAS_PREGUNTAS = ['examen_id', 'n', 'grupo', 'tipo', 'enunciado', 'opciones', 'respuesta', 'puntos', 'tiempo_seg'];
const TIPOS = ['mc', 'unir', 'ordenar'];
// Solo para el aviso (ya incluyen 30 s extra por pregunta). No cambia TIEMPO_POR_DEFECTO del script del alumno.
const TIEMPOS_SUGERIDOS = { mc: [60, 75], unir: [90, 120], ordenar: [75, 90] };
// Cada intento guarda una copia de sus preguntas en una sola celda de `intentos` (máx. 50 000 caracteres).
const MAX_CODIGO = 3000;            // por pregunta
const MAX_CODIGO_EXAMEN = 20000;    // entre todas las preguntas del examen
const FALTA_COLUMNA_CODIGO = 'Falta la columna "codigo" en la pestaña preguntas. Para guardar código, abrí el editor ' +
  'del script de la hoja (Extensiones → Apps Script) y ejecutá inicializar().';

// Todos los exámenes, con lo que hace falta para la lista, el formulario y los bloqueos.
function examenes() {
  const libro = libro_();
  const enCurso = {};
  const resultados = {};
  const preguntas = {};
  const contarPor = (nombre, columnas, filtro, destino) => {
    leerColumnas_(libro.getSheetByName(nombre), columnas).forEach(f => {
      if (filtro && !filtro(f)) return;
      const k = normalizar_(f.examen_id);
      destino[k] = (destino[k] || 0) + 1;
    });
  };
  contarPor('intentos', ['examen_id', 'estado'], f => texto_(f.estado) === 'abierto', enCurso);
  contarPor('resultados', ['examen_id'], null, resultados);
  contarPor('preguntas', ['examen_id', 'enunciado'], f => texto_(f.enunciado), preguntas);

  return {
    ok: true,
    examenes: leerTabla_(libro.getSheetByName('examenes'))
      .filter(f => texto_(f.id))
      .map(f => {
        const k = normalizar_(f.id);
        return {
          id: texto_(f.id),
          materia: texto_(f.materia),
          titulo: texto_(f.titulo),
          pin: texto_(f.pin),
          horario: horario_(f.inicio, f.fin),
          inicio: paraFormulario_(f.inicio),
          fin: paraFormulario_(f.fin),
          cursos: texto_(f.cursos).split('|').map(c => c.trim()).filter(Boolean),
          max_salidas: parseInt(f.max_salidas, 10) || 2,
          mostrar_nota: siNo_(f.mostrar_nota, true),
          activo: siNo_(f.activo, false),
          preguntas: preguntas[k] || 0,
          enCurso: enCurso[k] || 0,
          resultados: resultados[k] || 0
        };
      })
  };
}

// Crea o edita un examen. { original (id al editar, vacío al crear), id, materia, titulo, cursos, pin,
// inicio, fin ('aaaa-mm-ddThh:mm' o vacío), max_salidas, mostrar_nota, activo }
function guardarExamen(d) {
  const original = texto_(d && d.original);
  const id = texto_(d && d.id).toLowerCase();
  const errores = [];
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) errores.push('El id va en minúsculas, sin espacios ni tildes, con guiones (ej.: redes1-parcial1).');
  if (!texto_(d.materia)) errores.push('Falta la materia.');
  if (!texto_(d.titulo)) errores.push('Falta el título.');
  if (!texto_(d.pin)) errores.push('Falta el PIN.');
  else if (!/^[A-Za-z0-9]{1,30}$/.test(texto_(d.pin))) errores.push('El PIN va solo con números o letras, sin espacios.');

  const cursos = texto_(d.cursos).split('|').map(c => c.replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (/[,;]/.test(texto_(d.cursos)) && cursos.length < 2) errores.push('Separá los cursos con | (ej.: 5° 1°|5° 2°).');
  const vistos = {};
  cursos.forEach(c => {
    const k = normalizar_(c);
    if (vistos[k]) errores.push('El curso "' + c + '" está repetido.');
    vistos[k] = true;
  });

  let inicio = null;
  let fin = null;
  try {
    inicio = desdeFormulario_(d.inicio);
    fin = desdeFormulario_(d.fin);
  } catch (err) {
    errores.push('Revisá las fechas de inicio y fin.');
  }
  if (inicio && fin && inicio.getTime() >= fin.getTime()) errores.push('El inicio tiene que ser anterior al fin.');

  const maxSalidas = parseInt(d.max_salidas, 10);
  if (!(maxSalidas >= 1 && maxSalidas <= 9)) errores.push('Las salidas permitidas van de 1 a 9.');
  if (errores.length) return { ok: false, errores: errores };

  return conCandado_(() => {
    const libro = libro_();
    const hoja = libro.getSheetByName('examenes');
    const mapa = encabezados_(hoja, COLUMNAS_EXAMENES);
    const filas = leerTabla_(hoja);
    const otro = filas.find(f => normalizar_(f.id) === id && normalizar_(f.id) !== normalizar_(original));
    if (otro) return { ok: false, errores: ['Ya existe un examen con el id "' + id + '".'] };

    let fila = null;
    if (original) {
      const actual = filas.find(f => normalizar_(f.id) === normalizar_(original));
      if (!actual) return { ok: false, errores: ['No se encontró el examen "' + original + '". Actualizá la lista.'] };
      fila = actual._fila;
      if (normalizar_(original) !== id) {
        // Cambiar el id: solo si nadie lo rindió (si no, se pierde el vínculo con intentos y resultados).
        const usos = contarIntentosYResultados_(libro, original);
        if (usos) return { ok: false, errores: ['No se puede cambiar el id: el examen ya tiene intentos o resultados.'] };
        renombrarPreguntas_(libro, original, id);
      }
    }

    const valores = {
      id: textoPlano_(id),
      materia: textoPlano_(limpiar_(d.materia, 80)),
      titulo: textoPlano_(limpiar_(d.titulo, 120)),
      cursos: textoPlano_(cursos.join('|')),
      pin: textoPlano_(texto_(d.pin)),
      inicio: inicio || '',
      fin: fin || '',
      max_salidas: maxSalidas,
      mostrar_nota: d.mostrar_nota ? 'SI' : 'NO',
      activo: d.activo ? 'SI' : 'NO'
    };
    escribirFila_(hoja, mapa, fila, valores);
    return { ok: true, id: id };
  });
}

// Interruptor rápido de `activo`.
function cambiarActivo(d) {
  return conCandado_(() => {
    const hoja = libro_().getSheetByName('examenes');
    const mapa = encabezados_(hoja, COLUMNAS_EXAMENES);
    const f = leerTabla_(hoja).find(x => normalizar_(x.id) === normalizar_(d && d.id));
    if (!f) return { ok: false, mensaje: 'No se encontró el examen. Actualizá la lista.' };
    hoja.getRange(f._fila, mapa.activo + 1).setValue(d.activo ? 'SI' : 'NO');
    return { ok: true, activo: Boolean(d.activo) };
  });
}

function contarIntentosYResultados_(libro, examenId) {
  const k = normalizar_(examenId);
  return ['intentos', 'resultados'].reduce((s, n) => s + leerColumnas_(libro.getSheetByName(n), ['examen_id']).filter(f => normalizar_(f.examen_id) === k).length, 0);
}

function renombrarPreguntas_(libro, viejo, nuevo) {
  const hoja = libro.getSheetByName('preguntas');
  const mapa = encabezados_(hoja, COLUMNAS_PREGUNTAS);
  leerTabla_(hoja).forEach(f => {
    if (normalizar_(f.examen_id) === normalizar_(viejo)) hoja.getRange(f._fila, mapa.examen_id + 1).setValue(textoPlano_(nuevo));
  });
}

// Date de la hoja → 'aaaa-mm-ddThh:mm' (para <input type="datetime-local">).
function paraFormulario_(v) {
  return esFecha_(v) ? Utilities.formatDate(v, Session.getScriptTimeZone(), "yyyy-MM-dd'T'HH:mm") : '';
}

// 'aaaa-mm-ddThh:mm' → Date en la zona del proyecto (Ushuaia). Vacío → null.
function desdeFormulario_(t) {
  const s = texto_(t);
  if (!s) return null;
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) throw new Error('Fecha inválida');
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
}

// ───────────────────────── Preguntas ─────────────────────────

// Preguntas de un examen, ordenadas por n, ya separadas para el formulario.
function preguntasDe(examenId) {
  const libro = libro_();
  const k = normalizar_(examenId);
  const lista = leerTabla_(libro.getSheetByName('preguntas'))
    .filter(f => normalizar_(f.examen_id) === k && (texto_(f.enunciado) || texto_(f.opciones)))
    .map(f => Object.assign({ fila: f._fila, n: parseInt(f.n, 10) || 0 }, desdeHoja_(f)))
    .sort((a, b) => a.n - b.n);
  const estado = estadoExamen_(libro, examenId);
  return { ok: true, preguntas: lista, enCurso: estado.enCurso, resultados: estado.resultados };
}

// { examenId, fila (al editar) , n, tipo, enunciado, tiempo, grupo, codigo, opciones | pares | items }
function guardarPregunta(d) {
  const p = preguntaDesdeFormulario_(d);
  const v = validarPregunta_(p);
  if (v.errores.length) return { ok: false, errores: v.errores.map(e => e.mensaje) };

  return conCandado_(() => {
    const libro = libro_();
    const bloqueo = bloqueoPreguntas_(libro, d.examenId);
    if (bloqueo) return { ok: false, errores: [bloqueo] };
    const hoja = libro.getSheetByName('preguntas');
    const mapa = encabezados_(hoja, COLUMNAS_PREGUNTAS);
    const propias = filasDelExamen_(hoja, d.examenId);

    let actual = null;
    if (d.fila) {
      actual = propias.find(f => f._fila === Number(d.fila) && parseInt(f.n, 10) === Number(d.n));
      if (!actual) return { ok: false, errores: ['La pregunta cambió en la hoja. Actualizá la lista.'] };
    }
    const problema = controlCodigo_(mapa, propias, [p.codigo], actual ? actual._fila : null);
    if (problema) return { ok: false, errores: [problema] };

    if (actual) {
      escribirFila_(hoja, mapa, actual._fila, haciaHoja_(p));
    } else {
      const n = propias.reduce((m, f) => Math.max(m, parseInt(f.n, 10) || 0), 0) + 1;
      escribirFila_(hoja, mapa, null, Object.assign({ examen_id: textoPlano_(d.examenId), n: n }, haciaHoja_(p)));
    }
    return { ok: true, avisos: v.avisos };
  });
}

// Borra una pregunta y renumera las que quedan (1, 2, 3…).
function borrarPregunta(d) {
  return conCandado_(() => {
    const libro = libro_();
    const bloqueo = bloqueoPreguntas_(libro, d.examenId);
    if (bloqueo) return { ok: false, mensaje: bloqueo };
    const hoja = libro.getSheetByName('preguntas');
    const mapa = encabezados_(hoja, COLUMNAS_PREGUNTAS);
    const actual = filasDelExamen_(hoja, d.examenId).find(f => f._fila === Number(d.fila) && parseInt(f.n, 10) === Number(d.n));
    if (!actual) return { ok: false, mensaje: 'La pregunta cambió en la hoja. Actualizá la lista.' };
    hoja.deleteRow(actual._fila);
    filasDelExamen_(hoja, d.examenId)
      .sort((a, b) => (parseInt(a.n, 10) || 0) - (parseInt(b.n, 10) || 0))
      .forEach((f, i) => {
        if (parseInt(f.n, 10) !== i + 1) hoja.getRange(f._fila, mapa.n + 1).setValue(i + 1);
      });
    return { ok: true };
  });
}

// Sube o baja una pregunta: intercambia su n con el de la vecina.
function moverPregunta(d) {
  return conCandado_(() => {
    const libro = libro_();
    const bloqueo = bloqueoPreguntas_(libro, d.examenId);
    if (bloqueo) return { ok: false, mensaje: bloqueo };
    const hoja = libro.getSheetByName('preguntas');
    const mapa = encabezados_(hoja, COLUMNAS_PREGUNTAS);
    const propias = filasDelExamen_(hoja, d.examenId).sort((a, b) => (parseInt(a.n, 10) || 0) - (parseInt(b.n, 10) || 0));
    const i = propias.findIndex(f => f._fila === Number(d.fila) && parseInt(f.n, 10) === Number(d.n));
    const j = i + (Number(d.paso) < 0 ? -1 : 1);
    if (i < 0) return { ok: false, mensaje: 'La pregunta cambió en la hoja. Actualizá la lista.' };
    if (j < 0 || j >= propias.length) return { ok: true };
    // Se renumera todo en orden (por si había huecos) con las dos intercambiadas.
    const orden = propias.slice();
    orden[i] = propias[j];
    orden[j] = propias[i];
    orden.forEach((f, k) => {
      if (parseInt(f.n, 10) !== k + 1) hoja.getRange(f._fila, mapa.n + 1).setValue(k + 1);
    });
    return { ok: true };
  });
}

function filasDelExamen_(hoja, examenId) {
  const k = normalizar_(examenId);
  return leerTabla_(hoja).filter(f => normalizar_(f.examen_id) === k && (texto_(f.enunciado) || texto_(f.opciones)));
}

// Antes de guardar código: tiene que existir la columna y el examen no puede pasarse del total.
// `nuevos`: códigos que se van a guardar. `reemplaza`: fila que se edita (su código actual no cuenta).
// Devuelve el mensaje de error, o '' si está todo bien. Sin código, no controla nada.
function controlCodigo_(mapa, propias, nuevos, reemplaza) {
  const conCodigo = nuevos.filter(Boolean);
  if (!conCodigo.length) return '';
  if (!tiene_(mapa, 'codigo')) return FALTA_COLUMNA_CODIGO;
  const total = propias
    .filter(f => f._fila !== reemplaza)
    .reduce((s, f) => s + codigoDe_(f.codigo).length, conCodigo.reduce((s, c) => s + c.length, 0));
  if (total > MAX_CODIGO_EXAMEN) {
    return 'Entre todas sus preguntas, un examen puede tener hasta ' + MAX_CODIGO_EXAMEN + ' caracteres de código. ' +
      'Con este cambio quedaría con ' + total + '.';
  }
  return '';
}

function estadoExamen_(libro, examenId) {
  const k = normalizar_(examenId);
  return {
    enCurso: leerColumnas_(libro.getSheetByName('intentos'), ['examen_id', 'estado']).filter(f => normalizar_(f.examen_id) === k && texto_(f.estado) === 'abierto').length,
    resultados: leerColumnas_(libro.getSheetByName('resultados'), ['examen_id']).filter(f => normalizar_(f.examen_id) === k).length
  };
}

// Con alumnos rindiendo, las preguntas no se tocan.
function bloqueoPreguntas_(libro, examenId) {
  if (!leerTabla_(libro.getSheetByName('examenes')).some(f => normalizar_(f.id) === normalizar_(examenId))) {
    return 'No se encontró el examen. Actualizá la lista.';
  }
  const n = estadoExamen_(libro, examenId).enCurso;
  if (!n) return '';
  return 'Hay ' + n + (n === 1 ? ' alumno rindiendo' : ' alumnos rindiendo') + ' este examen: no se pueden cambiar sus preguntas. ' +
    'Si quedó alguien sin terminar, cerralo desde la hoja con Evaluaciones → Cerrar abandonados.';
}

// ───────────────────────── Formato de cada tipo ─────────────────────────

// Fila de la hoja → { tipo, enunciado, tiempo, grupo, codigo, opciones | pares | items }
function desdeHoja_(f) {
  const tipo = normalizar_(f.tipo);
  const partes = texto_(f.opciones).split('|').map(s => s.trim()).filter(Boolean);
  const p = {
    tipo: tipo, enunciado: texto_(f.enunciado), tiempo: parseInt(f.tiempo_seg, 10) || '', grupo: texto_(f.grupo),
    codigo: codigoDe_(f.codigo)
  };
  if (tipo === 'mc') {
    const r = parseInt(f.respuesta, 10);
    p.opciones = partes.map((texto, i) => ({ texto: texto, correcta: i + 1 === r }));
  } else if (tipo === 'unir') {
    p.pares = partes.map(par => {
      const i = par.indexOf('=');
      return i > 0 ? { izq: par.slice(0, i).trim(), der: par.slice(i + 1).trim() } : { izq: par, der: '' };
    });
  } else {
    p.items = partes;
  }
  return p;
}

// Pregunta validada → columnas de la hoja.
function haciaHoja_(p) {
  let opciones = '';
  let respuesta = '';
  if (p.tipo === 'mc') {
    opciones = p.opciones.map(o => o.texto).join('|');
    respuesta = p.opciones.findIndex(o => o.correcta) + 1;
  } else if (p.tipo === 'unir') {
    opciones = p.pares.map(x => x.izq + '=' + x.der).join('|');
  } else {
    opciones = p.items.join('|');
  }
  const valores = {
    grupo: textoPlano_(p.grupo),
    tipo: p.tipo,
    enunciado: textoPlano_(p.enunciado),
    opciones: textoPlano_(opciones),
    respuesta: respuesta,
    puntos: 1,
    tiempo_seg: p.tiempo
  };
  // Sin el dato (pedido de una página del panel anterior a esta versión), la celda del código no se toca.
  // Si la columna no existe, escribirFila_ la saltea.
  if (p.codigo !== undefined) valores.codigo = codigoPlano_(p.codigo);
  return valores;
}

function preguntaDesdeFormulario_(d) {
  const tipo = normalizar_(d && d.tipo);
  const p = {
    tipo: tipo,
    enunciado: limpiar_(d.enunciado, 1000),
    tiempo: Number(d.tiempo),
    grupo: limpiar_(d.grupo, 40),
    codigo: d.codigo === undefined || d.codigo === null ? undefined : codigoDe_(d.codigo)
  };
  if (tipo === 'mc') p.opciones = (d.opciones || []).map(o => ({ texto: limpiar_(o.texto, 300), correcta: Boolean(o.correcta) }));
  else if (tipo === 'unir') p.pares = (d.pares || []).map(x => ({ izq: limpiar_(x.izq, 300), der: limpiar_(x.der, 300) }));
  else p.items = (d.items || []).map(t => limpiar_(t, 300));
  return p;
}

// Reglas de la sección 11.4. Errores: { mensaje, indice? (opción, par o ítem) }. Avisos: textos.
function validarPregunta_(p) {
  const errores = [];
  const avisos = [];
  const error = (mensaje, indice) => errores.push({ mensaje: mensaje, indice: indice });

  if (TIPOS.indexOf(p.tipo) < 0) {
    error('Tipo desconocido: usá mc, unir u ordenar.');
    return { errores: errores, avisos: avisos };
  }
  if (!p.enunciado) error('Falta el enunciado.');
  if (!(Number.isInteger(p.tiempo) && p.tiempo >= 5)) {
    error('El tiempo va en segundos: un número entero, de 5 o más.');
  } else {
    const r = TIEMPOS_SUGERIDOS[p.tipo];
    if (p.tiempo < r[0] || p.tiempo > r[1]) avisos.push('El tiempo sugerido para ' + p.tipo + ' es de ' + r[0] + ' a ' + r[1] + ' s.');
  }
  // El código va en su propia columna: puede tener |, = y cualquier otro carácter.
  if (p.codigo && p.codigo.length > MAX_CODIGO) {
    error('El código puede tener hasta ' + MAX_CODIGO + ' caracteres (tiene ' + p.codigo.length + ').', 'codigo');
  }

  const separadores = (texto, indice, permitirIgual) => {
    if (texto.indexOf('|') >= 0) error('El texto no puede tener |: es un separador.', indice);
    if (!permitirIgual && texto.indexOf('=') >= 0) error('El texto no puede tener =: es un separador.', indice);
  };
  const repetidos = (textos, etiqueta) => {
    const vistos = {};
    textos.forEach((t, i) => {
      const k = normalizar_(t);
      if (!k) return;
      if (vistos[k]) error(etiqueta + ' repetido: "' + t + '".', i);
      vistos[k] = true;
    });
  };

  if (p.tipo === 'mc') {
    if (p.opciones.length < 2) error('mc necesita 2 opciones o más.');
    p.opciones.forEach((o, i) => {
      if (!o.texto) error('Hay una opción vacía.', i);
      else separadores(o.texto, i);
    });
    const correctas = p.opciones.filter(o => o.correcta).length;
    if (correctas === 0) error('mc sin opción correcta (falta *).');
    if (correctas > 1) error('mc con más de una opción correcta (va un solo *).');
    repetidos(p.opciones.map(o => o.texto), 'Texto');
  } else if (p.tipo === 'unir') {
    if (p.pares.length < 2) error('unir necesita 2 pares o más.');
    p.pares.forEach((x, i) => {
      if (!x.izq || !x.der) error('A un par le falta un lado.', i);
      separadores(x.izq, i);
      separadores(x.der, i);
    });
    repetidos(p.pares.map(x => x.izq), 'Lado izquierdo');
    repetidos(p.pares.map(x => x.der), 'Lado derecho');
  } else {
    if (p.items.length < 2) error('ordenar necesita 2 ítems o más.');
    p.items.forEach((t, i) => {
      if (!t) error('Hay un ítem vacío.', i);
      else separadores(t, i);
    });
    repetidos(p.items, 'Ítem');
  }
  return { errores: errores, avisos: avisos };
}

// ───────────────────────── Carga rápida ─────────────────────────
//
//   ## <tipo> <tiempo_seg> [grupo]
//   Enunciado (primera línea)
//   ```               (opcional: bloque de código, justo después del enunciado;
//   …                  adentro todo es literal, hasta la línea ``` que lo cierra)
//   ```
//   mc:       * correcta / - incorrecta
//   unir:     izquierda = derecha
//   ordenar:  1. 2. 3. … en el orden correcto
//   Una línea en blanco separa las preguntas.

function vistaPreviaCarga(d) {
  const r = leerCarga_(d && d.texto);
  // Con código: se avisa ya si falta la columna o si el examen se pasa del total.
  const conCodigo = r.preguntas.filter(q => q.codigo);
  if (conCodigo.length) {
    const hoja = libro_().getSheetByName('preguntas');
    const problema = controlCodigo_(encabezados_(hoja), filasDelExamen_(hoja, d.examenId), conCodigo.map(q => q.codigo), null);
    if (problema) {
      r.errores.push({ linea: conCodigo[0].lineaCodigo, mensaje: problema });
      r.errores.sort((a, b) => a.linea - b.linea);
    }
  }
  return {
    ok: true,
    preguntas: r.preguntas.map(q => ({
      linea: q.linea, tipo: q.tipo, tiempo: q.tiempo, grupo: q.grupo, enunciado: q.enunciado,
      cantidad: (q.opciones || q.pares || q.items || []).length, conError: q.conError, codigo: Boolean(q.codigo)
    })),
    errores: r.errores,
    avisos: r.avisos
  };
}

function agregarCarga(d) {
  const r = leerCarga_(d && d.texto);
  if (!r.preguntas.length) return { ok: false, mensaje: 'No hay preguntas para agregar.' };
  if (r.errores.length) return { ok: false, mensaje: 'Hay errores: corregilos antes de agregar.' };

  return conCandado_(() => {
    const libro = libro_();
    const bloqueo = bloqueoPreguntas_(libro, d.examenId);
    if (bloqueo) return { ok: false, mensaje: bloqueo };
    const hoja = libro.getSheetByName('preguntas');
    const mapa = encabezados_(hoja, COLUMNAS_PREGUNTAS);
    const propias = filasDelExamen_(hoja, d.examenId);
    const problema = controlCodigo_(mapa, propias, r.preguntas.map(q => q.codigo), null);
    if (problema) return { ok: false, mensaje: problema };
    let n = propias.reduce((m, f) => Math.max(m, parseInt(f.n, 10) || 0), 0);
    const desde = n + 1;
    r.preguntas.forEach(q => {
      n += 1;
      escribirFila_(hoja, mapa, null, Object.assign({ examen_id: textoPlano_(d.examenId), n: n }, haciaHoja_(q)));
    });
    return { ok: true, agregadas: r.preguntas.length, desde: desde, hasta: n };
  });
}

// Texto → preguntas + errores (con el número de línea) + avisos.
function leerCarga_(texto) {
  const lineas = String(texto || '').replace(/\r\n?/g, '\n').split('\n');
  const preguntas = [];
  const errores = [];
  const avisos = [];
  let q = null;
  let bloque = null;   // bloque de código abierto: { linea, renglones, q }

  const cerrar = () => {
    if (!q) return;
    armarDesdeCarga_(q, errores, avisos);
    preguntas.push(q);
    q = null;
  };

  // Error de la pregunta en curso (o general, si todavía no hay encabezado).
  const errorDe = (pregunta, linea, mensaje) => (pregunta ? pregunta.erroresPropios : errores).push({ linea: linea, mensaje: mensaje });

  // Fin del bloque de código: va justo después del enunciado, uno solo por pregunta.
  const cerrarBloque = () => {
    const b = bloque;
    bloque = null;
    const codigo = codigoDe_(b.renglones.join('\n'));
    if (!b.q) return errorDe(null, b.linea, 'Falta el encabezado (## tipo segundos) antes de este bloque de código.');
    if (!b.q.enunciado) return errorDe(b.q, b.linea, 'El código va después del enunciado (la línea siguiente al ##).');
    if (b.q.entradas.length) return errorDe(b.q, b.linea, 'El código va justo después del enunciado, antes de las opciones.');
    if (b.q.codigo) return errorDe(b.q, b.linea, 'Esta pregunta ya tiene un bloque de código: va uno solo.');
    if (!codigo) return errorDe(b.q, b.linea, 'El bloque de código está vacío.');
    b.q.codigo = codigo;
    b.q.lineaCodigo = b.linea;
  };

  lineas.forEach((crudo, i) => {
    const linea = i + 1;
    const t = crudo.trim();
    // Adentro del bloque de código todo es literal (renglones vacíos, #, |, =, *, -), hasta la línea ```.
    if (bloque) {
      if (t === '```') cerrarBloque();
      else bloque.renglones.push(crudo);
      return;
    }
    // Abre el bloque: ``` sola o con el nombre de un lenguaje (```python), que se ignora.
    if (/^```[^`]*$/.test(t)) {
      bloque = { linea: linea, renglones: [], q: q };
      return;
    }
    if (!t) return;
    if (t.charAt(0) === '#') {
      cerrar();
      q = { linea: linea, enunciado: '', entradas: [], erroresPropios: [] };
      const m = t.match(/^##\s*(\S*)\s*(\S*)\s*(.*)$/);
      if (!m || !m[1]) {
        q.tipo = '';
        q.erroresPropios.push({ linea: linea, mensaje: 'El encabezado va así: ## tipo segundos (ej.: ## mc 40).' });
        return;
      }
      q.tipo = m[1].toLowerCase();
      q.grupo = m[3].trim();
      if (TIPOS.indexOf(q.tipo) < 0) q.erroresPropios.push({ linea: linea, mensaje: 'Tipo "' + m[1] + '" desconocido: usá mc, unir u ordenar.' });
      if (!/^\d+$/.test(m[2])) {
        q.tiempo = NaN;
        q.erroresPropios.push({ linea: linea, mensaje: 'Falta el tiempo en segundos (ej.: ## ' + (q.tipo || 'mc') + ' 40).' });
      } else {
        q.tiempo = Number(m[2]);
      }
      return;
    }
    if (!q) {
      errores.push({ linea: linea, mensaje: 'Falta el encabezado (## tipo segundos) antes de esta línea.' });
      return;
    }
    if (!q.enunciado) {
      q.enunciado = t;
      // Si la primera línea parece una opción, seguramente falta el enunciado.
      const pareceOpcion = (q.tipo === 'mc' && /^[*-]\s/.test(t)) || (q.tipo === 'ordenar' && /^\d+\s*[.)]\s/.test(t)) ||
        (q.tipo === 'unir' && /\s=\s/.test(t));
      if (pareceOpcion) q.erroresPropios.push({ linea: linea, mensaje: 'Esta línea parece una opción: la primera línea después del ## es el enunciado.' });
      return;
    }
    q.entradas.push({ linea: linea, texto: t });
  });
  if (bloque) {
    errorDe(bloque.q, bloque.linea, 'El bloque de código que empieza en esta línea no se cerró: falta la línea ``` del final.');
    if (bloque.q) bloque.q.sinCerrar = true; // el bloque se llevó las opciones: no se suman errores de rebote
    bloque = null;
  }
  cerrar();
  errores.sort((a, b) => a.linea - b.linea);
  return { preguntas: preguntas, errores: errores, avisos: avisos };
}

function armarDesdeCarga_(q, errores, avisos) {
  const antes = errores.length;
  q.erroresPropios.forEach(e => errores.push(e));
  const lineasDe = [];  // índice de opción/par/ítem → línea

  if (q.tipo === 'mc') {
    q.opciones = [];
    q.entradas.forEach(e => {
      const m = e.texto.match(/^([*-])\s*(.*)$/);
      if (!m) {
        errores.push({ linea: e.linea, mensaje: 'En mc cada opción empieza con * (la correcta) o - (las incorrectas).' });
        return;
      }
      q.opciones.push({ texto: m[2].trim(), correcta: m[1] === '*' });
      lineasDe.push(e.linea);
    });
  } else if (q.tipo === 'unir') {
    q.pares = [];
    q.entradas.forEach(e => {
      const partes = e.texto.split('=');
      if (partes.length < 2) {
        errores.push({ linea: e.linea, mensaje: 'En unir cada par va así: izquierda = derecha.' });
        return;
      }
      if (partes.length > 2) {
        errores.push({ linea: e.linea, mensaje: 'El par tiene más de un =: el texto no puede tener =.' });
        return;
      }
      q.pares.push({ izq: partes[0].trim(), der: partes[1].trim() });
      lineasDe.push(e.linea);
    });
  } else if (q.tipo === 'ordenar') {
    q.items = [];
    q.entradas.forEach(e => {
      const m = e.texto.match(/^(\d+)\s*[.)]\s*(.*)$/);
      if (!m) {
        errores.push({ linea: e.linea, mensaje: 'En ordenar cada ítem va numerado: 1. texto' });
        return;
      }
      const esperado = q.items.length + 1;
      if (Number(m[1]) !== esperado) errores.push({ linea: e.linea, mensaje: 'El número debería ser ' + esperado + '.' });
      q.items.push(m[2].trim());
      lineasDe.push(e.linea);
    });
  }

  if (!q.enunciado && TIPOS.indexOf(q.tipo) >= 0) errores.push({ linea: q.linea, mensaje: 'Falta el enunciado (la línea siguiente al ##).' });
  if (TIPOS.indexOf(q.tipo) >= 0 && !isNaN(q.tiempo) && !q.sinCerrar) {
    const v = validarPregunta_(q);
    v.errores.forEach(e => {
      if (e.mensaje === 'Falta el enunciado.') return; // ya avisado arriba
      const lineaError = e.indice === 'codigo' ? q.lineaCodigo || q.linea
        : e.indice !== undefined && lineasDe[e.indice] ? lineasDe[e.indice] : q.linea;
      errores.push({ linea: lineaError, mensaje: e.mensaje });
    });
    v.avisos.forEach(a => avisos.push({ linea: q.linea, mensaje: a }));
  }
  q.conError = errores.length > antes;
  delete q.entradas;
  delete q.erroresPropios;
  delete q.sinCerrar;
}

// ───────────────────────── Escritura ─────────────────────────

// Escribe las columnas de `valores` (por nombre). Sin fila: agrega una al final.
function escribirFila_(hoja, mapa, fila, valores) {
  if (!fila) {
    const nueva = new Array(hoja.getLastColumn()).fill('');
    Object.keys(valores).forEach(c => { if (tiene_(mapa, c)) nueva[mapa[c]] = valores[c]; });
    hoja.appendRow(nueva);
    return hoja.getLastRow();
  }
  Object.keys(valores).forEach(c => {
    if (tiene_(mapa, c)) hoja.getRange(fila, mapa[c] + 1).setValue(valores[c]);
  });
  return fila;
}

function conCandado_(fn) {
  const candado = LockService.getScriptLock();
  candado.waitLock(ESPERA_CANDADO_MS);
  try {
    const r = fn();
    SpreadsheetApp.flush();
    return r;
  } finally {
    candado.releaseLock();
  }
}

function tiene_(obj, clave) {
  return Object.prototype.hasOwnProperty.call(obj, clave);
}

// "lun 30/11 · 10:30–11:30" (o con las dos fechas, si son días distintos).
function horario_(inicio, fin) {
  const zona = Session.getScriptTimeZone();
  const dia = d => Utilities.formatDate(d, zona, 'dd/MM');
  const hora = d => Utilities.formatDate(d, zona, 'HH:mm');
  const semana = d => ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'][Number(Utilities.formatDate(d, zona, 'u')) % 7];
  const i = esFecha_(inicio) ? inicio : null;
  const f = esFecha_(fin) ? fin : null;
  if (i && f && dia(i) === dia(f)) return semana(i) + ' ' + dia(i) + ' · ' + hora(i) + '–' + hora(f);
  if (i && f) return dia(i) + ' ' + hora(i) + ' – ' + dia(f) + ' ' + hora(f);
  if (i) return 'desde ' + dia(i) + ' ' + hora(i);
  if (f) return 'hasta ' + dia(f) + ' ' + hora(f);
  return '';
}

// ───────────────────────── En vivo ─────────────────────────

// Intentos de un examen: estado de cada alumno. Los contadores los arma la página, según el curso elegido.
function enVivo(examenId) {
  const libro = libro_();
  const buscado = normalizar_(examenId);
  const hoja = libro.getSheetByName('intentos');
  const mapa = encabezados_(hoja, COLUMNAS_INTENTOS);
  const alumnos = [];

  const ultima = hoja.getLastRow();
  if (ultima >= 2) {
    // Primero la columna del examen; después, solo el bloque de filas que le corresponde.
    const ids = hoja.getRange(2, mapa.examen_id + 1, ultima - 1, 1).getValues().map(f => normalizar_(f[0]));
    const filas = [];
    ids.forEach((id, i) => { if (id === buscado) filas.push(i + 2); });
    if (filas.length) {
      const desde = filas[0];
      const hasta = filas[filas.length - 1];
      const bloque = hoja.getRange(desde, 1, hasta - desde + 1, hoja.getLastColumn()).getValues();
      filas.forEach(fila => {
        const a = alumnoDesdeFila_(mapa, bloque[fila - desde], fila);
        if (a) alumnos.push(a);
      });
    }
  }

  // Primero los que están en curso; después, por última actividad.
  alumnos.sort((a, b) => (a.estado === 'en_curso' ? 0 : 1) - (b.estado === 'en_curso' ? 0 : 1) || b.actividad - a.actividad);

  return { ok: true, alumnos: alumnos, ahora: Date.now() };
}

function alumnoDesdeFila_(mapa, v, fila) {
  const creado = v[mapa.creado];
  if (!esFecha_(creado)) return null;
  let d = null;
  try {
    d = JSON.parse(v[mapa.datos]);
  } catch (err) {
    d = null;
  }
  const items = (d && d.items) || [];
  const total = items.length;
  const abierto = texto_(v[mapa.estado]) === 'abierto';
  const enPantalla = items.findIndex(it => it.estado === 'entregada');
  const hechas = items.filter(it => it.estado !== 'pendiente' && it.estado !== 'entregada').length;
  const correctas = items.reduce((s, it) => s + (it.punto === 1 ? 1 : 0), 0);
  const actualizado = v[mapa.actualizado];
  const ultimaSalida = items.reduce((m, it) => (it.motivo === 'salida' && it.cerrada > m ? it.cerrada : m), 0) || null;

  let estado = 'en_curso';
  if (!abierto) estado = d && d.cierre === 'salidas' ? 'salidas' : d && d.cierre === 'abandonado' ? 'abandonado' : 'entregado';

  return {
    id: String(creado.getTime()),
    fila: fila,
    apellido: texto_(v[mapa.apellido]),
    nombre: texto_(v[mapa.nombre]),
    curso: texto_(v[mapa.curso]),
    estado: estado,
    pregunta: abierto ? (enPantalla >= 0 ? enPantalla + 1 : Math.min(hechas + 1, total)) : null,
    enPausa: abierto && enPantalla < 0,
    total: total,
    salidas: Number(v[mapa.salidas]) || 0,
    max_salidas: (d && d.examen && d.examen.max_salidas) || 2,
    ultimaSalida: ultimaSalida,
    actividad: esFecha_(actualizado) ? actualizado.getTime() : creado.getTime(),
    correctas: abierto ? null : correctas,
    nota: abierto || !total ? null : Math.max(1, Math.round((100 * correctas) / total) / 10),
    codigo: abierto ? null : (d && d.codigo) || null
  };
}

// ───────────────────────── Ver cartel ─────────────────────────

// El mismo cartel final que vio el alumno, armado con su fila de `resultados` (por el código).
// El texto de cada pregunta sale de la copia que guardó el intento (lo que vio el alumno); si no está,
// de la pestaña `preguntas`. Nunca devuelve la respuesta correcta ni lo que eligió el alumno.
// { codigo, id, fila } (id y fila: los del intento, para encontrarlo rápido)
function cartel(d) {
  const codigo = texto_(d && d.codigo);
  if (!codigo) return { ok: false, mensaje: 'Ese alumno todavía no entregó.' };
  const libro = libro_();

  const res = libro.getSheetByName('resultados');
  const mres = encabezados_(res, ['fecha', 'examen_id', 'apellido', 'nombre', 'curso', 'nota', 'puntaje', 'total', 'cierre', 'codigo', 'detalle']);
  const ultima = res.getLastRow();
  const celda = ultima < 2 ? null : res
    .getRange(2, mres.codigo + 1, ultima - 1, 1)
    .createTextFinder(codigo)
    .matchCase(true)
    .matchEntireCell(true)
    .findNext();
  if (!celda) return { ok: false, mensaje: 'No se encontró su resultado en la hoja.' };
  const v = res.getRange(celda.getRow(), 1, 1, res.getLastColumn()).getValues()[0];
  const examenId = texto_(v[mres.examen_id]);
  let detalle = [];
  try {
    detalle = JSON.parse(v[mres.detalle]) || [];
  } catch (err) {
    detalle = [];
  }

  // Copia del examen que guardó el intento: enunciados en el orden en que le salieron, materia, título y si mostraba la nota.
  let copia = null;
  try {
    const hoja = libro.getSheetByName('intentos');
    const mapa = encabezados_(hoja, COLUMNAS_INTENTOS);
    const fila = d.id ? ubicarIntento_(hoja, mapa, String(d.id), Number(d.fila)) : null;
    if (fila) {
      const datos = JSON.parse(hoja.getRange(fila, mapa.datos + 1).getValue());
      if (datos && datos.codigo === codigo) copia = datos;
    }
  } catch (err) {
    copia = null;
  }

  const enunciadoDe = {};
  if (!copia) {
    leerTabla_(libro.getSheetByName('preguntas')).forEach(f => {
      if (normalizar_(f.examen_id) === normalizar_(examenId)) enunciadoDe[texto_(f.n)] = texto_(f.enunciado);
    });
  }
  const examen = leerTabla_(libro.getSheetByName('examenes')).find(f => normalizar_(f.id) === normalizar_(examenId)) || {};
  const info = (copia && copia.examen) || {
    materia: texto_(examen.materia),
    titulo: texto_(examen.titulo),
    mostrar_nota: siNo_(examen.mostrar_nota, true)
  };

  // Solo las preguntas que le salieron (las pendientes no las vio).
  const items = detalle
    .filter(x => x && x.estado !== 'pendiente')
    .map(x => {
      const it = copia && copia.items && copia.items[x.n - 1];
      const enunciado = it ? it.enunciado : (enunciadoDe[texto_(x.pregunta)] || 'Pregunta ' + x.n);
      return { n: x.n, inicio: inicioDe_(enunciado), ok: x.ok === true, motivo: x.salida ? 'salida' : (x.sin_tiempo ? 'sin_tiempo' : null) };
    });

  const fecha = v[mres.fecha];
  return {
    ok: true,
    resumen: {
      materia: info.materia,
      titulo: info.titulo,
      apellido: texto_(v[mres.apellido]),
      nombre: texto_(v[mres.nombre]),
      curso: texto_(v[mres.curso]),
      fecha: esFecha_(fecha) ? Utilities.formatDate(fecha, Session.getScriptTimeZone(), 'dd/MM/yyyy HH:mm') : texto_(fecha),
      items: items,
      correctas: Number(v[mres.puntaje]) || 0,
      total: Number(v[mres.total]) || items.length,
      nota: info.mostrar_nota ? Number(v[mres.nota]) : null,
      cierre: texto_(v[mres.cierre]),
      codigo: codigo
    }
  };
}

// Primeros ~40 caracteres, cortados en palabra (igual que el cartel del alumno).
function inicioDe_(enunciado) {
  const t = texto_(enunciado).replace(/\s+/g, ' ');
  if (t.length <= 40) return t;
  let corte = t.lastIndexOf(' ', 40);
  if (corte < 20) corte = 40;
  return t.slice(0, corte).replace(/[\s.,;:¿¡(\-]+$/, '') + '…';
}

// ───────────────────────── Corregir datos ─────────────────────────

// { id, fila, apellido, nombre, curso } → corrige en `intentos` y en `resultados` y recalcula la clave.
function corregir(c) {
  const apellido = limpiar_(c && c.apellido, 60);
  const nombre = limpiar_(c && c.nombre, 60);
  const curso = limpiar_(c && c.curso, 30);
  if (!apellido || !nombre || !curso) return { ok: false, mensaje: 'Completá apellido, nombre y curso.' };

  const candado = LockService.getScriptLock();
  candado.waitLock(ESPERA_CANDADO_MS);
  try {
    const libro = libro_();
    const hoja = libro.getSheetByName('intentos');
    const mapa = encabezados_(hoja, COLUMNAS_INTENTOS);
    const fila = ubicarIntento_(hoja, mapa, String(c.id), Number(c.fila));
    if (!fila) return { ok: false, mensaje: 'No se encontró ese intento. Actualizá la lista.' };

    const v = hoja.getRange(fila, 1, 1, hoja.getLastColumn()).getValues()[0];
    const clave = [v[mapa.examen_id], apellido, nombre].map(normalizar_).join('|');

    // Intento único: la clave nueva no puede ser la de otro intento del mismo examen.
    const claves = hoja.getRange(2, mapa.clave + 1, hoja.getLastRow() - 1, 1).getValues();
    const choca = claves.some((f, i) => i + 2 !== fila && texto_(f[0]) === clave);
    if (choca) {
      return { ok: false, mensaje: 'Ya hay otro intento de este examen con ese apellido y nombre. No se guardó.' };
    }

    hoja.getRange(fila, mapa.apellido + 1).setValue(textoPlano_(apellido));
    hoja.getRange(fila, mapa.nombre + 1).setValue(textoPlano_(nombre));
    hoja.getRange(fila, mapa.curso + 1).setValue(textoPlano_(curso));
    hoja.getRange(fila, mapa.clave + 1).setValue(textoPlano_(clave));

    // Si ya entregó, también en `resultados` (se vinculan por el código).
    let enResultados = false;
    let d = null;
    try {
      d = JSON.parse(v[mapa.datos]);
    } catch (err) {
      d = null;
    }
    if (d && d.codigo) {
      const res = libro.getSheetByName('resultados');
      const mres = encabezados_(res, COLUMNAS_RESULTADOS);
      const ultima = res.getLastRow();
      const celda = ultima < 2 ? null : res
        .getRange(2, mres.codigo + 1, ultima - 1, 1)
        .createTextFinder(d.codigo)
        .matchCase(true)
        .matchEntireCell(true)
        .findNext();
      if (celda) {
        const fr = celda.getRow();
        res.getRange(fr, mres.apellido + 1).setValue(textoPlano_(apellido));
        res.getRange(fr, mres.nombre + 1).setValue(textoPlano_(nombre));
        res.getRange(fr, mres.curso + 1).setValue(textoPlano_(curso));
        enResultados = true;
      }
    }
    SpreadsheetApp.flush();
    return { ok: true, enResultados: enResultados };
  } finally {
    candado.releaseLock();
  }
}

// La fila puede haberse corrido si se borraron filas: se confirma con la fecha de creación.
function ubicarIntento_(hoja, mapa, id, filaSugerida) {
  const ultima = hoja.getLastRow();
  const coincide = fila => {
    const c = hoja.getRange(fila, mapa.creado + 1).getValue();
    return esFecha_(c) && String(c.getTime()) === id;
  };
  if (filaSugerida >= 2 && filaSugerida <= ultima && coincide(filaSugerida)) return filaSugerida;
  if (ultima < 2) return null;
  const creados = hoja.getRange(2, mapa.creado + 1, ultima - 1, 1).getValues();
  const i = creados.findIndex(f => esFecha_(f[0]) && String(f[0].getTime()) === id);
  return i >= 0 ? i + 2 : null;
}

// ───────────────────────── Hoja ─────────────────────────

function libro_() {
  const id = PropertiesService.getScriptProperties().getProperty(PROP_HOJA);
  if (!id) throw new Error('Falta configurar la hoja.');
  return SpreadsheetApp.openById(id);
}

function encabezados_(hoja, requeridos) {
  const ancho = hoja.getLastColumn();
  const fila = ancho ? hoja.getRange(1, 1, 1, ancho).getValues()[0] : [];
  const mapa = {};
  fila.forEach((h, i) => {
    const n = String(h).trim().toLowerCase();
    if (n && !Object.prototype.hasOwnProperty.call(mapa, n)) mapa[n] = i;
  });
  (requeridos || []).forEach(h => {
    if (!Object.prototype.hasOwnProperty.call(mapa, h)) throw new Error('Falta la columna "' + h + '" en "' + hoja.getName() + '".');
  });
  return mapa;
}

// Toda la pestaña como objetos { encabezado: valor, _fila }.
function leerTabla_(hoja) {
  const valores = hoja.getDataRange().getValues();
  const encabezados = (valores.shift() || []).map(h => String(h).trim().toLowerCase());
  return valores.map((fila, i) => {
    const obj = { _fila: i + 2 };
    encabezados.forEach((h, j) => { if (h && !tiene_(obj, h)) obj[h] = fila[j]; });
    return obj;
  });
}

// Solo algunas columnas (para no leer el JSON de `intentos` cuando no hace falta).
function leerColumnas_(hoja, columnas) {
  const mapa = encabezados_(hoja, columnas);
  const ultima = hoja.getLastRow();
  if (ultima < 2) return [];
  const datos = {};
  columnas.forEach(c => { datos[c] = hoja.getRange(2, mapa[c] + 1, ultima - 1, 1).getValues(); });
  const filas = [];
  for (let i = 0; i < ultima - 1; i++) {
    const obj = { _fila: i + 2 };
    columnas.forEach(c => { obj[c] = datos[c][i][0]; });
    filas.push(obj);
  }
  return filas;
}

// ───────────────────────── Utilidades (iguales a las del script del alumno) ─────────────────────────

function texto_(v) {
  return v === null || v === undefined ? '' : String(v).trim();
}

function limpiar_(v, max) {
  return texto_(v).replace(/\s+/g, ' ').slice(0, max).trim();
}

// Minúsculas, sin tildes y sin espacios de más: la misma normalización de la clave del intento único.
function normalizar_(v) {
  return texto_(v)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function textoPlano_(v) {
  const t = texto_(v);
  return t ? "'" + t : '';
}

// Bloque de código: a diferencia de texto_(), conserva la sangría, las tabulaciones y los
// renglones vacíos del medio. Solo quita los renglones vacíos del principio y del final
// y los espacios al final de cada renglón. (Igual que en el script del alumno.)
function codigoDe_(v) {
  if (v === null || v === undefined) return '';
  return String(v)
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/^\n+|\n+$/g, '');
}

// Como textoPlano_(), pero sin recortar la sangría del primer renglón.
function codigoPlano_(v) {
  const t = codigoDe_(v);
  return t ? "'" + t : '';
}

function siNo_(v, porDefecto) {
  if (v === true) return true;
  if (v === false) return false;
  const t = normalizar_(v);
  if (!t) return porDefecto;
  if (['si', 's', 'true', 'verdadero', '1', 'x'].indexOf(t) >= 0) return true;
  if (['no', 'n', 'false', 'falso', '0'].indexOf(t) >= 0) return false;
  return porDefecto;
}

function esFecha_(v) {
  return Object.prototype.toString.call(v) === '[object Date]' && !isNaN(v.getTime());
}
