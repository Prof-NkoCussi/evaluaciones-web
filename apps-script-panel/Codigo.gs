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

function examenes() {
  return {
    ok: true,
    examenes: leerTabla_(libro_().getSheetByName('examenes'))
      .filter(f => texto_(f.id))
      .map(f => ({
        id: texto_(f.id),
        materia: texto_(f.materia),
        titulo: texto_(f.titulo),
        pin: texto_(f.pin),
        horario: horario_(f.inicio, f.fin),
        cursos: texto_(f.cursos).split('|').map(c => c.trim()).filter(Boolean),
        activo: siNo_(f.activo, false)
      }))
  };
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

function leerTabla_(hoja) {
  const valores = hoja.getDataRange().getValues();
  const encabezados = (valores.shift() || []).map(h => String(h).trim().toLowerCase());
  return valores.map(fila => {
    const obj = {};
    encabezados.forEach((h, j) => { if (h && !(h in obj)) obj[h] = fila[j]; });
    return obj;
  });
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
