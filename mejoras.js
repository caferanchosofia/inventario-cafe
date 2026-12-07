/* ============================================================
   Rancho Sofía · Capa de mejoras v1.0
   Se integra a la app SIN modificar el código compilado:
   - PIN de administrador (verificación con hash + anti fuerza bruta)
   - Cierre del día con resumen para WhatsApp y PDF
   - Costos unitarios (L) → valor del inventario y de la merma
   - Lista de compras agrupada por proveedor
   - Mermas con motivo
   - Respaldos y exportación completa
   - Conteo a ciegas, notificaciones locales y aviso de actualización
   ============================================================ */
(function () {
  'use strict';

  var STATE_KEY = 'inventario_cafe_pwa_v1';
  var USER_KEY = 'inventario_cafe_user_v1';
  var CFG_KEY = 'rs_cfg_v1';
  var MERMA_KEY = 'rs_mermas_v1';
  var SESSION_PIN = 'rs_pin_ok_v1';
  var NOTIF_SENT = 'rs_notif_sent_v1';

  var DAYS = ['lun', 'mar', 'mie', 'jue', 'vie', 'sab', 'dom'];
  var DAY_NAMES = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
  var MOTIVOS = ['Derrame', 'Vencido / Caducado', 'Producto dañado', 'Error de preparación', 'Faltante / Robo', 'Muestra o regalo', 'Otro'];

  var CFG_DEFAULT = {
    costos: {},          // {productId: numero}
    precios: {},         // {productId: numero}
    proveedores: {},     // {productId: 'Nombre'}
    fijados: {},         // {weekId: dayIndex}
    pinHash: null,
    pinSalt: null,
    avisoActualizacion: true,
    respaldoSemanal: true,
    ciego: false,
    notifHora: '20:00',
    notifEnabled: false,
    bloqueo: null        // {hasta: timestamp}
  };

  /* ---------------- utilidades básicas ---------------- */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function num(v) { if (v === null || v === undefined || v === '') return null; var n = typeof v === 'number' ? v : parseFloat(String(v).replace(',', '.')); return isFinite(n) ? n : null; }
  var fmtL = new Intl.NumberFormat('es-HN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  function L(n) { return 'L ' + fmtL.format(n || 0); }
  function fmtNum(n) { return new Intl.NumberFormat('es-HN', { maximumFractionDigits: 2 }).format(n || 0); }
  function todayISO() { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function daysBetween(aISO, bISO) { var a = new Date(aISO + 'T00:00:00'), b = new Date(bISO + 'T00:00:00'); return Math.round((b - a) / 86400000); }

  function readJSON(key, def) { try { var raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : def; } catch (e) { return def; } }
  function writeJSON(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); return true; } catch (e) { return false; } }

  function getState() { return readJSON(STATE_KEY, null); }
  function patchState(fn) {
    var st = getState();
    if (!st) return false;
    fn(st);
    try {
      localStorage.setItem(STATE_KEY, JSON.stringify(st));
      try { window.dispatchEvent(new StorageEvent('storage', { key: STATE_KEY, newValue: JSON.stringify(st) })); } catch (e) { }
      return true;
    } catch (e) { return false; }
  }
  function getCfg() { var c = readJSON(CFG_KEY, {}); var out = {}; for (var k in CFG_DEFAULT) out[k] = (c && k in c) ? c[k] : CFG_DEFAULT[k]; return out; }
  function saveCfg(c) { writeJSON(CFG_KEY, c); }
  function getUser() { return readJSON(USER_KEY, { deviceId: 'dev', name: '', role: 'admin', deviceLabel: 'PC' }); }
  function setUser(patch) { var u = getUser(); for (var k in patch) u[k] = patch[k]; writeJSON(USER_KEY, u); return u; }

  function activeWeek(st) {
    if (!st || !st.weeks || !st.weeks.length) return null;
    var w = st.weeks.filter(function (x) { return x.id === st.activeWeekId; })[0];
    return w || st.weeks[st.weeks.length - 1];
  }
  function dayIndexFor(week) {
    if (!week || !week.startDate) return 0;
    var diff = daysBetween(week.startDate, todayISO());
    if (diff < 0) diff = 0; if (diff > 6) diff = 6;
    return diff;
  }
  function recOf(week, pid) { return (week && week.records && week.records[pid]) || {}; }

  function productMap(st) { var m = {}; (st && st.products || []).forEach(function (p) { m[p.id] = p; }); return m; }

  /* ---------------- cálculo semanal ---------------- */
  function computeRows(st) {
    var week = activeWeek(st); if (!week) return [];
    var cfg = getCfg();
    var productos = (st.products || []).filter(function (p) { return p.active !== false; });
    return productos.map(function (p) {
      var r = recOf(week, p.id);
      var inicial = num(r.inicial), entradas = num(r.entradas) || 0, perdida = num(r.perdida) || 0;
      var final = null, ultimoDia = -1;
      for (var i = 0; i < DAYS.length; i++) { var v = num(r[DAYS[i]]); if (v !== null) { final = v; ultimoDia = i; } }
      var contado = final !== null;
      var venta = (inicial !== null && contado) ? Math.max(0, inicial + entradas - perdida - final) : null;
      var minStock = num(p.minStock) || 0;
      var costo = num(cfg.costos[p.id]); var precio = num(cfg.precios[p.id]);
      var estado = !contado ? '' : (final <= 0 ? 'agotado' : (final <= minStock ? 'bajo' : 'ok'));
      return {
        id: p.id, name: p.name, unidad: p.unit || 'Unidad', categoria: p.category, icon: '', minStock: minStock,
        inicial: inicial, entradas: entradas, perdida: perdida, final: final, ultimoDia: ultimoDia, contado: contado,
        venta: venta, estado: estado,
        costo: costo, precio: precio, proveedor: cfg.proveedores[p.id] || '',
        valorFinal: contado && costo !== null ? final * costo : null,
        valorMerma: costo !== null ? perdida * costo : null,
        valorVenta: venta !== null && costo !== null ? venta * costo : null
      };
    });
  }

  function resumen(st) {
    var rows = computeRows(st);
    var week = activeWeek(st) || {};
    var r = {
      week: week, weekLabel: week.dateLabel || '', rows: rows,
      contados: 0, total: rows.length, ventaUds: 0, ventaValor: 0, valorInv: 0,
      mermaUds: 0, mermaValor: 0, alertas: 0, agotados: 0, bajos: 0,
      conCosto: 0, pedido: [], pedidoValor: 0,
      sinContar: 0, sinCosto: 0
    };
    rows.forEach(function (x) {
      if (x.contado) r.contados++;
      else r.sinContar++;
      if (x.estado === 'agotado') { r.agotados++; r.alertas++; }
      if (x.estado === 'bajo') { r.bajos++; r.alertas++; }
      if (x.costo !== null && x.costo > 0) r.conCosto++;
      if (x.venta) r.ventaUds += x.venta;
      if (x.valorVenta) r.ventaValor += x.valorVenta;
      if (x.valorFinal) r.valorInv += x.valorFinal;
      if (x.perdida) { r.mermaUds += x.perdida; if (x.valorMerma) r.mermaValor += x.valorMerma; }
      if ((x.estado === 'agotado' || x.estado === 'bajo') && x.minStock > 0) {
        var falta = Math.max(1, Math.ceil(x.minStock - (x.final || 0)));
        var linea = { p: x, qty: falta, costo: x.costo !== null ? falta * x.costo : null };
        r.pedido.push(linea);
        if (linea.costo) r.pedidoValor += linea.costo;
      }
    });
    return r;
  }

  /* ---------------- mermas con motivo ---------------- */
  function getMermas() { return readJSON(MERMA_KEY, {}); }
  function setMerma(weekId, pid, day, motivo) {
    var m = getMermas();
    m[weekId] = m[weekId] || {}; m[weekId][pid] = m[weekId][pid] || {};
    if (!motivo) delete m[weekId][pid][day];
    else m[weekId][pid][day] = motivo;
    if (!Object.keys(m[weekId][pid]).length) delete m[weekId][pid];
    writeJSON(MERMA_KEY, m);
  }
  function motivoDe(weekId, pid, day) { var m = getMermas(); return m[weekId] && m[weekId][pid] && m[weekId][pid][day] || ''; }
  function mermasPorMotivo(weekId) {
    var m = getMermas(), st = getState(), out = {};
    if (!st) return out;
    var pm = productMap(st);
    for (var pid in (m[weekId] || {})) {
      for (var day in m[weekId][pid]) {
        var motivo = m[weekId][pid][day];
        var p = pm[pid]; if (!p) continue;
        out[motivo] = out[motivo] || { motivo: motivo, registros: 0, productos: {} };
        out[motivo].registros++;
        out[motivo].productos[pid] = true;
      }
    }
    return out;
  }

  /* ---------------- toasts & confirm ---------------- */
  var toastEl = null, toastTimer = null;
  function toast(msg) {
    if (!toastEl) { toastEl = el('div', 'rs-toast'); document.body.appendChild(toastEl); }
    toastEl.textContent = msg; toastEl.classList.add('rs-show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('rs-show'); }, 2600);
  }
  function rsConfirm(msg, okText) {
    return new Promise(function (resolve) {
      var ov = el('div', 'rs-overlay rs-open');
      ov.style.zIndex = '2147482900';
      ov.innerHTML = '<div class="rs-panel" style="align-self:center;height:auto;max-width:360px;border-radius:18px;padding:18px;transform:none">' +
        '<div style="font-size:14px;font-weight:800;margin-bottom:8px">Confirmar</div>' +
        '<div class="rs-muted" style="font-size:13px;margin-bottom:14px">' + esc(msg) + '</div>' +
        '<div class="rs-btn-row" style="justify-content:flex-end">' +
        '<button class="rs-btn rs-btn-ghost rs-btn-sm" data-rs-x>Cancelar</button>' +
        '<button class="rs-btn rs-btn-primary rs-btn-sm" data-rs-ok>' + esc(okText || 'Continuar') + '</button>' +
        '</div></div>';
      document.body.appendChild(ov);
      function done(v) { ov.remove(); resolve(v); }
      ov.querySelector('[data-rs-ok]').addEventListener('click', function () { done(true); });
      ov.querySelector('[data-rs-x]').addEventListener('click', function () { done(false); });
      ov.addEventListener('click', function (e) { if (e.target === ov) done(false); });
    });
  }

  /* ---------------- hash ---------------- */
  function hex(buf) { return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); }
  function randSalt() {
    var a = new Uint8Array(16);
    if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(a); else for (var i = 0; i < 16; i++) a[i] = Math.floor(Math.random() * 256);
    return hex(a.buffer);
  }
  function sha256(s) {
    if (window.crypto && crypto.subtle && crypto.subtle.digest) {
      return crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)).then(hex);
    }
    // Respaldo simple (solo entornos sin crypto.subtle)
    var h = 5381; for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
    return Promise.resolve('fallback:' + h.toString(16));
  }

  /* ---------------- PIN: bloqueo de administrador ---------------- */
  function pinConfigurado() { var c = getCfg(); return !!(c.pinHash); }
  function sesionAutorizada() { var c = getCfg(); try { return sessionStorage.getItem(SESSION_PIN) === c.pinHash; } catch (e) { return false; } }
  function deberiaBloquear() {
    var u = getUser();
    return pinConfigurado() && u.role === 'admin' && !sesionAutorizada();
  }

  var gateEl = null;
  function mostrarGate() {
    if (gateEl) return;
    var c = getCfg();
    gateEl = el('div', 'rs-gate');
    gateEl.id = 'rs-gate';
    gateEl.innerHTML =
      '<div class="rs-gate-card">' +
      '<img src="./logo-round.png" alt="" class="rs-gate-logo">' +
      '<div class="rs-gate-title">Inventario Café</div>' +
      '<div class="rs-gate-sub">Modo administrador protegido</div>' +
      '<div class="rs-gate-form">' +
      '<input type="password" inputmode="numeric" autocomplete="off" placeholder="PIN admin" class="rs-input rs-gate-input" id="rs-gate-pin">' +
      '<button class="rs-btn rs-btn-primary" id="rs-gate-go">Entrar</button>' +
      '</div>' +
      '<div class="rs-gate-msg" id="rs-gate-msg"></div>' +
      '<button class="rs-gate-staff" id="rs-gate-staff">Entrar como empleado (solo captura)</button>' +
      '<div class="rs-gate-foot">Si olvidaste el PIN, pídelo al encargado. La sesión de admin dura hasta cerrar el navegador.</div>' +
      '</div>';
    document.body.appendChild(gateEl);
    document.body.style.overflow = 'hidden';
    var input = $('#rs-gate-pin', gateEl);
    setTimeout(function () { try { input.focus(); } catch (e) { } }, 200);
    var intentos = 0;
    function msg(t, bad) { var m = $('#rs-gate-msg', gateEl); m.textContent = t; m.style.color = bad ? '#ef4444' : '#86efac'; }

    function intentar() {
      var c = getCfg();
      var now = Date.now();
      if (c.bloqueo && c.bloqueo.hasta > now) {
        msg('Demasiados intentos. Espera ' + Math.ceil((c.bloqueo.hasta - now) / 1000) + ' s.', true); return;
      }
      sha256(c.pinSalt + '::' + input.value).then(function (h) {
        if (h === c.pinHash) {
          try { sessionStorage.setItem(SESSION_PIN, c.pinHash); } catch (e) { }
          cerrarGate();
        } else {
          intentos++;
          if (intentos >= 5) { c.bloqueo = { hasta: now + 30000 }; saveCfg(c); msg('PIN incorrecto. Espera 30 segundos.', true); }
          else msg('PIN incorrecto (' + intentos + '/5).', true);
          input.value = ''; input.focus();
        }
      });
    }
    $('#rs-gate-go', gateEl).addEventListener('click', intentar);
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') intentar(); });
    $('#rs-gate-staff', gateEl).addEventListener('click', function () {
      setUser({ role: 'staff' });
      cerrarGate();
      toast('Modo empleado activado');
      setTimeout(refreshAll, 400);
    });
  }
  function cerrarGate() {
    if (gateEl) { gateEl.remove(); gateEl = null; }
    document.body.style.overflow = '';
  }
  function evaluarGate() {
    if (deberiaBloquear()) mostrarGate(); else cerrarGate();
  }

  /* Cerrar sesión de admin (volver a pedir PIN) */
  function cerrarSesionAdmin() {
    try { sessionStorage.removeItem(SESSION_PIN); } catch (e) { }
    evaluarGate();
    toast('Sesión de administrador cerrada');
  }

  /* ---------------- conteo a ciegas ---------------- */
  function aplicarCiego() {
    var c = getCfg();
    document.documentElement.classList.toggle('rs-blind', !!c.ciego);
    // Neutralizar "Ant: N" y "Copiar anterior a vacíos"
    var inputs = document.querySelectorAll('input[placeholder^="Ant:"]:not([data-rs-ant])');
    Array.prototype.forEach.call(inputs, function (i) { i.setAttribute('data-rs-ant', i.placeholder); });
    Array.prototype.forEach.call(document.querySelectorAll('input[data-rs-ant]'), function (i) {
      var want = c.ciego ? '—' : i.getAttribute('data-rs-ant');
      if (i.placeholder !== want) i.placeholder = want;
    });
    var btns = document.querySelectorAll('button');
    Array.prototype.forEach.call(btns, function (b) {
      var t = (b.textContent || '');
      if (/Copiar anterior a vac/.test(t)) b.style.display = c.ciego ? 'none' : '';
    });
  }

  /* ---------------- notificaciones ---------------- */
  function notifSoportadas() { return typeof window !== 'undefined' && 'Notification' in window; }
  function permisoNotif() { try { return notifSoportadas() ? Notification.permission : 'unsupported'; } catch (e) { return 'unsupported'; } }

  function pedirPermisoNotif() {
    if (!notifSoportadas()) return Promise.resolve('unsupported');
    try {
      return Promise.resolve(Notification.requestPermission());
    } catch (e) { return Promise.resolve('denied'); }
  }
  function enviarNotif(titulo, cuerpo) {
    return new Promise(function (resolve) {
      if (!('serviceWorker' in navigator)) { resolve(false); return; }
      navigator.serviceWorker.getRegistration().then(function (reg) {
        if (!reg || typeof reg.showNotification !== 'function') { resolve(false); return; }
        try {
          reg.showNotification(titulo, {
            body: cuerpo, icon: './icon-192.png', badge: './icon-192.png',
            tag: 'rs-aviso', data: { url: './' }, vibrate: [120, 60, 120]
          });
          resolve(true);
        } catch (e) { resolve(false); }
      }).catch(function () { resolve(false); });
    });
  }
  function revisarRecordatorio() {
    var c = getCfg();
    if (!c.notifEnabled || permisoNotif() !== 'granted') return;
    var now = new Date();
    var hm = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
    if (hm < (c.notifHora || '20:00')) return;
    var hoyKey = todayISO();
    try { if (localStorage.getItem(NOTIF_SENT) === hoyKey) return; } catch (e) { }
    var st = getState(); if (!st) return;
    var r = resumen(st);
    var pendientes = r.sinContar;
    if (!pendientes && !r.alertas) return;
    var partes = [];
    if (pendientes) partes.push('Faltan ' + pendientes + ' productos por contar hoy');
    if (r.alertas) partes.push(r.alertas + ' alertas de stock');
    enviarNotif('☕ Rancho Sofía · Inventario', partes.join(' · ')).then(function (ok) {
      if (ok) { try { localStorage.setItem(NOTIF_SENT, hoyKey); } catch (e) { } }
    });
  }

  /* ---------------- banners (actualización / respaldo) ---------------- */
  var bannerEl = null;
  function banner(text, btnText, onClick) {
    if (panelAbierto()) return;
    if (!bannerEl) { bannerEl = el('div', 'rs-banner'); document.body.appendChild(bannerEl); }
    bannerEl.innerHTML = '';
    bannerEl.appendChild(el('span', null, esc(text)));
    var b = el('button', 'rs-banner-btn', esc(btnText));
    b.addEventListener('click', onClick);
    bannerEl.appendChild(b);
    var x = el('button', 'rs-banner-x', '×');
    x.style.cssText = 'background:none;border:none;color:#94A3B8;font-size:18px;cursor:pointer;padding:0 2px';
    x.addEventListener('click', ocultarBanner);
    bannerEl.appendChild(x);
    bannerEl.classList.add('rs-show');
  }
  function ocultarBanner() { if (bannerEl) bannerEl.classList.remove('rs-show'); }

  var swReg = null, controlando = false;
  function configurarActualizaciones() {
    if (!('serviceWorker' in navigator)) return;
    controlando = !!navigator.serviceWorker.controller;
    // Hay una versión nueva tomando control cuando cambia el controlador (el sw usa skipWaiting)
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (!controlando) { controlando = true; return; } // primer registro: no recargar
      if (getCfg().avisoActualizacion) {
        banner('Se instaló una versión nueva de la app', 'Actualizar ya', function () { location.reload(); });
        toast('Versión nueva lista');
      }
    });
    navigator.serviceWorker.register('./sw.js').then(function (reg) {
      swReg = reg;
      reg.addEventListener('updatefound', function () { setTimeout(chequearWaiting, 1200); });
      setTimeout(chequearWaiting, 1800);
      setInterval(chequearWaiting, 20 * 60 * 1000);
      if (reg.update) { try { reg.update(); } catch (e) { } }
    }).catch(function () { });
  }
  function chequearWaiting() {
    if (!swReg) return;
    if (swReg.waiting && getCfg().avisoActualizacion) {
      banner('Hay una versión nueva de la app', 'Actualizar', function () {
        try { swReg.waiting.postMessage({ type: 'SKIP_WAITING' }); } catch (e) { location.reload(); }
      });
    }
  }
  function recordarRespaldo() {
    var c = getCfg();
    if (!c.respaldoSemanal) return;
    // Solo recordar cuando ya hay datos reales capturados
    var st0 = getState();
    var conDatos = false;
    try {
      conDatos = !!(st0 && (st0.weeks || []).some(function (w) { return w.records && Object.keys(w.records).length > 0; }));
    } catch (e) { conDatos = false; }
    if (!conDatos) return;
    var last = null; try { last = localStorage.getItem('rs_backup_ultimo'); } catch (e) { }
    var hoy = todayISO();
    var dias = last ? daysBetween(last, hoy) : 99;
    if (dias < 7) return;
    var key = 'rs_backup_banner_' + hoy;
    try { if (sessionStorage.getItem(key)) return; } catch (e) { }
    setTimeout(function () {
      if (bannerEl && bannerEl.classList.contains('rs-show')) return;
      banner('Hace ' + (last ? dias + ' días' : 'mucho') + ' que no respaldas', 'Respaldar', function () {
        descargarRespaldo(); try { sessionStorage.setItem(key, '1'); } catch (e) { }
      });
    }, 4000);
  }

  /* ---------------- archivos ---------------- */
  function descargar(nombre, contenido, mime) {
    try {
      var blob = new Blob([contenido], { type: mime || 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a'); a.href = url; a.download = nombre;
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 3000);
      return true;
    } catch (e) { toast('No se pudo descargar en esta vista previa'); return false; }
  }
  function descargarRespaldo() {
    var st = getState() || {};
    var data = {
      app: 'inventario-cafe', version: 2.5,
      exportedAt: new Date().toISOString(),
      categories: st.categories || [], products: st.products || [], weeks: st.weeks || [],
      activeWeekId: st.activeWeekId || null,
      adminPin: st.adminPin || '',
      mejoras: { cfg: getCfg(), mermas: getMermas() }
    };
    if (descargar('respaldo_inventario_cafe_' + todayISO() + '.json', JSON.stringify(data, null, 2))) {
      try { localStorage.setItem('rs_backup_ultimo', todayISO()); } catch (e) { }
      toast('Respaldo descargado');
      ocultarBanner();
    }
  }
  function restaurarRespaldo(file) {
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var d = JSON.parse(String(reader.result));
        if (!d || !d.products || !d.weeks) throw new Error('formato');
        patchState(function (st) {
          st.categories = d.categories || st.categories;
          st.products = d.products;
          st.weeks = d.weeks;
          st.activeWeekId = d.activeWeekId || st.activeWeekId;
          st.adminPin = d.adminPin || st.adminPin;
        });
        if (d.mejoras) {
          if (d.mejoras.cfg) writeJSON(CFG_KEY, d.mejoras.cfg);
          if (d.mejoras.mermas) writeJSON(MERMA_KEY, d.mejoras.mermas);
        }
        toast('Respaldo restaurado — recargando…');
        setTimeout(function () { location.reload(); }, 900);
      } catch (e) { toast('Archivo inválido: no es un respaldo de esta app'); }
    };
    reader.readAsText(file);
  }

  /* ---------------- CSV ---------------- */
  function csvEscape(v) { var s = String(v == null ? '' : v); return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
  function toCSV(rows) { return '\ufeff' + rows.map(function (r) { return r.map(csvEscape).join(','); }).join('\r\n'); }
  function parseCSV(text) {
    var rows = [], row = [], cur = '', q = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (q) {
        if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; }
        else if (ch === '"') q = false;
        else cur += ch;
      } else {
        if (ch === '"') q = true;
        else if (ch === ',' || ch === ';' || ch === '\t') { row.push(cur); cur = ''; }
        else if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
        else if (ch !== '\r') cur += ch;
      }
    }
    if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
    return rows.filter(function (r) { return r.some(function (c) { return c.trim() !== ''; }); });
  }
  function normName(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim(); }

  /* ============================================================
     PANEL PRINCIPAL
     ============================================================ */
  var panel = null, panelBody = null, tabActual = 'cierre', overlay = null;

  var TABS = [
    { id: 'cierre', label: 'Cierre del día' },
    { id: 'costos', label: 'Costos L' },
    { id: 'compras', label: 'Compras' },
    { id: 'mermas', label: 'Mermas' },
    { id: 'respaldo', label: 'Respaldo' },
    { id: 'ajustes', label: 'Ajustes' }
  ];

  function crearPanel() {
    if (panel) return;
    overlay = el('div', 'rs-overlay');
    overlay.id = 'rs-overlay';
    overlay.innerHTML =
      '<div class="rs-panel" role="dialog" aria-label="Mejoras del inventario">' +
      '<div class="rs-head">' +
      '<div class="rs-head-top">' +
      '<img src="./logo-round.png" class="rs-head-logo" alt="">' +
      '<div><div class="rs-head-title">Rancho Sofía · Mejoras</div><div class="rs-head-sub" id="rs-head-sub">RESUMEN Y HERRAMIENTAS</div></div>' +
      '<button class="rs-close" id="rs-close" aria-label="Cerrar">✕</button>' +
      '</div>' +
      '<div class="rs-tabs">' +
      TABS.map(function (t) { return '<button class="rs-tab" data-tab="' + t.id + '">' + t.label + '</button>'; }).join('') +
      '</div></div>' +
      '<div class="rs-body" id="rs-body"></div>' +
      '</div>';
    document.body.appendChild(overlay);
    panel = $('.rs-panel', overlay); panelBody = $('#rs-body', overlay);
    $('#rs-close', overlay).addEventListener('click', cerrarPanel);
    overlay.addEventListener('click', function (e) { if (e.target === overlay) cerrarPanel(); });
    overlay.querySelector('.rs-tabs').addEventListener('click', function (e) {
      var b = e.target.closest('[data-tab]'); if (!b) return;
      tabActual = b.getAttribute('data-tab'); renderPanel();
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && panelAbierto()) cerrarPanel(); });
  }
  function panelAbierto() { return overlay && overlay.classList.contains('rs-open'); }
  function abrirPanel(tab) {
    crearPanel();
    ocultarBanner();
    if (tab) tabActual = tab;
    renderPanel();
    overlay.classList.add('rs-open');
    document.body.style.overflow = 'hidden';
  }
  function cerrarPanel() {
    if (!overlay) return;
    overlay.classList.remove('rs-open');
    document.body.style.overflow = gateEl ? 'hidden' : '';
  }

  function renderPanel() {
    if (!panelBody) return;
    overlay.querySelectorAll('.rs-tab').forEach(function (b) {
      b.classList.toggle('rs-active', b.getAttribute('data-tab') === tabActual);
    });
    var st = getState();
    if (!st) {
      panelBody.innerHTML = '<div class="rs-hint">Todavía no hay datos. Abre la app, carga o captura productos, y vuelve aquí.</div>';
      return;
    }
    var sub = { cierre: 'RESUMEN DEL DÍA', costos: 'COSTOS Y VALOR EN LEMPIRAS', compras: 'PEDIDO SUGERIDO', mermas: 'MOTIVOS DE PÉRDIDA', respaldo: 'COPIAS DE SEGURIDAD', ajustes: 'SEGURIDAD Y AVISOS' };
    var subEl = $('#rs-head-sub', overlay); if (subEl) subEl.textContent = sub[tabActual] || '';
    try {
      if (tabActual === 'cierre') renderCierre();
      else if (tabActual === 'costos') renderCostos();
      else if (tabActual === 'compras') renderCompras();
      else if (tabActual === 'mermas') renderMermas();
      else if (tabActual === 'respaldo') renderRespaldo();
      else renderAjustes();
    } catch (e) {
      panelBody.innerHTML = '<div class="rs-hint">Ocurrió un problema al dibujar esta sección.<br><small>' + esc(e.message) + '</small></div>';
    }
  }

  /* ---------------- 1) CIERRE DEL DÍA ---------------- */
  function cierreTexto() {
    var st = getState(); var r = resumen(st);
    var week = r.week || {};
    var cfg = getCfg();
    var dIdx = dayIndexFor(week);
    var fecha = new Date().toLocaleDateString('es-HN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    var u = getUser();
    var lines = [];
    lines.push('☕ CIERRE CAFÉ — ' + fecha.charAt(0).toUpperCase() + fecha.slice(1));
    lines.push('Semana: ' + (r.weekLabel || ''));
    lines.push('');
    lines.push('📋 CONTEO: ' + r.contados + '/' + r.total + ' productos' + (r.sinContar ? ' (faltan ' + r.sinContar + ')' : ' ✔'));
    lines.push('🛒 VENTA CALCULADA: ' + fmtNum(r.ventaUds) + ' uds' + (r.ventaValor ? ' · ' + L(r.ventaValor) + ' al costo' : ''));
    lines.push('🔥 MERMA: ' + fmtNum(r.mermaUds) + ' uds' + (r.mermaValor ? ' · ' + L(r.mermaValor) : ''));
    lines.push('⚠️ ALERTAS: ' + r.alertas + ' (' + r.agotados + ' agotados · ' + r.bajos + ' bajos)');
    if (r.valorInv) lines.push('💰 VALOR DEL INVENTARIO: ' + L(r.valorInv));
    var mm = mermasPorMotivo(week.id);
    var motivos = Object.keys(mm);
    if (motivos.length) {
      lines.push('');
      lines.push('— MERMAS POR MOTIVO —');
      motivos.forEach(function (m) { lines.push('• ' + m + ': ' + mm[m].registros + ' registro(s)'); });
    }
    if (r.pedido.length) {
      lines.push('');
      lines.push('— PEDIDO SUGERIDO' + (r.pedidoValor ? ' (' + L(r.pedidoValor) + ' aprox.)' : '') + ' —');
      var porProv = {};
      r.pedido.forEach(function (x) {
        var key = x.p.proveedor || ('📦 ' + (x.p.categoria || 'General'));
        porProv[key] = porProv[key] || [];
        porProv[key].push(x);
      });
      Object.keys(porProv).forEach(function (prov) {
        lines.push('');
        lines.push((prov.indexOf('📦') === 0 ? prov : '🏪 ' + prov) + ':');
        porProv[prov].forEach(function (x) {
          lines.push('  – ' + x.p.name + ': ' + x.qty + ' ' + x.p.unidad + (x.costo ? ' ≈ ' + L(x.costo) : ''));
        });
      });
    }
    lines.push('');
    lines.push('Reporte generado por ' + (u.name || 'Administrador') + ' · Rancho Sofía');
    return lines.join('\n');
  }

  function renderCierre() {
    var st = getState(); var r = resumen(st);
    var week = r.week || {};
    var dIdx = dayIndexFor(week);
    var html = '';
    if (r.sinContar) html += '<div class="rs-hint">⚠️ Faltan <b>' + r.sinContar + '</b> productos por contar hoy. El cierre se puede enviar igual, pero saldrá marcado con pendientes.</div>';
    html += '<div class="rs-kpis">' +
      '<div class="rs-kpi"><div class="rs-k-label">Contados (' + DAY_NAMES[dIdx] + ')</div><div class="rs-k-value">' + r.contados + '<small style="font-size:11px;color:#78716C"> / ' + r.total + '</small></div><div class="rs-k-sub">' + (r.sinContar ? r.sinContar + ' pendientes' : 'Completo ✔') + '</div></div>' +
      '<div class="rs-kpi"><div class="rs-k-label">Venta calculada</div><div class="rs-k-value">' + fmtNum(r.ventaUds) + '</div><div class="rs-k-sub">uds/lbs' + (r.ventaValor ? ' · ' + L(r.ventaValor) : '') + '</div></div>' +
      '<div class="rs-kpi ' + (r.mermaValor > 0 ? 'rs-kpi-bad' : '') + '"><div class="rs-k-label">Merma</div><div class="rs-k-value">' + fmtNum(r.mermaUds) + '</div><div class="rs-k-sub">' + (r.mermaValor ? L(r.mermaValor) : 'sin costo asignado') + '</div></div>' +
      '<div class="rs-kpi ' + (r.alertas ? 'rs-kpi-bad' : 'rs-kpi-good') + '"><div class="rs-k-label">Alertas</div><div class="rs-k-value">' + r.alertas + '</div><div class="rs-k-sub">' + r.agotados + ' agotados · ' + r.bajos + ' bajos</div></div>' +
      '</div>';
    if (r.valorInv) html += '<div class="rs-section"><div class="rs-section-title">💰 Valor del inventario</div><div class="rs-muted">Existencia final × costo unitario</div><div style="font-size:24px;font-weight:900;margin-top:4px">' + L(r.valorInv) + '</div><div class="rs-muted">Basado en ' + r.conCosto + ' de ' + r.total + ' productos con costo asignado</div></div>';
    html += '<div class="rs-section"><div class="rs-section-title">📄 Resumen para enviar</div><textarea readonly class="rs-cierre-text" id="rs-cierre-text">' + esc(cierreTexto()) + '</textarea>' +
      '<div class="rs-btn-row" style="margin-top:10px">' +
      '<button class="rs-btn rs-btn-green" data-a="cierre-wa">WhatsApp</button>' +
      '<button class="rs-btn rs-btn-dark" data-a="cierre-copy">Copiar</button>' +
      '<button class="rs-btn rs-btn-ghost" data-a="cierre-pdf">PDF</button>' +
      '<button class="rs-btn rs-btn-ghost" data-a="cierre-csv">Excel</button>' +
      '</div></div>';
    panelBody.innerHTML = html;
    panelBody.querySelector('[data-a="cierre-copy"]').addEventListener('click', function () { copiar(cierreTexto()); });
    panelBody.querySelector('[data-a="cierre-wa"]').addEventListener('click', function () {
      var t = cierreTexto();
      try {
        if (navigator.share) { navigator.share({ text: t }).catch(function () { copiar(t); }); return; }
      } catch (e) { }
      copiar(t);
      try { window.open('https://wa.me/?text=' + encodeURIComponent(t), '_blank'); } catch (e) { }
    });
    panelBody.querySelector('[data-a="cierre-pdf"]').addEventListener('click', imprimirCierre);
    panelBody.querySelector('[data-a="cierre-csv"]').addEventListener('click', function () {
      var rr = resumen(getState());
      var rows = [['Producto', 'Categoría', 'Unidad', 'Inicial', 'Entradas', 'Merma', 'Final', 'Venta', 'Costo L', 'Valor final L', 'Costo venta L']];
      rr.rows.forEach(function (x) {
        rows.push([x.name, x.categoria, x.unidad, x.inicial ?? '', x.entradas, x.perdida, x.final ?? '', x.venta ?? '', x.costo ?? '', x.valorFinal ?? '', x.valorVenta ?? '']);
      });
      descargar('cierre_cafe_' + todayISO() + '.csv', toCSV(rows), 'text/csv');
    });
  }

  function imprimirCierre() {
    var st = getState(); var r = resumen(st);
    var week = r.week || {};
    var dIdx = dayIndexFor(week);
    var fecha = new Date().toLocaleDateString('es-HN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    var u = getUser();
    var filasPedido = r.pedido.slice(0, 80).map(function (x) {
      return '<tr><td>' + esc(x.p.name) + '</td><td>' + esc(x.p.categoria) + '</td><td style="text-align:right">' + x.qty + ' ' + esc(x.p.unidad) + '</td><td style="text-align:right">' + (x.costo != null ? L(x.costo) : '—') + '</td></tr>';
    }).join('');
    var pw = window.open('', '_blank');
    var html = '<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Cierre Café ' + esc(fecha) + '</title>' +
      '<style>body{font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#1c1917;padding:28px;max-width:760px;margin:auto}' +
      'h1{font-size:20px;margin:0 0 2px}h2{font-size:13px;text-transform:uppercase;letter-spacing:.06em;color:#78716c;margin:22px 0 8px}' +
      '.sub{color:#78716c;font-size:12px}.kpi{display:flex;gap:10px;flex-wrap:wrap;margin-top:10px}.k{flex:1;min-width:130px;border:1px solid #e7e5e4;border-radius:10px;padding:10px}' +
      '.k b{display:block;font-size:18px;margin-top:2px}table{width:100%;border-collapse:collapse;font-size:12px}th{background:#f5f5f4;text-align:left;padding:6px;border-bottom:1px solid #e7e5e4}td{padding:6px;border-bottom:1px solid #f1efec}' +
      '.foot{margin-top:26px;font-size:11px;color:#a8a29e;border-top:1px solid #e7e5e4;padding-top:8px}@media print{body{padding:0}}</style></head><body>' +
      '<h1>☕ Cierre de inventario — Rancho Sofía</h1><div class="sub">' + esc(fecha.charAt(0).toUpperCase() + fecha.slice(1)) + (week.dateLabel ? ' · ' + esc(week.dateLabel) : '') + '</div>' +
      '<div class="kpi"><div class="k">Contados<b>' + r.contados + '/' + r.total + '</b></div>' +
      '<div class="k">Venta calculada<b>' + fmtNum(r.ventaUds) + ' uds</b></div>' +
      '<div class="k">Merma<b>' + fmtNum(r.mermaUds) + ' uds</b></div>' +
      '<div class="k">Alertas<b>' + r.alertas + '</b></div>' +
      (r.valorInv ? '<div class="k">Valor inventario<b>' + L(r.valorInv) + '</b></div>' : '') + '</div>';
    if (r.pedido.length) {
      html += '<h2>Pedido sugerido' + (r.pedidoValor ? ' (' + L(r.pedidoValor) + ' aprox.)' : '') + '</h2>' +
        '<table><thead><tr><th>Producto</th><th>Categoría</th><th style="text-align:right">Cantidad</th><th style="text-align:right">Costo</th></tr></thead><tbody>' + filasPedido + '</tbody></table>';
    }
    html += '<div class="foot">Generado por ' + esc(u.name || 'Administrador') + ' · Inventario Café Rancho Sofía · ' + new Date().toLocaleString('es-HN') + '</div>' +
      '</body></html>';
    if (!pw) { toast('Permite ventanas emergentes para generar el PDF'); return; }
    pw.document.write(html); pw.document.close();
    setTimeout(function () { try { pw.focus(); pw.print(); } catch (e) { } }, 350);
  }

  function copiar(texto) {
    function fallback() {
      try {
        var ta = document.createElement('textarea'); ta.value = texto; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.focus(); ta.select();
        var ok = document.execCommand('copy'); document.body.removeChild(ta);
        toast(ok ? 'Copiado' : 'No se pudo copiar');
      } catch (e) { toast('No se pudo copiar'); }
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(texto).then(function () { toast('Copiado'); }).catch(fallback);
    } else fallback();
  }

  /* ---------------- 2) COSTOS ---------------- */
  var costosFiltro = '', costosCat = '';

  function renderCostos() {
    var st = getState(); var r = resumen(st);
    var cats = (st.categories || []).map(function (c) { return c.name; });
    var html = '';
    html += '<div class="rs-hint">Asigna el <b>costo unitario (L)</b> de cada producto. Con eso la app calcula el valor del inventario, el costo de la merma y el de la venta. Puedes llenarlo rápido con Excel (CSV) o por categoría.</div>';
    html += '<div class="rs-kpis">' +
      '<div class="rs-kpi"><div class="rs-k-label">Valor inventario</div><div class="rs-k-value">' + L(r.valorInv) + '</div><div class="rs-k-sub">existencia final × costo</div></div>' +
      '<div class="rs-kpi"><div class="rs-k-label">Costo de merma</div><div class="rs-k-value">' + L(r.mermaValor) + '</div><div class="rs-k-sub">' + fmtNum(r.mermaUds) + ' uds</div></div>' +
      '<div class="rs-kpi"><div class="rs-k-label">Costo de venta</div><div class="rs-k-value">' + L(r.ventaValor) + '</div><div class="rs-k-sub">' + fmtNum(r.ventaUds) + ' uds</div></div>' +
      '<div class="rs-kpi"><div class="rs-k-label">Con costo</div><div class="rs-k-value">' + r.conCosto + '<small style="font-size:11px;color:#78716C"> / ' + r.total + '</small></div><div class="rs-k-sub">' + (r.total - r.conCosto) + ' sin costo</div></div>' +
      '</div>';
    html += '<div class="rs-section">' +
      '<div class="rs-section-title">📥 Llenar rápido</div>' +
      '<div class="rs-btn-row" style="margin-bottom:10px">' +
      '<button class="rs-btn rs-btn-primary rs-btn-sm" data-a="cost-template">Descargar plantilla CSV</button>' +
      '<button class="rs-btn rs-btn-ghost rs-btn-sm" data-a="cost-import">Importar CSV</button>' +
      '<input type="file" accept=".csv,text/csv" id="rs-cost-file" style="display:none">' +
      '</div>' +
      '<div style="display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap">' +
      '<div style="flex:1;min-width:140px"><label style="font-size:11px;font-weight:800;color:#78716C">CATEGORÍA</label><select class="rs-select rs-input-sm" id="rs-cost-cat"><option value="">Elegir…</option>' + cats.map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('') + '</select></div>' +
      '<div style="width:110px"><label style="font-size:11px;font-weight:800;color:#78716C">COSTO L</label><input class="rs-input rs-input-sm" id="rs-cost-cat-l" inputmode="decimal" placeholder="0.00"></div>' +
      '<button class="rs-btn rs-btn-dark rs-btn-sm" data-a="cost-apply-cat">Aplicar</button>' +
      '</div><div class="rs-muted" style="margin-top:6px">Se aplica solo a productos de esa categoría que aún no tienen costo.</div>' +
      '</div>';
    html += '<div class="rs-section">' +
      '<div class="rs-section-title">✏️ Costos por producto</div>' +
      '<div style="display:flex;gap:8px;margin-bottom:8px;flex-wrap:wrap">' +
      '<input class="rs-input rs-input-sm" id="rs-cost-search" placeholder="Buscar producto…" style="flex:1;min-width:150px" value="' + esc(costosFiltro) + '">' +
      '<select class="rs-select rs-input-sm" id="rs-cost-filtercat" style="width:140px"><option value="">Todas</option>' + cats.map(function (c) { return '<option' + (costosCat === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select>' +
      '</div>' +
      '<div id="rs-cost-table"></div></div>';
    panelBody.innerHTML = html;

    panelBody.querySelector('[data-a="cost-template"]').addEventListener('click', function () {
      var rows = [['Producto', 'Costo', 'PrecioVenta', 'Proveedor']];
      r.rows.forEach(function (x) { rows.push([x.name, x.costo ?? '', x.precio ?? '', x.proveedor || '']); });
      descargar('plantilla_costos_cafe.csv', toCSV(rows), 'text/csv');
    });
    panelBody.querySelector('[data-a="cost-import"]').addEventListener('click', function () { $('#rs-cost-file').click(); });
    $('#rs-cost-file').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0]; if (!f) return;
      var rd = new FileReader();
      rd.onload = function () {
        try {
          var rows = parseCSV(String(rd.result));
          var header = rows.shift().map(normName);
          var idx = { prod: header.findIndex(function (h) { return /producto|nombre/.test(h); }), costo: header.findIndex(function (h) { return /costo/.test(h); }), precio: header.findIndex(function (h) { return /precio/.test(h); }), prov: header.findIndex(function (h) { return /proveedor/.test(h); }) };
          var st2 = getState(); var pm = {}; (st2.products || []).forEach(function (p) { pm[normName(p.name)] = p.id; });
          var cfg = getCfg(); var n = 0;
          rows.forEach(function (row) {
            var pid = pm[normName(row[idx.prod])]; if (!pid) return;
            var c = num(row[idx.costo]); if (c !== null) { cfg.costos[pid] = c; n++; }
            if (idx.precio >= 0) { var pr = num(row[idx.precio]); if (pr !== null) cfg.precios[pid] = pr; }
            if (idx.prov >= 0 && row[idx.prov]) cfg.proveedores[pid] = String(row[idx.prov]).trim();
          });
          saveCfg(cfg); renderPanel(); toast('Costos importados: ' + n + ' productos');
        } catch (err) { toast('No se pudo leer el CSV'); }
      };
      rd.readAsText(f);
    });
    panelBody.querySelector('[data-a="cost-apply-cat"]').addEventListener('click', function () {
      var cat = $('#rs-cost-cat').value; var v = num($('#rs-cost-cat-l').value);
      if (!cat || v === null) { toast('Elige categoría y costo'); return; }
      var cfg = getCfg(); var n = 0;
      (getState().products || []).forEach(function (p) {
        if (p.category === cat && num(cfg.costos[p.id]) === null) { cfg.costos[p.id] = v; n++; }
      });
      saveCfg(cfg); renderPanel(); toast(n ? n + ' productos actualizados' : 'Todos ya tenían costo');
    });
    var search = $('#rs-cost-search');
    search.addEventListener('input', function () { costosFiltro = search.value; dibujarTablaCostos(); });
    var fcat = $('#rs-cost-filtercat');
    fcat.addEventListener('change', function () { costosCat = fcat.value; dibujarTablaCostos(); });
    dibujarTablaCostos();
  }

  function dibujarTablaCostos() {
    var cont = $('#rs-cost-table'); if (!cont) return;
    var r = resumen(getState());
    var f = normName(costosFiltro);
    var rows = r.rows.filter(function (x) {
      if (f && normName(x.name).indexOf(f) < 0) return false;
      if (costosCat && x.categoria !== costosCat) return false;
      return true;
    });
    var html = '<div class="rs-tablewrap" style="max-height:46vh"><table class="rs-table"><thead><tr>' +
      '<th>Producto</th><th style="width:86px">Costo L</th><th style="width:86px">Precio L</th><th style="width:120px">Proveedor</th></tr></thead><tbody>';
    rows.forEach(function (x) {
      html += '<tr data-pid="' + esc(x.id) + '">' +
        '<td><div style="font-weight:700">' + esc(x.name) + '</div><div style="font-size:10.5px;color:#a8a29e">' + esc(x.categoria) + ' · ' + esc(x.unidad) + '</div></td>' +
        '<td><input class="rs-input rs-input-sm rs-cost-in" data-f="costo" inputmode="decimal" value="' + (x.costo ?? '') + '" placeholder="—"></td>' +
        '<td><input class="rs-input rs-input-sm rs-cost-in" data-f="precio" inputmode="decimal" value="' + (x.precio ?? '') + '" placeholder="—"></td>' +
        '<td><input class="rs-input rs-input-sm rs-cost-in" data-f="prov" value="' + esc(x.proveedor) + '" placeholder="—"></td>' +
        '</tr>';
    });
    html += '</tbody></table></div><div class="rs-muted" style="margin-top:6px">' + rows.length + ' productos · se guarda al salir del campo</div>';
    cont.innerHTML = html;
    cont.querySelectorAll('.rs-cost-in').forEach(function (inp) {
      inp.addEventListener('change', function () {
        var tr = inp.closest('tr'); var pid = tr.getAttribute('data-pid'); var f2 = inp.getAttribute('data-f');
        var cfg = getCfg();
        if (f2 === 'prov') {
          var val = inp.value.trim();
          if (val) cfg.proveedores[pid] = val; else delete cfg.proveedores[pid];
        } else {
          var v = num(inp.value);
          var map = f2 === 'costo' ? cfg.costos : cfg.precios;
          if (v === null) delete map[pid]; else map[pid] = v;
        }
        saveCfg(cfg);
        toast('Guardado');
        // refrescar KPIs sin perder foco
        var r2 = resumen(getState());
        var kpis = panelBody.querySelectorAll('.rs-kpi .rs-k-value');
        if (kpis.length >= 4) {
          kpis[0].innerHTML = L(r2.valorInv);
          kpis[1].innerHTML = L(r2.mermaValor);
          kpis[2].innerHTML = L(r2.ventaValor);
          kpis[3].innerHTML = r2.conCosto + '<small style="font-size:11px;color:#78716C"> / ' + r2.total + '</small>';
        }
      });
    });
  }

  /* ---------------- 3) COMPRAS ---------------- */
  function comprasTexto() {
    var r = resumen(getState());
    var lines = ['🛒 PEDIDO CAFÉ — ' + new Date().toLocaleDateString('es-HN'), ''];
    var grupos = {};
    r.pedido.forEach(function (x) {
      var key = x.p.proveedor || ('📦 ' + (x.p.categoria || 'General'));
      (grupos[key] = grupos[key] || []).push(x);
    });
    if (!r.pedido.length) return 'No hay productos en alerta: no hace falta pedido ahora mismo. ✔';
    Object.keys(grupos).forEach(function (g) {
      var total = grupos[g].reduce(function (a, x) { return a + (x.costo || 0); }, 0);
      lines.push((g.indexOf('📦') === 0 ? g : '🏪 ' + g) + (total ? ' — ' + L(total) : ''));
      grupos[g].forEach(function (x) { lines.push('  – ' + x.p.name + ': ' + x.qty + ' ' + x.p.unidad + (x.costo ? ' ≈ ' + L(x.costo) : '')); });
      lines.push('');
    });
    if (r.pedidoValor) lines.push('TOTAL ESTIMADO: ' + L(r.pedidoValor));
    return lines.join('\n');
  }

  function renderCompras() {
    var st = getState(); var r = resumen(st);
    var html = '';
    html += '<div class="rs-hint">Pedido calculado con los productos en alerta: <b>cantidad = stock mínimo − existencia</b>. Asígnales proveedor en la pestaña <b>Costos L</b> para agrupar el pedido por proveedor.</div>';
    if (!r.pedido.length) {
      html += '<div class="rs-section" style="text-align:center;padding:26px"><div style="font-size:30px">✅</div><div style="font-weight:800;margin-top:6px">Sin alertas de compra</div><div class="rs-muted">Ningún producto contado está agotado o bajo mínimo.</div></div>';
    } else {
      html += '<div class="rs-kpis"><div class="rs-kpi"><div class="rs-k-label">Productos</div><div class="rs-k-value">' + r.pedido.length + '</div><div class="rs-k-sub">' + r.agotados + ' agotados · ' + r.bajos + ' bajos</div></div>' +
        '<div class="rs-kpi"><div class="rs-k-label">Costo estimado</div><div class="rs-k-value">' + L(r.pedidoValor) + '</div><div class="rs-k-sub">' + (r.pedido.length - r.pedido.filter(function (x) { return x.costo; }).length) + ' sin costo asignado</div></div></div>';
      var grupos = {};
      r.pedido.forEach(function (x) {
        var key = x.p.proveedor || ('📦 ' + (x.p.categoria || 'General'));
        (grupos[key] = grupos[key] || []).push(x);
      });
      Object.keys(grupos).sort().forEach(function (g) {
        var items = grupos[g];
        var total = items.reduce(function (a, x) { return a + (x.costo || 0); }, 0);
        html += '<div class="rs-section"><div class="rs-section-title">' + (g.indexOf('📦') === 0 ? g : '🏪 ' + esc(g)) + '<span style="margin-left:auto;color:#059669">' + (total ? L(total) : '') + '</span></div>' +
          '<div class="rs-tablewrap"><table class="rs-table"><thead><tr><th>Producto</th><th>Estado</th><th class="rs-num">Hay</th><th class="rs-num">Pedir</th><th class="rs-num">Costo</th></tr></thead><tbody>';
        items.forEach(function (x) {
          html += '<tr><td style="font-weight:700">' + esc(x.p.name) + '<div style="font-size:10.5px;color:#a8a29e">' + esc(x.p.unidad) + '</div></td>' +
            '<td><span class="rs-pill ' + (x.p.estado === 'agotado' ? 'rs-pill-out' : 'rs-pill-low') + '">' + (x.p.estado === 'agotado' ? 'Agotado' : 'Bajo') + '</span></td>' +
            '<td class="rs-num">' + fmtNum(x.p.final) + '</td><td class="rs-num" style="font-weight:900">' + x.qty + '</td><td class="rs-num">' + (x.costo != null ? L(x.costo) : '—') + '</td></tr>';
        });
        html += '</tbody></table></div></div>';
      });
    }
    html += '<div class="rs-btn-row"><button class="rs-btn rs-btn-green" data-a="compra-wa">Enviar por WhatsApp</button>' +
      '<button class="rs-btn rs-btn-dark" data-a="compra-copy">Copiar pedido</button>' +
      '<button class="rs-btn rs-btn-ghost" data-a="compra-csv">Excel (CSV)</button></div>';
    panelBody.innerHTML = html;
    panelBody.querySelector('[data-a="compra-copy"]').addEventListener('click', function () { copiar(comprasTexto()); });
    panelBody.querySelector('[data-a="compra-wa"]').addEventListener('click', function () {
      var t = comprasTexto();
      try { if (navigator.share) { navigator.share({ text: t }).catch(function () { copiar(t); }); return; } } catch (e) { }
      copiar(t);
      try { window.open('https://wa.me/?text=' + encodeURIComponent(t), '_blank'); } catch (e) { }
    });
    panelBody.querySelector('[data-a="compra-csv"]').addEventListener('click', function () {
      var rr = resumen(getState());
      var rows = [['Proveedor', 'Producto', 'Unidad', 'Existencia', 'Sugerido', 'Costo L']];
      rr.pedido.forEach(function (x) { rows.push([x.p.proveedor || x.p.categoria, x.p.name, x.p.unidad, x.p.final, x.qty, x.costo ?? '']); });
      descargar('pedido_cafe_' + todayISO() + '.csv', toCSV(rows), 'text/csv');
    });
  }

  /* ---------------- 4) MERMAS ---------------- */
  var mermaDia = null;
  function renderMermas() {
    var st = getState(); var r = resumen(st);
    var week = r.week || {};
    if (!mermaDia) mermaDia = DAYS[dayIndexFor(week)];
    var conMerma = r.rows.filter(function (x) { return x.perdida > 0; });
    var html = '';
    html += '<div class="rs-hint">Registra el <b>motivo</b> de cada merma (se guarda por el día seleccionado). Al cerrar la semana sabrás si el problema es vencimiento, derrame o errores de preparación — cada causa se corrige distinto.</div>';
    html += '<div class="rs-section"><div class="rs-section-title">📅 Día</div><div class="rs-btn-row">';
    DAYS.forEach(function (d, i) { html += '<button class="rs-btn rs-btn-sm ' + (d === mermaDia ? 'rs-btn-primary' : 'rs-btn-ghost') + '" data-dia="' + d + '">' + DAY_NAMES[i].slice(0, 3) + '</button>'; });
    html += '</div></div>';
    var delDia = conMerma; // la app guarda perdida por semana; el día se usa para el motivo
    if (!delDia.length) {
      html += '<div class="rs-section" style="text-align:center;padding:24px"><div style="font-size:28px">🎉</div><div style="font-weight:800;margin-top:4px">Sin mermas registradas esta semana</div><div class="rs-muted">Cuando haya pérdidas aparecerán aquí para asignarles motivo.</div></div>';
    } else {
      var pendientes = 0;
      html += '<div class="rs-section"><div class="rs-section-title">🔥 Mermas de la semana (' + delDia.length + ' productos)</div>';
      delDia.forEach(function (x) {
        var m = motivoDe(week.id, x.id, mermaDia);
        if (!m) pendientes++;
        html += '<div class="rs-merma-row" data-mid="' + esc(x.id) + '">' +
          '<div style="flex:1;min-width:0"><div class="rs-mname">' + esc(x.name) + '</div><div style="font-size:10.5px;color:#a8a29e">' + esc(x.categoria) + (x.costo != null ? ' · ' + L(x.perdida * x.costo) : '') + '</div></div>' +
          '<div class="rs-mqty">−' + fmtNum(x.perdida) + '</div>' +
          '<select class="rs-select rs-input-sm rs-motivo" style="width:138px">' +
          '<option value="">Motivo…</option>' +
          MOTIVOS.map(function (mm) { return '<option' + (mm === m ? ' selected' : '') + '>' + esc(mm) + '</option>'; }).join('') +
          '</select></div>';
      });
      html += '</div>';
      var mm = mermasPorMotivo(week.id);
      var keys = Object.keys(mm);
      if (keys.length) {
        html += '<div class="rs-section"><div class="rs-section-title">📊 Por motivo (' + DAY_NAMES[DAYS.indexOf(mermaDia)] + ')</div>';
        keys.forEach(function (k) {
          html += '<div style="display:flex;align-items:center;gap:8px;margin:6px 0"><div style="flex:1;font-size:12px;font-weight:700">' + esc(k) + '</div><div class="rs-muted">' + mm[k].registros + ' registro(s)</div></div>';
        });
        html += '</div>';
      }
      html += '<div class="rs-btn-row"><button class="rs-btn rs-btn-dark" data-a="merma-copy">Copiar mermas</button></div>';
    }
    panelBody.innerHTML = html;
    panelBody.querySelectorAll('[data-dia]').forEach(function (b) {
      b.addEventListener('click', function () { mermaDia = b.getAttribute('data-dia'); renderPanel(); });
    });
    panelBody.querySelectorAll('.rs-motivo').forEach(function (s) {
      s.addEventListener('change', function () {
        var pid = s.closest('[data-mid]').getAttribute('data-mid');
        setMerma((activeWeek(getState()) || {}).id, pid, mermaDia, s.value);
        toast(s.value ? 'Motivo guardado' : 'Motivo borrado');
        renderPanel();
      });
    });
    var cp = panelBody.querySelector('[data-a="merma-copy"]');
    if (cp) cp.addEventListener('click', function () {
      var rr = resumen(getState()); var wk = (activeWeek(getState()) || {}).id;
      var lines = ['🔥 MERMAS — ' + DAY_NAMES[DAYS.indexOf(mermaDia)] + ' (' + (rr.weekLabel || '') + ')', ''];
      rr.rows.filter(function (x) { return x.perdida > 0; }).forEach(function (x) {
        var m = motivoDe(wk, x.id, mermaDia) || 'sin motivo';
        lines.push('• ' + x.name + ': ' + fmtNum(x.perdida) + ' ' + x.unidad + ' — ' + m + (x.costo != null ? ' (' + L(x.perdida * x.costo) + ')' : ''));
      });
      copiar(lines.join('\n'));
    });
  }

  /* ---------------- 5) RESPALDO ---------------- */
  function renderRespaldo() {
    var st = getState();
    var last = ''; try { last = localStorage.getItem('rs_backup_ultimo') || ''; } catch (e) { }
    var dias = last ? daysBetween(last, todayISO()) : null;
    var u = getUser();
    var html = '';
    html += '<div class="rs-section"><div class="rs-section-title">🗂️ Estado de tus datos</div>' +
      '<div class="rs-muted">Productos: <b>' + (st.products || []).length + '</b> · Semanas guardadas: <b>' + (st.weeks || []).length + '</b></div>' +
      '<div class="rs-muted" style="margin-top:4px">Último respaldo: <b>' + (last ? (dias === 0 ? 'hoy' : 'hace ' + dias + ' días') : 'nunca') + '</b>' + (last ? ' (' + esc(last) + ')' : '') + '</div>' +
      '<div class="rs-muted" style="margin-top:8px">Dispositivo: <b>' + esc(u.deviceLabel || 'este teléfono') + '</b> · Nombre: <b>' + esc(u.name || 'sin nombre') + '</b> · Rol: <b>' + esc(u.role) + '</b></div>' +
      '</div>';
    html += '<div class="rs-section"><div class="rs-section-title">⬇️ Descargar</div>' +
      '<div class="rs-btn-row">' +
      '<button class="rs-btn rs-btn-primary" data-a="backup-json">Respaldo completo (.json)</button>' +
      '<button class="rs-btn rs-btn-ghost" data-a="backup-csv">Todo a Excel (CSV)</button>' +
      '</div><div class="rs-muted" style="margin-top:8px">El .json sirve para restaurar la app completa. El CSV es para revisar en Excel.</div></div>';
    html += '<div class="rs-section"><div class="rs-section-title">⬆️ Restaurar</div>' +
      '<div class="rs-btn-row"><button class="rs-btn rs-btn-ghost" data-a="restore">Restaurar desde archivo .json</button>' +
      '<input type="file" accept=".json,application/json" id="rs-restore-file" style="display:none"></div>' +
      '<div class="rs-muted" style="margin-top:8px">Reemplaza los datos actuales por los del respaldo. Úsalo solo en un teléfono nuevo o para deshacer un error.</div></div>';
    html += '<div class="rs-section"><div class="rs-section-title">☁️ Sincronización en la nube</div>' +
      '<div class="rs-muted">La app ya trae sincronización en vivo (botón <b>En Vivo</b>): pega ahí la URL de Firebase para que varios teléfonos trabajen juntos. Si no la configuras, la app funciona solo en este teléfono.</div></div>';
    panelBody.innerHTML = html;
    panelBody.querySelector('[data-a="backup-json"]').addEventListener('click', descargarRespaldo);
    panelBody.querySelector('[data-a="backup-csv"]').addEventListener('click', function () {
      var rr = resumen(getState());
      var rows = [['Producto', 'Categoría', 'Unidad', 'Mínimo', 'Inicial', 'Entradas', 'Merma', 'Final', 'Venta', 'Costo L', 'Precio L', 'Proveedor', 'Valor final L', 'Costo venta L', 'Costo merma L']];
      rr.rows.forEach(function (x) {
        rows.push([x.name, x.categoria, x.unidad, x.minStock, x.inicial ?? '', x.entradas, x.perdida, x.final ?? '', x.venta ?? '', x.costo ?? '', x.precio ?? '', x.proveedor, x.valorFinal ?? '', x.valorVenta ?? '', x.valorMerma ?? '']);
      });
      descargar('inventario_cafe_completo_' + todayISO() + '.csv', toCSV(rows), 'text/csv');
    });
    panelBody.querySelector('[data-a="restore"]').addEventListener('click', function () { $('#rs-restore-file').click(); });
    $('#rs-restore-file').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0]; if (!f) return;
      rsConfirm('¿Reemplazar los datos actuales por el respaldo "' + f.name + '"?', 'Restaurar').then(function (ok) { if (ok) restaurarRespaldo(f); });
    });
  }

  /* ---------------- 6) AJUSTES ---------------- */
  function renderAjustes() {
    var cfg = getCfg(); var u = getUser();
    var perm = permisoNotif();
    var html = '';
    // PIN
    html += '<div class="rs-section"><div class="rs-section-title">🔐 PIN de administrador</div>' +
      '<div class="rs-muted" style="margin-bottom:8px">' + (cfg.pinHash ? 'PIN activo: al abrir la app en modo admin se pedirá cada vez.' : 'Sin PIN: cualquiera entra en modo administrador. Recomendado activarlo.') + '</div>' +
      '<div class="rs-field"><label>Nuevo PIN (4–8 dígitos)</label><input class="rs-input" id="rs-pin-new" type="password" inputmode="numeric" maxlength="8" placeholder="Ej. 1234"></div>' +
      '<div class="rs-field"><label>Confirmar PIN</label><input class="rs-input" id="rs-pin-confirm" type="password" inputmode="numeric" maxlength="8" placeholder="Repetir"></div>' +
      '<div class="rs-btn-row"><button class="rs-btn rs-btn-primary rs-btn-sm" data-a="pin-save">' + (cfg.pinHash ? 'Cambiar PIN' : 'Activar PIN') + '</button>' +
      (cfg.pinHash ? '<button class="rs-btn rs-btn-ghost rs-btn-sm" data-a="pin-lock">Bloquear ahora</button><button class="rs-btn rs-btn-danger rs-btn-sm" data-a="pin-remove">Quitar PIN</button>' : '') +
      '</div><div class="rs-muted" style="margin-top:8px">El PIN se guarda cifrado (SHA-256). También se solicita en cualquier enlace de administrador.</div></div>';
    // Conteo a ciegas
    html += '<div class="rs-section"><div class="rs-section-title">🕶️ Conteo a ciegas</div>' +
      toggleHTML('ciego', cfg.ciego, 'Ocultar cantidades anteriores', 'Oculta la referencia “Ant: N” y el botón “Copiar anterior a vacíos” para que el empleado cuente lo que ve, sin copiar el número de ayer.') +
      '</div>';
    // Notificaciones
    html += '<div class="rs-section"><div class="rs-section-title">🔔 Notificaciones</div>' +
      '<div class="rs-muted" style="margin-bottom:6px">Permiso: <b>' + (perm === 'granted' ? 'concedido ✔' : perm === 'denied' ? 'bloqueado ✕' : perm === 'unsupported' ? 'no disponible en este navegador' : 'sin pedir') + '</b>' +
      (perm === 'unsupported' ? ' — en iPhone necesitas iOS 16.4+ e instalar la app en pantalla de inicio.' : '') + '</div>' +
      toggleHTML('notif', cfg.notifEnabled, 'Recordatorio diario por la noche', 'Si quedan productos sin contar o hay alertas de stock, te avisa a la hora elegida.') +
      '<div class="rs-field" style="margin-top:8px"><label>Hora del recordatorio</label><input class="rs-input rs-input-sm" id="rs-notif-hora" type="time" value="' + esc(cfg.notifHora || '20:00') + '" style="width:140px"></div>' +
      '<div class="rs-btn-row"><button class="rs-btn rs-btn-dark rs-btn-sm" data-a="notif-test">Probar aviso</button></div></div>';
    // Avisos app
    html += '<div class="rs-section"><div class="rs-section-title">⚙️ General</div>' +
      toggleHTML('upd', cfg.avisoActualizacion, 'Avisar cuando hay versión nueva', 'Muestra un aviso para actualizar la app sin quedar con versiones viejas.') +
      toggleHTML('backup', cfg.respaldoSemanal, 'Recordar el respaldo cada semana', 'Aviso cuando pasan 7 días sin descargar una copia de seguridad.') +
      '</div>';
    // Acerca
    html += '<div class="rs-section"><div class="rs-section-title">ℹ️ Acerca de</div>' +
      '<div class="rs-muted">Mejoras Rancho Sofía <b>v1.0</b> sobre Inventario Café v2.4.<br>Nombre en este dispositivo: <b>' + esc(u.name || '(sin nombre)') + '</b></div>' +
      '<div class="rs-btn-row" style="margin-top:8px"><button class="rs-btn rs-btn-ghost rs-btn-sm" data-a="name-edit">Cambiar mi nombre</button></div></div>';
    panelBody.innerHTML = html;

    bindToggle('ciego', function (v) { var c = getCfg(); c.ciego = v; saveCfg(c); aplicarCiego(); toast(v ? 'Conteo a ciegas activado' : 'Conteo a ciegas desactivado'); });
    bindToggle('notif', function (v) {
      var c = getCfg();
      if (v) {
        pedirPermisoNotif().then(function (p) {
          c.notifEnabled = true; saveCfg(c);
          if (p === 'granted') toast('Recordatorios activados');
          else toast(p === 'unsupported' ? 'Este navegador no permite avisos' : 'Permiso no concedido — actívalo en el navegador');
          renderPanel();
        });
      } else { c.notifEnabled = false; saveCfg(c); toast('Recordatorios desactivados'); }
    });
    bindToggle('upd', function (v) { var c = getCfg(); c.avisoActualizacion = v; saveCfg(c); toast(v ? 'Avisos activados' : 'Avisos desactivados'); });
    bindToggle('backup', function (v) { var c = getCfg(); c.respaldoSemanal = v; saveCfg(c); toast(v ? 'Recordatorio semanal activado' : 'Recordatorio semanal desactivado'); });

    $('#rs-notif-hora').addEventListener('change', function () { var c = getCfg(); c.notifHora = this.value || '20:00'; saveCfg(c); });
    panelBody.querySelector('[data-a="notif-test"]').addEventListener('click', function () {
      pedirPermisoNotif().then(function (p) {
        if (p !== 'granted') { toast('Sin permiso de notificaciones en este navegador'); return; }
        enviarNotif('☕ Rancho Sofía · Prueba', 'Si ves este mensaje, los avisos funcionan.').then(function (ok) { toast(ok ? 'Aviso enviado' : 'El navegador no mostró el aviso'); });
      });
    });
    panelBody.querySelector('[data-a="pin-save"]').addEventListener('click', function () {
      var pin = ($('#rs-pin-new').value || '').trim(); var c2 = ($('#rs-pin-confirm').value || '').trim();
      if (!/^\d{4,8}$/.test(pin)) { toast('El PIN debe tener 4 a 8 dígitos'); return; }
      if (pin !== c2) { toast('Los PIN no coinciden'); return; }
      var salt = randSalt();
      sha256(salt + '::' + pin).then(function (h) {
        var c = getCfg(); c.pinSalt = salt; c.pinHash = h; saveCfg(c);
        try { sessionStorage.setItem(SESSION_PIN, h); } catch (e) { }
        // el PIN queda solo cifrado: no se guarda en texto plano ni se sincroniza
        limpiarPinEnClaro();
        toast('PIN activado ✔');
        renderPanel();
      });
    });
    var btnLock = panelBody.querySelector('[data-a="pin-lock"]');
    if (btnLock) btnLock.addEventListener('click', cerrarSesionAdmin);
    var btnRm = panelBody.querySelector('[data-a="pin-remove"]');
    if (btnRm) btnRm.addEventListener('click', function () {
      rsConfirm('¿Quitar el PIN? Cualquiera podrá entrar en modo administrador.', 'Quitar').then(function (ok) {
        if (!ok) return;
        var c = getCfg(); c.pinHash = null; c.pinSalt = null; saveCfg(c);
        patchState(function (st) { st.adminPin = ''; });
        try { sessionStorage.removeItem(SESSION_PIN); } catch (e) { }
        toast('PIN desactivado'); renderPanel();
      });
    });
    panelBody.querySelector('[data-a="name-edit"]').addEventListener('click', function () {
      var ov = el('div', 'rs-overlay rs-open'); ov.style.zIndex = '2147482900';
      ov.innerHTML = '<div class="rs-panel" style="align-self:center;height:auto;max-width:340px;border-radius:18px;padding:16px;transform:none">' +
        '<div style="font-weight:800;margin-bottom:8px">Tu nombre</div>' +
        '<input class="rs-input" id="rs-name-in" placeholder="Ej. Sofía" value="' + esc(u.name || '') + '">' +
        '<div class="rs-btn-row" style="justify-content:flex-end;margin-top:10px"><button class="rs-btn rs-btn-ghost rs-btn-sm" data-x>Cancelar</button><button class="rs-btn rs-btn-primary rs-btn-sm" data-ok>Guardar</button></div></div>';
      document.body.appendChild(ov);
      var done = function () { ov.remove(); };
      ov.querySelector('[data-x]').addEventListener('click', done);
      ov.querySelector('[data-ok]').addEventListener('click', function () { setUser({ name: $('#rs-name-in').value.trim() }); done(); toast('Nombre guardado'); renderPanel(); });
      ov.addEventListener('click', function (e) { if (e.target === ov) done(); });
    });
  }

  function toggleHTML(id, checked, label, sub) {
    return '<div class="rs-toggle"><div><div class="rs-t-label">' + esc(label) + '</div><div class="rs-t-sub">' + esc(sub) + '</div></div>' +
      '<label class="rs-switch"><input type="checkbox" id="rs-tg-' + id + '"' + (checked ? ' checked' : '') + '><span class="rs-slider"></span></label></div>';
  }
  function bindToggle(id, fn) {
    var inp = $('#rs-tg-' + id); if (!inp) return;
    inp.addEventListener('change', function () { fn(inp.checked); });
  }

  /* ---------------- FAB ---------------- */
  function crearFab() {
    if ($('#rs-fab')) return;
    var b = el('button', 'rs-fab'); b.id = 'rs-fab';
    b.setAttribute('aria-label', 'Abrir herramientas del inventario');
    b.innerHTML = '<span class="rs-fab-spark">✦</span><span>Mejoras</span><span class="rs-fab-badge" id="rs-fab-badge" style="display:none">0</span>';
    b.addEventListener('click', function () { abrirPanel(); });
    document.body.appendChild(b);
  }
  function actualizarBadge() {
    var badge = $('#rs-fab-badge'); if (!badge) return;
    var st = getState(); if (!st) { badge.style.display = 'none'; return; }
    var r = resumen(st);
    var pend = (r.alertas || 0) + (r.sinCosto ? 1 : 0) * 0;
    if (pend > 0) { badge.textContent = pend > 99 ? '99+' : String(pend); badge.style.display = 'inline-flex'; }
    else badge.style.display = 'none';
  }

  /* ---------------- arranque ---------------- */
  function refreshAll() {
    evaluarGate(); aplicarCiego(); crearFab(); actualizarBadge();
    if (panelAbierto()) renderPanel();
  }

  function limpiarPinEnClaro() {
    try {
      var st = getState(); var c = getCfg();
      if (st && c.pinHash && st.adminPin) {
        st.adminPin = '';
        localStorage.setItem(STATE_KEY, JSON.stringify(st));
      }
    } catch (e) { }
  }

  function init() {
    try {
      limpiarPinEnClaro();
      crearFab();
      evaluarGate();
      aplicarCiego();
      actualizarBadge();
      configurarActualizaciones();
      setTimeout(recordarRespaldo, 9000);
      setInterval(recordarRespaldo, 5 * 60 * 1000);
      setInterval(revisarRecordatorio, 30000);
      setTimeout(revisarRecordatorio, 5000);
      setInterval(function () { aplicarCiego(); actualizarBadge(); evaluarGate(); }, 4000);
      window.addEventListener('storage', function (e) { if (!e.key || e.key === STATE_KEY || e.key === USER_KEY) { actualizarBadge(); if (panelAbierto()) renderPanel(); } });
      // La primera vez que haya datos capturados, evaluar el recordatorio de respaldo
      var vistoDatos = false;
      setInterval(function () {
        if (vistoDatos) return;
        var st = getState();
        if (st && (st.weeks || []).some(function (w) { return w.records && Object.keys(w.records).length > 0; })) {
          vistoDatos = true; recordarRespaldo();
        }
      }, 5000);
      // Escuchar mensajes del service worker (clic en notificación)
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.addEventListener('message', function (ev) {
          if (ev.data && ev.data.type === 'NOTIFICATION_CLICK') { /* la app base ya maneja el foco */ }
        });
      }
    } catch (e) { console.warn('Mejoras: error al iniciar', e); }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  // Exponer utilidades para pruebas/diagnóstico
  window.RSMejoras = {
    abrir: abrirPanel, cerrar: cerrarPanel, resumen: function () { var st = getState(); return st ? resumen(st) : null; },
    cierreTexto: cierreTexto, comprasTexto: comprasTexto, getCfg: getCfg, saveCfg: saveCfg,
    descargarRespaldo: descargarRespaldo, evaluarGate: evaluarGate, hoy: todayISO
  };
})();
