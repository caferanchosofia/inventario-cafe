# Limpiar el repositorio de GitHub — paso a paso

> ⚠️ **Esto es OPCIONAL.** Ya verifiqué que el sitio en producción funciona
> correctamente aunque no hagas nada: https://inventario-cafe-wine.vercel.app
>
> Hacerlo te sirve para que **las próximas actualizaciones sean automáticas y sin
> sorpresas**: cada vez que subas un archivo, se publica solo.

**Tiempo:** ~3 minutos · **Riesgo:** bajo (todo se puede deshacer)

---

## 1. Abre el repositorio

En el teléfono o computadora, entra a:

```
https://github.com/caferanchosofia/inventario-cafe
```

---

## 2. Borra `package.json`

Es **el más importante**. Es el que dispara `npm run build` y hace que Vercel se
salte archivos.

1. Toca el archivo **`package.json`**
2. Arriba a la derecha hay un ícono de **basurero (🗑️)** — toca ahí
   *(si no lo ves, toca el ícono de lápiz ✏️ y luego "Delete file")*
3. Abajo de todo: botón verde **"Commit changes"**
4. Vuelve a confirmar con **"Commit changes"**

---

## 3. Repite lo mismo con estos 3 archivos

| Archivo | Qué hace |
|---|---|
| `build-sw.js` | ya no se usa, y su lista incompleta causaba el problema |
| `vite.config.mjs` | hace que Vercel crea que es un proyecto Vite |
| `_headers` | formato de Netlify; Vercel lo ignora y se publica sin sentido |

Mismo procedimiento: abrir el archivo → 🗑️ → "Commit changes".

---

## 4. (Opcional) Borra el código de servidor que quedó visible

Estos archivos **no tienen contraseñas ni claves** (los revisé uno por uno) y tu
repo ya era público, así que no es una fuga. Pero si prefieres que no se sirvan
desde la web:

```
server.js
seedProducts.js
excelExporter.js
firebase.json
```

> 💡 **Ojo:** si algún día quieres volver a correr la app en tu computadora con el
> servidor Express, necesitas `server.js`. Guárdalos en tu computadora antes de
> borrarlos del repo.

---

## 5. Espera el despliegue automático

Al hacer cada commit, Vercel despliega solo. Ve a:

```
https://vercel.com/cafe-1556/inventario-cafe
```

Y espera a que el último deploy diga **"Ready"** (≈40 segundos).

---

## 6. Verifica que todo siga bien

Abre en el teléfono: **https://inventario-cafe-wine.vercel.app**

Debe verse igual que ahora: botón **"✦ Mejoras"** abajo, y el inventario con sus
172 productos.

| Debe verse | |
|---|---|
| Botón `✦ Mejoras` abajo a la izquierda | ✅ |
| El inventario carga con tus productos | ✅ |
| Las 7 pestañas abren (Cierre, Costos, Compras, Mermas, Análisis, Respaldo, Ajustes) | ✅ |

Si algo se ve mal, **no entres en pánico**: en Vercel puedes volver a la versión
anterior en un clic.

---

## 7. Cómo volver atrás si algo falla

1. Ve a **https://vercel.com/cafe-1556/inventario-cafe/deployments**
2. Busca el deploy que decía **"Ready"** antes del cambio
3. Toca los **tres puntos (⋯)** a la derecha
4. Elige **"Promote to Production"** (o **"Rollback"**)
5. Confirma

En ~10 segundos vuelves exactamente a como estaba.

---

## 8. Después de limpiar: cómo actualizar la app

Ya sin `package.json`, es directo:

1. GitHub → **Add file** → **Upload files**
2. Arrastra los archivos modificados (ej. `app.js`, `mejoras.js`)
3. **Commit changes**
4. Vercel depliega solo en ~40 segundos

**Nada de ajustes raros, nada de builds.** Lo que subes es lo que se publica.

> 📱 Si el teléfono no ve el cambio, cierra y abre la app **dos veces**.
> La segunda vez te aparece el aviso **"Actualizar"** — tócalo.

---

## Resumen en una línea

Borrar **`package.json`** es lo único que realmente importa.
Los otros tres son higiene. El resto es opcional.
