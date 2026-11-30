const express = require('express');
const fs = require('fs');
const path = require('path');
const { CATEGORIES, buildInitialProducts } = require('./seedProducts');
const { buildWeekExcelBuffer } = require('./excelExporter');

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_DIR = path.join(__dirname, 'data');
const DB_PATH = path.join(DATA_DIR, 'db.json');

app.use(express.json({ limit: '10mb' }));

// Ensure iframe embedding & preview compatibility
app.use((req, res, next) => {
  res.removeHeader('X-Frame-Options');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

const MONTHS_ES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];
const WEEKDAYS_ES = [
  'Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado',
];

function formatDateLabel(isoDate) {
  const [y, m, d] = String(isoDate).split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  const dt = new Date(y, m - 1, d);
  return `${WEEKDAYS_ES[dt.getDay()]} ${d} ${MONTHS_ES[m - 1]} del ${y}`;
}

function isNum(val) {
  return val !== null && val !== undefined && val !== '' && !Number.isNaN(Number(val));
}

function round2(num) {
  return Math.round((Number(num) + Number.EPSILON) * 100) / 100;
}

function computeFinalForCarryover(rec = {}) {
  if (isNum(rec.finalManual)) return round2(rec.finalManual);
  const days = ['dom', 'sab', 'vie', 'jue', 'mie', 'mar', 'lun'];
  for (const d of days) {
    if (isNum(rec[d])) return round2(rec[d]);
  }
  if (isNum(rec.inicial)) return round2(rec.inicial);
  return null;
}

function createDefaultDB() {
  const initialWeekId = 'week-2026-11-30';
  return {
    categories: CATEGORIES,
    products: buildInitialProducts(),
    activeWeekId: initialWeekId,
    weeks: [
      {
        id: initialWeekId,
        startDate: '2026-11-30',
        dateLabel: 'Lunes 30 Noviembre del 2026',
        status: 'open', // 'open' | 'closed'
        notes: '',
        createdAt: new Date().toISOString(),
        records: {},
      },
    ],
    updatedAt: new Date().toISOString(),
  };
}

let dbCache = null;

function loadDB() {
  if (dbCache) return dbCache;
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_PATH)) {
    dbCache = createDefaultDB();
    saveDB(dbCache);
    return dbCache;
  }
  try {
    const raw = fs.readFileSync(DB_PATH, 'utf8');
    dbCache = JSON.parse(raw);
    if (!dbCache.categories) dbCache.categories = CATEGORIES;
    return dbCache;
  } catch (err) {
    console.error('Error loading DB, recreating:', err);
    dbCache = createDefaultDB();
    saveDB(dbCache);
    return dbCache;
  }
}

function saveDB(data) {
  data.updatedAt = new Date().toISOString();
  dbCache = data;
  const tmpPath = `${DB_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, DB_PATH);
}

function sanitizeNumberField(val) {
  if (val === null || val === undefined || val === '') return null;
  const parsed = Number(String(val).replace(',', '.'));
  if (Number.isNaN(parsed)) return null;
  return round2(parsed);
}

// === API ROUTES ===

app.get('/api/state', (req, res) => {
  const db = loadDB();
  res.json(db);
});

app.post('/api/active-week', (req, res) => {
  const db = loadDB();
  const { weekId } = req.body || {};
  const found = db.weeks.find((w) => w.id === weekId);
  if (!found) return res.status(404).json({ error: 'Semana no encontrada' });
  db.activeWeekId = weekId;
  saveDB(db);
  res.json({ activeWeekId: db.activeWeekId, updatedAt: db.updatedAt });
});

// Update single product record in a week
app.patch('/api/weeks/:weekId/record/:productId', (req, res) => {
  const db = loadDB();
  const week = db.weeks.find((w) => w.id === req.params.weekId);
  if (!week) return res.status(404).json({ error: 'Semana no encontrada' });
  if (week.status === 'closed' && !req.body.force) {
    return res.status(400).json({ error: 'La semana está cerrada. Reábrela para editar.' });
  }

  const productId = req.params.productId;
  if (!week.records) week.records = {};
  const current = week.records[productId] || {};

  const numericKeys = [
    'inicial', 'lun', 'mar', 'mie', 'jue', 'vie', 'sab', 'dom',
    'entradas', 'perdida', 'ventaManual', 'finalManual',
  ];

  for (const key of numericKeys) {
    if (Object.prototype.hasOwnProperty.call(req.body, key)) {
      current[key] = sanitizeNumberField(req.body[key]);
    }
  }
  if (Object.prototype.hasOwnProperty.call(req.body, 'notas')) {
    current.notas = String(req.body.notas || '');
  }

  week.records[productId] = current;
  saveDB(db);
  res.json({ record: current, updatedAt: db.updatedAt });
});

// Bulk update records in a week
app.post('/api/weeks/:weekId/bulk-records', (req, res) => {
  const db = loadDB();
  const week = db.weeks.find((w) => w.id === req.params.weekId);
  if (!week) return res.status(404).json({ error: 'Semana no encontrada' });
  if (week.status === 'closed') {
    return res.status(400).json({ error: 'La semana está cerrada. Reábrela para editar.' });
  }

  const { updates, replaceAll } = req.body || {};
  if (replaceAll && updates && typeof updates === 'object') {
    week.records = updates;
  } else if (updates && typeof updates === 'object') {
    if (!week.records) week.records = {};
    const numericKeys = [
      'inicial', 'lun', 'mar', 'mie', 'jue', 'vie', 'sab', 'dom',
      'entradas', 'perdida', 'ventaManual', 'finalManual',
    ];
    for (const [prodId, patch] of Object.entries(updates)) {
      const cur = week.records[prodId] || {};
      for (const k of numericKeys) {
        if (Object.prototype.hasOwnProperty.call(patch, k)) {
          cur[k] = sanitizeNumberField(patch[k]);
        }
      }
      if (Object.prototype.hasOwnProperty.call(patch, 'notas')) {
        cur.notas = String(patch.notas || '');
      }
      week.records[prodId] = cur;
    }
  }

  saveDB(db);
  res.json({ week, updatedAt: db.updatedAt });
});

// Update week metadata / status (reopen, lock, edit dateLabel)
app.patch('/api/weeks/:weekId', (req, res) => {
  const db = loadDB();
  const week = db.weeks.find((w) => w.id === req.params.weekId);
  if (!week) return res.status(404).json({ error: 'Semana no encontrada' });

  const { startDate, dateLabel, status, notes } = req.body || {};
  if (startDate) {
    week.startDate = startDate;
    week.dateLabel = dateLabel || formatDateLabel(startDate);
  } else if (dateLabel) {
    week.dateLabel = dateLabel;
  }
  if (status === 'open' || status === 'closed') {
    week.status = status;
  }
  if (notes !== undefined) {
    week.notes = String(notes);
  }

  saveDB(db);
  res.json({ week, updatedAt: db.updatedAt });
});

// Close current week & create next week carrying over Inventario Final -> Inventario Inicial
app.post('/api/weeks/close-and-next', (req, res) => {
  const db = loadDB();
  const { sourceWeekId, nextStartDate, nextDateLabel, closeSource = true, carryOver = true } = req.body || {};

  const sourceWeek = db.weeks.find((w) => w.id === (sourceWeekId || db.activeWeekId));
  if (!sourceWeek) return res.status(404).json({ error: 'Semana origen no encontrada' });

  if (closeSource) {
    sourceWeek.status = 'closed';
    sourceWeek.closedAt = new Date().toISOString();
  }

  const startDate = nextStartDate || '2026-12-07';
  const newId = `week-${startDate}-${Date.now().toString(36).slice(-4)}`;
  const newRecords = {};

  if (carryOver && sourceWeek.records) {
    for (const prod of db.products) {
      if (prod.active === false) continue;
      const prevRec = sourceWeek.records[prod.id];
      if (!prevRec) continue;
      const finalVal = computeFinalForCarryover(prevRec);
      if (finalVal !== null) {
        newRecords[prod.id] = { inicial: finalVal };
      }
    }
  }

  const newWeek = {
    id: newId,
    startDate,
    dateLabel: nextDateLabel || formatDateLabel(startDate),
    status: 'open',
    notes: '',
    createdAt: new Date().toISOString(),
    carriedFromWeekId: sourceWeek.id,
    records: newRecords,
  };

  db.weeks.unshift(newWeek);
  db.activeWeekId = newWeek.id;
  saveDB(db);

  res.json({
    newWeek,
    sourceWeek,
    weeks: db.weeks,
    activeWeekId: db.activeWeekId,
    updatedAt: db.updatedAt,
  });
});

// Create blank week
app.post('/api/weeks', (req, res) => {
  const db = loadDB();
  const { startDate = '2026-11-30', dateLabel } = req.body || {};
  const newId = `week-${startDate}-${Date.now().toString(36).slice(-4)}`;
  const newWeek = {
    id: newId,
    startDate,
    dateLabel: dateLabel || formatDateLabel(startDate),
    status: 'open',
    notes: '',
    createdAt: new Date().toISOString(),
    records: {},
  };
  db.weeks.unshift(newWeek);
  db.activeWeekId = newWeek.id;
  saveDB(db);
  res.json({ newWeek, weeks: db.weeks, activeWeekId: db.activeWeekId });
});

// Delete a week
app.delete('/api/weeks/:weekId', (req, res) => {
  const db = loadDB();
  if (db.weeks.length <= 1) {
    return res.status(400).json({ error: 'Debe existir al menos una semana registrada.' });
  }
  const idx = db.weeks.findIndex((w) => w.id === req.params.weekId);
  if (idx === -1) return res.status(404).json({ error: 'Semana no encontrada' });
  db.weeks.splice(idx, 1);
  if (!db.weeks.some((w) => w.id === db.activeWeekId)) {
    db.activeWeekId = db.weeks[0].id;
  }
  saveDB(db);
  res.json({ weeks: db.weeks, activeWeekId: db.activeWeekId });
});

// Product management
app.post('/api/products', (req, res) => {
  const db = loadDB();
  const { name, unit = 'Unidad', category = 'Productos secos', highlight = null, minStock = 3 } = req.body || {};
  if (!name || !String(name).trim()) {
    return res.status(400).json({ error: 'El nombre del producto es obligatorio.' });
  }

  const maxOrder = db.products.reduce((m, p) => Math.max(m, p.order || 0), 0);
  const newProd = {
    id: `prod-${Date.now().toString(36)}`,
    order: maxOrder + 1,
    name: String(name).trim(),
    unit: String(unit || 'Unidad').trim(),
    category,
    highlight: highlight || null,
    minStock: sanitizeNumberField(minStock) ?? 2,
    active: true,
  };

  db.products.push(newProd);
  saveDB(db);
  res.json({ product: newProd, products: db.products });
});

app.patch('/api/products/:productId', (req, res) => {
  const db = loadDB();
  const prod = db.products.find((p) => p.id === req.params.productId);
  if (!prod) return res.status(404).json({ error: 'Producto no encontrado' });

  const { name, unit, category, highlight, minStock, active } = req.body || {};
  if (name !== undefined && String(name).trim()) prod.name = String(name).trim();
  if (unit !== undefined && String(unit).trim()) prod.unit = String(unit).trim();
  if (category !== undefined) prod.category = category;
  if (highlight !== undefined) prod.highlight = highlight || null;
  if (minStock !== undefined) prod.minStock = sanitizeNumberField(minStock) ?? 0;
  if (active !== undefined) prod.active = Boolean(active);

  saveDB(db);
  res.json({ product: prod, products: db.products });
});

app.delete('/api/products/:productId', (req, res) => {
  const db = loadDB();
  const prod = db.products.find((p) => p.id === req.params.productId);
  if (!prod) return res.status(404).json({ error: 'Producto no encontrado' });
  prod.active = false;
  saveDB(db);
  res.json({ products: db.products });
});

// Excel export
app.get('/api/weeks/:weekId/export.xlsx', async (req, res) => {
  try {
    const db = loadDB();
    const week = db.weeks.find((w) => w.id === req.params.weekId) || db.weeks[0];
    if (!week) return res.status(404).send('Semana no encontrada');

    const buffer = await buildWeekExcelBuffer({ week, products: db.products });
    const safeDate = (week.startDate || 'semana').replace(/[^a-zA-Z0-9_-]/g, '_');
    const filename = `Inventario_Cafe_${safeDate}.xlsx`;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(Buffer.from(buffer));
  } catch (err) {
    console.error('Excel export error:', err);
    res.status(500).json({ error: 'Error al generar el archivo Excel' });
  }
});

// Backup / Restore JSON
app.get('/api/backup.json', (req, res) => {
  const db = loadDB();
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', 'attachment; filename="respaldo_inventario_cafe.json"');
  res.send(JSON.stringify(db, null, 2));
});

app.post('/api/restore', (req, res) => {
  const payload = req.body;
  if (!payload || !Array.isArray(payload.products) || !Array.isArray(payload.weeks)) {
    return res.status(400).json({ error: 'Archivo de respaldo inválido' });
  }
  if (!payload.categories) payload.categories = CATEGORIES;
  saveDB(payload);
  res.json({ state: payload });
});

// Static frontend & PWA assets
const PUBLIC_DIR = path.join(__dirname, 'public');
app.get('/sw.js', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.setHeader('Service-Worker-Allowed', '/');
  next();
});
app.get('/manifest.webmanifest', (req, res, next) => {
  res.setHeader('Content-Type', 'application/manifest+json');
  next();
});
app.use(express.static(PUBLIC_DIR));

app.use((req, res) => {
  const indexFile = path.join(PUBLIC_DIR, 'index.html');
  if (fs.existsSync(indexFile)) {
    res.sendFile(indexFile);
  } else {
    res.status(200).send('Compilando interfaz de Inventario Café...');
  }
});

app.listen(PORT, '0.0.0.0', () => {
  loadDB();
  console.log(`Inventario Café corriendo en http://0.0.0.0:${PORT}`);
});
