// Flujo del examen: carga, pantalla inicial, una pregunta por pantalla, temporizador y final.
(function () {
  'use strict';

  const MENSAJES = {
    datos_incompletos: 'Completá todos los datos.',
    examen_inexistente: 'No se encontró el examen. Revisá el enlace.',
    examen_inactivo: 'Este examen no está habilitado.',
    fuera_de_horario: 'El examen no está habilitado en este horario.',
    pin_incorrecto: 'PIN incorrecto.',
    ya_rindio: 'Ya hiciste este examen.',
    token_invalido: 'La sesión terminó. Volvé a ingresar con tus datos.',
    examen_cerrado: 'La sesión terminó. Volvé a ingresar con tus datos.',
    error_servidor: 'Hubo un error. Avisale al profe.',
    sin_conexion_carga: 'No se pudo cargar el examen. Revisá la conexión y avisale al profe.',
    reintentando: 'Sin conexión. Reintentando…',
    no_se_pudo: 'No se pudo enviar. Revisá la conexión y avisale al profe.',
    quedan_10: 'Quedan 10 segundos.',
    tiempo_agotado: 'Se terminó el tiempo. La pregunta se envió en blanco.',
    retomado: 'Seguís desde la pregunta siguiente. La salida quedó registrada.'
  };

  const CLAVE_TOKEN = 'evaluacion.token';
  const ESPERAS_MS = [0, 1500, 4000];   // 3 intentos con espera creciente
  const LIMITE_PEDIDO_MS = 20000;
  const AVISO_SEG = 10;
  const UNA_COLUMNA_HASTA = 20;          // cartel final: con más preguntas, la lista va en dos columnas

  const estado = {
    ev: '',
    examen: null,
    token: null,
    pregunta: null,
    limite: 0,          // performance.now() en que se termina el tiempo
    totalMs: 0,
    reloj: null,
    avisoDado: false,
    enviando: false,
    iniciando: false
  };

  const $ = id => document.getElementById(id);

  // ───────── Token (lo único que se guarda) ─────────
  // Va atado al examen del enlace: en la misma pestaña, otro ?ev= empieza de cero.

  const claveToken = () => CLAVE_TOKEN + '.' + estado.ev;

  function leerToken() {
    if (!estado.ev) return null;
    try {
      sessionStorage.removeItem(CLAVE_TOKEN); // el de versiones anteriores, sin examen
      return sessionStorage.getItem(claveToken());
    } catch (e) {
      return null;
    }
  }

  function guardarToken(token) {
    estado.token = token;
    try {
      sessionStorage.setItem(claveToken(), token);
    } catch (e) { /* sin almacenamiento: sigue en memoria */ }
  }

  function borrarToken() {
    estado.token = null;
    try {
      sessionStorage.removeItem(claveToken());
    } catch (e) { /* nada */ }
  }

  // ───────── Comunicación con el script ─────────

  // Un pedido: POST con text/plain (evita la consulta previa de CORS) y JSON en el cuerpo.
  // Devuelve { datos, medio }: `medio` estima el momento en que respondió el script.
  async function pedir(accion, datos) {
    const control = new AbortController();
    const corte = setTimeout(() => control.abort(), LIMITE_PEDIDO_MS);
    const enviado = performance.now();
    try {
      const respuesta = await fetch(CONFIG.URL_SCRIPT, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(Object.assign({ accion: accion }, datos)),
        signal: control.signal
      });
      if (!respuesta.ok) throw new Error('HTTP ' + respuesta.status);
      const json = await respuesta.json();
      if (!json || typeof json.ok !== 'boolean') throw new Error('Respuesta inesperada');
      return { datos: json, medio: (enviado + performance.now()) / 2 };
    } finally {
      clearTimeout(corte);
    }
  }

  const esperar = ms => new Promise(resolver => setTimeout(resolver, ms));

  // Hasta 3 intentos. Devuelve la respuesta o null si la red no respondió.
  async function pedirConReintentos(accion, datos, avisar) {
    for (let i = 0; i < ESPERAS_MS.length; i++) {
      if (i > 0) {
        if (avisar) mostrarConexion(MENSAJES.reintentando, false);
        await esperar(ESPERAS_MS[i]);
      }
      try {
        return await pedir(accion, datos);
      } catch (err) {
        // sigue con el próximo intento
      }
    }
    return null;
  }

  // Nunca avanza sin respuesta del script: si no hay red (o el script falla), espera "Reintentar".
  async function pedirSeguro(accion, datos) {
    for (;;) {
      const r = await pedirConReintentos(accion, datos, true);
      if (r && !(r.datos.ok === false && r.datos.error === 'error_servidor')) {
        ocultarConexion();
        return r;
      }
      await esperarReintento(r ? MENSAJES.error_servidor : MENSAJES.no_se_pudo);
    }
  }

  function mostrarConexion(texto, conBoton) {
    $('conexion-texto').textContent = texto;
    $('conexion-cargando').hidden = conBoton;
    $('conexion-reintentar').hidden = !conBoton;
    $('conexion').hidden = false;
    if (conBoton) $('conexion-reintentar').focus();
  }

  function ocultarConexion() {
    $('conexion').hidden = true;
  }

  function esperarReintento(texto) {
    mostrarConexion(texto, true);
    return new Promise(resolver => {
      $('conexion-reintentar').addEventListener('click', () => {
        mostrarConexion(MENSAJES.reintentando, false);
        resolver();
      }, { once: true });
    });
  }

  function mensajeDe(r) {
    return MENSAJES[r && r.error] || (r && r.mensaje) || MENSAJES.error_servidor;
  }

  function anunciar(texto) {
    const a = $('anuncio');
    a.textContent = '';
    setTimeout(() => { a.textContent = texto; }, 50);
  }

  // ───────── Pantallas ─────────

  function mostrarPantalla(id) {
    document.querySelectorAll('.pantalla').forEach(p => {
      p.hidden = p.id !== id;
    });
    window.scrollTo(0, 0);
  }

  function mostrarError(texto, conReintento) {
    $('error-texto').textContent = texto;
    $('error-reintentar').hidden = !conReintento;
    mostrarPantalla('pantalla-error');
  }

  // ───────── Arranque ─────────

  function arrancar() {
    estado.ev = (new URLSearchParams(location.search).get('ev') || '').trim();
    const token = leerToken();
    if (token) {
      estado.token = token;
      retomarSesion();
    } else {
      cargarExamen();
    }
  }

  // Recarga con un intento en curso: cuenta como salida y el script responde `pausa` (o `fin`).
  async function retomarSesion() {
    mostrarPantalla('pantalla-carga');
    const r = await pedirSeguro('siguiente', { token: estado.token, recarga: true });
    procesarEstado(r.datos, r.medio);
  }

  async function cargarExamen(mensajeInicial) {
    if (!estado.ev) {
      mostrarError(MENSAJES.examen_inexistente, false);
      return;
    }

    mostrarPantalla('pantalla-carga');
    const r = await pedirConReintentos('examen', { ev: estado.ev }, false);
    if (!r) {
      mostrarError(MENSAJES.sin_conexion_carga, true);
      return;
    }
    if (!r.datos.ok) {
      mostrarError(mensajeDe(r.datos), r.datos.error === 'error_servidor');
      return;
    }

    estado.examen = r.datos;
    armarInicio(r.datos);
    mostrarPantalla('pantalla-inicio');
    if (mensajeInicial) mostrarMensajeInicio(mensajeInicial);
  }

  // ───────── Pantalla inicial ─────────

  function armarInicio(ex) {
    document.title = [ex.titulo, ex.materia].filter(Boolean).join(' · ') || 'Evaluación';
    $('inicio-materia').textContent = ex.materia;
    $('inicio-titulo').textContent = ex.titulo;
    armarCurso(ex.cursos || []);
    armarReglaSalidas(Number(ex.max_salidas) || 2);
    $('regla-final').textContent = ex.mostrar_nota
      ? 'Al final vas a ver tu nota y un resumen: sacale captura y subila a Classroom.'
      : 'Al final vas a ver un resumen: sacale captura y subila a Classroom.';
    actualizarBoton();
  }

  // Desplegable si el examen trae cursos; si no, campo de texto.
  function armarCurso(cursos) {
    const lista = $('curso-lista');
    const texto = $('curso-texto');
    const conLista = cursos.length > 0;

    while (lista.options.length > 1) lista.remove(1);
    cursos.forEach(c => {
      const opcion = document.createElement('option');
      opcion.value = c;
      opcion.textContent = c;
      lista.appendChild(opcion);
    });
    lista.hidden = lista.disabled = !conLista;
    texto.hidden = texto.disabled = conLista;
    $('curso-ayuda').hidden = conLista;
    $('curso-etiqueta').htmlFor = conLista ? 'curso-lista' : 'curso-texto';
  }

  function armarReglaSalidas(max) {
    const li = $('regla-salidas');
    li.textContent = '';
    if (max === 1) {
      li.textContent = 'Si salís, se cierra el examen y se entrega lo que tengas.';
    } else if (max === 2) {
      li.append(
        detalle('1.ª salida:', 'se anula la pregunta que estabas haciendo.'),
        detalle('2.ª salida:', 'se cierra el examen y se entrega lo que tengas.')
      );
    } else {
      li.textContent = 'Cada salida anula la pregunta que estabas haciendo. A la salida ' + max +
        ' se cierra el examen y se entrega lo que tengas.';
    }
  }

  function detalle(etiqueta, texto) {
    const span = document.createElement('span');
    span.className = 'regla-detalle';
    const fuerte = document.createElement('strong');
    fuerte.textContent = etiqueta;
    span.append(fuerte, ' ' + texto);
    return span;
  }

  function limpiar(valor) {
    return String(valor || '').replace(/\s+/g, ' ').trim();
  }

  function leerDatos() {
    const conLista = !$('curso-lista').disabled;
    return {
      apellido: limpiar($('apellido').value),
      nombre: limpiar($('nombre').value),
      curso: limpiar(conLista ? $('curso-lista').value : $('curso-texto').value),
      pin: limpiar($('pin').value)
    };
  }

  function datosCompletos() {
    const d = leerDatos();
    return Boolean(d.apellido && d.nombre && d.curso && d.pin && $('leido').checked);
  }

  function actualizarBoton() {
    const listo = datosCompletos();
    $('boton-empezar').disabled = !listo || estado.iniciando;
    $('boton-ayuda').hidden = listo;
  }

  function mostrarMensajeInicio(texto) {
    const aviso = $('inicio-mensaje');
    aviso.textContent = texto;
    aviso.hidden = false;
  }

  function alCambiarFormulario() {
    $('inicio-mensaje').hidden = true;
    actualizarBoton();
  }

  // Cada toque de "Empezar" lleva un id propio: si la red obliga a reintentar,
  // el script reconoce el pedido repetido y no lo cuenta como reingreso.
  function nuevoIngreso() {
    const bytes = new Uint8Array(12);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  }

  async function alEnviar(evento) {
    evento.preventDefault();
    if (estado.iniciando) return;
    if (!datosCompletos()) {
      mostrarMensajeInicio(MENSAJES.datos_incompletos);
      return;
    }

    // Android: pantalla completa (tiene que pedirse dentro del toque).
    window.Antitrampa.pedirPantallaCompleta();

    estado.iniciando = true;
    $('boton-empezar').disabled = true;
    $('boton-empezar').textContent = 'Ingresando…';
    $('inicio-mensaje').hidden = true;

    const datos = Object.assign({ ev: estado.ev, ingreso: nuevoIngreso() }, leerDatos());
    const r = await pedirSeguro('iniciar', datos);

    estado.iniciando = false;
    $('boton-empezar').textContent = 'Empezar';
    actualizarBoton();

    if (!r.datos.ok) {
      mostrarMensajeInicio(mensajeDe(r.datos));
      return;
    }
    if (r.datos.token) guardarToken(r.datos.token);
    procesarEstado(r.datos, r.medio, r.datos.retomado ? { texto: MENSAJES.retomado, tipo: 'info' } : null);
  }

  // ───────── Estado que devuelve el script ─────────

  function procesarEstado(r, medio, mensaje) {
    if (!r.ok) {
      if (r.error === 'token_invalido' || r.error === 'examen_cerrado') {
        sesionTerminada(mensajeDe(r));
      } else {
        mostrarError(mensajeDe(r), false);
      }
      return;
    }
    if (r.estado === 'fin') {
      mostrarFin(r.resumen);
    } else if (r.estado === 'pregunta') {
      // Si hubo una salida mientras llegaba la respuesta, se espera a que toque "Seguir".
      if (!window.Antitrampa.enIncidente()) mostrarPregunta(r, medio, mensaje);
    } else if (r.estado === 'pausa') {
      detenerReloj();
      estado.pregunta = null;
      window.Antitrampa.mostrarPausa({ alumno: r.alumno, texto: MENSAJES.retomado });
    } else {
      mostrarError(MENSAJES.error_servidor, false);
    }
  }

  function sesionTerminada(texto) {
    window.Antitrampa.desactivar();
    detenerReloj();
    borrarToken();
    estado.pregunta = null;
    if (estado.examen) {
      mostrarPantalla('pantalla-inicio');
      mostrarMensajeInicio(texto);
    } else {
      cargarExamen(texto);
    }
  }

  // ───────── Pregunta ─────────

  function mostrarPregunta(r, medio, mensaje) {
    const p = r.pregunta;
    estado.pregunta = p;
    estado.enviando = false;

    $('pregunta-numero').textContent = 'Pregunta ' + p.n + ' de ' + p.total;
    $('pregunta-numero').classList.remove('es-aviso');
    $('pregunta-enunciado').textContent = p.enunciado;
    window.Preguntas.codigo(p.codigo, $('pregunta-codigo'));

    const caja = $('pregunta-mensaje');
    caja.hidden = !mensaje;
    if (mensaje) {
      caja.textContent = mensaje.texto;
      caja.className = 'mensaje mensaje-' + mensaje.tipo;
    }

    window.Preguntas.mostrar(p, $('pregunta-cuerpo'));
    window.Preguntas.bloquear(false);

    const boton = $('boton-confirmar');
    boton.disabled = false;
    boton.textContent = 'Confirmar y seguir';

    mostrarPantalla('pantalla-pregunta');
    $('pregunta-enunciado').focus({ preventScroll: true });
    if (mensaje) anunciar(mensaje.texto);

    iniciarReloj(p.tiempo_restante, p.tiempo_seg, medio);
    window.Antitrampa.activar({ n: p.n, salidas: r.salidas, max_salidas: r.max_salidas, alumno: r.alumno });
  }

  // La pregunta se anuló por una salida: se frena todo hasta "Seguir".
  function detenerPregunta() {
    detenerReloj();
    estado.pregunta = null;
    window.Preguntas.bloquear(true);
  }

  function iniciarReloj(restanteSeg, totalSeg, medio) {
    detenerReloj();
    estado.limite = (medio || performance.now()) + Math.max(0, restanteSeg) * 1000;
    estado.totalMs = Math.max(1, totalSeg) * 1000;
    estado.avisoDado = restanteSeg <= AVISO_SEG;
    // La barra arranca en su lugar, sin animar desde la pregunta anterior.
    const relleno = $('progreso-relleno');
    relleno.style.transition = 'none';
    tic();
    void relleno.offsetWidth;
    relleno.style.transition = '';
    estado.reloj = setInterval(tic, 250);
  }

  function detenerReloj() {
    if (estado.reloj) clearInterval(estado.reloj);
    estado.reloj = null;
  }

  function tic() {
    const ms = Math.max(0, estado.limite - performance.now());
    const seg = Math.ceil(ms / 1000);
    const enAviso = seg <= AVISO_SEG;

    $('reloj').textContent = Math.floor(seg / 60) + ':' + String(seg % 60).padStart(2, '0');
    $('reloj').classList.toggle('es-aviso', enAviso);
    $('progreso-relleno').style.transform = 'scaleX(' + Math.min(1, ms / estado.totalMs) + ')';
    $('progreso-relleno').classList.toggle('es-aviso', enAviso);

    if (enAviso && !estado.avisoDado && ms > 0) {
      estado.avisoDado = true;
      $('pregunta-numero').textContent = MENSAJES.quedan_10;
      $('pregunta-numero').classList.add('es-aviso');
      anunciar(MENSAJES.quedan_10);
    }

    if (ms <= 0) {
      detenerReloj();
      enviarRespuesta(null, true);
    }
  }

  function confirmar() {
    enviarRespuesta(window.Preguntas.respuesta(), false);
  }

  async function enviarRespuesta(respuesta, porTiempo) {
    if (estado.enviando || !estado.pregunta) return;
    estado.enviando = true;
    detenerReloj();
    window.Preguntas.bloquear(true);

    const boton = $('boton-confirmar');
    boton.disabled = true;
    boton.textContent = 'Enviando…';

    const p = estado.pregunta;
    const r = await pedirSeguro('responder', { token: estado.token, n: p.n, respuesta: respuesta });
    const mensaje = porTiempo ? { texto: MENSAJES.tiempo_agotado, tipo: 'aviso' } : null;
    procesarEstado(r.datos, r.medio, mensaje);
  }

  // ───────── Final ─────────

  function mostrarFin(resumen) {
    window.Antitrampa.desactivar();
    detenerReloj();
    estado.pregunta = null;
    const r = resumen || {};
    $('fin-examen').textContent = [r.materia, r.titulo].filter(Boolean).join(' · ');
    $('fin-alumno').textContent = [r.apellido, r.nombre].filter(Boolean).join(', ');
    $('fin-fecha').textContent = [r.curso, fechaConDia(r.fecha)].filter(Boolean).join(' · ');

    // Número + inicio del enunciado y ✓ / ✗. Nunca la respuesta correcta ni la elegida.
    const lista = $('fin-lista');
    lista.textContent = '';
    (r.items || []).forEach(it => lista.appendChild(itemFinal(it)));
    lista.classList.toggle('es-densa', (r.items || []).length > 10);
    dosColumnas(lista);

    const conNota = r.nota !== null && r.nota !== undefined;
    $('fin-nota-caja').hidden = !conNota;
    $('fin-nota').textContent = conNota ? Number(r.nota).toLocaleString('es-AR') : '';
    const puntaje = $('fin-puntaje');
    puntaje.textContent = '';
    const correctas = document.createElement('strong');
    correctas.textContent = r.correctas;
    puntaje.append(correctas, ' de ' + r.total + ' correctas');
    $('fin-cierre').hidden = r.cierre !== 'salidas';
    $('fin-codigo').textContent = r.codigo || '';

    mostrarPantalla('pantalla-fin');
    $('fin-titulo').focus({ preventScroll: true });
  }

  // "29/11/2026 17:50" → "dom 29/11/2026 · 17:50"
  function fechaConDia(fecha) {
    const m = String(fecha || '').match(/^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{1,2}:\d{2})/);
    if (!m) return fecha || '';
    const dia = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]))
      .toLocaleDateString('es-AR', { weekday: 'short' }).replace('.', '');
    return dia + ' ' + m[1] + '/' + m[2] + '/' + m[3] + ' · ' + m[4];
  }

  function itemFinal(it) {
    const li = document.createElement('li');
    li.className = 'fin-item ' + (it.ok ? 'es-ok' : 'es-mal');

    const numero = document.createElement('span');
    numero.className = 'fin-n';
    numero.textContent = it.n;

    const inicio = document.createElement('span');
    inicio.className = 'fin-inicio';
    inicio.textContent = it.inicio;

    const marca = document.createElement('span');
    marca.className = 'fin-marca';
    marca.textContent = it.ok ? '✓' : '✗';
    marca.setAttribute('aria-label', it.ok ? 'correcta' : 'incorrecta');

    li.append(numero, inicio, marca);

    const motivo = it.motivo === 'sin_tiempo' ? 'sin tiempo' : it.motivo === 'salida' ? 'anulada por salida' : '';
    if (motivo) {
      const m = document.createElement('span');
      m.className = 'fin-motivo';
      m.textContent = motivo;
      li.appendChild(m);
    }
    return li;
  }

  // Más de UNA_COLUMNA_HASTA preguntas: dos columnas, de arriba abajo, para que el cartel entre en una pantalla.
  // En los renglones con motivo, el motivo va completo y se saca el inicio del enunciado.
  function dosColumnas(lista) {
    const items = Array.from(lista.children);
    const doble = items.length > UNA_COLUMNA_HASTA;
    lista.classList.toggle('es-doble', doble);
    if (!doble) {
      lista.style.removeProperty('--filas');
      return;
    }
    const filas = Math.ceil(items.length / 2);
    lista.style.setProperty('--filas', filas);
    items.forEach((li, i) => {
      li.classList.toggle('es-tope', i === filas);   // primera de la segunda columna: sin línea arriba
      li.classList.toggle('con-motivo', Boolean(li.querySelector('.fin-motivo')));
    });
  }

  // ───────── Anti-trampa ─────────

  function enviarBeacon(n, motivo) {
    if (!estado.token || !navigator.sendBeacon) return;
    const cuerpo = JSON.stringify({ accion: 'salida', token: estado.token, n: n, motivo: motivo });
    navigator.sendBeacon(CONFIG.URL_SCRIPT, new Blob([cuerpo], { type: 'text/plain;charset=utf-8' }));
  }

  async function registrarSalida(n, motivo) {
    const r = await pedirSeguro('salida', { token: estado.token, n: n, motivo: motivo });
    if (!r.datos.ok) {
      procesarEstado(r.datos);
      return null;
    }
    return r.datos;
  }

  async function seguirTrasSalida() {
    const r = await pedirSeguro('siguiente', { token: estado.token });
    procesarEstado(r.datos, r.medio);
  }

  window.Antitrampa.conectar({
    detener: detenerPregunta,
    salida: registrarSalida,
    beacon: enviarBeacon,
    seguir: seguirTrasSalida
  });

  // ───────── Eventos ─────────

  const form = $('form-inicio');
  form.addEventListener('input', alCambiarFormulario);
  form.addEventListener('change', alCambiarFormulario);
  form.addEventListener('submit', alEnviar);
  $('boton-confirmar').addEventListener('click', confirmar);
  $('error-reintentar').addEventListener('click', () => (estado.token ? retomarSesion() : cargarExamen()));

  arrancar();
})();
