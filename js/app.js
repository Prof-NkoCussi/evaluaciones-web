// Flujo del examen: carga del examen y pantalla inicial.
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
    sin_conexion_carga: 'No se pudo cargar el examen. Revisá la conexión y avisale al profe.'
  };

  const estado = {
    ev: '',
    examen: null
  };

  const $ = id => document.getElementById(id);

  // ───────── Comunicación con el script ─────────

  // POST con text/plain (evita la consulta previa de CORS) y JSON en el cuerpo.
  async function pedir(accion, datos) {
    const respuesta = await fetch(CONFIG.URL_SCRIPT, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(Object.assign({ accion: accion }, datos))
    });
    if (!respuesta.ok) throw new Error('HTTP ' + respuesta.status);
    return respuesta.json();
  }

  function mensajeDe(r) {
    return MENSAJES[r && r.error] || (r && r.mensaje) || MENSAJES.error_servidor;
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

  // ───────── Carga del examen ─────────

  async function cargarExamen() {
    estado.ev = (new URLSearchParams(location.search).get('ev') || '').trim();
    if (!estado.ev) {
      mostrarError(MENSAJES.examen_inexistente, false);
      return;
    }

    mostrarPantalla('pantalla-carga');
    let r;
    try {
      r = await pedir('examen', { ev: estado.ev });
    } catch (err) {
      mostrarError(MENSAJES.sin_conexion_carga, true);
      return;
    }
    if (!r.ok) {
      mostrarError(mensajeDe(r), r.error === 'error_servidor');
      return;
    }

    estado.examen = r;
    armarInicio(r);
    mostrarPantalla('pantalla-inicio');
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

    const form = $('form-inicio');
    form.addEventListener('input', actualizarBoton);
    form.addEventListener('change', actualizarBoton);
    form.addEventListener('submit', alEnviar);
    actualizarBoton();
  }

  // Desplegable si el examen trae cursos; si no, campo de texto.
  function armarCurso(cursos) {
    const lista = $('curso-lista');
    const texto = $('curso-texto');
    const conLista = cursos.length > 0;

    if (conLista) {
      cursos.forEach(c => {
        const opcion = document.createElement('option');
        opcion.value = c;
        opcion.textContent = c;
        lista.appendChild(opcion);
      });
    }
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
    $('boton-empezar').disabled = !listo;
    $('boton-ayuda').hidden = listo;
    $('inicio-mensaje').hidden = true;
  }

  function alEnviar(evento) {
    evento.preventDefault();
    if (!datosCompletos()) {
      const aviso = $('inicio-mensaje');
      aviso.textContent = MENSAJES.datos_incompletos;
      aviso.hidden = false;
      return;
    }
    // El inicio del intento (acción "iniciar") se conecta con el flujo de preguntas.
  }

  // ───────── Arranque ─────────

  $('error-reintentar').addEventListener('click', cargarExamen);
  cargarExamen();
})();
