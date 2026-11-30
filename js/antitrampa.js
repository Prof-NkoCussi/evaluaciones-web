// Anti-trampa: detección de salidas, capa, aviso de rotación, bloqueos y marca de agua.
// Solo detecta mientras hay una pregunta en pantalla. Cada incidente cuenta una sola salida
// por pregunta, aunque dispare varios eventos (foco + oculta + tamaño).
//
// app.js le pasa estos ganchos con Antitrampa.conectar():
//   detener()            → frena el reloj y bloquea la pregunta
//   salida(n, motivo)    → registra la salida (fetch); devuelve { ok, salidas, cerrado } o null
//   beacon(n, motivo)    → registra la salida con sendBeacon (la página se está ocultando)
//   seguir()             → pide el estado siguiente al script
window.Antitrampa = (function () {
  'use strict';

  const UMBRAL_TAMANO = 0.15;
  const ESPERA_TRANSICION_MS = 1200; // pantalla completa y rotación: el resize que traen no cuenta
  const ESPERA_RESIZE_MS = 250;
  const TEXTOS = {
    saliste: 'Saliste del examen.',
    anulada: 'Saliste del examen. Esta pregunta se anuló.',
    una_mas: 'Una salida más y el examen se cierra.',
    cerrado: 'El examen se cerró por salidas. Se entregó lo que respondiste.'
  };

  const esTactil = window.matchMedia('(pointer: coarse)').matches;
  const esAndroid = /Android/i.test(navigator.userAgent);
  const raiz = document.documentElement;

  let ganchos = {};
  let enExamen = false;     // entre la primera pregunta y el final: bloqueos y marca de agua
  let activo = false;       // hay una pregunta en pantalla
  let pregunta = null;      // { n, salidas, max }
  let incidente = null;     // { n, motivo, salidasAntes, max, enviando, confirmado }
  let base = null;          // tamaño de referencia { w, h, vertical }
  let ignorarHasta = 0;
  let esperaResize = null;
  let alumno = null;
  let relojMarca = null;

  const $ = id => document.getElementById(id);
  const ahora = () => performance.now();

  function anunciar(texto) {
    const a = $('anuncio');
    if (!a) return;
    a.textContent = '';
    setTimeout(() => { a.textContent = texto; }, 50);
  }

  // ───────── Tamaño y orientación ─────────

  function medir() {
    const w = raiz.clientWidth;
    const h = raiz.clientHeight;
    return { w: w, h: h, vertical: h >= w };
  }

  function nuevaBase() {
    base = medir();
  }

  function transicion() {
    ignorarHasta = ahora() + ESPERA_TRANSICION_MS;
  }

  function alCambiarTamano() {
    if (!enExamen) return;
    clearTimeout(esperaResize);
    esperaResize = setTimeout(revisarTamano, ESPERA_RESIZE_MS);
  }

  function revisarTamano() {
    const m = medir();
    if (esTactil && base && m.vertical !== base.vertical) {
      // Rotación: aviso, sin salida.
      transicion();
      base = m;
      revisarRotacion();
      return;
    }
    if (!activo || !base) return;
    if (ahora() < ignorarHasta || document.hidden) {
      base = m;
      return;
    }
    const dw = Math.abs(m.w - base.w) / base.w;
    const dh = Math.abs(m.h - base.h) / base.h;
    if (dw > UMBRAL_TAMANO || dh > UMBRAL_TAMANO) registrar('tamano', false);
  }

  function revisarRotacion() {
    const horizontal = esTactil && activo && !medir().vertical;
    $('rotacion').hidden = !horizontal;
    if (horizontal) anunciar('Girá el celu a vertical para seguir.');
  }

  // ───────── Pantalla completa (solo Android) ─────────

  function pedirPantallaCompleta() {
    if (!esAndroid || !document.fullscreenEnabled || document.fullscreenElement || !raiz.requestFullscreen) return;
    transicion();
    try {
      raiz.requestFullscreen({ navigationUI: 'hide' })
        .then(() => {
          if (screen.orientation && screen.orientation.lock) screen.orientation.lock('portrait').catch(() => {});
        })
        .catch(() => {});
    } catch (e) { /* sin pantalla completa: sigue igual */ }
  }

  function alCambiarPantallaCompleta() {
    if (document.fullscreenElement) {
      transicion();
      return;
    }
    if (activo && !document.hidden && ahora() >= ignorarHasta) registrar('pantalla_completa', false);
    else transicion();
  }

  // ───────── Incidentes ─────────

  function registrar(motivo, ocultandose) {
    if (!activo || !pregunta) return;
    activo = false;
    incidente = {
      n: pregunta.n,
      motivo: motivo,
      salidasAntes: pregunta.salidas,
      max: pregunta.max,
      enviando: false,
      confirmado: false
    };
    $('rotacion').hidden = true;
    mostrarCapa(TEXTOS.saliste, false);
    if (ganchos.detener) ganchos.detener();
    if (ocultandose) ganchos.beacon(incidente.n, motivo);
    else confirmar();
  }

  // Pide la salida al script (idempotente por `n`) y muestra el aviso con lo que respondió.
  async function confirmar() {
    const inc = incidente;
    if (!inc || inc.enviando || inc.confirmado) return;
    inc.enviando = true;
    const r = await ganchos.salida(inc.n, inc.motivo);
    inc.enviando = false;
    if (incidente !== inc || !r) return;
    inc.confirmado = true;

    const conto = r.salidas > inc.salidasAntes;
    let texto;
    if (r.cerrado && r.salidas >= inc.max) texto = TEXTOS.cerrado;
    else if (!conto) texto = TEXTOS.saliste;
    else if (r.cerrado) texto = TEXTOS.anulada;
    else {
      const quedan = inc.max - r.salidas;
      texto = TEXTOS.anulada + ' ' + (quedan === 1 ? TEXTOS.una_mas : 'Con ' + quedan + ' salidas más, el examen se cierra.');
    }
    mostrarCapa(texto, true);
  }

  function alCambiarVisibilidad() {
    if (document.hidden) {
      if (activo) registrar('oculta', true);
      else if (incidente) ganchos.beacon(incidente.n, incidente.motivo);
    } else if (incidente && !incidente.confirmado) {
      confirmar();
    }
  }

  function alOcultarPagina() {
    if (activo) registrar('cierre', true);
    else if (incidente) ganchos.beacon(incidente.n, incidente.motivo);
  }

  function alPerderFoco() {
    if (activo && !document.hidden && ahora() >= ignorarHasta) registrar('foco', false);
  }

  // ───────── Capa y aviso ─────────

  function mostrarCapa(texto, conSeguir) {
    $('capa-texto').textContent = texto;
    $('capa-cargando').hidden = conSeguir;
    $('capa-seguir').hidden = !conSeguir;
    $('capa-seguir').disabled = false;
    $('capa').hidden = false;
    if (conSeguir) {
      anunciar(texto);
      $('capa-seguir').focus();
    }
  }

  function ocultarCapa() {
    $('capa').hidden = true;
  }

  function alSeguir() {
    pedirPantallaCompleta();
    incidente = null;
    $('capa-seguir').disabled = true;
    $('capa-seguir').hidden = true;
    $('capa-cargando').hidden = false;
    if (ganchos.seguir) ganchos.seguir();
  }

  // ───────── Bloqueos ─────────

  function bloquear(e) {
    if (enExamen) e.preventDefault();
  }

  // ───────── Marca de agua ─────────

  function escapar(t) {
    return String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
  }

  function dibujarMarca() {
    if (!alumno) return;
    let linea = [alumno.apellido, alumno.nombre].filter(Boolean).join(' ') + (alumno.curso ? ' · ' + alumno.curso : '');
    if (linea.length > 34) linea = linea.slice(0, 33) + '…';
    const hora = new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });
    const color = getComputedStyle(raiz).getPropertyValue('--tinta').trim() || '#1A1A17';
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="170">' +
      '<g transform="rotate(-28 150 85)" fill="' + escapar(color) + '" fill-opacity="0.07" ' +
      'font-family="IBM Plex Mono, ui-monospace, monospace" font-size="13" font-weight="500" ' +
      'letter-spacing="1" text-anchor="middle">' +
      '<text x="150" y="80">' + escapar(linea.toUpperCase()) + '</text>' +
      '<text x="150" y="100">' + escapar(hora) + '</text>' +
      '</g></svg>';
    $('marca').style.backgroundImage = 'url("data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg) + '")';
    $('marca').hidden = false;
  }

  function entrarAlExamen(datosAlumno) {
    if (datosAlumno) alumno = datosAlumno;
    if (!enExamen) {
      enExamen = true;
      document.body.classList.add('en-examen');
      relojMarca = setInterval(dibujarMarca, 30000);
    }
    dibujarMarca();
  }

  // ───────── Interfaz ─────────

  function conectar(g) {
    ganchos = g || {};
  }

  // Hay una pregunta en pantalla.
  function activar(info) {
    entrarAlExamen(info.alumno);
    incidente = null;
    pregunta = { n: info.n, salidas: Number(info.salidas) || 0, max: Number(info.max_salidas) || 2 };
    ocultarCapa();
    nuevaBase();
    activo = true;
    revisarRotacion();
    if (document.hidden) registrar('oculta', true);
  }

  // Después de recargar: aviso y "Seguir" antes de la próxima pregunta.
  function mostrarPausa(info) {
    entrarAlExamen(info.alumno);
    activo = false;
    incidente = null;
    $('rotacion').hidden = true;
    mostrarCapa(info.texto, true);
  }

  // Final, o vuelta a la pantalla inicial: todo apagado.
  function desactivar() {
    activo = false;
    enExamen = false;
    incidente = null;
    pregunta = null;
    clearInterval(relojMarca);
    relojMarca = null;
    document.body.classList.remove('en-examen');
    $('marca').hidden = true;
    $('rotacion').hidden = true;
    ocultarCapa();
  }

  function enIncidente() {
    return incidente !== null;
  }

  // ───────── Eventos ─────────

  document.addEventListener('visibilitychange', alCambiarVisibilidad);
  window.addEventListener('pagehide', alOcultarPagina);
  window.addEventListener('blur', alPerderFoco);
  window.addEventListener('resize', alCambiarTamano);
  window.addEventListener('orientationchange', transicion);
  if (screen.orientation) screen.orientation.addEventListener('change', transicion);
  document.addEventListener('fullscreenchange', alCambiarPantallaCompleta);
  ['copy', 'cut', 'paste', 'contextmenu', 'dragstart', 'selectstart'].forEach(tipo => {
    document.addEventListener(tipo, bloquear);
  });
  $('capa-seguir').addEventListener('click', alSeguir);

  return {
    conectar: conectar,
    activar: activar,
    mostrarPausa: mostrarPausa,
    desactivar: desactivar,
    enIncidente: enIncidente,
    pedirPantallaCompleta: pedirPantallaCompleta
  };
})();
