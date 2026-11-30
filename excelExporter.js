const ExcelJS = require('exceljs');
const { CATEGORIES } = require('./seedProducts');

const DAYS = ['lun', 'mar', 'mie', 'jue', 'vie', 'sab', 'dom'];

function isNum(val) {
  return val !== null && val !== undefined && val !== '' && !Number.isNaN(Number(val));
}

function round2(num) {
  return Math.round((Number(num) + Number.EPSILON) * 100) / 100;
}

function computeMetricsForExcel(record = {}, product = {}) {
  let lastDayVal = null;
  let firstDayVal = null;
  for (const k of DAYS) {
    if (isNum(record[k])) {
      const v = round2(record[k]);
      if (firstDayVal === null) firstDayVal = v;
      lastDayVal = v;
    }
  }
  const hasInicial = isNum(record.inicial);
  const inicialVal = hasInicial ? round2(record.inicial) : null;
  const baseRefVal = hasInicial ? inicialVal : firstDayVal;

  let inventarioFinal = null;
  if (isNum(record.finalManual)) {
    inventarioFinal = round2(record.finalManual);
  } else if (lastDayVal !== null) {
    inventarioFinal = lastDayVal;
  } else if (hasInicial) {
    inventarioFinal = inicialVal;
  }

  const entradasVal = isNum(record.entradas) ? round2(record.entradas) : 0;
  const perdidaVal = isNum(record.perdida) ? round2(record.perdida) : null;

  let venta = null;
  if (isNum(record.ventaManual)) {
    venta = round2(record.ventaManual);
  } else if (baseRefVal !== null && inventarioFinal !== null) {
    const raw = round2(baseRefVal + entradasVal - inventarioFinal - (perdidaVal || 0));
    venta = raw >= 0 ? raw : 0;
  }

  const minStock = isNum(product.minStock) ? Number(product.minStock) : 2;
  let stockStatus = 'uncounted';
  if (inventarioFinal !== null) {
    if (inventarioFinal <= 0) stockStatus = 'out';
    else if (inventarioFinal <= minStock) stockStatus = 'low';
    else stockStatus = 'ok';
  }

  return {
    inicialVal,
    inventarioFinal,
    perdidaVal,
    entradasVal,
    venta,
    minStock,
    stockStatus,
  };
}

const THIN_BORDER = {
  top: { style: 'thin', color: { argb: 'FF000000' } },
  left: { style: 'thin', color: { argb: 'FF000000' } },
  bottom: { style: 'thin', color: { argb: 'FF000000' } },
  right: { style: 'thin', color: { argb: 'FF000000' } },
};

async function buildWeekExcelBuffer({ week, products }) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Inventario Café App';
  workbook.created = new Date();

  const ws = workbook.addWorksheet('Inventario Café', {
    pageSetup: {
      paperSize: 9, // A4 / Letter friendly
      orientation: 'portrait',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 },
    },
  });

  ws.columns = [
    { key: 'desc', width: 35 },
    { key: 'unit', width: 11 },
    { key: 'inv', width: 12 },
    { key: 'lun', width: 8 },
    { key: 'mar', width: 8 },
    { key: 'mie', width: 8 },
    { key: 'jue', width: 8 },
    { key: 'vie', width: 8 },
    { key: 'sab', width: 8 },
    { key: 'dom', width: 8 },
    { key: 'perdida', width: 10 },
    { key: 'venta', width: 10 },
    { key: 'final', width: 16 },
  ];

  // Row 1: Fecha
  ws.mergeCells('A1:M1');
  const dateCell = ws.getCell('A1');
  dateCell.value = {
    richText: [
      { text: 'Fecha: ', font: { name: 'Arial', size: 10, bold: true, color: { argb: 'FF000000' } } },
      { text: week.dateLabel || week.startDate, font: { name: 'Arial', size: 10, bold: true, color: { argb: 'FFC00000' } } },
    ],
  };
  ws.getRow(1).height = 18;

  // Row 2: Title
  ws.mergeCells('A2:M2');
  const titleCell = ws.getCell('A2');
  titleCell.value = 'Inventario Café';
  titleCell.font = { name: 'Arial', size: 15, bold: true, color: { argb: 'FF000000' } };
  titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(2).height = 24;

  // Row 3: Table headers
  const headerLabels = [
    'Description',
    'Presenta',
    'Inventario',
    'Lunes',
    'Marte',
    'Mier',
    'Juev',
    'Viern',
    'Sabá',
    'Domin',
    'Perdida',
    'VENTA',
    'Inventario Final',
  ];
  const headerRow = ws.addRow(headerLabels);
  headerRow.height = 20;

  headerRow.eachCell((cell, colNumber) => {
    cell.border = THIN_BORDER;
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
    cell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FF000000' } };

    if (colNumber === 1 || colNumber === 2 || colNumber === 13) {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFE699' } };
    } else if (colNumber === 3) {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFE699' } };
      cell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FF00B050' } };
    } else if (colNumber >= 4 && colNumber <= 10) {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFA9D08E' } };
    } else if (colNumber === 11) {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFF0000' } };
      cell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    } else if (colNumber === 12) {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFB4C6E7' } };
    }
  });

  ws.pageSetup.printTitlesRow = '1:3';

  const activeProducts = products
    .filter((p) => p.active !== false)
    .sort((a, b) => (a.order || 0) - (b.order || 0));

  const lowStockRows = [];

  for (const cat of CATEGORIES) {
    const catItems = activeProducts.filter((p) => p.category === cat.id);
    if (catItems.length === 0) continue;

    // Yellow/orange category banner row
    const catRow = ws.addRow([cat.excelName || cat.id]);
    catRow.height = 18;
    ws.mergeCells(`A${catRow.number}:M${catRow.number}`);
    const bannerCell = ws.getCell(`A${catRow.number}`);
    bannerCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFC000' } };
    bannerCell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FF000000' } };
    bannerCell.alignment = { horizontal: 'center', vertical: 'middle' };
    for (let c = 1; c <= 13; c++) {
      ws.getCell(catRow.number, c).border = THIN_BORDER;
    }

    for (const prod of catItems) {
      const rec = (week.records && week.records[prod.id]) || {};
      const m = computeMetricsForExcel(rec, prod);

      if (m.stockStatus === 'out' || m.stockStatus === 'low') {
        lowStockRows.push({
          category: cat.name,
          name: prod.name,
          unit: prod.unit,
          final: m.inventarioFinal,
          minStock: m.minStock,
          status: m.stockStatus === 'out' ? 'AGOTADO' : 'STOCK BAJO',
          suggested: Math.max(1, round2(m.minStock * 2 - m.inventarioFinal)),
        });
      }

      const rowValues = [
        prod.name,
        prod.unit,
        m.inicialVal !== null ? m.inicialVal : '',
        isNum(rec.lun) ? round2(rec.lun) : '',
        isNum(rec.mar) ? round2(rec.mar) : '',
        isNum(rec.mie) ? round2(rec.mie) : '',
        isNum(rec.jue) ? round2(rec.jue) : '',
        isNum(rec.vie) ? round2(rec.vie) : '',
        isNum(rec.sab) ? round2(rec.sab) : '',
        isNum(rec.dom) ? round2(rec.dom) : '',
        m.perdidaVal !== null ? m.perdidaVal : '',
        m.venta !== null ? m.venta : '',
        m.inventarioFinal !== null ? m.inventarioFinal : '',
      ];

      const r = ws.addRow(rowValues);
      r.height = 18;

      r.eachCell({ includeEmpty: true }, (cell, colNumber) => {
        cell.border = THIN_BORDER;
        if (colNumber === 1) {
          cell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FF1F2937' } };
          cell.alignment = { horizontal: 'left', vertical: 'middle' };
          if (prod.highlight === 'salmon') {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF4B084' } };
          } else if (prod.highlight === 'yellow') {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFF00' } };
          }
        } else if (colNumber === 2) {
          cell.font = { name: 'Arial', size: 10, color: { argb: 'FF111827' } };
          cell.alignment = { horizontal: 'center', vertical: 'middle' };
        } else {
          cell.font = {
            name: 'Arial',
            size: 10,
            bold: colNumber >= 11,
            color: {
              argb:
                colNumber === 11
                  ? 'FFB91C1C'
                  : colNumber === 12
                  ? 'FF1D4ED8'
                  : 'FF111827',
            },
          };
          cell.alignment = { horizontal: 'center', vertical: 'middle' };
        }
      });
    }
  }

  // Also include any custom category not in default CATEGORIES
  const knownCatIds = new Set(CATEGORIES.map((c) => c.id));
  const extraProds = activeProducts.filter((p) => !knownCatIds.has(p.category));
  if (extraProds.length > 0) {
    const catRow = ws.addRow(['Otros']);
    catRow.height = 18;
    ws.mergeCells(`A${catRow.number}:M${catRow.number}`);
    const bannerCell = ws.getCell(`A${catRow.number}`);
    bannerCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFC000' } };
    bannerCell.font = { name: 'Arial', size: 10, bold: true };
    bannerCell.alignment = { horizontal: 'center', vertical: 'middle' };
    for (let c = 1; c <= 13; c++) ws.getCell(catRow.number, c).border = THIN_BORDER;

    for (const prod of extraProds) {
      const rec = (week.records && week.records[prod.id]) || {};
      const m = computeMetricsForExcel(rec, prod);
      const r = ws.addRow([
        prod.name,
        prod.unit,
        m.inicialVal ?? '',
        isNum(rec.lun) ? round2(rec.lun) : '',
        isNum(rec.mar) ? round2(rec.mar) : '',
        isNum(rec.mie) ? round2(rec.mie) : '',
        isNum(rec.jue) ? round2(rec.jue) : '',
        isNum(rec.vie) ? round2(rec.vie) : '',
        isNum(rec.sab) ? round2(rec.sab) : '',
        isNum(rec.dom) ? round2(rec.dom) : '',
        m.perdidaVal ?? '',
        m.venta ?? '',
        m.inventarioFinal ?? '',
      ]);
      r.height = 18;
      r.eachCell({ includeEmpty: true }, (cell, colNum) => {
        cell.border = THIN_BORDER;
        cell.font = { name: 'Arial', size: 10, bold: colNum === 1 };
        cell.alignment = { horizontal: colNum === 1 ? 'left' : 'center', vertical: 'middle' };
      });
    }
  }

  // Second worksheet: Lista de Compras / Alertas de Stock
  const ws2 = workbook.addWorksheet('Lista de Compras');
  ws2.columns = [
    { header: 'Categoría', key: 'category', width: 24 },
    { header: 'Producto', key: 'name', width: 34 },
    { header: 'Presentación', key: 'unit', width: 14 },
    { header: 'Existencia Actual', key: 'final', width: 18 },
    { header: 'Stock Mínimo', key: 'minStock', width: 15 },
    { header: 'Estado', key: 'status', width: 16 },
    { header: 'Sugerido a Comprar', key: 'suggested', width: 20 },
  ];

  ws2.getRow(1).eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2C1810' } };
    cell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
    cell.border = THIN_BORDER;
  });
  ws2.getRow(1).height = 22;

  if (lowStockRows.length === 0) {
    const emptyRow = ws2.addRow({
      category: '—',
      name: 'Sin alertas de stock bajo actualmente',
      unit: '',
      final: '',
      minStock: '',
      status: 'OK',
      suggested: '',
    });
    emptyRow.height = 20;
  } else {
    for (const item of lowStockRows) {
      const r = ws2.addRow(item);
      r.height = 19;
      r.eachCell((cell, colNum) => {
        cell.border = THIN_BORDER;
        cell.alignment = { horizontal: colNum <= 2 ? 'left' : 'center', vertical: 'middle' };
        if (colNum === 6) {
          cell.font = {
            name: 'Arial',
            size: 10,
            bold: true,
            color: { argb: item.status === 'AGOTADO' ? 'FFB91C1C' : 'FFB45309' },
          };
        }
      });
    }
  }

  return workbook.xlsx.writeBuffer();
}

module.exports = { buildWeekExcelBuffer };
