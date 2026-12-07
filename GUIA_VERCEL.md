# Guía de Vercel — Inventario Café Rancho Sofía

> **Estado actual (verificado):** producción **YA funciona** con la capa de mejoras.
> URL: https://inventario-cafe-wine.vercel.app

---

## 1. Qué estaba mal (diagnóstico real)

El proyecto de Vercel estaba configurado como framework **Vite** con salida en `public/`,
y el repositorio tiene un `package.json` con `"build": "node build-sw.js"`.
Ese script copiaba **solo 10 archivos**, y no incluía `mejoras.js` ni `mejoras.css`.

Resultado: la app se publicaba sin el botón "✦ Mejoras".

**Punto clave descubierto:** Vercel **ignora el `buildCommand` del `vercel.json`**
cuando el proyecto tiene `buildCommand` guardado en su configuración. Por eso editar
`vercel.json` no bastaba: había que cambiar los ajustes del proyecto **o** quitar
el `package.json` del repositorio.

## 2. Lo que se aplicó (ya hecho)

En **Vercel → Settings → Build & Development**:

| Ajuste | Valor nuevo |
|---|---|
| Framework | Vite (autodetectado, no molesta porque el build está anulado) |
| Build Command | `echo estatico` (anula `npm run build`) |
| Install Command | `echo sin-dependencias` |
| Output Directory | `.` (la raíz, en vez de `public`) |

Y se lanzó un redeploy de producción, que quedó **READY** y asignado al alias.

## 3. Verificación (hecha)

- `/` → **200**, título "Inventario Café — Rancho Sofía"
- `/mejoras.js` → **200**, 90 512 B
- `/mejoras.css` → **200**, 13 156 B
- Botón `✦ Mejoras` visible, contador 12
- Las 7 pestañas abren: Cierre del día, Costos L, Compras, Mermas, Análisis, Respaldo, Ajustes
- Service Worker **activated**: `inventario-cafe-v2.6.0`
- **0 errores JavaScript**

## 4. Limpieza recomendada en GitHub (opcional pero muy útil)

Entra a https://github.com/caferanchosofia/inventario-cafe y **borra** estos archivos:

| Archivo | Por qué |
|---|---|
| `package.json` | es lo que dispara `npm run build` y rompe el deploy |
| `build-sw.js` | ya no se usa |
| `vite.config.mjs` | hace que Vercel crea que es un proyecto Vite |
| `_headers` | formato de Netlify, Vercel lo ignora (y se publica sin sentido) |

**Por qué importa:** mientras siga existiendo `package.json`, cualquier archivo que
subas a GitHub va a ser "filtrado" por ese build. Si lo borras, Vercel publica la
raíz tal cual y **todo lo que subas aparece automáticamente**, sin tocar ajustes.

Después de borrarlos, en Vercel puedes dejar Build Command e Install Command vacíos.

## 5. Cómo actualizar la app de ahora en adelante

1. GitHub → **Add file → Upload files**
2. Arrastra los archivos modificados (por ejemplo `app.js`, `mejoras.js`)
3. Commit a `main`
4. Vercel despliega solo en ~40 segundos

> Si el teléfono no ve el cambio: cerrar y abrir la app dos veces
> (el Service Worker pide confirmar con el aviso "Actualizar").

## 6. Archivos que quedaron públicos (importante)

Al publicar la raíz del repositorio, estos archivos también quedaron accesibles:

`/server.js`, `/seedProducts.js`, `/excelExporter.js`, `/firebase.json`, `/LEEME.md`

**No contienen contraseñas ni claves** (se revisó línea por línea) y además el
repositorio de GitHub ya es público. No es una fuga de datos. Pero si prefieres
que no se vean, bórralos del repo: no los necesita la app.

Además `/public/...` y `/dist/...` quedaron duplicados por el build viejo.
Al borrar `package.json` esos duplicados desaparecen solos.

## 7. Sobre el error `/api/state` (404)

La app intenta hablar con el servidor Express (`server.js`) para sincronizar entre
dispositivos. **Vercel solo sirve archivos estáticos**, así que esa llamada da 404.

Es inofensivo: la app cae a `localStorage` y sigue funcionando perfecto (así se
verificó: 172 productos, contadores reales).

**Para compartir datos entre varios teléfonos usa Firebase**, que ya está integrado
en la pestaña Ajustes. Esa sí funciona en Vercel porque es un servicio externo.

## 8. Protección de despliegues

Las URLs tipo `inventario-cafe-<hash>-cafe-1556.vercel.app` devuelven **302**
("Protected by Vercel Authentication") porque el proyecto tiene SSO activado.
Eso es normal: usa siempre el alias de producción
**https://inventario-cafe-wine.vercel.app**
