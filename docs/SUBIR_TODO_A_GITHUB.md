# Subir todo el proyecto a GitHub — paso a paso

**Archivo:** `Inventario_Cafe_GITHUB_COMPLETO.zip` (2.5 MB)
**Contiene:** todos los archivos del proyecto, verificados y probados.

---

## Qué trae el ZIP

```
inventario-cafe/
├── index.html              ← página principal
├── app.js                  ← la app (1.9 MB)
├── app.css                 ← estilos de la app
├── mejoras.js              ← capa de mejoras v2.2 (PIN blindado, sincronización)
├── mejoras.css             ← estilos de las mejoras
├── sw.js                   ← Service Worker (funciona sin internet)
├── manifest.webmanifest    ← configuración PWA
├── icon-192.png            ← íconos de la app
├── icon-512.png
├── apple-touch-icon.png
├── logo-round.png          ← logo del café
├── vercel.json             ← configuración de Vercel (ya corregida)
├── build-sw.js             ← script de build (ya no rompe nada)
├── firebase.json           ← configuración de Firebase Hosting
├── .gitignore              ← evita subir archivos basura
└── docs/                   ← guías en Markdown
    ├── LEEME.md
    ├── GUIA_VERCEL.md
    ├── SUBIR_ESTO_A_GITHUB.md
    ├── PASO_A_PASO_LIMPIAR_GITHUB.md
    └── MEJORAS_RECOMENDADAS.md
```

### Lo que **NO** trae (a propósito)

| Archivo omitido | Por qué |
|---|---|
| `package.json` | **Es el que rompe el deploy.** Dispara `npm run build` y Vercel filtra archivos |
| `package-lock.json` | Va de la mano con el anterior |
| `vite.config.mjs` | Hace que Vercel crea que es un proyecto Vite |
| `_headers` | Formato de Netlify, Vercel lo ignora |
| `server.js`, `seedProducts.js`, `excelExporter.js` | Servidor Express local. **No funciona en Vercel** (solo sirve archivos estáticos). Si algún día querés correrlo en tu compu, están en tu repo actual |

> ⚠️ **Si tenés el servidor Express en tu repo y lo querés conservar**, guardalo
> en tu computadora antes de reemplazar. Este ZIP es solo la parte web.

---

## Verificado antes de entregártelo

| Prueba | Resultado |
|---|---|
| ¿Están los 7 archivos que pide `index.html`? | ✅ **todos** |
| ¿Están los 11 del precaché de `sw.js`? | ✅ **todos** |
| ¿Los 4 PNG son imágenes reales? | ✅ 180x180, 192x192, 512x512, 256x256 |
| ¿El build copia las mejoras? | ✅ 11 archivos, incluye `mejoras.*` |
| ¿Aparece `package.json`? | ✅ **no está** |
| ¿Abre en el navegador? | ✅ título, 172 productos, 7 pestañas |
| ¿Guardián del PIN? | ✅ intenté escribir `9999` → quedó `""` |
| Errores JavaScript | ✅ **0** |

---

## Paso 1 — Descargar y descomprimir

1. Descargá **`Inventario_Cafe_GITHUB_COMPLETO.zip`**
2. Descomprimilo (doble clic, o "Extraer" en Windows)
3. Vas a tener una carpeta **`inventario-cafe`**
4. **Entrá a esa carpeta** — adentro están los archivos

---

## Paso 2 — Abrir el repositorio en GitHub

```
https://github.com/caferanchosofia/inventario-cafe
```

---

## Paso 3 — Subir todo

### Opción A: Arrastrar (la más fácil)

1. Tocá **"Add file"** → **"Upload files"**
2. **Seleccioná TODO** lo que está dentro de la carpeta `inventario-cafe`
   (Ctrl+A en Windows / Cmd+A en Mac)
3. Arrastralo a la ventana de GitHub
4. **Importante:** subí **los archivos**, no la carpeta. Si GitHub muestra
   `inventario-cafe/index.html` con carpeta, cancelá y seleccioná solo los archivos.
5. Para `docs/`: creá la carpeta después con **"Add file" → "Create new file"**
   y escribí `docs/LEEME.md` (GitHub crea la carpeta sola). O simplemente
   **omití la carpeta `docs/`** — no afecta a la app.

### Opción B: GitHub Desktop (si preferís)

1. Instalá GitHub Desktop
2. **File → Clone repository** → elegí `caferanchosofia/inventario-cafe`
3. Copiá todos los archivos del ZIP dentro de la carpeta clonada
4. GitHub Desktop muestra los cambios → escribí un mensaje → **Commit to main**
5. **Push origin**

---

## Paso 4 — Borrar los archivos viejos que estorban

En GitHub, entrá a cada uno y tocalo → ícono 🗑️ → **"Commit changes"**:

```
package.json
package-lock.json
vite.config.mjs
_headers
```

> Si no aparecen, perfecto: ya no están.

---

## Paso 5 — Confirmar el commit

Abajo del cuadro de subida:

- **Mensaje:** `Actualización completa v2.2 - seguridad PIN y sincronización`
- Botón verde **"Commit changes"**

---

## Paso 6 — Esperar el despliegue

```
https://vercel.com/cafe-1556/inventario-cafe
```

Esperá a que el último deploy diga **"Ready"** (≈40 segundos).

---

## Paso 7 — Verificar en el teléfono

1. Abrí **https://inventario-cafe-wine.vercel.app**
2. **Cerrá y abrí la app dos veces** → tocá **"Actualizar"** cuando aparezca
3. Debe verse igual que siempre: **✦ Mejoras** abajo, 172 productos
4. Tocá **✦ Mejoras → Ajustes** y bajá hasta:

> **📡 Sala en Vivo (lo que sincroniza hoy)**
> con el botón **"Publicar foto del inventario"**

5. Tocá **"Ver estado"** → debe decir:
   **`PIN en el estado: ✅ limpio`**

---

## Si algo sale mal

Volver atrás en 10 segundos:

1. https://vercel.com/cafe-1556/inventario-cafe/deployments
2. Buscá el deploy anterior que decía **"Ready"**
3. Tres puntos **(⋯)** → **"Promote to Production"**

---

## Después de subir: cómo actualizar en el futuro

Ya sin `package.json`, es directo:

1. GitHub → **Add file** → **Upload files**
2. Arrastrás solo los archivos que cambiaron
3. **Commit changes**
4. Vercel despliega solo en ~40 segundos

Nada de builds, nada de ajustes raros. **Lo que subís es lo que se publica.**
