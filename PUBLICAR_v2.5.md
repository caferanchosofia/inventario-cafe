# Publicar la versión 2.5 — Rancho Sofía

Esta versión arregla tres cosas que pediste:

1. **La causa de la merma sale al instante.** Al escribir un número en
   "− Pérdida / Merma" del formulario de producto, aparece debajo un recuadro
   naranja: *"🔥 ¿Cuál es la causa de la merma?"* con la lista de motivos y un
   campo para anotar una observación. La causa queda guardada con el producto.
2. **El botón ✦ Mejoras ahora está arriba**, en la barra del encabezado, junto
   a "+ Producto" y "En Vivo". Ya no tapa la tarjeta de mermas.
3. **Ya no se borra lo que escribís** al agregar un producto.

De paso se arreglaron dos cosas más que salieron al investigar:
- El producto que se agregaba **quedaba sin número interno** (`id`), así que no
  se le podía guardar conteo, merma, venta ni costo. Ahora se le asigna uno.
- Después de cerrar el panel de Mejoras, **la pantalla quedaba bloqueada**
  (invisible pero sin responder a los toques). Ya no.

---

## Para publicar (GitHub web, 3 minutos)

1. Entrá a <https://github.com> → tu repositorio del inventario.
2. **Add file → Upload files**.
3. Arrastrá desde la carpeta descomprimida del ZIP:
   - `index.html`
   - `mejoras.js`
   - `mejoras.css`
   - `sw.js`
4. Abajo escribí el mensaje: `v2.5 — causa de merma, Mejoras arriba, no se borra lo escrito`
5. Pulsá **Commit changes**. Vercel publica solo en 1-2 minutos.

> Si preferís subir todo (recomendado para no dejar nada viejo), arrastrá los
> 17 archivos del ZIP. Los que NO deben subir: `package.json`,
> `vite.config.mjs`, `_headers`, `server.js`, `seedProducts.js`,
> `excelExporter.js`.

---

## Cómo comprobar que quedó bien

En el teléfono, abrí la app y:

1. **Que abajo ya no esté el botón flotante.** El botón **✦ Mejoras** tiene que
   estar arriba, en el recuadro oscuro, al lado de "+ Producto".
2. Tocá **+ Producto** → escribí un nombre → esperá unos segundos: **el nombre
   sigue ahí**.
3. Escribí un número en **− Pérdida / Merma** → debe salir el recuadro
   **"¿Cuál es la causa de la merma?"**.
4. Elegí un motivo, agregá el producto y andá a **✦ Mejoras → Mermas**: el
   producto aparece con su causa.

Si ves el botón Mejoras arriba, estás en la 2.5.

### Si el teléfono sigue mostrando la versión vieja
La app guarda archivos para funcionar sin internet. Para forzar la
actualización: cerrá la app del todo y volvé a abrirla, o
**Ajustes → Actualizar app** dentro del panel de Mejoras.

---

## Qué se tocó (detalle técnico)

| Archivo | Cambio |
|---|---|
| `index.html` | Guardia contra el reloj de 4,5 s de `app.js`; versiones `?v=2.5` |
| `mejoras.js` | Causa de merma en el formulario · botón Mejoras al encabezado · protección de campos · reparación de productos sin `id` · limpieza al cerrar el panel |
| `mejoras.css` | Estilos del recuadro de causa · botón Mejoras en el header · arreglo del `pointer-events` de la capa |
| `sw.js` | Caché `inventario-cafe-v2.10.0` |

**Por qué se borraba lo escrito (y por qué a veces no se agregaba el producto):**
en `app.js` (el código base, ya compilado) el formulario de producto es
*controlado* por React: el valor del campo vive en un estado interno y un
`useEffect` lo reinicia cada vez que el componente padre se vuelve a dibujar
(hay un reloj de 4,5 s y latidos de "En Vivo" que lo provocan). Resultado:

1. el campo se vaciaba solo mientras lo llenabas;
2. y si el estado interno quedaba vacío, el botón **Agregar Producto** hacía
   `if (!d.trim()) return` — no agregaba nada, sin mostrar ningún error.

Se comprobó interceptando el cambio de valor de los campos y el evento de envío.
La solución tiene tres partes: una guardia en `index.html` que absorbe el reloj de
4,5 s, una memoria de todos los campos que repone lo escrito, y —esto era la
pieza que faltaba— reponerlo usando el *setter nativo* del input para que React
detecte el cambio y actualice su estado. Así el alta del producto se completa.

---

## Cómo volver atrás

Si algo saliera mal, en GitHub: **Commits** → buscá el commit anterior a esta
subida → **Revert**. Vercel vuelve a publicar la versión previa.

No se toca ningún dato del inventario: productos, semanas, conteos, mermas,
costos y configuraciones siguen guardados en el teléfono.
