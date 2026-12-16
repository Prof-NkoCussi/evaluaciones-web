/**
 * Evaluaciones Web — script de la hoja "Evaluaciones - Resultados".
 * Se publica como app web y es el único que conoce las preguntas y las respuestas.
 * Este archivo no contiene preguntas: todo se lee de la hoja.
 *
 * @OnlyCurrentDoc
 */

// ───────────────────────── Configuración ─────────────────────────

const HOJAS = {
  examenes: ['id', 'materia', 'titulo', 'cursos', 'pin', 'inicio', 'fin', 'max_salidas', 'mostrar_nota', 'activo'],
  // `codigo` es opcional: no se pide en encabezados_(), así todo sigue andando sin esa columna.
  preguntas: ['examen_id', 'n', 'grupo', 'tipo', 'enunciado', 'opciones', 'respuesta', 'puntos', 'tiempo_seg', 'codigo'],
  intentos: ['clave', 'token', 'examen_id', 'apellido', 'nombre', 'curso', 'estado', 'creado', 'actualizado', 'salidas', 'datos'],
  resultados: ['fecha', 'examen_id', 'apellido', 'nombre', 'curso', 'nota', 'puntaje', 'total', 'salidas', 'cierre', 'tiempo_total', 'codigo', 'detalle']
};

const TIPOS = ['mc', 'unir', 'ordenar'];
const TIEMPO_POR_DEFECTO = { mc: 40, unir: 75, ordenar: 50 };
const MAX_SALIDAS_POR_DEFECTO = 2;
const MARGEN_SEG = 5;               // tolerancia por demoras de conexión
const MINUTOS_ABANDONO = 30;        // después de `fin`, para "Cerrar abandonados"
const ESPERA_CANDADO_MS = 25000;
const ALFABETO_ID = 'abcdefghjkmnpqrstuvwxyz23456789';
const ALFABETO_CODIGO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // sin 0/O ni 1/I/L
const FORMATO_FECHA = 'dd/MM/yyyy HH:mm';

const MENSAJES = {
  datos_incompletos: 'Completá todos los datos.',
  examen_inexistente: 'No se encontró el examen. Revisá el enlace.',
  examen_inactivo: 'Este examen no está habilitado.',
  fuera_de_horario: 'El examen no está habilitado en este horario.',
  pin_incorrecto: 'PIN incorrecto.',
  ya_rindio: 'Ya hiciste este examen.',
  token_invalido: 'La sesión terminó. Volvé a ingresar con tus datos.',
  examen_cerrado: 'La sesión terminó. Volvé a ingresar con tus datos.',
  error_servidor: 'Hubo un error. Avisale al profe.'
};

// Error esperado: viaja al navegador con su código.
class ErrorEval extends Error {
  constructor(codigo) {
    super(codigo);
    this.codigo = codigo;
  }
}

// ───────────────────────── Entrada web ─────────────────────────

function doGet() {
  return ContentService.createTextOutput('ok');
}

function doPost(e) {
  try {
    const pedido = leerPedido_(e);
    const acciones = {
      examen: accionExamen_,
      iniciar: accionIniciar_,
      responder: accionResponder_,
      salida: accionSalida_,
      siguiente: accionSiguiente_
    };
    const accion = acciones[pedido.accion];
    if (!accion || !Object.prototype.hasOwnProperty.call(acciones, pedido.accion)) {
      throw new ErrorEval('datos_incompletos');
    }
    const resultado = pedido.accion === 'examen' ? accion(pedido) : conCandado_(() => accion(pedido));
    return json_(Object.assign({ ok: true }, resultado));
  } catch (err) {
    const codigo = err instanceof ErrorEval ? err.codigo : 'error_servidor';
    if (codigo === 'error_servidor') console.error((err && err.stack) || err);
    return json_({ ok: false, error: codigo, mensaje: MENSAJES[codigo] });
  }
}

function leerPedido_(e) {
  const contenido = e && e.postData && e.postData.contents;
  if (!contenido) throw new ErrorEval('datos_incompletos');
  let pedido;
  try {
    pedido = JSON.parse(contenido);
  } catch (err) {
    throw new ErrorEval('datos_incompletos');
  }
  if (!pedido || typeof pedido !== 'object') throw new ErrorEval('datos_incompletos');
  return pedido;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// Toda escritura pasa por acá.
function conCandado_(fn) {
  const candado = LockService.getScriptLock();
  if (!candado.tryLock(ESPERA_CANDADO_MS)) throw new Error('No se pudo tomar el candado');
  try {
    return fn();
  } finally {
    SpreadsheetApp.flush();
    candado.releaseLock();
  }
}

// ───────────────────────── Acciones ─────────────────────────

// { ev } → datos públicos del examen. Nunca manda PIN ni preguntas.
function accionExamen_(p) {
  const ex = buscarExamen_(p.ev);
  if (!ex) throw new ErrorEval('examen_inexistente');
  return {
    materia: ex.materia,
    titulo: ex.titulo,
    cursos: ex.cursos,
    max_salidas: ex.max_salidas,
    mostrar_nota: ex.mostrar_nota,
    disponible: ex.activo && enHorario_(ex, Date.now())
  };
}

// { ev, apellido, nombre, curso, pin, ingreso } → intento nuevo o retomado.
// `ingreso` identifica cada toque de "Empezar": si llega repetido (reintento por red),
// se devuelve el mismo estado sin contarlo como reingreso.
function accionIniciar_(p) {
  const apellido = limpiar_(p.apellido, 60);
  const nombre = limpiar_(p.nombre, 60);
  const curso = limpiar_(p.curso, 30);
  const pin = limpiar_(p.pin, 30);
  const ingreso = limpiar_(p.ingreso, 40);
  if (!texto_(p.ev) || !apellido || !nombre || !curso || !pin) throw new ErrorEval('datos_incompletos');

  const ex = buscarExamen_(p.ev);
  if (!ex) throw new ErrorEval('examen_inexistente');
  if (!ex.activo) throw new ErrorEval('examen_inactivo');
  if (!ex.pin || normalizar_(pin) !== normalizar_(ex.pin)) throw new ErrorEval('pin_incorrecto');

  const ahora = Date.now();
  const clave = [ex.id, apellido, nombre].map(normalizar_).join('|');
  const existente = buscarIntento_('clave', clave);
  if (existente) {
    const repetido = ingreso && existente.datos.ingreso && existente.datos.ingreso.id === ingreso;
    if (existente.estado !== 'abierto') {
      if (repetido) return finDe_(existente);
      throw new ErrorEval('ya_rindio');
    }
    return repetido ? repetirIngreso_(existente, ahora) : retomar_(existente, ahora, ingreso);
  }

  // El horario solo se controla para empezar.
  if (!enHorario_(ex, ahora)) throw new ErrorEval('fuera_de_horario');

  const filas = leerPreguntas_(ex.id);
  if (!filas.length) throw new Error('El examen "' + ex.id + '" no tiene preguntas');

  const intento = {
    fila: null,
    clave: clave,
    token: nuevoToken_(),
    examen_id: ex.id,
    apellido: apellido,
    nombre: nombre,
    curso: curso,
    estado: 'abierto',
    creado: ahora,
    salidas: 0,
    datos: {
      v: 1,
      examen: {
        materia: ex.materia,
        titulo: ex.titulo,
        max_salidas: ex.max_salidas,
        mostrar_nota: ex.mostrar_nota
      },
      items: armarItems_(filas),
      ingreso: ingreso ? { id: ingreso, retomado: false } : null,
      cierre: null,
      cerrado: null,
      codigo: null
    }
  };
  const respuesta = avanzar_(intento, ahora);
  guardarIntento_(intento);
  return Object.assign({ token: intento.token }, respuesta);
}

// El mismo "Empezar" llegó dos veces: mismo token y mismo estado, sin anular nada.
function repetirIngreso_(intento, ahora) {
  const respuesta = avanzar_(intento, ahora);
  guardarIntento_(intento);
  if (respuesta.estado !== 'pregunta') return respuesta;
  if (intento.datos.ingreso.retomado) respuesta.retomado = true;
  return Object.assign({ token: intento.token }, respuesta);
}

// Mismo alumno, intento abierto: token nuevo y sigue desde la próxima pregunta.
function retomar_(intento, ahora, ingreso) {
  intento.token = nuevoToken_();
  intento.datos.ingreso = ingreso ? { id: ingreso, retomado: true } : null;
  const actual = intento.datos.items.find(it => it.estado === 'entregada');
  if (actual) {
    anular_(actual, ahora, 'reingreso');
    intento.salidas += 1;
  }

  let respuesta;
  if (intento.salidas >= intento.datos.examen.max_salidas) {
    cerrar_(intento, 'salidas', ahora);
    respuesta = finDe_(intento);
  } else {
    respuesta = avanzar_(intento, ahora);
    if (respuesta.estado === 'pregunta') respuesta.retomado = true;
  }
  guardarIntento_(intento);
  return respuesta.estado === 'pregunta' ? Object.assign({ token: intento.token }, respuesta) : respuesta;
}

// { token, n, respuesta } → corrige `n` y entrega la siguiente (o cierra).
function accionResponder_(p) {
  const intento = intentoPorToken_(p.token);
  if (intento.estado !== 'abierto') return finDe_(intento);

  const ahora = Date.now();
  const it = intento.datos.items[Number(p.n) - 1];
  // Si `n` ya estaba respondida (reintento por red), se devuelve el estado actual.
  if (it && it.estado === 'entregada') {
    const seg = (ahora - it.entregada) / 1000;
    const resp = acotar_(p.respuesta);
    it.estado = 'respondida';
    it.resp = resp;
    it.seg = Math.round(seg);
    it.cerrada = ahora;
    if (seg > it.tiempo + MARGEN_SEG) {
      it.punto = 0;
      it.motivo = 'sin_tiempo';
    } else {
      it.punto = corregir_(it, resp);
      // En blanco al agotarse el tiempo: lo envía el navegador cuando el reloj llega a 0.
      it.motivo = resp === null && seg >= it.tiempo - 3 ? 'sin_tiempo' : null;
    }
  }
  const respuesta = avanzar_(intento, ahora);
  guardarIntento_(intento);
  return respuesta;
}

// { token, n, motivo } → anula `n` si es la que está en pantalla. Idempotente por `n`.
function accionSalida_(p) {
  const intento = intentoPorToken_(p.token);
  if (intento.estado === 'abierto') {
    const ahora = Date.now();
    const it = intento.datos.items[Number(p.n) - 1];
    if (it && it.estado === 'entregada') {
      anular_(it, ahora, limpiar_(p.motivo, 40) || 'salida');
      intento.salidas += 1;
      if (intento.salidas >= intento.datos.examen.max_salidas) {
        cerrar_(intento, 'salidas', ahora);
      } else if (!intento.datos.items.some(x => x.estado === 'pendiente')) {
        cerrar_(intento, 'completo', ahora);
      }
      guardarIntento_(intento);
    }
  }
  return { salidas: intento.salidas, cerrado: intento.estado !== 'abierto' };
}

// { token, recarga } → estado actual.
// Con `recarga: true` (la página se recargó): cuenta como salida, anula la pregunta en pantalla
// y responde `pausa`; la siguiente se entrega recién cuando el alumno toca "Seguir".
function accionSiguiente_(p) {
  const intento = intentoPorToken_(p.token);
  if (intento.estado !== 'abierto') return finDe_(intento);
  const ahora = Date.now();

  if (p.recarga === true) {
    const actual = intento.datos.items.find(it => it.estado === 'entregada');
    if (actual) {
      anular_(actual, ahora, 'recarga');
      intento.salidas += 1;
    }
    if (intento.salidas >= intento.datos.examen.max_salidas) {
      cerrar_(intento, 'salidas', ahora);
    } else if (!intento.datos.items.some(it => it.estado === 'pendiente')) {
      cerrar_(intento, 'completo', ahora);
    }
    guardarIntento_(intento);
    if (intento.estado !== 'abierto') return finDe_(intento);
    return {
      estado: 'pausa',
      salidas: intento.salidas,
      max_salidas: intento.datos.examen.max_salidas,
      alumno: alumno_(intento)
    };
  }

  const respuesta = avanzar_(intento, ahora);
  guardarIntento_(intento);
  return respuesta;
}

// ───────────────────────── Flujo del intento ─────────────────────────

// Reenvía la pregunta en curso o entrega la próxima pendiente. Si no queda ninguna, cierra.
function avanzar_(intento, ahora) {
  const items = intento.datos.items;
  let i = items.findIndex(it => it.estado === 'entregada');
  if (i < 0) {
    i = items.findIndex(it => it.estado === 'pendiente');
    if (i < 0) {
      cerrar_(intento, 'completo', ahora);
      return finDe_(intento);
    }
    items[i].estado = 'entregada';
    items[i].entregada = ahora;
  }
  return {
    estado: 'pregunta',
    pregunta: preguntaPublica_(intento.datos, i, ahora),
    salidas: intento.salidas,
    max_salidas: intento.datos.examen.max_salidas,
    alumno: alumno_(intento)
  };
}

// Datos del alumno tal como los escribió (para la marca de agua).
function alumno_(intento) {
  return { apellido: intento.apellido, nombre: intento.nombre, curso: intento.curso };
}

function anular_(it, ahora, motivoSalida) {
  it.estado = 'anulada';
  it.punto = 0;
  it.motivo = 'salida';
  it.salida = motivoSalida;
  it.cerrada = ahora;
  it.seg = it.entregada ? Math.round((ahora - it.entregada) / 1000) : null;
}

function cerrar_(intento, cierre, ahora) {
  if (intento.estado !== 'abierto') return;
  const d = intento.datos;

  // Pregunta que quedó en pantalla (intento abandonado).
  d.items.forEach(it => {
    if (it.estado !== 'entregada') return;
    const seg = (ahora - it.entregada) / 1000;
    it.estado = 'sin_responder';
    it.punto = 0;
    it.seg = Math.round(seg);
    it.cerrada = ahora;
    it.motivo = seg > it.tiempo + MARGEN_SEG ? 'sin_tiempo' : null;
  });

  d.cierre = cierre;
  d.cerrado = ahora;
  d.codigo = nuevoCodigo_();
  intento.estado = 'cerrado';
  releerAlumno_(intento);

  const calculo = calcular_(d);
  const hoja = hoja_('resultados');
  const mapa = encabezados_(hoja, HOJAS.resultados);
  const fila = new Array(hoja.getLastColumn()).fill('');
  const poner = (columna, valor) => { fila[mapa[columna]] = valor; };
  poner('fecha', new Date(ahora));
  poner('examen_id', textoPlano_(intento.examen_id));
  poner('apellido', textoPlano_(intento.apellido));
  poner('nombre', textoPlano_(intento.nombre));
  poner('curso', textoPlano_(intento.curso));
  poner('nota', calculo.nota);
  poner('puntaje', calculo.correctas);
  poner('total', calculo.total);
  poner('salidas', intento.salidas);
  poner('cierre', cierre);
  poner('tiempo_total', Math.round((ahora - intento.creado) / 1000));
  poner('codigo', textoPlano_(d.codigo));
  poner('detalle', detalle_(d));
  hoja.appendRow(fila);
}

function finDe_(intento) {
  return { estado: 'fin', resumen: resumen_(intento) };
}

function calcular_(d) {
  const total = d.items.length;
  const correctas = d.items.reduce((suma, it) => suma + (it.punto === 1 ? 1 : 0), 0);
  const nota = total ? Math.max(1, Math.round((100 * correctas) / total) / 10) : 1;
  return { correctas: correctas, total: total, nota: nota };
}

function resumen_(intento) {
  const d = intento.datos;
  const calculo = calcular_(d);
  const items = [];
  d.items.forEach((it, i) => {
    if (!it.entregada) return; // solo las que le salieron
    items.push({ n: i + 1, inicio: inicioDe_(it.enunciado), ok: it.punto === 1, motivo: it.motivo || null });
  });
  return {
    materia: d.examen.materia,
    titulo: d.examen.titulo,
    apellido: intento.apellido,
    nombre: intento.nombre,
    curso: intento.curso,
    fecha: formatearFecha_(d.cerrado || Date.now()),
    items: items,
    correctas: calculo.correctas,
    total: calculo.total,
    nota: d.examen.mostrar_nota ? calculo.nota : null,
    cierre: d.cierre,
    codigo: d.codigo
  };
}

// Para la columna `detalle`: respuesta (en texto), si estuvo bien, segundos y motivo.
function detalle_(d) {
  const filas = d.items.map((it, i) => ({
    n: i + 1,
    pregunta: it.q,
    tipo: it.tipo,
    estado: it.estado,
    respuesta: respuestaEnTexto_(it),
    ok: it.punto === 1,
    seg: it.seg,
    sin_tiempo: it.motivo === 'sin_tiempo',
    salida: it.motivo === 'salida' ? it.salida : null
  }));
  let texto = JSON.stringify(filas);
  if (texto.length > 49000) {
    filas.forEach(f => { delete f.respuesta; });
    texto = JSON.stringify(filas);
  }
  return texto;
}

function respuestaEnTexto_(it) {
  const r = it.resp;
  if (r === null || r === undefined) return null;
  const textoDe = lista => {
    const mapa = {};
    (lista || []).forEach(x => { mapa[x.id] = x.texto; });
    return id => (typeof id === 'string' && tiene_(mapa, id) ? mapa[id] : '?');
  };
  if (it.tipo === 'mc') return textoDe(it.opciones)(r);
  if (it.tipo === 'unir' && Array.isArray(r)) {
    const izq = textoDe(it.izquierda);
    const der = textoDe(it.derecha);
    return r.map(par => (Array.isArray(par) ? [izq(par[0]), der(par[1])] : '?'));
  }
  if (it.tipo === 'ordenar' && Array.isArray(r)) return r.map(textoDe(it.items));
  return '?';
}

// ───────────────────────── Preguntas ─────────────────────────

function leerPreguntas_(examenId) {
  const clave = normalizar_(examenId);
  return leerTabla_('preguntas').filter(f => normalizar_(f.examen_id) === clave && texto_(f.enunciado));
}

// Banco por grupo (una al azar por grupo), mezcla del orden y armado de cada ítem.
function armarItems_(filas) {
  const fijas = [];
  const grupos = {};
  filas.forEach(f => {
    const g = normalizar_(f.grupo);
    if (!g) fijas.push(f);
    else (grupos[g] = grupos[g] || []).push(f);
  });
  const elegidas = fijas.concat(Object.keys(grupos).map(g => azar_(grupos[g])));
  return mezclar_(elegidas).map(armarItem_);
}

function armarItem_(f) {
  const tipo = normalizar_(f.tipo);
  const ref = texto_(f.n) || 'fila ' + f._fila;
  if (TIPOS.indexOf(tipo) < 0) throw new Error('Pregunta ' + ref + ': tipo desconocido "' + f.tipo + '"');

  const partes = texto_(f.opciones).split('|').map(s => s.trim()).filter(Boolean);
  const item = {
    q: ref,
    tipo: tipo,
    enunciado: texto_(f.enunciado),
    tiempo: entero_(f.tiempo_seg, TIEMPO_POR_DEFECTO[tipo], 5),
    estado: 'pendiente',
    entregada: null,
    cerrada: null,
    resp: null,
    punto: 0,
    motivo: null,
    seg: null
  };
  // Bloque de código opcional: solo se guarda si tiene contenido.
  const codigo = codigoDe_(f.codigo);
  if (codigo) item.codigo = codigo;

  if (tipo === 'mc') {
    const r = parseInt(f.respuesta, 10);
    if (partes.length < 2 || !(r >= 1 && r <= partes.length)) {
      throw new Error('Pregunta ' + ref + ': opciones o respuesta inválidas');
    }
    const ids = idsUnicos_(partes.length);
    const opciones = partes.map((texto, i) => ({ id: ids[i], texto: texto }));
    item.correcta = opciones[r - 1].id;
    item.opciones = mezclar_(opciones);
  } else if (tipo === 'unir') {
    const pares = partes.map(parte => {
      const i = parte.indexOf('=');
      return i > 0 ? [parte.slice(0, i).trim(), parte.slice(i + 1).trim()] : null;
    });
    if (pares.length < 2 || pares.some(par => !par || !par[0] || !par[1])) {
      throw new Error('Pregunta ' + ref + ': pares inválidos (formato izquierda=derecha)');
    }
    const ids = idsUnicos_(pares.length * 2);
    item.izquierda = pares.map((par, i) => ({ id: ids[i], texto: par[0] }));
    const derecha = pares.map((par, i) => ({ id: ids[pares.length + i], texto: par[1] }));
    item.correcta = {};
    item.izquierda.forEach((izq, i) => { item.correcta[izq.id] = pares[i][1]; });
    item.derecha = mezclarDistinto_(derecha);
  } else {
    if (partes.length < 2) throw new Error('Pregunta ' + ref + ': hacen falta al menos 2 ítems');
    const ids = idsUnicos_(partes.length);
    item.correcta = partes.slice();
    item.items = mezclarDistinto_(partes.map((texto, i) => ({ id: ids[i], texto: texto })));
  }
  return item;
}

// Solo lo que puede ver el alumno.
function preguntaPublica_(d, i, ahora) {
  const it = d.items[i];
  const p = {
    n: i + 1,
    total: d.items.length,
    tipo: it.tipo,
    enunciado: it.enunciado,
    tiempo_seg: it.tiempo,
    tiempo_restante: Math.max(0, Math.ceil(it.tiempo - (ahora - it.entregada) / 1000))
  };
  if (it.codigo) p.codigo = it.codigo; // los intentos anteriores no lo tienen: no se manda
  if (it.tipo === 'mc') p.opciones = it.opciones;
  else if (it.tipo === 'unir') {
    p.izquierda = it.izquierda;
    p.derecha = it.derecha;
  } else p.items = it.items;
  return p;
}

// Todo o nada. Unir y ordenar se comparan por texto (por si hay textos repetidos).
function corregir_(it, resp) {
  if (resp === null || resp === undefined) return 0;

  if (it.tipo === 'mc') return typeof resp === 'string' && resp === it.correcta ? 1 : 0;

  if (it.tipo === 'unir') {
    if (!Array.isArray(resp) || resp.length !== it.izquierda.length) return 0;
    const textoDer = {};
    it.derecha.forEach(x => { textoDer[x.id] = x.texto; });
    const usadosIzq = {};
    const usadosDer = {};
    for (const par of resp) {
      if (!Array.isArray(par) || par.length !== 2) return 0;
      const izq = par[0];
      const der = par[1];
      if (typeof izq !== 'string' || typeof der !== 'string') return 0;
      if (!tiene_(it.correcta, izq) || !tiene_(textoDer, der)) return 0;
      if (tiene_(usadosIzq, izq) || tiene_(usadosDer, der)) return 0;
      usadosIzq[izq] = true;
      usadosDer[der] = true;
      if (textoDer[der] !== it.correcta[izq]) return 0;
    }
    return 1;
  }

  if (it.tipo === 'ordenar') {
    if (!Array.isArray(resp) || resp.length !== it.items.length) return 0;
    const texto = {};
    it.items.forEach(x => { texto[x.id] = x.texto; });
    const vistos = {};
    for (let i = 0; i < resp.length; i++) {
      const id = resp[i];
      if (typeof id !== 'string' || !tiene_(texto, id) || tiene_(vistos, id)) return 0;
      vistos[id] = true;
      if (texto[id] !== it.correcta[i]) return 0;
    }
    return 1;
  }

  return 0;
}

// Evita guardar respuestas absurdamente grandes.
function acotar_(resp) {
  if (resp === undefined || resp === null) return null;
  try {
    return JSON.stringify(resp).length <= 4000 ? resp : null;
  } catch (err) {
    return null;
  }
}

// ───────────────────────── Hoja: exámenes ─────────────────────────

function buscarExamen_(ev) {
  const buscado = normalizar_(ev);
  if (!buscado) return null;
  const f = leerTabla_('examenes').find(fila => normalizar_(fila.id) === buscado);
  if (!f) return null;
  return {
    id: texto_(f.id),
    materia: texto_(f.materia),
    titulo: texto_(f.titulo),
    cursos: texto_(f.cursos).split('|').map(c => c.trim()).filter(Boolean),
    pin: texto_(f.pin),
    inicio: aFecha_(f.inicio),
    fin: aFecha_(f.fin),
    max_salidas: entero_(f.max_salidas, MAX_SALIDAS_POR_DEFECTO, 1),
    mostrar_nota: siNo_(f.mostrar_nota, true),
    activo: siNo_(f.activo, false)
  };
}

function enHorario_(ex, ahora) {
  if (ex.inicio && ahora < ex.inicio.getTime()) return false;
  if (ex.fin && ahora > ex.fin.getTime()) return false;
  return true;
}

// ───────────────────────── Hoja: intentos ─────────────────────────

function intentoPorToken_(token) {
  const t = texto_(token);
  if (!/^[0-9a-f]{32}$/.test(t)) throw new ErrorEval('token_invalido');
  const intento = buscarIntento_('token', t);
  if (!intento) throw new ErrorEval('token_invalido');
  return intento;
}

function buscarIntento_(columna, valor) {
  const hoja = hoja_('intentos');
  const mapa = encabezados_(hoja, HOJAS.intentos);
  const ultima = hoja.getLastRow();
  if (ultima < 2 || !valor) return null;
  const celda = hoja
    .getRange(2, mapa[columna] + 1, ultima - 1, 1)
    .createTextFinder(valor)
    .matchCase(true)
    .matchEntireCell(true)
    .findNext();
  if (!celda) return null;
  const fila = celda.getRow();
  const valores = hoja.getRange(fila, 1, 1, hoja.getLastColumn()).getValues()[0];
  return intentoDesdeFila_(mapa, valores, fila);
}

// Los datos del alumno se leen siempre de la fila: si el panel los corrige, se ven al instante.
function intentoDesdeFila_(mapa, v, fila) {
  const creado = v[mapa.creado];
  return {
    fila: fila,
    original: {
      token: texto_(v[mapa.token]),
      estado: texto_(v[mapa.estado]),
      salidas: Number(v[mapa.salidas]) || 0,
      datos: String(v[mapa.datos])
    },
    clave: texto_(v[mapa.clave]),
    token: texto_(v[mapa.token]),
    examen_id: texto_(v[mapa.examen_id]),
    apellido: texto_(v[mapa.apellido]),
    nombre: texto_(v[mapa.nombre]),
    curso: texto_(v[mapa.curso]),
    estado: texto_(v[mapa.estado]),
    creado: esFecha_(creado) ? creado.getTime() : Date.now(),
    salidas: Number(v[mapa.salidas]) || 0,
    datos: JSON.parse(v[mapa.datos])
  };
}

// Fila nueva: se escribe completa. Después, solo las celdas que cambian: nunca apellido,
// nombre, curso ni clave (los puede corregir el panel docente mientras el alumno responde).
function guardarIntento_(intento) {
  const hoja = hoja_('intentos');
  const mapa = encabezados_(hoja, HOJAS.intentos);
  const datos = JSON.stringify(intento.datos);

  if (!intento.fila) {
    const fila = new Array(hoja.getLastColumn()).fill('');
    const poner = (columna, valor) => { fila[mapa[columna]] = valor; };
    poner('clave', textoPlano_(intento.clave));
    poner('token', textoPlano_(intento.token));
    poner('examen_id', textoPlano_(intento.examen_id));
    poner('apellido', textoPlano_(intento.apellido));
    poner('nombre', textoPlano_(intento.nombre));
    poner('curso', textoPlano_(intento.curso));
    poner('estado', intento.estado);
    poner('creado', new Date(intento.creado));
    poner('actualizado', new Date());
    poner('salidas', intento.salidas);
    poner('datos', datos);
    hoja.appendRow(fila);
    intento.fila = hoja.getLastRow();
  } else {
    const o = intento.original || {};
    const cambios = { actualizado: new Date() };
    if (intento.token !== o.token) cambios.token = textoPlano_(intento.token);
    if (intento.estado !== o.estado) cambios.estado = intento.estado;
    if (intento.salidas !== o.salidas) cambios.salidas = intento.salidas;
    if (datos !== o.datos) cambios.datos = datos;
    Object.keys(cambios).forEach(columna => {
      hoja.getRange(intento.fila, mapa[columna] + 1).setValue(cambios[columna]);
    });
  }
  intento.original = { token: intento.token, estado: intento.estado, salidas: intento.salidas, datos: datos };
}

// Relee de la fila los datos del alumno (por si el panel los corrigió durante este pedido).
function releerAlumno_(intento) {
  if (!intento.fila) return;
  const hoja = hoja_('intentos');
  const mapa = encabezados_(hoja, HOJAS.intentos);
  const v = hoja.getRange(intento.fila, 1, 1, hoja.getLastColumn()).getValues()[0];
  intento.apellido = texto_(v[mapa.apellido]);
  intento.nombre = texto_(v[mapa.nombre]);
  intento.curso = texto_(v[mapa.curso]);
}

// ───────────────────────── Hoja: utilidades ─────────────────────────

function libro_() {
  return SpreadsheetApp.getActiveSpreadsheet();
}

function hoja_(nombre) {
  const hoja = libro_().getSheetByName(nombre);
  if (!hoja) throw new Error('Falta la pestaña "' + nombre + '". Ejecutá inicializar().');
  return hoja;
}

// { encabezado: índice } de la fila 1. Falla si falta alguno de los requeridos.
function encabezados_(hoja, requeridos) {
  const ancho = hoja.getLastColumn();
  const fila = ancho ? hoja.getRange(1, 1, 1, ancho).getValues()[0] : [];
  const mapa = {};
  fila.forEach((h, i) => {
    const nombre = String(h).trim().toLowerCase();
    if (nombre && !tiene_(mapa, nombre)) mapa[nombre] = i;
  });
  (requeridos || []).forEach(h => {
    if (!tiene_(mapa, h)) throw new Error('Falta la columna "' + h + '" en "' + hoja.getName() + '". Ejecutá inicializar().');
  });
  return mapa;
}

function leerTabla_(nombre) {
  const hoja = hoja_(nombre);
  const valores = hoja.getDataRange().getValues();
  const encabezados = (valores.shift() || []).map(h => String(h).trim().toLowerCase());
  return valores.map((fila, i) => {
    const obj = { _fila: i + 2 };
    encabezados.forEach((h, j) => {
      if (h && !tiene_(obj, h)) obj[h] = fila[j];
    });
    return obj;
  });
}

// ───────────────────────── Utilidades ─────────────────────────

function texto_(v) {
  return v === null || v === undefined ? '' : String(v).trim();
}

function limpiar_(v, max) {
  return texto_(v).replace(/\s+/g, ' ').slice(0, max).trim();
}

// Minúsculas, sin tildes y sin espacios de más. Solo para comparar.
function normalizar_(v) {
  return texto_(v)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

// Fuerza texto en la hoja (evita fórmulas y conversiones automáticas a número o fecha).
function textoPlano_(v) {
  const t = texto_(v);
  return t ? "'" + t : '';
}

// Bloque de código: a diferencia de texto_(), conserva la sangría, las tabulaciones y los
// renglones vacíos del medio. Solo quita los renglones vacíos del principio y del final
// y los espacios al final de cada renglón.
function codigoDe_(v) {
  if (v === null || v === undefined) return '';
  return String(v)
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/^\n+|\n+$/g, '');
}

function entero_(v, porDefecto, minimo) {
  const n = parseInt(v, 10);
  return isNaN(n) ? porDefecto : Math.max(minimo, n);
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

// Celda de fecha-hora → Date. Vacía → null. Texto dd/mm/aaaa hh:mm también se acepta.
function aFecha_(v) {
  if (esFecha_(v)) return v;
  const t = texto_(v);
  if (!t) return null;
  const m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?$/);
  if (m) return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]), Number(m[4] || 0), Number(m[5] || 0));
  throw new Error('Fecha inválida en "examenes": "' + t + '"');
}

function formatearFecha_(ms) {
  return Utilities.formatDate(new Date(ms), Session.getScriptTimeZone(), FORMATO_FECHA);
}

// Primeros ~40 caracteres, cortados en palabra.
function inicioDe_(enunciado) {
  const t = texto_(enunciado).replace(/\s+/g, ' ');
  if (t.length <= 40) return t;
  let corte = t.lastIndexOf(' ', 40);
  if (corte < 20) corte = 40;
  return t.slice(0, corte).replace(/[\s.,;:¿¡(\-]+$/, '') + '…';
}

function tiene_(obj, clave) {
  return Object.prototype.hasOwnProperty.call(obj, clave);
}

function azar_(lista) {
  return lista[Math.floor(Math.random() * lista.length)];
}

function mezclar_(lista) {
  const copia = lista.slice();
  for (let i = copia.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = copia[i];
    copia[i] = copia[j];
    copia[j] = tmp;
  }
  return copia;
}

// Mezcla asegurando que no quede en el orden original (si se puede).
function mezclarDistinto_(lista) {
  const original = lista.map(x => x.texto).join('\u0000');
  let copia = mezclar_(lista);
  for (let i = 0; i < 20 && lista.length > 1 && copia.map(x => x.texto).join('\u0000') === original; i++) {
    copia = mezclar_(lista);
  }
  return copia;
}

function idsUnicos_(cantidad) {
  const ids = {};
  const lista = [];
  while (lista.length < cantidad) {
    let id = '';
    for (let i = 0; i < 6; i++) id += ALFABETO_ID.charAt(Math.floor(Math.random() * ALFABETO_ID.length));
    if (!tiene_(ids, id)) {
      ids[id] = true;
      lista.push(id);
    }
  }
  return lista;
}

function nuevoToken_() {
  return Utilities.getUuid().replace(/-/g, '').toLowerCase();
}

function nuevoCodigo_() {
  let c = '';
  for (let i = 0; i < 8; i++) c += ALFABETO_CODIGO.charAt(Math.floor(Math.random() * ALFABETO_CODIGO.length));
  return c.slice(0, 4) + '-' + c.slice(4);
}

function avisar_(mensaje) {
  try {
    SpreadsheetApp.getUi().alert(mensaje);
  } catch (err) {
    console.log(mensaje);
  }
}

// ───────────────────────── Menú y mantenimiento ─────────────────────────

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Evaluaciones')
    .addItem('Cerrar abandonados', 'cerrarAbandonados')
    .addToUi();
}

// Cierra los intentos abiertos de exámenes con `fin` vencido hace más de 30 min.
function cerrarAbandonados() {
  const cantidad = conCandado_(() => {
    const finPorExamen = {};
    leerTabla_('examenes').forEach(f => {
      let fin = null;
      try {
        fin = aFecha_(f.fin);
      } catch (err) {
        fin = null;
      }
      finPorExamen[normalizar_(f.id)] = fin;
    });

    const hoja = hoja_('intentos');
    const mapa = encabezados_(hoja, HOJAS.intentos);
    const ultima = hoja.getLastRow();
    if (ultima < 2) return 0;
    const valores = hoja.getRange(2, 1, ultima - 1, hoja.getLastColumn()).getValues();
    const ahora = Date.now();
    let n = 0;
    valores.forEach((v, i) => {
      if (texto_(v[mapa.estado]) !== 'abierto') return;
      const fin = finPorExamen[normalizar_(v[mapa.examen_id])];
      if (!fin || ahora - fin.getTime() <= MINUTOS_ABANDONO * 60 * 1000) return;
      const intento = intentoDesdeFila_(mapa, v, i + 2);
      cerrar_(intento, 'abandonado', ahora);
      guardarIntento_(intento);
      n++;
    });
    return n;
  });
  avisar_(cantidad === 1 ? 'Se cerró 1 intento abandonado.' : 'Se cerraron ' + cantidad + ' intentos abandonados.');
}

// Crea las pestañas y encabezados que falten. Nunca borra datos.
function inicializar() {
  const libro = libro_();
  Object.keys(HOJAS).forEach(nombre => {
    const hoja = libro.getSheetByName(nombre) || libro.insertSheet(nombre);
    const ancho = hoja.getLastColumn();
    const actuales = ancho ? hoja.getRange(1, 1, 1, ancho).getValues()[0].map(h => String(h).trim().toLowerCase()) : [];
    const faltan = HOJAS[nombre].filter(h => actuales.indexOf(h) < 0);
    if (faltan.length) hoja.getRange(1, ancho + 1, 1, faltan.length).setValues([faltan]);
    hoja.getRange(1, 1, 1, hoja.getLastColumn()).setFontWeight('bold');
    hoja.setFrozenRows(1);
  });

  const columna = (nombre, encabezado) => {
    const hoja = libro.getSheetByName(nombre);
    const mapa = encabezados_(hoja);
    return hoja.getRange(2, mapa[encabezado] + 1, Math.max(hoja.getMaxRows() - 1, 1), 1);
  };
  const lista = (valores) => SpreadsheetApp.newDataValidation().requireValueInList(valores, true).setAllowInvalid(true).build();

  columna('examenes', 'inicio').setNumberFormat('dd/mm/yyyy hh:mm');
  columna('examenes', 'fin').setNumberFormat('dd/mm/yyyy hh:mm');
  columna('examenes', 'pin').setNumberFormat('@');
  columna('examenes', 'mostrar_nota').setDataValidation(lista(['SI', 'NO']));
  columna('examenes', 'activo').setDataValidation(lista(['SI', 'NO']));
  columna('preguntas', 'tipo').setDataValidation(lista(TIPOS));
  columna('preguntas', 'codigo').setNumberFormat('@');
  columna('intentos', 'creado').setNumberFormat('dd/mm/yyyy hh:mm:ss');
  columna('intentos', 'actualizado').setNumberFormat('dd/mm/yyyy hh:mm:ss');
  columna('resultados', 'fecha').setNumberFormat('dd/mm/yyyy hh:mm');
  columna('resultados', 'codigo').setNumberFormat('@');

  avisar_('Listo: pestañas y encabezados al día.');
}
