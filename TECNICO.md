# Evaluaciones Web — detalles técnicos

Cómo está armado el sistema: la hoja, el script, el panel docente y cómo se publica. Para el uso de todos los días, ver el [README](README.md).

El alumno entra a un enlace, completa sus datos y responde **una pregunta por pantalla**, con tiempo. Al terminar ve un cartel con el resumen, le saca captura y lo sube a Classroom.

---

## Cómo funciona

- **Este repo tiene solo el motor**: la página, los estilos y la lógica. Nunca preguntas ni respuestas.
- **La página** se publica con GitHub Pages.
- **Las preguntas, las respuestas y los resultados** viven en una hoja de cálculo de Google ("Evaluaciones - Resultados"), con un **Apps Script** vinculado y publicado como aplicación web. El script:
  - valida PIN, horario e intento único;
  - entrega las preguntas **de a una**;
  - corrige, guarda el resultado y devuelve el resumen.
- **Las respuestas correctas nunca llegan al navegador.** Los ids de opciones, pares e ítems son aleatorios en cada intento.
- La página habla con el script por `fetch` POST, con `Content-Type: text/plain` y JSON en el cuerpo. La URL del script está en `js/config.js`.
- Los alumnos **no necesitan cuenta de Google**.

### Archivos

```
index.html               pantallas: inicio, pregunta, final
estilos.css              paleta y estilos (mobile first)
js/config.js             URL de la app web del script
js/app.js                flujo del examen: inicio, temporizador, envío, reintentos, final
js/preguntas.js          cada tipo de pregunta: mc, unir, ordenar
js/antitrampa.js         detección de salidas, capa, bloqueos, marca de agua
apps-script/Codigo.gs    el script de la hoja
apps-script/appsscript.json
apps-script-panel/Codigo.gs        el panel docente (proyecto aparte)
apps-script-panel/panel.html       la página del panel (estilos y script adentro)
apps-script-panel/appsscript.json
README.md                uso de todos los días
TECNICO.md               este archivo
LICENSE                  licencia MIT
```

---

## Armar un examen en la hoja

Las pestañas y sus encabezados los crea la función `inicializar()` del script (ver más abajo). Los exámenes y las preguntas se pueden cargar desde el **panel docente** (más abajo) o a mano en la hoja.

### Pestaña `examenes` — una fila por examen

| Columna | Qué va |
|---|---|
| `id` | Nombre corto del examen, sin espacios. Es lo que va en el enlace. |
| `materia` | Nombre de la materia. |
| `titulo` | Título del examen. |
| `cursos` | Opcional. Cursos separados por `\|`: el alumno los elige de un desplegable. Si está vacío, escribe su curso a mano. |
| `pin` | Clave que se les dice en el aula para poder empezar. |
| `inicio` / `fin` | Fecha y hora (`dd/mm/aaaa hh:mm`) entre las que se puede **empezar**. Vacías: sin límite. |
| `max_salidas` | Salidas permitidas. Por defecto, 2. |
| `mostrar_nota` | `SI` / `NO`. Por defecto, `SI`. Con `NO`, el cartel final sale sin la nota. |
| `activo` | `SI` para habilitarlo. Vacío o `NO`: no se puede rendir. |

**Enlace para los alumnos:** `https://prof-nkocussi.github.io/evaluaciones-web/?ev=` + el `id` del examen.

### Pestaña `preguntas` — una fila por pregunta

| Columna | Qué va |
|---|---|
| `examen_id` | El `id` del examen al que pertenece. |
| `n` | Número de la pregunta en la hoja (para identificarla en los resultados). |
| `grupo` | Opcional. Si varias preguntas tienen el mismo grupo, a cada alumno le sale **una al azar** (banco de preguntas). Vacío: sale siempre. |
| `tipo` | `mc`, `unir` u `ordenar`. |
| `enunciado` | La consigna. |
| `opciones` | Según el tipo (ver abajo). |
| `respuesta` | Solo para `mc` (ver abajo). |
| `puntos` | `1`. Cada pregunta vale 1 punto. |
| `tiempo_seg` | Segundos para responder. Si está vacío, el script usa 40 (`mc`), 75 (`unir`) o 50 (`ordenar`). |
| `codigo` | Opcional. Bloque de código que se muestra debajo del enunciado (ver abajo). |

Formato de cada tipo:

| Tipo | `opciones` | `respuesta` | En pantalla |
|---|---|---|---|
| `mc` (multiple choice) | Opciones separadas por `\|`: `A\|B\|C\|D` | Número de la correcta, según el orden de la hoja (empieza en 1) | Opciones mezcladas |
| `unir` (unir con flechas) | Pares `izquierda=derecha` separados por `\|`: `A=1\|B=2\|C=3` | Vacía (se deduce de los pares) | Columna derecha mezclada |
| `ordenar` | Ítems **en el orden correcto**, separados por `\|`: `primero\|segundo\|tercero` | Vacía | Ítems mezclados |

- En `unir`, cada par se separa en el **primer** `=`.
- Las preguntas salen en orden aleatorio para cada alumno.
- Tiempos sugeridos: `mc` 60 a 75 s, `unir` 90 a 120 s, `ordenar` 75 a 90 s. Ya incluyen 30 s extra por pregunta, para bajar la presión al responder. Los usa el panel solo para avisar; no cambian los tiempos ya cargados.
- Las preguntas se pueden cargar también importando un CSV en la pestaña (**Archivo → Importar → Anexar a la hoja actual**), sin fila de encabezados.

#### Bloque de código (columna `codigo`)

- Es opcional y sirve para cualquier tipo. Si la celda está vacía, la pregunta se ve igual que siempre.
- El alumno lo ve entre el enunciado y las opciones, en letra mono, sobre fondo gris claro y con los renglones numerados. Los renglones largos bajan de línea, sin scroll horizontal, y la continuación queda alineada con la sangría.
- Se respeta la sangría y los renglones vacíos del medio. Solo se quitan los renglones vacíos del principio y del final y los espacios al final de cada renglón. Una tabulación se ve como 4 columnas.
- Puede tener cualquier carácter, también `|` y `=`: va en su propia columna, no se separa.
- Hasta **3000 caracteres por pregunta** y **20 000 por examen**, sumando todas sus preguntas. El motivo: cada intento guarda una copia de sus preguntas en una sola celda de `intentos`, y una celda admite hasta 50 000 caracteres. El panel controla estos límites; si se escribe a mano en la hoja, hay que respetarlos.
- Para escribirlo a mano en la celda, cada renglón nuevo va con **Ctrl + Enter**. Es más cómodo cargarlo desde el panel.
- La columna la agrega `inicializar()` al final de `preguntas`, con formato de texto. Si no está, todo funciona igual, sin código.

### Corrección

- **Todo o nada**: el punto vale solo si la respuesta está completa y correcta (en `unir`, todos los pares; en `ordenar`, todos los ítems en su lugar).
- En blanco, incompleta, fuera de tiempo o anulada por salida: 0.
- **Nota**: `10 × puntaje / total`, mínimo 1, con un decimal.
- El tiempo lo controla el script, con 5 s de margen por demoras de conexión.

### Pestaña `resultados`

Una fila por examen entregado:

| Columna | Qué es |
|---|---|
| `fecha` | Fecha y hora de entrega. |
| `examen_id`, `apellido`, `nombre`, `curso` | Tal como los escribió el alumno. |
| `nota`, `puntaje`, `total` | La nota se guarda siempre, aunque `mostrar_nota` sea `NO`. |
| `salidas` | Cuántas salidas tuvo. |
| `cierre` | `completo`, `salidas` (llegó al máximo) o `abandonado`. |
| `tiempo_total` | Segundos desde que empezó hasta que entregó. |
| `codigo` | El mismo código que ve el alumno en el cartel final: sirve para comparar la captura con la hoja. |
| `detalle` | JSON con cada pregunta: qué respondió, si estuvo bien, los segundos que tardó, si se le terminó el tiempo y si se anuló por salida. |

La pestaña `intentos` la usa el script para seguir cada examen en curso: no hace falta tocarla.

### Tareas comunes

- **Dejar que un alumno rinda de nuevo**: borrar su fila en `intentos` (y, si querés, en `resultados`).
- **Cerrar los intentos que quedaron abiertos** (alumnos que no terminaron): menú **Evaluaciones → Cerrar abandonados** en la hoja. Cierra los intentos de exámenes cuyo `fin` pasó hace más de 30 minutos y guarda lo que hayan respondido.
- **Un mismo examen para varios cursos**: se cargan todos en `cursos` (ej.: `5° 1°|5° 2°`). Si rinden en días distintos, para cada día se ajustan `inicio` / `fin` y conviene cambiar el PIN. Después de cada día, conviene usar **Cerrar abandonados**.

---

## Panel docente

Página web para el profe, pensada para usar desde el celu mientras camina el aula. Es un proyecto de Apps Script aparte (`apps-script-panel/`): solo la abre el dueño de la hoja, con su cuenta de Google. No usa GitHub Pages.

La primera vez pide la URL de la hoja (se copia de la barra del navegador). Tiene cuatro pestañas:

- **En vivo**: el estado de cada alumno del examen elegido, actualizado cada ~10 s mientras la página está a la vista (con botón de pausa).
  - Pregunta en la que va, salidas, estado, última actividad, nota y código al terminar.
  - Contadores: en curso · entregados · cerrados por salidas · promedio de los entregados.
  - Filtro por curso: pastillas con cada curso de `cursos` (y "Otros", si alguien tiene un curso distinto).
  - Cuando hay una salida nueva, la tarjeta se resalta ("Salió hace 8 s").
  - **Corregir**: apellido, nombre y curso de un alumno, en el momento. Se corrige en `intentos` y en `resultados`; el alumno sigue sin cortar el examen. Si con la corrección queda igual a otro alumno del mismo examen, no se guarda.
  - **Ver cartel**: en cada alumno entregado o cerrado por salidas, abre el mismo cartel final que vio el alumno (mismos datos y código), armado con su fila de `resultados`. Sirve para comparar con la captura que suben a Classroom. Nunca muestra la respuesta correcta ni lo que eligió. Con más de 20 preguntas, la lista va en dos columnas, como en el cartel del alumno.
  - **Desactivar / Activar examen**.
- **Exámenes**: lista con un interruptor de `activo`, el **enlace para los alumnos** de cada examen (con **Copiar enlace**), el PIN tapado (se ve unos segundos con **Ver**; también en En vivo), y el formulario para crear o editar cada examen (id, materia, título, cursos, PIN, inicio, fin, salidas, mostrar nota). Al crear uno, el enlace aparece arriba, listo para compartir. El id va en minúsculas y con guiones, y no se puede cambiar si el examen ya tiene intentos o resultados.
- **Preguntas**: las preguntas del examen elegido, para agregar, editar, borrar y reordenar. El formulario cambia según el tipo y muestra cómo la ve el alumno. Una pregunta nueva arranca con el tiempo del medio del rango sugerido (70 s en `mc`), y al cambiar de tipo, si el tiempo queda fuera del rango, pasa al medio del rango nuevo. Tiene un campo **Código (opcional)**, con su vista previa; las preguntas con código llevan el chip "código" en la lista.
- **Carga rápida**: se pegan varias preguntas juntas (formato abajo). El panel muestra la vista previa, marca los errores con el número de línea y recién entonces las agrega, numeradas a continuación de las que ya hay.

**Validaciones**: `mc` con 2 opciones o más y una sola correcta; `unir` con 2 pares o más, sin repetidos; `ordenar` con 2 ítems o más; los textos de opciones, pares e ítems no pueden tener `|` ni `=` (son los separadores de la hoja); el código, sí. El código, hasta 3000 caracteres por pregunta y 20 000 por examen. Si se quiere guardar código y en la hoja falta la columna `codigo`, el panel avisa que hay que ejecutar `inicializar()`. Un tiempo fuera de lo sugerido es un aviso, no un error. **Mientras haya alumnos rindiendo un examen, sus preguntas no se pueden cambiar**; si ya tiene resultados, el panel avisa antes de guardar.

### Formato de la carga rápida

```
## mc 60
Enunciado de ejemplo
* Opción A
- Opción B
- Opción C

## unir 90 g1
Enunciado de ejemplo
Elemento A = Descripción A
Elemento B = Descripción B

## ordenar 75
Enunciado de ejemplo
1. Primer paso
2. Segundo paso
3. Tercer paso
```

- Encabezado: `## <tipo> <tiempo_seg> [grupo]`. El grupo es opcional (preguntas con el mismo grupo se sortean: sale una).
- La primera línea después del encabezado es el enunciado.
- `mc`: `*` marca la correcta y `-` las incorrectas.
- `unir`: `izquierda = derecha`.
- `ordenar`: `1.`, `2.`… en el orden correcto.
- Una línea en blanco separa las preguntas.

**Código (opcional)**: justo después del enunciado, entre dos líneas con tres acentos graves.

````
## mc 60
Enunciado de ejemplo
```
renglón de código de ejemplo

    renglón con sangría
```
* Opción A
- Opción B
````

- Adentro del bloque todo queda tal cual: renglones vacíos, sangría, `#`, `|`, `=`, `*` y `-`.
- La línea que abre puede llevar el nombre de un lenguaje (` ```python `), que se ignora.
- Va uno solo por pregunta, antes de las opciones. Si falta la línea ` ``` ` del final, el panel marca el error con la línea donde empieza el bloque.

---

## Para el alumno

- Pantalla inicial: apellido, nombre, curso, PIN y las reglas, con la casilla "Leí las reglas".
- Una pregunta por pantalla, con temporizador (aviso en los últimos 10 s) y botón "Confirmar y seguir". No se puede volver atrás.
- Si la pregunta tiene código, aparece debajo del enunciado, con los renglones numerados.
- Si se termina el tiempo, la pregunta se envía en blanco.
- Si se corta la conexión, reintenta solo; si no puede, avisa y no avanza.
- Al final: cartel con materia, título, datos del alumno, fecha, cada pregunta con ✓ / ✗, correctas, nota y código de verificación. Nunca muestra la respuesta correcta ni lo que eligió.
- Con más de 20 preguntas, la lista del cartel va en dos columnas, numeradas de arriba abajo, para que entre en una pantalla de 360 × 640. Si falta lugar se acorta el inicio del enunciado, nunca la nota, el código ni el motivo: en los renglones "sin tiempo" o "anulada por salida" se ve el motivo completo, sin el inicio del enunciado. Con 20 o menos, el cartel no cambia.

### Anti-trampa

Solo está activo mientras hay una pregunta en pantalla.

- **Cuenta como salida**: cambiar de app o de pestaña, minimizar, bloquear el celu, que la ventana pierda el foco (notificaciones, asistente), pantalla dividida o ventana flotante (cambio de tamaño de más del 15 %), salir de pantalla completa, recargar o cerrar la página.
- Cada salida anula la pregunta que estaba en pantalla. Al llegar a `max_salidas`, el examen se cierra y se entrega lo que haya. Un mismo incidente cuenta una sola vez.
- Volver a entrar con los mismos datos retoma en la pregunta siguiente, con la salida ya contada.
- En Android pide pantalla completa. En iPhone no se puede; el resto funciona igual.
- Girar el celu muestra un aviso, pero no cuenta como salida.
- Una capa tapa la pregunta al perder el foco, no se puede seleccionar ni copiar texto, y hay una marca de agua con los datos del alumno y la hora.
- El zoom no se bloquea, por accesibilidad.

**Lo que no se puede evitar**: capturas de pantalla, un segundo dispositivo y algunas superposiciones del sistema. Para eso: poco tiempo por pregunta, una sola pregunta a la vista y el profe caminando el aula.

---

## Publicar el script con clasp

El código del script está en `apps-script/` y se sube con [clasp](https://github.com/google/clasp).

### La primera vez

1. Con la cuenta dueña de la hoja, activar la API de Apps Script en <https://script.google.com/home/usersettings>.
2. En la hoja: **Extensiones → Apps Script**. Copiar el ID del script (**Configuración del proyecto → ID de la secuencia de comandos**).
3. Instalar clasp e iniciar sesión:
   ```sh
   npm install -g @google/clasp
   clasp login
   ```
4. Crear `.clasp.json` en la raíz del repo (no se sube: está en `.gitignore`):
   ```json
   { "scriptId": "ID_DEL_SCRIPT", "rootDir": "apps-script" }
   ```
5. Subir el código:
   ```sh
   clasp push --force
   ```
6. En el editor de Apps Script, elegir la función `inicializar` y tocar **Ejecutar**. Crea las pestañas y encabezados que falten (nunca borra datos) y pide los permisos.
7. Crear la implementación como app web (ejecuta como el dueño, acceso para cualquier usuario; ya está configurado en `appsscript.json`):
   ```sh
   clasp create-deployment -d "App web de evaluaciones"
   ```
   La URL es `https://script.google.com/macros/s/ID_DE_LA_IMPLEMENTACION/exec`. Va en `js/config.js`.

### Cada cambio

Se redespliega **sobre la misma implementación**, así la URL no cambia:

```sh
clasp push --force
clasp create-deployment -i ID_DE_LA_IMPLEMENTACION -d "App web de evaluaciones"
```

Para ver las implementaciones: `clasp list-deployments`.

Si el cambio suma una columna a la hoja (como `codigo` en `preguntas`), después de subirlo hay que ejecutar `inicializar()` otra vez desde el editor. Agrega solo lo que falta, al final, y nunca borra datos.

### El panel docente

Es otro proyecto, con su propio `.clasp.json` dentro de `apps-script-panel/` (tampoco se sube). Los comandos de clasp se corren **desde esa carpeta**:

```sh
cd apps-script-panel
clasp --project . create-script --type standalone --title "Panel docente" --rootDir .   # solo la primera vez
clasp push --force
clasp create-deployment -d "Panel docente"                                    # la primera vez
clasp create-deployment -i ID_DE_LA_IMPLEMENTACION -d "Panel docente"         # cada cambio
```

La implementación es una app web que ejecuta como el dueño, con acceso **solo para el dueño** (ya está en su `appsscript.json`). La primera vez que se abre, pide autorizar los permisos y la URL de la hoja.
