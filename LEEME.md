# ☕ Inventario Café — Rancho Sofía (v2.5 · con mejoras)

App de inventario de la cafetería: conteo diario, ventas calculadas, mermas con motivo, alertas de stock, lista de compras, Excel, PDF y sincronización en vivo entre varios teléfonos.

> Este proyecto es **solo del Café**. El inventario de Cocina (El Torazo) va aparte.

---

## 🆕 Qué se agregó en esta versión (capa de mejoras v1.0)

Todo se integra **sin modificar el código compilado de la app**. El botón flotante **“✦ Mejoras”** (abajo a la izquierda) abre el panel nuevo.

### 1. 🔐 PIN de administrador que sí protege
- Pantalla de bloqueo al abrir la app en modo admin.
- PIN de 4–8 dígitos guardado **cifrado (SHA-256 + salt)** en este teléfono; **no se sincroniza ni viaja en texto plano**.
- Bloqueo automático de 30 s tras 5 intentos fallidos.
- Botón “Entrar como empleado (solo captura)” para el personal.
- “Bloquear ahora” para cerrar la sesión de admin manualmente.
- Se elimina automáticamente el PIN en texto plano que guardaba la app anterior.

### 2. 📄 Cierre del día
- Resumen ejecutivo listo para **WhatsApp**, **copiar**, **PDF** o **Excel (CSV)**.
- Incluye: conteo del día, venta calculada (uds y L), merma (uds y L), alertas, valor del inventario, mermas por motivo y pedido sugerido agrupado.
- El PDF se abre en una pestaña limpia y respeta “Guardar como PDF” del teléfono.

### 3. 💰 Costos en Lempiras
- Costo unitario y precio de venta por producto; proveedor por producto.
- Calcula **valor del inventario**, **costo de la merma** y **costo de la venta**.
- Llenado rápido: plantilla CSV → importar; o aplicar costo por categoría de una vez.

### 4. 🛒 Compras por proveedor
- Pedido sugerido automático (cantidad = mínimo − existencia).
- Agrupado por proveedor, con costo estimado por grupo y total.
- Enviar por WhatsApp, copiar o exportar CSV.

### 5. 🔥 Mermas con motivo
- Motivo por merma y por día: Derrame · Vencido · Producto dañado · Error de preparación · Faltante/Robo · Muestra o regalo · Otro.
- Conteo por motivo para atacar la causa real.

### 6. 🗂️ Respaldos y restauración
- Respaldo **completo .json** (productos, semanas, costos, mermas, PIN cifrado).
- Exportar **todo a Excel (CSV)**.
- Restaurar un respaldo en un teléfono nuevo.
- Recordatorio automático si pasan 7 días sin respaldar.

### 7. 🕶️ Conteo a ciegas (opcional)
Oculta la referencia “Ant: N” y el botón “Copiar anterior a vacíos” para que el empleado cuente lo que ve en el estante.

### 8. 🔔 Notificaciones locales
- Recordatorio diario a la hora elegida si quedan productos sin contar o hay alertas.
- Probar aviso desde Ajustes.
- (En iPhone: requiere iOS 16.4+ e instalar la app en pantalla de inicio.)

### 9. ⚙️ Aviso de versión nueva
Si se publica una actualización, aparece “Se instaló una versión nueva — Actualizar ya” y el service worker limpia cachés viejas. Los teléfonos **ya no se quedan con versiones viejas**.

### 10. 📱 Detalles de uso
- Barra de pestañas con indicador deslizable (ya no se corta “Alertas y C…”).
- Botones del encabezado con área táctil más cómoda.
- ZIP listo para GitHub y service worker con versión nueva.

---

## 🚀 Subir a GitHub Pages

1. Sube **todos** los archivos de esta carpeta a la raíz del repositorio (rama `main`):
   - `index.html`, `app.js`, `app.css`
   - `mejoras.js`, `mejoras.css`  ← **nuevos**
   - `sw.js` (v2.5), `manifest.webmanifest`
   - `logo-round.png`, `icon-192.png`, `icon-512.png`, `apple-touch-icon.png`
   - `firebase.json` (opcional, solo con Firebase Hosting)
2. Settings → Pages → Branch: `main` / `/(root)` → **Save**.
3. Abre la URL. En iPhone: Compartir → **Agregar a pantalla de inicio**.

También puedes subir el ZIP ya armado: **`Inventario_Cafe_Rancho_Sofia.zip`**.

> Si ya tenías la app instalada en un teléfono: al abrir la nueva versión aparecerá el aviso de actualización; toca **“Actualizar ya”** una vez.

---

---

## ▲ Desplegar con GitHub → Vercel (tu flujo actual)

La carpeta ya incluye **`vercel.json`** con lo necesario para que la PWA funcione en Vercel:

- **Sin build**: Vercel publica la carpeta tal cual (`outputDirectory: "."`, `buildCommand: null`).
- **`sw.js` sin caché**: header `Cache-Control: no-cache` + `Service-Worker-Allowed: /` → las actualizaciones de la app llegan siempre.
- **`manifest.webmanifest`**: servido como `application/manifest+json`.
- **`index.html`, `app.js`, `app.css`, `mejoras.js/css`**: `must-revalidate` → nunca te quedas con versiones viejas.
- **Íconos/logos**: caché larga (7 días, immutable) → cargan rápido y no se re-descargan.
- **Rutas**: cualquier ruta interna cae en `index.html` (necesario para los links `?role=admin` y `?room=...`).

### Pasos
1. Sube el contenido de esta carpeta a la **raíz** de tu repositorio de GitHub (rama `main`).
2. En Vercel, el proyecto conectado a ese repo despliega solo al hacer push.
3. Si Vercel pregunta por el framework: elige **“Other”** y deja *Build Command* vacío, *Output Directory* en `.` (o simplemente deja que lea `vercel.json`).
4. Abre la URL de Vercel en el teléfono → Compartir → **Agregar a pantalla de inicio**.

> En Vercel la app queda en la raíz del dominio (no en subcarpeta), y todas las rutas del proyecto son **relativas**, así que funciona igual si luego la mueves a GitHub Pages o Firebase Hosting.

---

## 👥 Permisos por rol (admin / empleado)

El **administrador ve todo**. Para el **empleado** puedes elegir qué ve, desde **Mejoras → Ajustes → Permisos del empleado**:

| Función | Admin | Empleado (por defecto) |
|---|---|---|
| Contar productos (pantalla principal) | ✔ | ✔ |
| Compras / pedido sugerido | ✔ | ✔ (sin costos) |
| Mermas con motivo | ✔ | ✔ |
| Cierre del día | ✔ | ✕ |
| Costos en Lempiras | ✔ | ✕ |
| Respaldos | ✔ | ✕ |
| Ajustes (PIN, permisos) | ✔ | ✕ |

**Cómo funciona el cambio de rol:**
- El empleado puede subir a admin **solo con el PIN** (botón “🔐 Admin” en el panel o “Pasar a Admin” arriba).
- Si alguien intenta forzar el rol de admin sin PIN, la app lo revierte automáticamente y pide el PIN.
- “Bloquear ahora” (Ajustes) cierra la sesión de admin y vuelve a modo empleado.
- Si el empleado abre una sección no permitida (incluso forzando la URL o el botón), ve la pantalla “Solo administrador”.

> Los permisos se guardan en cada teléfono (como los costos). Si quieres que se apliquen igual en todos los equipos, hay que moverlos a la sincronización de Firebase (tarea de backend).

---

## 🔒 Aviso de seguridad importante (leer)

La sala de sincronización de la app usa **brokers MQTT públicos** (`broker.emqx.io`, `broker.hivemq.com`) sin autenticación.
Comprobado: **cualquier persona con el enlace puede leer y escribir el inventario** de la sala `rancho-sofia-cafe-inv`.

**Qué hacer (recomendado):**
1. Usar **Firebase** (botón **En Vivo** → pegar la URL de tu Realtime Database).
2. En Firebase, pon reglas de escritura autenticada y desactiva lectura pública.
3. Cambia el código de sala por uno propio (opción *Cambiar Sala* en En Vivo).

Mientras tanto, las funciones nuevas **no exponen más datos**: la configuración compartida (costos, permisos, motivos) se **cifra con AES-GCM** con el **PIN del equipo** y no viaja en claro.

## ☁️ Configuración compartida cifrada (v2.0)

En **Mejoras → Ajustes → Compartir con el equipo**:
- Define un **PIN del equipo** (4–8 dígitos).
- Al guardar, costos, precios, proveedores, permisos y motivos de merma se suben **cifrados** a Firebase.
- Los demás teléfonos ponen el mismo PIN y reciben la configuración.
- El **PIN de administrador nunca se comparte**; el PIN del equipo solo cifra la copia en la nube.

## 📈 Análisis y proyección

Nueva pestaña **Análisis**:
- Top 10 productos con más salida (promedio semanal y costo).
- Productos que se agotan en menos de 2 días (cobertura = stock ÷ consumo diario).
- **Proyección de compra**: cantidad a comprar por producto para cubrir el promedio semanal.
- Exporta a Excel o copia el pedido.

## 👥 Permisos (actualizado)

| Función | Admin | Empleado |
|---|---|---|
| Conteo en pantalla principal | ✔ | ✔ |
| Compras / pedido | ✔ | ✔ (configurable) |
| Mermas con motivo | ✔ | ✔ (configurable) |
| Cierre del día | ✔ | ✕ (configurable) |
| Costos en Lempiras | ✔ | ✕ |
| Análisis y proyección | ✔ | ✕ (configurable) |
| Respaldos | ✔ | ✕ |
| Ajustes / PIN | ✔ | ✕ |

El empleado solo entra a admin con el **PIN**; si fuerza el rol, la app lo revierte y lo pide.

## ⚠️ Notas importantes

- **Datos y PIN**: el PIN cifrado y los costos/mermas viven en cada teléfono (no en la nube). Al cambiar de teléfono usa **Respaldos → Restaurar**.
- **Sincronización en vivo**: sigue siendo la que ya trae la app (botón **En Vivo** → URL de Firebase). Si no la configuras, la app funciona solo en ese teléfono.
- **Seguridad total**: para que nadie pueda escribir en la nube, cuando configures Firebase pon reglas de escritura autenticada. (Pendiente como tarea de backend.)

## Estructura

```
inventario-cafe/
├── index.html            # arranque + capa de mejoras
├── app.js                # aplicación React (original)
├── app.css               # estilos (original)
├── mejoras.js            # motor de mejoras (nuevo)
├── mejoras.css           # estilos de las mejoras (nuevo)
├── sw.js                 # service worker v2.5 (aviso de actualización)
├── manifest.webmanifest
├── logo-round.png  icon-192.png  icon-512.png  apple-touch-icon.png
├── firebase.json
├── build-zip.sh          # rearma el ZIP para GitHub
├── LEEME.md
└── MEJORAS_RECOMENDADAS.md
```
