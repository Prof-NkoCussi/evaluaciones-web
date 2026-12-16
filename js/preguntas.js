// Render de cada tipo de pregunta (mc, unir, ordenar).
// Interfaz que usa app.js:
//   Preguntas.mostrar(pregunta, contenedor)  → dibuja la pregunta
//   Preguntas.respuesta()                    → respuesta actual, o null si está en blanco
//   Preguntas.bloquear(si)                   → deshabilita la interacción mientras se envía
//   Preguntas.codigo(texto, caja)            → bloque de código opcional (vacío y oculto si no hay)
window.Preguntas = (function () {
  'use strict';

  const COLORES_LINEA = 5;
  const SVG = 'http://www.w3.org/2000/svg';
  const sinMovimiento = window.matchMedia('(prefers-reduced-motion: reduce)');

  let actual = null; // { leer(), limpiar() } del tipo en pantalla
  let contenedorActual = null;

  // ───────── Utilidades ─────────

  function el(etiqueta, clase, texto) {
    const e = document.createElement(etiqueta);
    if (clase) e.className = clase;
    if (texto !== undefined) e.textContent = texto;
    return e;
  }

  function anunciar(texto) {
    const a = document.getElementById('anuncio');
    if (!a) return;
    a.textContent = '';
    setTimeout(() => { a.textContent = texto; }, 50);
  }

  function colorLinea(numero) {
    const k = ((numero - 1) % COLORES_LINEA) + 1;
    return getComputedStyle(document.documentElement).getPropertyValue('--linea-' + k).trim();
  }

  // ───────── Multiple choice ─────────

  function mostrarMc(p, cont) {
    cont.appendChild(el('p', 'instruccion', 'Elegí una opción'));
    const grupo = el('div', 'mc');
    grupo.setAttribute('role', 'radiogroup');
    grupo.setAttribute('aria-labelledby', 'pregunta-enunciado');
    const nombre = 'mc-' + p.n;

    p.opciones.forEach(op => {
      const etiqueta = el('label', 'mc-opcion');
      const radio = el('input', 'mc-radio');
      radio.type = 'radio';
      radio.name = nombre;
      radio.value = op.id;
      const marca = el('span', 'mc-marca');
      marca.setAttribute('aria-hidden', 'true');
      etiqueta.append(radio, marca, el('span', 'mc-texto', op.texto));
      grupo.appendChild(etiqueta);
    });
    cont.appendChild(grupo);

    grupo.addEventListener('change', () => {
      grupo.querySelectorAll('.mc-opcion').forEach(o => {
        o.classList.toggle('es-elegida', o.querySelector('input').checked);
      });
    });

    return {
      leer() {
        const elegido = grupo.querySelector('input:checked');
        return elegido ? elegido.value : null;
      },
      limpiar() {}
    };
  }

  // ───────── Unir con flechas ─────────

  function mostrarUnir(p, cont) {
    cont.appendChild(el('p', 'instruccion', 'Tocá uno de cada lado para unirlos'));

    const caja = el('div', 'unir');
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('class', 'unir-lineas');
    svg.setAttribute('aria-hidden', 'true');
    const colIzq = el('div', 'unir-columna unir-izquierda');
    const colDer = el('div', 'unir-columna unir-derecha');
    caja.append(colIzq, svg, colDer);
    cont.appendChild(caja);
    cont.appendChild(el('p', 'ayuda-pregunta', 'Tocá un ítem unido para deshacer el par.'));

    const botones = { izq: {}, der: {} };
    const textos = { izq: {}, der: {} };
    const pares = [];          // { izq, der, numero }
    let elegido = null;        // { lado, id }

    function armarBoton(lado, item) {
      const b = el('button', 'unir-item');
      b.type = 'button';
      b.dataset.lado = lado;
      b.dataset.id = item.id;
      b.setAttribute('aria-pressed', 'false');
      const numero = el('span', 'unir-numero');
      numero.hidden = true;
      b.append(el('span', 'unir-texto', item.texto), numero);
      b.addEventListener('click', () => tocar(lado, item.id));
      botones[lado][item.id] = b;
      textos[lado][item.id] = item.texto;
      return b;
    }

    p.izquierda.forEach(item => colIzq.appendChild(armarBoton('izq', item)));
    p.derecha.forEach(item => colDer.appendChild(armarBoton('der', item)));

    const parDe = (lado, id) => pares.find(par => par[lado] === id);
    const otro = lado => (lado === 'izq' ? 'der' : 'izq');

    function numeroLibre() {
      let n = 1;
      while (pares.some(par => par.numero === n)) n++;
      return n;
    }

    function tocar(lado, id) {
      const par = parDe(lado, id);
      if (par) {
        pares.splice(pares.indexOf(par), 1);
        elegido = null;
        actualizar();
        anunciar('Se deshizo el par ' + par.numero + '.');
        return;
      }
      if (elegido && elegido.lado === lado && elegido.id === id) {
        elegido = null;
        actualizar();
        return;
      }
      if (elegido && elegido.lado !== lado) {
        const nuevo = { numero: numeroLibre() };
        nuevo[lado] = id;
        nuevo[elegido.lado] = elegido.id;
        pares.push(nuevo);
        elegido = null;
        actualizar();
        anunciar('Par ' + nuevo.numero + ': «' + textos.izq[nuevo.izq] + '» con «' + textos.der[nuevo.der] + '».');
        return;
      }
      elegido = { lado: lado, id: id };
      actualizar();
      anunciar('Elegiste «' + textos[lado][id] + '». Ahora tocá su pareja en la otra columna.');
    }

    function actualizar() {
      ['izq', 'der'].forEach(lado => {
        Object.keys(botones[lado]).forEach(id => {
          const b = botones[lado][id];
          const par = parDe(lado, id);
          const esElegido = Boolean(elegido && elegido.lado === lado && elegido.id === id);
          const numero = b.querySelector('.unir-numero');
          b.classList.toggle('es-elegido', esElegido);
          b.classList.toggle('es-unido', Boolean(par));
          b.setAttribute('aria-pressed', esElegido ? 'true' : 'false');
          if (par) {
            const color = colorLinea(par.numero);
            b.style.setProperty('--color-par', color);
            numero.textContent = par.numero;
            numero.hidden = false;
            b.setAttribute('aria-label', textos[lado][id] + ', unido en el par ' + par.numero + ' con «' + textos[otro(lado)][par[otro(lado)]] + '»');
          } else {
            b.style.removeProperty('--color-par');
            numero.hidden = true;
            b.removeAttribute('aria-label');
          }
        });
      });
      dibujar();
    }

    function dibujar() {
      const base = caja.getBoundingClientRect();
      svg.setAttribute('width', base.width);
      svg.setAttribute('height', base.height);
      svg.setAttribute('viewBox', '0 0 ' + base.width + ' ' + base.height);
      svg.textContent = '';
      pares.forEach(par => {
        const a = botones.izq[par.izq].getBoundingClientRect();
        const b = botones.der[par.der].getBoundingClientRect();
        const x1 = a.right - base.left;
        const y1 = a.top + a.height / 2 - base.top;
        const x2 = b.left - base.left;
        const y2 = b.top + b.height / 2 - base.top;
        const color = colorLinea(par.numero);
        const linea = document.createElementNS(SVG, 'line');
        linea.setAttribute('x1', x1);
        linea.setAttribute('y1', y1);
        linea.setAttribute('x2', x2);
        linea.setAttribute('y2', y2);
        linea.setAttribute('stroke', color);
        linea.setAttribute('stroke-width', '3');
        linea.setAttribute('stroke-linecap', 'round');
        svg.appendChild(linea);
        [[x1, y1], [x2, y2]].forEach(([cx, cy]) => {
          const punto = document.createElementNS(SVG, 'circle');
          punto.setAttribute('cx', cx);
          punto.setAttribute('cy', cy);
          punto.setAttribute('r', '4.5');
          punto.setAttribute('fill', color);
          svg.appendChild(punto);
        });
      });
    }

    // Las líneas se redibujan cuando cambia el tamaño (rotación, zoom, teclado, fuente).
    const observador = new ResizeObserver(() => dibujar());
    observador.observe(caja);
    window.addEventListener('resize', dibujar);

    return {
      leer() {
        return pares.length ? pares.map(par => [par.izq, par.der]) : null;
      },
      limpiar() {
        observador.disconnect();
        window.removeEventListener('resize', dibujar);
      }
    };
  }

  // ───────── Ordenar ─────────

  function mostrarOrdenar(p, cont) {
    cont.appendChild(el('p', 'instruccion', 'Usá ↑ ↓ para ordenar'));

    const lista = el('ol', 'ordenar');
    const total = p.items.length;
    let tocado = false;

    p.items.forEach(item => {
      const li = el('li', 'ordenar-item');
      li.dataset.id = item.id;
      const asa = el('span', 'ordenar-asa', '⠿');
      asa.setAttribute('aria-hidden', 'true');
      const posicion = el('span', 'ordenar-posicion');
      posicion.setAttribute('aria-hidden', 'true');
      const texto = el('span', 'ordenar-texto', item.texto);
      const subir = el('button', 'ordenar-boton', '↑');
      subir.type = 'button';
      subir.dataset.mover = '-1';
      const bajar = el('button', 'ordenar-boton', '↓');
      bajar.type = 'button';
      bajar.dataset.mover = '1';
      const botones = el('span', 'ordenar-botones');
      botones.append(subir, bajar);
      li.append(asa, posicion, texto, botones);
      lista.appendChild(li);
    });
    cont.appendChild(lista);

    const items = () => Array.from(lista.children);
    const textoDe = li => li.querySelector('.ordenar-texto').textContent;

    function actualizar() {
      items().forEach((li, i) => {
        li.querySelector('.ordenar-posicion').textContent = i + 1;
        const [subir, bajar] = li.querySelectorAll('.ordenar-boton');
        subir.disabled = i === 0;
        bajar.disabled = i === total - 1;
        subir.setAttribute('aria-label', 'Subir «' + textoDe(li) + '» (lugar ' + (i + 1) + ' de ' + total + ')');
        bajar.setAttribute('aria-label', 'Bajar «' + textoDe(li) + '» (lugar ' + (i + 1) + ' de ' + total + ')');
      });
    }

    // Animación corta del cambio de lugar (se omite con movimiento reducido).
    function conAnimacion(cambio) {
      const antes = new Map(items().map(li => [li, li.getBoundingClientRect().top]));
      cambio();
      if (sinMovimiento.matches) return;
      items().forEach(li => {
        const delta = antes.get(li) - li.getBoundingClientRect().top;
        if (delta) li.animate([{ transform: 'translateY(' + delta + 'px)' }, { transform: 'none' }], { duration: 160, easing: 'ease-out' });
      });
    }

    function mover(li, paso) {
      const lugar = items().indexOf(li) + paso;
      if (lugar < 0 || lugar >= total) return;
      conAnimacion(() => {
        if (paso < 0) lista.insertBefore(li, li.previousElementSibling);
        else lista.insertBefore(li.nextElementSibling, li);
      });
      tocado = true;
      actualizar();
      anunciar('«' + textoDe(li) + '» ahora está en el lugar ' + (lugar + 1) + ' de ' + total + '.');
    }

    lista.addEventListener('click', e => {
      const boton = e.target.closest('.ordenar-boton');
      if (!boton || boton.disabled) return;
      const li = boton.closest('.ordenar-item');
      const paso = Number(boton.dataset.mover);
      mover(li, paso);
      // El foco sigue en el mismo ítem; si llegó a un extremo, pasa al otro botón.
      const [subir, bajar] = li.querySelectorAll('.ordenar-boton');
      const destino = paso < 0 ? (subir.disabled ? bajar : subir) : (bajar.disabled ? subir : bajar);
      destino.focus();
    });

    // Arrastrar (extra): desde el asa, con el dedo o el mouse.
    let arrastre = null;

    lista.addEventListener('pointerdown', e => {
      const asa = e.target.closest('.ordenar-asa');
      if (!asa || lista.classList.contains('es-bloqueado')) return;
      const li = asa.closest('.ordenar-item');
      e.preventDefault();
      asa.setPointerCapture(e.pointerId);
      arrastre = { li: li, asa: asa, y: e.clientY, desplazado: 0 };
      li.classList.add('es-arrastrado');
    });

    lista.addEventListener('pointermove', e => {
      if (!arrastre) return;
      const li = arrastre.li;
      let dy = e.clientY - arrastre.y;
      const previo = li.previousElementSibling;
      const siguiente = li.nextElementSibling;
      if (siguiente && dy > siguiente.offsetHeight / 2) {
        const alto = siguiente.offsetHeight + parseFloat(getComputedStyle(lista).rowGap || 0);
        lista.insertBefore(siguiente, li);
        arrastre.y += alto;
        dy -= alto;
        arrastre.desplazado++;
      } else if (previo && dy < -previo.offsetHeight / 2) {
        const alto = previo.offsetHeight + parseFloat(getComputedStyle(lista).rowGap || 0);
        lista.insertBefore(li, previo);
        arrastre.y -= alto;
        dy += alto;
        arrastre.desplazado++;
      }
      li.style.transform = 'translateY(' + dy + 'px)';
    });

    function soltar() {
      if (!arrastre) return;
      const li = arrastre.li;
      li.style.transform = '';
      li.classList.remove('es-arrastrado');
      if (arrastre.desplazado) {
        tocado = true;
        actualizar();
        anunciar('«' + textoDe(li) + '» ahora está en el lugar ' + (items().indexOf(li) + 1) + ' de ' + total + '.');
      }
      arrastre = null;
    }

    lista.addEventListener('pointerup', soltar);
    lista.addEventListener('pointercancel', soltar);

    actualizar();

    return {
      leer() {
        return tocado ? items().map(li => li.dataset.id) : null;
      },
      limpiar() {
        arrastre = null;
      }
    };
  }

  // ───────── Bloque de código (opcional) ─────────
  // Renglones numerados, cargados siempre con textContent. Sin código: vacío y oculto.

  function mostrarCodigo(texto, caja) {
    if (!caja) return;
    caja.textContent = '';
    const codigo = typeof texto === 'string' ? texto.replace(/\r\n?/g, '\n') : '';
    if (!codigo.trim()) {
      caja.hidden = true;
      return;
    }
    const renglones = codigo.split('\n');
    caja.style.setProperty('--digitos', String(String(renglones.length).length));
    renglones.forEach((renglon, i) => {
      const visible = sinTabulaciones(renglon);
      const fila = el('div', 'codigo-renglon');
      const numero = el('span', 'codigo-n', String(i + 1));
      numero.setAttribute('aria-hidden', 'true');
      const linea = el('span', 'codigo-texto', visible);
      // Si el renglón es largo y baja de línea, la continuación queda alineada con su sangría.
      const sangria = visible.match(/^ */)[0].length;
      if (sangria) linea.style.setProperty('--sangria', String(sangria));
      fila.append(numero, linea);
      caja.appendChild(fila);
    });
    caja.hidden = false;
  }

  // Tabulación → espacios hasta la próxima columna múltiplo de 4. Con la sangría colgante,
  // el navegador mediría las tabulaciones desde otro borde y la sangría se vería corrida.
  function sinTabulaciones(renglon) {
    if (renglon.indexOf('\t') < 0) return renglon;
    let salida = '';
    let columna = 0;
    for (const c of renglon) {
      const n = c === '\t' ? 4 - (columna % 4) : 1;
      salida += c === '\t' ? ' '.repeat(n) : c;
      columna += n;
    }
    return salida;
  }

  // ───────── Interfaz ─────────

  function mostrar(p, contenedor) {
    if (actual) actual.limpiar();
    contenedor.textContent = '';
    contenedorActual = contenedor;
    if (p.tipo === 'mc') actual = mostrarMc(p, contenedor);
    else if (p.tipo === 'unir') actual = mostrarUnir(p, contenedor);
    else if (p.tipo === 'ordenar') actual = mostrarOrdenar(p, contenedor);
    else actual = { leer: () => null, limpiar() {} };
  }

  function respuesta() {
    return actual ? actual.leer() : null;
  }

  function bloquear(si) {
    if (!contenedorActual) return;
    contenedorActual.querySelectorAll('button, input').forEach(c => { c.disabled = si; });
    contenedorActual.querySelectorAll('.ordenar').forEach(l => l.classList.toggle('es-bloqueado', si));
    if (!si) {
      // Devuelve a los botones de ordenar su estado según la posición.
      contenedorActual.querySelectorAll('.ordenar').forEach(lista => {
        const lis = Array.from(lista.children);
        lis.forEach((li, i) => {
          const [subir, bajar] = li.querySelectorAll('.ordenar-boton');
          subir.disabled = i === 0;
          bajar.disabled = i === lis.length - 1;
        });
      });
    }
  }

  return { mostrar: mostrar, respuesta: respuesta, bloquear: bloquear, codigo: mostrarCodigo };
})();
