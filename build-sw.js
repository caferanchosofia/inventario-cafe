/**
 * build-sw.js — Inventario Café Rancho Sofía v3.0
 *
 * IMPORTANTE: esta app es 100% estática. NO necesita compilación.
 * Este script existe solo por compatibilidad con `npm run build`.
 *
 * Copia TODOS los archivos de la app a `public/` y `dist/` para que el sitio
 * funcione sin importar si Vercel sirve la raíz, `public/` o `dist/`.
 * Antes copiaba una lista fija de 10 archivos y se le olvidaban mejoras.js y
 * mejoras.css, por eso el sitio salía sin el botón "✦ Mejoras".
 */

const fs = require('fs');
const path = require('path');

const OUT_DIRS = ['public', 'dist'];

// Extensiones que forman parte de la app publicada
const EXT_OK = new Set([
  '.html', '.js', '.css', '.webmanifest', '.json', '.png', '.svg', '.ico',
  '.woff', '.woff2', '.ttf', '.txt', '.md'
]);

// Archivos que NUNCA deben publicarse (código de servidor, config de despliegue)
const NEVER = new Set([
  'build-sw.js', 'package.json', 'package-lock.json', 'vercel.json',
  'firebase.json', 'vite.config.mjs', '_headers', 'server.js',
  'seedProducts.js', 'excelExporter.js'
]);

function shouldCopy(name) {
  if (NEVER.has(name)) return false;
  if (name.startsWith('.')) return false;
  if (!EXT_OK.has(path.extname(name).toLowerCase())) return false;
  return true;
}

const files = fs.readdirSync('.', { withFileTypes: true })
  .filter(d => d.isFile() && shouldCopy(d.name))
  .map(d => d.name);

if (files.length === 0) {
  console.error('ERROR: no se encontró ningún archivo para publicar.');
  process.exit(1);
}

for (const dir of OUT_DIRS) {
  fs.mkdirSync(dir, { recursive: true });
  for (const f of files) {
    fs.copyFileSync(f, path.join(dir, f));
  }
}

// Verificación explícita: si falta la capa de mejoras, fallar fuerte.
const requeridos = ['index.html', 'app.js', 'app.css', 'mejoras.js', 'mejoras.css', 'sw.js', 'manifest.webmanifest'];
const faltantes = requeridos.filter(f => !fs.existsSync(f));
if (faltantes.length) {
  console.error('ERROR CRÍTICO: faltan archivos de la app: ' + faltantes.join(', '));
  process.exit(1);
}

console.log(`Inventario Café v3.0 — ${files.length} archivos publicados en ${OUT_DIRS.join(' y ')}`);
console.log('Incluye mejoras.js y mejoras.css ✓');
console.log(files.sort().join('  '));
