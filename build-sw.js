const fs = require('fs');
for (const dir of ['public', 'dist']) {
  fs.mkdirSync(dir, { recursive: true });
  for (const f of [
    'index.html',
    'app.js',
    'app.css',
    'sw.js',
    'manifest.webmanifest',
    'apple-touch-icon.png',
    'icon-192.png',
    'icon-512.png',
    '_headers'
  ]) {
    if (fs.existsSync(f)) {
      fs.copyFileSync(f, `${dir}/${f}`);
    }
  }
}
console.log('Inventario Cafe en Tiempo Real compilado exitosamente.');
