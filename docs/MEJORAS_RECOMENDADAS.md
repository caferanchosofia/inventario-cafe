# Recomendaciones para mejorar Inventario Café — Rancho Sofía

> Basado en revisión del código (v2.4.1): app React empaquetada (1.98 MB / ~560 KB gzip), 172 productos en 6 categorías, sincronización opcional con Firebase Realtime Database y PWA con service worker.

---

## Lo que ya está bien (no tocar)

- **El flujo de captura es rápido**: Conteo Rápido, autoguardado, "copiar anterior a vacíos", columnas por día.
- **Cálculo automático de ventas**: inicial + entradas − final, con traspaso de final → inicial del día siguiente. Es el corazón de la app y está bien resuelto.
- **Multi-dispositivo real**: sala en vivo, presencia ("En Vivo"), actividad en tiempo real, QR/link para empleados.
- **PWA instalable y offline**, Excel de exportación/importación y respaldo JSON.
- **172 productos y categorías ya cargados** con mínimos por categoría.

---

## P0 — Seguridad y continuidad (hacer primero)

### 1. El PIN de administrador no protege nada hoy
En el código: si **no hay PIN configurado**, cualquiera entra a Modo Admin con un clic (`!s || C===s`). Además:
- El PIN viaja y se guarda **en texto plano** dentro del estado sincronizado y del respaldo JSON.
- El "link de admin" (`?role=admin`) entra directo sin PIN.
- La URL de Firebase da **escritura total** a quien la tenga.

**Qué hacer:**
- Forzar PIN de 4–6 dígitos en la primera configuración y guardarlo **hasheado** (SHA-256 + salt), nunca en claro.
- Que el link de admin pida el PIN igual.
- Reglas de Firebase: que solo escritores autenticados puedan modificar; lectura por sala.
- Botón para **revocar el link de empleados** (rotar código de sala).

*Impacto: alto · Esfuerzo: medio*

### 2. Riesgo de "app vieja" en los teléfonos
El service worker sirve `app.js` desde caché. Si subes archivos nuevos a GitHub **sin recompilar `sw.js`**, los teléfonos siguen con la versión anterior indefinidamente (pantallas que "no se actualizan").

**Qué hacer:**
- Aviso dentro de la app: "Hay una versión nueva → Actualizar" que llame `skipWaiting` y recargue.
- Automatizar el cambio de versión del cache en el build (ya existe `build-sw.js`; conviene que corra siempre antes de publicar).

*Impacto: alto · Esfuerzo: bajo*

### 3. Pérdida de datos si se borra el navegador
Todo vive en `localStorage` + Firebase **opcional**. Si nadie configura la nube y se limpia Safari, se pierde el historial.

**Qué hacer:**
- Recordatorio automático de respaldo (ej. "Última copia hace 7 días → descargar respaldo").
- Respaldo automático a la nube al cerrar el día.
- Que la app arranque en modo "solo lectura" si detecta datos corruptos, en vez de mostrar la hoja vacía.

*Impacto: alto · Esfuerzo: bajo/medio*

---

## P1 — Operación real del café (lo que más valor da al negocio)

### 4. Merma con motivo (1 toque)
Hoy la merma es solo una cantidad. El inventario de Cocina ya tiene "motivo de merma" — en el Café falta.

**Sugerencia:** al registrar merma, elegir motivo: *Derrame · Vencido · Producto dañado · Error de preparación · Robo/Faltante · Otro*. Al cerrar la semana: "$ de merma por motivo" → permite corregir la causa real (el vencido se ataca distinto que el derrame).

### 5. Costo por producto (L) y valor del inventario
La app cuenta unidades pero no **dinero**. Agregar `costoUnitario` por producto (editable individual o por Excel masivo) da:
- Valor del inventario en tiempo real (lo que hay en bodega/barra).
- Costo de la merma en Lempiras, no solo unidades.
- Costo de la venta calculada y **margen estimado** si además guardas precio de venta.

*Es la mejora con mayor retorno para un negocio de café.*

### 6. Proveedor por producto + pedidos por WhatsApp por proveedor
Así como en Cocina: cada producto ligado a un proveedor; el botón de compras genera un mensaje **agrupado por proveedor** (agua, café, lácteos, desechables…) listo para enviar por WhatsApp. Ahorra el paso manual de armar pedidos.

### 7. Cierre del día con resumen ejecutivo
Botón "Cierre Día" que genere el resumen de WhatsApp:
```
☕ CIERRE CAFÉ — lun 7 dic
Contados: 143/172
Ventas del día: L 4,320 (312 uds)
Merma: L 180 (6 registros)
Alertas: 2 agotados · 10 bajos
Pedido sugerido: L 3,150
```
(En Cocina ya existe este botón; en Café no.)

### 8. Notificaciones que de verdad avisen
El `sw.js` ya tiene el manejador de **clic** en notificaciones, pero la app **nunca las dispara** (no hay `showNotification` ni `requestPermission`). Opciones:
- **Local**: al detectar stock bajo o tarea pendiente de conteo, mostrar notificación a la hora configurada (funciona sin servidor).
- **Push real** (cuando haya varios usuarios): requiere backend/FCM; dejar para fase posterior.

### 9. Conteo a ciegas (opcional, anti-errores)
Modo donde el empleado **no ve** la cantidad esperada ni la inicial del día anterior; solo captura lo que ve en el estante. Reduce "copiar el número de ayer" y mejora la exactitud de la venta calculada.

### 10. Escaneo de código de barras
Para productos de bodega (botes, bolsas, cajas) el conteo por escaneo es más rápido y menos propenso a error. Se puede ligar `código → producto` desde el administrador. *Esfuerzo medio/alto; priorizar solo si hay mucho volumen de bodega.*

---

## P2 — Rendimiento y calidad

### 11. El bundle pesa 1.98 MB (560 KB gzip)
Incluye Firebase completo, motor MQTT y generador de Excel en un solo archivo. En un teléfono con datos lentos, la primera carga tarda.
- Separar Excel y sincronización con `import()` dinámico (solo cuando se usan).
- Precargar el logo como icono pequeño; usar `icon-192` en el header (no el PNG grande).
- Objetivo razonable: < 250 KB gzip en la carga inicial.

### 12. Íconos de app demasiado pesados
`icon-512.png` pesa 234 KB y `icon-3.png` 277 KB (PNG con mucho detalle). Convertir a PNG optimizado o WebP reduce a ~1/4. No cambia la experiencia, pero acelera la instalación.

### 13. Detalles de uso en teléfono
- Áreas táctiles mínimas de 44 px en los botones de la fila superior (Excel, calendario, QR están algo juntos).
- En pantallas de 390 px el menú superior se corta ("Alertas y C…"): el tab de Alertas queda parcialmente fuera. Ajustar a scroll horizontal con indicador, o mover a menú inferior.
- `maximum-scale=1.0, user-scalable=no` bloquea el zoom (mal para personas mayores y accesibilidad). Considerar permitir zoom.

### 14. Accesibilidad y errores
- Etiquetas `aria-label` en botones de solo icono.
- Manejo de errores visible: hoy si falla la sincronización solo queda un estado gris; mostrar "Sin conexión — guardando localmente" clara y persistente.

---

## P3 — Producto (ideas para después)

| Idea | Valor |
|---|---|
| **Gráfica de consumo** por producto/semana (los 10 más movidos) | Detecta productos que se agotan antes del pedido |
| **Proyección de compras** basada en promedio de ventas de las últimas 4 semanas | Pedidos más exactos, menos capital inmovilizado |
| **Historial por rango de fechas** (hoy es por semana) | Comparar meses, detectar tendencias |
| **Exportar PDF de cierre semanal** para entregar a administración | Ya está en Cocina; fácil de portar |
| **Multi-sucursal** (Café + Kiosco + Barra móvil) bajo una misma cuenta | Si Rancho Sofía crece |
| **Precio de venta por producto** y margen estimado | Saber qué producto deja más |

---

## Plan sugerido en 3 fases

### Fase 1 — Blindar (1–2 semanas)
1. PIN obligatorio, hasheado, sin texto plano (P0-1) 
2. Respaldos automáticos y aviso de versión nueva (P0-2, P0-3)
3. Cierre del día con resumen por WhatsApp (P1-7)

### Fase 2 — Dinero y mermas (2–3 semanas)
4. Costo unitario en L + valor de inventario (P1-5)
5. Merma con motivo y costo de merma (P1-4)
6. Proveedor por producto + pedidos agrupados (P1-6)

### Fase 3 — Pulido (1–2 semanas)
7. Notificaciones locales de stock bajo (P1-8)
8. Optimización de carga y arreglos de pantalla pequeña (P2)
9. Conteo a ciegas y escaneo, si se justifican (P1-9, P1-10)

---

## Siguiente paso recomendado

Empezar por **Fase 1** porque son cambios acotados y de alto impacto: protegen la información (PIN, respaldos) y dan el reporte de cierre que más usa el dueño. La Fase 2 (costos en Lempiras) es la que más cambia el valor de la app para el negocio.

¿Con cuál arrancamos? Puedo implementarla directamente sobre esta versión y dejarla probada en la vista previa.
