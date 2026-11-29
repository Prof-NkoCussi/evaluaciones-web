// Render de cada tipo de pregunta (mc, unir, ordenar).
// Interfaz que usa app.js:
//   Preguntas.mostrar(pregunta, contenedor)  → dibuja la pregunta
//   Preguntas.respuesta()                    → respuesta actual, o null si está en blanco
//   Preguntas.bloquear(si)                   → deshabilita la interacción mientras se envía
// Por ahora muestra las opciones sin interacción: cada pregunta se envía en blanco.
window.Preguntas = (function () {
  'use strict';

  function lista(elementos, clase) {
    const ul = document.createElement('ul');
    ul.className = 'opciones-lista ' + (clase || '');
    (elementos || []).forEach(e => {
      const li = document.createElement('li');
      li.className = 'opcion-estatica';
      li.textContent = e.texto;
      ul.appendChild(li);
    });
    return ul;
  }

  function mostrar(p, contenedor) {
    contenedor.textContent = '';
    if (p.tipo === 'unir') {
      const columnas = document.createElement('div');
      columnas.className = 'unir-columnas';
      columnas.append(lista(p.izquierda), lista(p.derecha));
      contenedor.appendChild(columnas);
    } else {
      contenedor.appendChild(lista(p.tipo === 'mc' ? p.opciones : p.items));
    }
  }

  function respuesta() {
    return null;
  }

  function bloquear() {}

  return { mostrar: mostrar, respuesta: respuesta, bloquear: bloquear };
})();
