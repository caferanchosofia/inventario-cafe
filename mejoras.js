/* ============================================================
   Rancho Sofía · Capa de mejoras v2.0
   Se integra a la app SIN modificar el código compilado.

   Incluye:
   1. PIN de administrador (SHA-256 + salt, anti fuerza bruta)
   2. Permisos por rol (admin / empleado)
   3. Cierre del día (WhatsApp / PDF / Excel)
   4. Costos en Lempiras + valor del inventario
   5. Compras por proveedor
   6. Mermas con motivo (sincronizadas como actividad)
   7. Respaldos / restauración
   8. Análisis y proyección de compra
   9. Configuración compartida CIFRADA (AES-GCM con PIN del equipo)
  10. Conteo a ciegas, notificaciones locales, aviso de actualización
   ============================================================ */
(function () {
  'use strict';

  var STATE_KEY = 'inventario_cafe_pwa_v1';
  var USER_KEY = 'inventario_cafe_user_v1';
  var CLOUD_URL_KEY = 'inventario_cafe_cloud_url_v1';
  var CFG_KEY = 'rs_cfg_v1';
  var MERMA_KEY = 'rs_mermas_v1';
  var SESSION_PIN = 'rs_pin_ok_v1';
  var NOTIF_SENT = 'rs_notif_sent_v1';

  var DAYS = ['lun', 'mar', 'mie', 'jue', 'vie', 'sab', 'dom'];
  var DAY_NAMES = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
  var MOTIVOS_DEF = ['Derrame', 'Vencido / Caducado', 'Producto dañado', 'Error de preparación', 'Faltante / Robo', 'Muestra o regalo', 'Otro'];

  /* Motivos de merma configurables.
     Se guardan en la configuración del equipo (cfg.motivos) para que viajen
     a todos los teléfonos con el resto de la configuración compartida. */
  function motivos() {
    var c = getCfg();
    var m = c && c.motivos;
    if (!Array.isArray(m) || !m.length) return MOTIVOS_DEF.slice();
    return m;
  }
  // Compatibilidad: código antiguo que use MOTIVOS directamente
  var MOTIVOS = MOTIVOS_DEF;
  var CFG_PATH = 'inventario-cafe-extra/config_v1';
  var TEAM_ITER = 120000;

  var CFG_DEFAULT = {
    costos: {}, precios: {}, proveedores: {}, fijados: {},
    pinHash: null, pinSalt: null,
    pinEquipo: null,
    avisoActualizacion: true, respaldoSemanal: true,
    ciego: false, notifHora: '20:00', notifEnabled: false,
    bloqueo: null,
    permisos: { cierre: false, compras: true, mermas: true, costos: false, respaldo: false, ajustes: false },
    motivos: null
  };

  /* ---------------- utilidades ---------------- */
  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function num(v) { if (v === null || v === undefined || v === '') return null; var n = typeof v === 'number' ? v : parseFloat(String(v).replace(',', '.')); return isFinite(n) ? n : null; }
  var fmtL = new Intl.NumberFormat('es-HN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  function L(n) { return 'L ' + fmtL.format(n || 0); }
  function fmtNum(n) { return new Intl.NumberFormat('es-HN', { maximumFractionDigits: 2 }).format(n || 0); }
  function todayISO() { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function daysBetween(aISO, bISO) { var a = new Date(aISO + 'T00:00:00'), b = new Date(bISO + 'T00:00:00'); return Math.round((b - a) / 86400000); }
  function readJSON(k, d) { try { var r = localStorage.getItem(k); return r ? JSON.parse(r) : d; } catch (e) { return d; } }
  function writeJSON(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }

  function getState() { return readJSON(STATE_KEY, null); }
  function getCfg() { var c = readJSON(CFG_KEY, {}) || {}; var out = {}; for (var k in CFG_DEFAULT) out[k] = (k in c) ? c[k] : CFG_DEFAULT[k]; return out; }
  function saveCfg(c, sinNube) { writeJSON(CFG_KEY, c); if (!sinNube) programarPush(); }
  function getUser() { return readJSON(USER_KEY, { deviceId: 'dev', name: '', role: 'admin', deviceLabel: 'PC' }); }
  function setUser(patch) { var u = getUser(); for (var k in patch) u[k] = patch[k]; writeJSON(USER_KEY, u); return u; }

  function esAdmin() { try { return getUser().role === 'admin'; } catch (e) { return true; } }
  function permisos() { return getCfg().permisos || CFG_DEFAULT.permisos; }
  function puede(tab) {
    if (esAdmin()) return true;
    if (tab === 'login') return true;          // pantalla informativa del empleado
    return !!permisos()[tab];                  // todo lo demás depende de los permisos
  }

  function activeWeek(st) {
    if (!st || !st.weeks || !st.weeks.length) return null;
    var w = st.weeks.filter(function (x) { return x.id === st.activeWeekId; })[0];
    return w || st.weeks[st.weeks.length - 1];
  }
  function dayIndexFor(week) {
    if (!week || !week.startDate) return 0;
    var d = daysBetween(week.startDate, todayISO());
    return d < 0 ? 0 : d > 6 ? 6 : d;
  }
  function recOf(week, pid) { return (week && week.records && week.records[pid]) || {}; }
  function productMap(st) { var m = {}; (st && st.products || []).forEach(function (p) { m[p.id] = p; }); return m; }

  /* ---------------- cálculo semanal ---------------- */
  function computeRows(st) {
    var week = activeWeek(st); if (!week) return [];
    var cfg = getCfg();
    return (st.products || []).filter(function (p) { return p.active !== false; }).map(function (p) {
      var r = recOf(week, p.id);
      var inicial = num(r.inicial), entradas = num(r.entradas) || 0, perdida = num(r.perdida) || 0;
      var final = null;
      for (var i = 0; i < DAYS.length; i++) { var v = num(r[DAYS[i]]); if (v !== null) final = v; }
      var contado = final !== null;
      var venta = (inicial !== null && contado) ? Math.max(0, inicial + entradas - perdida - final) : null;
      var minStock = num(p.minStock) || 0;
      var costo = num(cfg.costos[p.id]), precio = num(cfg.precios[p.id]);
      var estado = !contado ? '' : (final <= 0 ? 'agotado' : (final <= minStock ? 'bajo' : 'ok'));
      return {
        id: p.id, name: p.name, unidad: p.unit || 'Unidad', categoria: p.category, minStock: minStock,
        inicial: inicial, entradas: entradas, perdida: perdida, final: final, contado: contado,
        venta: venta, estado: estado, costo: costo, precio: precio, proveedor: cfg.proveedores[p.id] || '',
        valorFinal: contado && costo !== null ? final * costo : null,
        valorMerma: costo !== null ? perdida * costo : null,
        valorVenta: venta !== null && costo !== null ? venta * costo : null
      };
    });
  }

  function resumen(st) {
    var rows = computeRows(st); var week = activeWeek(st) || {};
    var r = { week: week, weekLabel: week.dateLabel || '', rows: rows, contados: 0, total: rows.length,
      ventaUds: 0, ventaValor: 0, valorInv: 0, mermaUds: 0, mermaValor: 0, alertas: 0, agotados: 0, bajos: 0,
      conCosto: 0, pedido: [], pedidoValor: 0, sinContar: 0 };
    rows.forEach(function (x) {
      if (x.contado) r.contados++; else r.sinContar++;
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
    if (!motivo) delete m[weekId][pid][day]; else m[weekId][pid][day] = motivo;
    if (!Object.keys(m[weekId][pid]).length) delete m[weekId][pid];
    writeJSON(MERMA_KEY, m);
    // Registrar en la bitácora de actividad compartida (la sincroniza la app base)
    try {
      var st = getState(); if (!st) return;
      var pm = productMap(st), p = pm[pid];
      st.activity = st.activity || [];
      st.activity.unshift({
        id: 'merma-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
        type: 'merma-motive', userName: getUser().name || 'Equipo',
        productName: p ? p.name : pid, fieldLabel: 'Motivo de merma',
        value: (motivo || 'sin motivo') + ' (' + DAY_NAMES[DAYS.indexOf(day)] + ')', timestamp: Date.now()
      });
      st.activity = st.activity.slice(0, 80);
      localStorage.setItem(STATE_KEY, JSON.stringify(st));
    } catch (e) { }
  }
  function motivoDe(weekId, pid, day) { var m = getMermas(); return (m[weekId] && m[weekId][pid] && m[weekId][pid][day]) || ''; }

  /* ---------------- Guardián de seguridad del PIN ----------------
     La app base (app.js) publica el estado completo por MQTT en un broker
     PÚBLICO, e incluye el PIN de administrador en texto plano. Cualquiera
     que conozca el nombre de la sala puede leerlo.

     Estrategia: interceptar localStorage.setItem para que CUALQUIER escritura
     del estado salga sin adminPin. Así, aunque la app base lo vuelva a poner
     en memoria, lo que se guarda (y de donde se publica) ya no lo lleva.
     El PIN real sigue funcionando porque la verificación local usa
     cfg.pinHash (SHA-256) y nunca este campo.
  ------------------------------------------------------------------ */
  function blindarEstado() {
    try {
      if (window.__rsPinGuard) return true;
      var orig = localStorage.setItem.bind(localStorage);
      localStorage.setItem = function (k, v) {
        try {
          if (k === STATE_KEY && typeof v === 'string' && v.indexOf('adminPin') !== -1) {
            var o = JSON.parse(v);
            if (o && typeof o === 'object' && o.adminPin) {
              o.adminPin = '';
              v = JSON.stringify(o);
            }
          }
        } catch (e) { /* si no se puede parsear, se deja igual */ }
        return orig(k, v);
      };
      window.__rsPinGuard = true;
      return true;
    } catch (e) { return false; }
  }

  function limpiarPinDelEstado() {
    try {
      var st = getState();
      if (!st || st.adminPin === '' || st.adminPin == null) return false;
      st.adminPin = '';
      localStorage.setItem(STATE_KEY, JSON.stringify(st));
      return true;
    } catch (e) { return false; }
  }

  function mermasPorMotivo(weekId) {
    var m = getMermas(), st = getState(), out = {};
    if (!st) return out;
    var pm = productMap(st);
    for (var pid in (m[weekId] || {})) for (var day in m[weekId][pid]) {
      var motivo = m[weekId][pid][day], p = pm[pid];
      if (!p) continue;
      out[motivo] = out[motivo] || { motivo: motivo, registros: 0, productos: {} };
      out[motivo].registros++; out[motivo].productos[pid] = true;
    }
    return out;
  }

  /* ---------------- toasts y confirmación ---------------- */
  var toastEl = null, toastTimer = null;
  function toast(msg) {
    if (!toastEl) { toastEl = el('div', 'rs-toast'); capa().appendChild(toastEl); }
    toastEl.textContent = msg; toastEl.classList.add('rs-show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('rs-show'); }, 2600);
  }
  function rsConfirm(msg, okText) {
    return new Promise(function (resolve) {
      var ov = el('div', 'rs-overlay rs-open'); ov.style.zIndex = '2147482900';
      ov.innerHTML = '<div class="rs-panel" style="align-self:center;height:auto;max-width:360px;border-radius:18px;padding:18px;transform:none">' +
        '<div style="font-size:14px;font-weight:800;margin-bottom:8px">Confirmar</div>' +
        '<div class="rs-muted" style="font-size:13px;margin-bottom:14px">' + esc(msg) + '</div>' +
        '<div class="rs-btn-row" style="justify-content:flex-end"><button class="rs-btn rs-btn-ghost rs-btn-sm" data-rs-x>Cancelar</button>' +
        '<button class="rs-btn rs-btn-primary rs-btn-sm" data-rs-ok>' + esc(okText || 'Continuar') + '</button></div></div>';
      capa().appendChild(ov);
      function done(v) { ov.remove(); resolve(v); }
      ov.querySelector('[data-rs-ok]').addEventListener('click', function () { done(true); });
      ov.querySelector('[data-rs-x]').addEventListener('click', function () { done(false); });
      ov.addEventListener('click', function (e) { if (e.target === ov) done(false); });
    });
  }

  /* ---------------- hash / cifrado ---------------- */
  function hex(buf) { return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); }
  function randSalt() { var a = new Uint8Array(16); if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(a); else for (var i = 0; i < 16; i++) a[i] = Math.floor(Math.random() * 256); return hex(a.buffer); }
  function sha256(s) {
    if (window.crypto && crypto.subtle && crypto.subtle.digest) return crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)).then(hex);
    var h = 5381; for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
    return Promise.resolve('fallback:' + h.toString(16));
  }
  function b64(buf) { var b = new Uint8Array(buf), s = ''; for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s); }
  function unb64(str) { var bin = atob(str), out = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; }
  function derivarLlave(pin, saltB64) {
    if (!(window.crypto && crypto.subtle)) return Promise.reject(new Error('sin crypto'));
    var salt = unb64(saltB64);
    return crypto.subtle.importKey('raw', new TextEncoder().encode(String(pin)), { name: 'PBKDF2' }, false, ['deriveKey'])
      .then(function (base) {
        return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: salt, iterations: TEAM_ITER, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      });
  }
  function cifrarCfg(obj, pinEquipo) {
    var salt = crypto.getRandomValues(new Uint8Array(16));
    var iv = crypto.getRandomValues(new Uint8Array(12));
    return derivarLlave(pinEquipo, b64(salt)).then(function (key) {
      return crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, new TextEncoder().encode(JSON.stringify(obj)));
    }).then(function (ct) {
      return { v: 1, alg: 'AES-GCM', salt: b64(salt), iv: b64(iv), data: b64(ct), updatedAt: Date.now() };
    });
  }
  function descifrarCfg(pack, pinEquipo) {
    if (!pack || !pack.data) return Promise.reject(new Error('vacío'));
    return derivarLlave(pinEquipo, pack.salt).then(function (key) {
      return crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(pack.iv) }, key, unb64(pack.data));
    }).then(function (pt) { return JSON.parse(new TextDecoder().decode(pt)); });
  }

  /* ---------------- configuración compartida (Firebase RTDB, cifrada) ---------------- */
  function cloudUrl() { try { return (localStorage.getItem(CLOUD_URL_KEY) || '').replace(/\/$/, ''); } catch (e) { return ''; } }
  function cfgCompartible() {
    var c = getCfg();
    return {
      costos: c.costos || {},
      precios: c.precios || {},
      proveedores: c.proveedores || {},
      permisos: c.permisos || {},
      motivos: Array.isArray(c.motivos) ? c.motivos : null,
      updatedAt: Date.now()
    };
  }
  function fusionarRemoto(rem) {
    if (!rem || typeof rem !== 'object') return false;
    var c = getCfg(), cambio = false;
    function mergeMaps(local, remote) {
      var out = {}, k, n = 0;
      local = local || {};
      for (k in local) out[k] = local[k];
      for (k in (remote || {})) if (JSON.stringify(out[k]) !== JSON.stringify(remote[k])) { out[k] = remote[k]; n++; }
      return { map: out, n: n };
    }
    var a = mergeMaps(c.costos, rem.costos); c.costos = a.map; cambio = cambio || a.n > 0;
    var b = mergeMaps(c.precios, rem.precios); c.precios = b.map; cambio = cambio || b.n > 0;
    var p = mergeMaps(c.proveedores, rem.proveedores); c.proveedores = p.map; cambio = cambio || p.n > 0;
    if (rem.permisos && typeof rem.permisos === 'object') {
      var per = {}, k2;
      var base = c.permisos || {};
      for (k2 in base) per[k2] = base[k2];
      for (k2 in rem.permisos) if (!!per[k2] !== !!rem.permisos[k2]) { per[k2] = !!rem.permisos[k2]; cambio = true; }
      c.permisos = per;
    }
    // Los motivos de merma también viajan con el equipo
    if (Array.isArray(rem.motivos) && rem.motivos.length) {
      var locals = (Array.isArray(c.motivos) && c.motivos.length ? c.motivos : MOTIVOS_DEF);
      if (JSON.stringify(locals) !== JSON.stringify(rem.motivos)) {
        c.motivos = rem.motivos.slice();
        cambio = true;
      }
    }
    if (cambio) saveCfg(c, true);
    return cambio;
  }
  function subirCfgNube() {
    var base = cloudUrl(), c = getCfg();
    if (!base || !esAdmin()) return Promise.resolve('sin-url');
    if (!c.pinEquipo) return Promise.resolve('sin-pin');
    return cifrarCfg(cfgCompartible(), c.pinEquipo)
      .then(function (pack) {
        return fetch(base + '/' + CFG_PATH + '.json', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(pack) });
      })
      .then(function (r) { return r && r.ok ? 'ok' : 'error'; }).catch(function () { return 'error'; });
  }
  function bajarCfgNube() {
    var base = cloudUrl(), c = getCfg();
    if (!base) return Promise.resolve('sin-url');
    if (!c.pinEquipo) return Promise.resolve('sin-pin');
    return fetch(base + '/' + CFG_PATH + '.json', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { return j && j.data ? descifrarCfg(j, c.pinEquipo) : null; })
      .then(function (rem) { return rem ? fusionarRemoto(rem) : false; })
      .catch(function () { return false; });
  }
  var nubeTimer = null;
  function programarPush() {
    if (!esAdmin() || !cloudUrl() || !getCfg().pinEquipo) return;
    clearTimeout(nubeTimer);
    nubeTimer = setTimeout(function () { subirCfgNube().then(function (r) { if (r === 'ok') toast('Configuración compartida'); }); }, 2500);
  }

  /* ---------------- Diagnóstico de la nube ---------------- */
  // Prueba REAL contra Firebase/RTDB y devuelve el error verdadero.
  function diagNube(url) {
    var base = String(url || cloudUrl() || '').trim().replace(/\/$/, '');
    if (!base) return Promise.resolve({ ok: false, msg: 'No hay URL configurada.' });
    if (!/^https:\/\/[a-z0-9-]+\.(firebaseio\.com|firebasedatabase\.app)$/i.test(base)) {
      return Promise.resolve({ ok: false, msg: 'URL inválida. Debe verse como https://algo-default-rtdb.firebaseio.com (o .firebasedatabase.app).' });
    }
    var t0 = Date.now();
    return fetch(base + '/.json?shallow=true', { cache: 'no-store' })
      .then(function (r) {
        var ms = Date.now() - t0;
        if (r.ok) return { ok: true, msg: 'Conectado en ' + ms + ' ms. Las reglas permiten leer.', ms: ms };
        if (r.status === 401) return { ok: false, msg: 'HTTP 401 · Las reglas de la base están cerradas. En Firebase Console → Realtime Database → Reglas, pon: {"rules":{".read":true,".write":true}} (o restringe por usuario).' };
        if (r.status === 403) return { ok: false, msg: 'HTTP 403 · Permiso denegado. Revisa las reglas de Realtime Database.' };
        if (r.status === 404) return { ok: false, msg: 'HTTP 404 · La base no existe en esa URL. Copia la URL exacta desde Firebase Console → Realtime Database.' };
        if (r.status === 402) return { ok: false, msg: 'HTTP 402 · La base está deshabilitada o suspendida por falta de pago (plan Blaze).' };
        return { ok: false, msg: 'HTTP ' + r.status + ' · La base respondió, pero rechazó la lectura.' };
      })
      .catch(function (e) {
        return { ok: false, msg: 'No se pudo contactar la base. Revisa que la URL sea correcta y que haya internet. (' + (e && e.message ? e.message : 'error de red') + ')' };
      });
  }

  function pintarDiag(res) {
    var box = document.getElementById('rs-fb-diag');
    if (!box) return;
    box.className = 'rs-diag ' + (res.ok ? 'rs-diag-ok' : 'rs-diag-mal');
    box.textContent = (res.ok ? '✅ ' : '❌ ') + res.msg;
  }

  /* ---------------- Sala en vivo (MQTT) ---------------- */
  var SALA_KEY = 'inventario_cafe_sala_v1';
  var SALA_DEF = 'rancho-sofia-cafe-inv';
  var BROKER = 'wss://broker.emqx.io:8084/mqtt';
  var TOPIC_ROOT = 'invcafe_v3/';

  function salaActual() {
    try { return (localStorage.getItem(SALA_KEY) || '').replace(/^"|"$/g, '') || SALA_DEF; } catch (e) { return SALA_DEF; }
  }

  function pintarSala(txt, ok) {
    var box = document.getElementById('rs-sala-diag');
    if (!box) return;
    box.className = 'rs-diag ' + (ok === true ? 'rs-diag-ok' : ok === false ? 'rs-diag-mal' : '');
    box.textContent = txt;
  }

  /* Publica la foto del inventario directamente por WebSocket nativo (MQTT 3.1.1).
     No depende de ninguna librería: works aunque app.js la tenga empaquetada.
     Nunca incluye el PIN de administrador. */
  function mqttPublicar(topico, mensaje) {
    return new Promise(function (resolve) {
      var ws, terminado = false;
      var fin = function (r) {
        if (terminado) return; terminado = true;
        try { ws && ws.close(); } catch (e) {}
        resolve(r);
      };
      try {
        ws = new WebSocket(BROKER, ['mqtt']);
        ws.binaryType = 'arraybuffer';
      } catch (e) { resolve('sin-websocket'); return; }

      var temporizador = setTimeout(function () { fin('timeout'); }, 15000);
      var cerrarLimpio = function (r) { clearTimeout(temporizador); fin(r); };

      // Codificadores MQTT 3.1.1 mínimos
      var str = function (s) {
        var bytes = new TextEncoder().encode(s);
        return [bytes.length >> 8, bytes.length & 0xFF].concat(Array.from(bytes));
      };
      var resto = function (n) {
        var out = [];
        do { var d = n % 128; n = Math.floor(n / 128); out.push(n > 0 ? d | 0x80 : d); } while (n > 0);
        return out;
      };

      ws.onopen = function () {
        // CONNECT: protocolo MQTT, nivel 4, clean session, keepalive 30s
        var cid = 'rs-' + Math.random().toString(16).slice(2, 10);
        var variable = str('MQTT').concat([4, 0x02, 0x00, 0x1E]);
        var carga = variable.concat(str(cid));
        ws.send(new Uint8Array([0x10].concat(resto(carga.length), carga)).buffer);
      };

      ws.onmessage = function (ev) {
        var buf = new Uint8Array(ev.data);
        var tipo = buf[0] >> 4;
        if (tipo === 2) {
          // CONNACK
          if (buf.length >= 4 && buf[3] !== 0) { cerrarLimpio('rechazado-' + buf[3]); return; }
          // PUBLISH QoS0 + RETAIN (0x31). QoS0 no lleva packet id ni espera PUBACK.
          var cuerpo = str(topico).concat(Array.from(new TextEncoder().encode(mensaje)));
          var paquete = [0x31].concat(resto(cuerpo.length), cuerpo);
          ws.send(new Uint8Array(paquete).buffer);
          // Confirmar que el socket siga vivo un instante antes de cerrar.
          setTimeout(function () { cerrarLimpio('ok'); }, 900);
        }
      };

      ws.onerror = function () { cerrarLimpio('error-red'); };
      ws.onclose = function () { if (!terminado) cerrarLimpio('cerrado'); };
    });
  }

  function publicarFoto() {
    var st = getState();
    if (!st) return Promise.resolve('sin-datos');
    var topico = TOPIC_ROOT + salaActual() + '/snapshot';
    var payload = {
      v: 3,
      rev: Date.now(),
      activeWeekId: st.activeWeekId || null,
      adminPin: '',
      products: st.products || [],
      weeks: st.weeks || [],
      categories: st.categories || [],
      updatedAt: Date.now(),
      from: 'mejoras'
    };
    return mqttPublicar(topico, JSON.stringify(payload));
  }

  /* ---------------- PIN de administrador ---------------- */
  function pinConfigurado() { return !!getCfg().pinHash; }
  function sesionAutorizada() { try { return sessionStorage.getItem(SESSION_PIN) === getCfg().pinHash; } catch (e) { return false; } }
  function deberiaBloquear() { return pinConfigurado() && getUser().role === 'admin' && !sesionAutorizada(); }

  var gateEl = null;
  function mostrarGate() {
    if (gateEl) return;
    gateEl = el('div', 'rs-gate'); gateEl.id = 'rs-gate';
    gateEl.innerHTML = '<div class="rs-gate-card">' +
      '<img src="./logo-round.png" alt="" class="rs-gate-logo">' +
      '<div class="rs-gate-title">Inventario Café</div>' +
      '<div class="rs-gate-sub">Modo administrador protegido</div>' +
      '<div class="rs-gate-form"><input type="password" inputmode="numeric" autocomplete="off" placeholder="PIN admin" class="rs-input rs-gate-input" id="rs-gate-pin">' +
      '<button class="rs-btn rs-btn-primary" id="rs-gate-go">Entrar</button></div>' +
      '<div class="rs-gate-msg" id="rs-gate-msg"></div>' +
      '<button class="rs-gate-staff" id="rs-gate-staff">Entrar como empleado (solo captura)</button>' +
      '<div class="rs-gate-foot">Si olvidaste el PIN, pídelo al encargado. La sesión de admin dura hasta cerrar el navegador.</div></div>';
    capa().appendChild(gateEl); document.body.style.overflow = 'hidden';
    var input = $('#rs-gate-pin', gateEl);
    setTimeout(function () { try { input.focus(); } catch (e) { } }, 200);
    var intentos = 0;
    function msg(t, bad) { var m = $('#rs-gate-msg', gateEl); m.textContent = t; m.style.color = bad ? '#ef4444' : '#86efac'; }
    function intentar() {
      var c = getCfg(), now = Date.now();
      if (c.bloqueo && c.bloqueo.hasta > now) { msg('Demasiados intentos. Espera ' + Math.ceil((c.bloqueo.hasta - now) / 1000) + ' s.', true); return; }
      sha256(c.pinSalt + '::' + input.value).then(function (h) {
        if (h === c.pinHash) { try { sessionStorage.setItem(SESSION_PIN, c.pinHash); } catch (e) { } cerrarGate(); }
        else {
          intentos++;
          if (intentos >= 5) { c.bloqueo = { hasta: now + 30000 }; saveCfg(c, true); msg('PIN incorrecto. Espera 30 segundos.', true); }
          else msg('PIN incorrecto (' + intentos + '/5).', true);
          input.value = ''; input.focus();
        }
      });
    }
    $('#rs-gate-go', gateEl).addEventListener('click', intentar);
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') intentar(); });
    $('#rs-gate-staff', gateEl).addEventListener('click', function () {
      setUser({ role: 'staff' }); cerrarGate(); toast('Modo empleado activado'); setTimeout(refreshAll, 400);
    });
  }
  function cerrarGate() { if (gateEl) { gateEl.remove(); gateEl = null; } document.body.style.overflow = ''; }
  function evaluarGate() { if (deberiaBloquear()) mostrarGate(); else cerrarGate(); }
  function cerrarSesionAdmin() { try { sessionStorage.removeItem(SESSION_PIN); } catch (e) { } evaluarGate(); toast('Sesión de administrador cerrada'); }

  /* ---------------- cambio de rol vigilado ---------------- */
  var rolBase = null;
  function vigilarRol() {
    var actual = getUser().role;
    if (rolBase === null) { rolBase = actual; return; }
    if (actual === rolBase) return;
    if (actual === 'admin' && !sesionAutorizada() && pinConfigurado()) {
      setUser({ role: 'staff' });
      toast('Para entrar como admin usa el PIN');
      abrirLoginAdmin();
    } else if (actual === 'staff') {
      try { sessionStorage.removeItem(SESSION_PIN); } catch (e) { }
    }
    rolBase = getUser().role;
    if (panelAbierto()) renderPanel();
  }

  /* ---------------- conteo a ciegas ---------------- */
  function aplicarCiego() {
    var c = getCfg();
    document.documentElement.classList.toggle('rs-blind', !!c.ciego);
    $$('input[placeholder^="Ant:"]:not([data-rs-ant])').forEach(function (i) { i.setAttribute('data-rs-ant', i.placeholder); });
    $$('input[data-rs-ant]').forEach(function (i) {
      var want = c.ciego ? '—' : i.getAttribute('data-rs-ant');
      if (i.placeholder !== want) i.placeholder = want;
    });
    $$('button').forEach(function (b) {
      if (/Copiar anterior a vac/.test(b.textContent || '')) b.style.display = c.ciego ? 'none' : '';
    });
  }

  /* ---------------- notificaciones ---------------- */
  function notifSoportadas() { return typeof window !== 'undefined' && 'Notification' in window; }
  function permisoNotif() { try { return notifSoportadas() ? Notification.permission : 'unsupported'; } catch (e) { return 'unsupported'; } }
  function pedirPermisoNotif() {
    if (!notifSoportadas()) return Promise.resolve('unsupported');
    try { return Promise.resolve(Notification.requestPermission()); } catch (e) { return Promise.resolve('denied'); }
  }
  function enviarNotif(titulo, cuerpo) {
    return new Promise(function (resolve) {
      if (!('serviceWorker' in navigator)) { resolve(false); return; }
      navigator.serviceWorker.getRegistration().then(function (reg) {
        if (!reg || typeof reg.showNotification !== 'function') { resolve(false); return; }
        try { reg.showNotification(titulo, { body: cuerpo, icon: './icon-192.png', badge: './icon-192.png', tag: 'rs-aviso', data: { url: './' } }); resolve(true); }
        catch (e) { resolve(false); }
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
    var partes = [];
    if (r.sinContar) partes.push('Faltan ' + r.sinContar + ' productos por contar hoy');
    if (r.alertas) partes.push(r.alertas + ' alertas de stock');
    if (!partes.length) return;
    enviarNotif('☕ Rancho Sofía · Inventario', partes.join(' · ')).then(function (ok) { if (ok) { try { localStorage.setItem(NOTIF_SENT, hoyKey); } catch (e) { } } });
  }

  /* ---------------- banners ---------------- */
  var bannerEl = null;

  /* ------------------------------------------------------------------
     CONTENEDOR AISLADO PARA LO QUE NO ES REACT
     ------------------------------------------------------------------
     Bug encontrado: agregar un nodo nuevo a <body> desde fuera de React
     (el banner de respaldo) hacía que React recibiera la mutación del DOM
     y volviera a dibujar TODA la app, vaciando el formulario de producto
     que el usuario estaba llenando ("se borra lo que he escrito").

     Solución: crear UN contenedor propio al arrancar (una sola vez, antes
     de que el usuario abra ningún formulario) y montar ahí dentro el banner
     y cualquier otro elemento nuestro. React no observa ese subárbol, así
     que sus mutaciones ya no lo despiertan.
  ---------------------------------------------------------------- */
  var capaPropia = null;
  function capa() {
    if (capaPropia && document.body.contains(capaPropia)) return capaPropia;
    capaPropia = document.getElementById('rs-capa');
    if (!capaPropia) {
      capaPropia = el('div', 'rs-capa');
      capaPropia.id = 'rs-capa';
      document.body.appendChild(capaPropia);
    }
    return capaPropia;
  }
  function banner(text, btnText, onClick) {
    if (panelAbierto()) return;
    if (!bannerEl) { bannerEl = el('div', 'rs-banner'); capa().appendChild(bannerEl); }
    bannerEl.innerHTML = '';
    bannerEl.appendChild(el('span', null, esc(text)));
    var b = el('button', 'rs-banner-btn', esc(btnText)); b.addEventListener('click', onClick); bannerEl.appendChild(b);
    var x = el('button', null, '×'); x.style.cssText = 'background:none;border:none;color:#94A3B8;font-size:18px;cursor:pointer;padding:0 2px';
    x.addEventListener('click', ocultarBanner); bannerEl.appendChild(x);
    bannerEl.classList.add('rs-show');
  }
  function ocultarBanner() { if (bannerEl) bannerEl.classList.remove('rs-show'); }

  var swReg = null, controlando = false;
  function configurarActualizaciones() {
    if (!('serviceWorker' in navigator)) return;
    controlando = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (!controlando) { controlando = true; return; }
      if (getCfg().avisoActualizacion) { banner('Se instaló una versión nueva de la app', 'Actualizar ya', function () { location.reload(); }); toast('Versión nueva lista'); }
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
    if (swReg && swReg.waiting && getCfg().avisoActualizacion) {
      banner('Hay una versión nueva de la app', 'Actualizar', function () { try { swReg.waiting.postMessage({ type: 'SKIP_WAITING' }); } catch (e) { location.reload(); } });
    }
  }
  function recordarRespaldo() {
    var c = getCfg();
    if (!c.respaldoSemanal) return;
    var st0 = getState(), conDatos = false;
    try { conDatos = !!(st0 && (st0.weeks || []).some(function (w) { return w.records && Object.keys(w.records).length > 0; })); } catch (e) { }
    if (!conDatos) return;
    var last = null; try { last = localStorage.getItem('rs_backup_ultimo'); } catch (e) { }
    var dias = last ? daysBetween(last, todayISO()) : 99;
    if (dias < 7) return;
    setTimeout(function () {
      if (bannerEl && bannerEl.classList.contains('rs-show')) return;
      banner('Hace ' + (last ? dias + ' días' : 'mucho') + ' que no respaldas', 'Respaldar', descargarRespaldo);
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
    var data = { app: 'inventario-cafe', version: 2.6, exportedAt: new Date().toISOString(),
      categories: st.categories || [], products: st.products || [], weeks: st.weeks || [],
      activeWeekId: st.activeWeekId || null, adminPin: '', mejoras: { cfg: getCfg(), mermas: getMermas() } };
    if (descargar('respaldo_inventario_cafe_' + todayISO() + '.json', JSON.stringify(data, null, 2))) {
      try { localStorage.setItem('rs_backup_ultimo', todayISO()); } catch (e) { }
      toast('Respaldo descargado'); ocultarBanner();
    }
  }
  function restaurarRespaldo(file) {
    var rd = new FileReader();
    rd.onload = function () {
      try {
        var d = JSON.parse(String(rd.result));
        if (!d || !d.products || !d.weeks) throw new Error('formato');
        var st = getState() || {};
        st.categories = d.categories || st.categories;
        st.products = d.products; st.weeks = d.weeks;
        st.activeWeekId = d.activeWeekId || st.activeWeekId;
        localStorage.setItem(STATE_KEY, JSON.stringify(st));
        if (d.mejoras) {
          if (d.mejoras.cfg) writeJSON(CFG_KEY, d.mejoras.cfg);
          if (d.mejoras.mermas) writeJSON(MERMA_KEY, d.mejoras.mermas);
        }
        toast('Respaldo restaurado — recargando…');
        setTimeout(function () { location.reload(); }, 900);
      } catch (e) { toast('Archivo inválido: no es un respaldo de esta app'); }
    };
    rd.readAsText(file);
  }

  /* ---------------- CSV ---------------- */
  function csvEscape(v) { var s = String(v == null ? '' : v); return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
  function toCSV(rows) { return '\ufeff' + rows.map(function (r) { return r.map(csvEscape).join(','); }).join('\r\n'); }
  function parseCSV(text) {
    var rows = [], row = [], cur = '', q = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (q) { if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
      else { if (ch === '"') q = true; else if (ch === ',' || ch === ';' || ch === '\t') { row.push(cur); cur = ''; } else if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; } else if (ch !== '\r') cur += ch; }
    }
    if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
    return rows.filter(function (r) { return r.some(function (c) { return c.trim() !== ''; }); });
  }
  function normName(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim(); }
  function copiar(texto) {
    function fallback() {
      try {
        var ta = document.createElement('textarea'); ta.value = texto; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.focus(); ta.select();
        var ok = document.execCommand('copy'); document.body.removeChild(ta);
        toast(ok ? 'Copiado' : 'No se pudo copiar');
      } catch (e) { toast('No se pudo copiar'); }
    }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(texto).then(function () { toast('Copiado'); }).catch(fallback);
    else fallback();
  }

  /* ============================================================
     PANEL
     ============================================================ */
  var overlay = null, panelBody = null, tabActual = 'cierre';
  var TABS = [
    { id: 'cierre', label: 'Cierre del día' },
    { id: 'costos', label: 'Costos L' },
    { id: 'compras', label: 'Compras' },
    { id: 'mermas', label: 'Mermas' },
    { id: 'analisis', label: 'Análisis' },
    { id: 'respaldo', label: 'Respaldo' },
    { id: 'ajustes', label: 'Ajustes' }
  ];
  var SUBS = { cierre: 'RESUMEN DEL DÍA', costos: 'COSTOS Y VALOR EN LEMPIRAS', compras: 'PEDIDO SUGERIDO', mermas: 'MOTIVOS DE PÉRDIDA', analisis: 'CONSUMO Y PROYECCIÓN', respaldo: 'COPIAS DE SEGURIDAD', ajustes: 'SEGURIDAD Y AVISOS', login: 'MODO EMPLEADO' };

  function crearPanel() {
    if (overlay) return;
    overlay = el('div', 'rs-overlay'); overlay.id = 'rs-overlay';
    overlay.innerHTML = '<div class="rs-panel" role="dialog" aria-label="Herramientas del inventario">' +
      '<div class="rs-head"><div class="rs-head-top">' +
      '<img src="./logo-round.png" class="rs-head-logo" alt="">' +
      '<div><div class="rs-head-title">Rancho Sofía · Mejoras</div><div class="rs-head-sub" id="rs-head-sub">RESUMEN DEL DÍA</div></div>' +
      '<button class="rs-close" id="rs-close" aria-label="Cerrar">✕</button></div>' +
      '<div class="rs-tabs"></div></div><div class="rs-body" id="rs-body"></div></div>';
    capa().appendChild(overlay);
    panelBody = $('#rs-body', overlay);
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
    crearPanel(); ocultarBanner();
    if (tab) tabActual = tab;
    renderPanel();
    overlay.classList.add('rs-open'); document.body.style.overflow = 'hidden';
  }
  function cerrarPanel() {
    if (overlay) { overlay.classList.remove('rs-open'); document.body.style.overflow = gateEl ? 'hidden' : ''; }
    /* ------------------------------------------------------------------
       Los nodos del panel se acumulaban en #rs-capa al abrir y cerrar
       (1 → 2 → 3 hijos). Esos nodos "muertos" seguían observando el DOM y
       provocaban que React volviera a dibujar la app, borrando el
       formulario de producto que el usuario estaba llenando (se reprodujo:
       abrir Mejoras → cerrar → + Producto → escribir → tocar Inv. Inicial
       y el nombre desaparecía). Aquí se retiran de verdad al cerrar.
    ------------------------------------------------------------------ */
    setTimeout(function () {
      try {
        if (!overlay || overlay.classList.contains('rs-open')) return;
        // quitar overlays/paneles que ya no están abiertos
        var capa = document.getElementById('rs-capa');
        if (capa) {
          var hijos = [].slice.call(capa.children);
          hijos.forEach(function (h) {
            if (h === overlay) return;                     // se reutiliza
            if (h.classList && (h.classList.contains('rs-overlay') || h.classList.contains('rs-gate'))) {
              if (!h.classList.contains('rs-open')) {
                try { capa.removeChild(h); } catch (e) { }
              }
            }
          });
        }
        // si el overlay quedó sin uso, también se retira
        if (overlay && !overlay.classList.contains('rs-open') && capa && capa.contains(overlay) === false) {
          overlay = null;
        }
      } catch (e) { }
    }, 260);
  }

  function renderTabs() {
    var cont = overlay.querySelector('.rs-tabs'); if (!cont) return;
    var admin = esAdmin();
    var visibles = TABS.filter(function (t) { return admin || puede(t.id); });
    cont.innerHTML = visibles.map(function (t) { return '<button class="rs-tab" data-tab="' + t.id + '">' + t.label + '</button>'; }).join('') +
      (admin ? '' : '<button class="rs-tab" data-accion="login-admin">🔐 Admin</button>');
    if (!visibles.some(function (t) { return t.id === tabActual; })) tabActual = visibles.length ? visibles[0].id : 'login';
    if (!admin) { var b = cont.querySelector('[data-accion="login-admin"]'); if (b) b.addEventListener('click', abrirLoginAdmin); }
  }

  function renderPanel() {
    if (!panelBody) return;
    renderTabs();
    $$('.rs-tab', overlay).forEach(function (b) { b.classList.toggle('rs-active', b.getAttribute('data-tab') === tabActual); });
    var subEl = $('#rs-head-sub', overlay); if (subEl) subEl.textContent = SUBS[tabActual] || '';
    var st = getState();
    if (!st) { panelBody.innerHTML = '<div class="rs-hint">Todavía no hay datos. Abre la app, carga o captura productos, y vuelve aquí.</div>'; return; }
    if (!esAdmin() && !puede(tabActual)) { renderAccesoDenegado(); return; }
    try {
      if (tabActual === 'login') renderLoginEmpleado();
      else if (tabActual === 'cierre') renderCierre();
      else if (tabActual === 'costos') renderCostos();
      else if (tabActual === 'compras') renderCompras();
      else if (tabActual === 'mermas') renderMermas();
      else if (tabActual === 'analisis') renderAnalisis();
      else if (tabActual === 'respaldo') renderRespaldo();
      else renderAjustes();
    } catch (e) {
      panelBody.innerHTML = '<div class="rs-hint">Ocurrió un problema al dibujar esta sección.<br><small>' + esc(e.message) + '</small></div>';
    }
  }

  /* ---------------- acceso por rol ---------------- */
  function renderAccesoDenegado() {
    panelBody.innerHTML = '<div class="rs-section" style="text-align:center;padding:28px 16px">' +
      '<div style="font-size:30px">🔒</div><div style="font-weight:900;margin-top:6px">Solo administrador</div>' +
      '<div class="rs-muted" style="margin-top:4px">Esta función está reservada. Pide el PIN al encargado si la necesitas.</div>' +
      '<div class="rs-btn-row" style="justify-content:center;margin-top:14px"><button class="rs-btn rs-btn-primary rs-btn-sm" data-a="open-login">Ingresar PIN de admin</button></div></div>';
    var b = panelBody.querySelector('[data-a="open-login"]'); if (b) b.addEventListener('click', abrirLoginAdmin);
  }
  function renderLoginEmpleado() {
    var u = getUser();
    panelBody.innerHTML = '<div class="rs-section"><div class="rs-section-title">👋 Hola, ' + esc(u.name || 'empleado') + '</div>' +
      '<div class="rs-muted">Estás en <b>modo empleado</b>. El conteo lo haces en la pantalla principal de la app (Conteo Rápido).</div></div>' +
      '<div class="rs-section"><div class="rs-section-title">✅ Lo que puedes hacer aquí</div><div class="rs-muted">' +
      (puede('compras') ? '• Ver y compartir el <b>pedido de compras</b><br>' : '') +
      (puede('mermas') ? '• Registrar <b>mermas con motivo</b><br>' : '') +
      '</div></div>' +
      '<div class="rs-section"><div class="rs-section-title">🔐 ¿Eres el encargado?</div>' +
      '<div class="rs-muted" style="margin-bottom:10px">Ingresa el PIN para desbloquear todas las funciones de esta sesión.</div>' +
      '<div class="rs-btn-row"><button class="rs-btn rs-btn-dark rs-btn-sm" data-a="open-login">Ingresar PIN de admin</button></div></div>';
    var b = panelBody.querySelector('[data-a="open-login"]'); if (b) b.addEventListener('click', abrirLoginAdmin);
  }
  function abrirLoginAdmin() {
    if (panelAbierto()) { overlay.classList.remove('rs-open'); document.body.style.overflow = ''; }
    return abrirLoginAdminModal();
  }
  function abrirLoginAdminModal() {
    if (!pinConfigurado()) {
      var ov0 = el('div', 'rs-overlay rs-open'); ov0.style.zIndex = '2147482900';
      ov0.innerHTML = '<div class="rs-panel" style="align-self:center;height:auto;max-width:360px;border-radius:18px;padding:18px;transform:none">' +
        '<div style="font-weight:800;margin-bottom:6px">No hay PIN configurado</div>' +
        '<div class="rs-muted" style="margin-bottom:12px">Para proteger las funciones de administrador, activa un PIN desde <b>Ajustes → PIN de administrador</b>.</div>' +
        '<div class="rs-btn-row" style="justify-content:flex-end"><button class="rs-btn rs-btn-primary rs-btn-sm" data-ok>Entendido</button></div></div>';
      capa().appendChild(ov0);
      ov0.querySelector('[data-ok]').addEventListener('click', function () { ov0.remove(); });
      ov0.addEventListener('click', function (e) { if (e.target === ov0) ov0.remove(); });
      return;
    }
    var ov = el('div', 'rs-overlay rs-open'); ov.style.zIndex = '2147482900';
    ov.innerHTML = '<div class="rs-panel" style="align-self:center;height:auto;max-width:340px;border-radius:18px;padding:18px;transform:none">' +
      '<div style="font-weight:800;margin-bottom:10px">🔐 PIN de administrador</div>' +
      '<input class="rs-input" id="rs-login-pin" type="password" inputmode="numeric" autocomplete="off" placeholder="PIN" style="text-align:center;letter-spacing:.3em;font-weight:800">' +
      '<div class="rs-muted" id="rs-login-msg" style="margin-top:8px;color:#b91c1c;min-height:16px"></div>' +
      '<div class="rs-btn-row" style="justify-content:flex-end;margin-top:4px"><button class="rs-btn rs-btn-ghost rs-btn-sm" data-x>Cancelar</button><button class="rs-btn rs-btn-primary rs-btn-sm" data-ok>Entrar</button></div></div>';
    capa().appendChild(ov);
    var input = ov.querySelector('#rs-login-pin');
    setTimeout(function () { try { input.focus(); } catch (e) { } }, 150);
    function intentar() {
      sha256(getCfg().pinSalt + '::' + (input.value || '').trim()).then(function (h) {
        if (h === getCfg().pinHash) {
          setUser({ role: 'admin' });
          try { sessionStorage.setItem(SESSION_PIN, h); } catch (e) { }
          ov.remove(); tabActual = 'cierre';
          overlay.classList.add('rs-open'); document.body.style.overflow = 'hidden';
          renderPanel(); toast('Modo administrador activado');
        } else { ov.querySelector('#rs-login-msg').textContent = 'PIN incorrecto'; input.value = ''; input.focus(); }
      });
    }
    ov.querySelector('[data-ok]').addEventListener('click', intentar);
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') intentar(); });
    ov.querySelector('[data-x]').addEventListener('click', function () { ov.remove(); });
    ov.addEventListener('click', function (e) { if (e.target === ov) ov.remove(); });
  }

  /* ---------------- 1) CIERRE DEL DÍA ---------------- */
  function cierreTexto() {
    var r = resumen(getState()); var week = r.week || {};
    var dIdx = dayIndexFor(week);
    var fecha = new Date().toLocaleDateString('es-HN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    var u = getUser(); var lines = [];
    lines.push('☕ CIERRE CAFÉ — ' + fecha.charAt(0).toUpperCase() + fecha.slice(1));
    lines.push('Semana: ' + (r.weekLabel || '')); lines.push('');
    lines.push('📋 CONTEO: ' + r.contados + '/' + r.total + ' productos' + (r.sinContar ? ' (faltan ' + r.sinContar + ')' : ' ✔'));
    lines.push('🛒 VENTA CALCULADA: ' + fmtNum(r.ventaUds) + ' uds' + (r.ventaValor ? ' · ' + L(r.ventaValor) + ' al costo' : ''));
    lines.push('🔥 MERMA: ' + fmtNum(r.mermaUds) + ' uds' + (r.mermaValor ? ' · ' + L(r.mermaValor) : ''));
    lines.push('⚠️ ALERTAS: ' + r.alertas + ' (' + r.agotados + ' agotados · ' + r.bajos + ' bajos)');
    if (r.valorInv) lines.push('💰 VALOR DEL INVENTARIO: ' + L(r.valorInv));
    var mm = mermasPorMotivo(week.id), motivos = Object.keys(mm);
    if (motivos.length) {
      lines.push(''); lines.push('— MERMAS POR MOTIVO —');
      motivos.forEach(function (m) { lines.push('• ' + m + ': ' + mm[m].registros + ' registro(s)'); });
    }
    if (r.pedido.length) {
      lines.push(''); lines.push('— PEDIDO SUGERIDO' + (r.pedidoValor ? ' (' + L(r.pedidoValor) + ' aprox.)' : '') + ' —');
      var porProv = {};
      r.pedido.forEach(function (x) {
        var key = x.p.proveedor || ('📦 ' + (x.p.categoria || 'General'));
        (porProv[key] = porProv[key] || []).push(x);
      });
      Object.keys(porProv).forEach(function (prov) {
        lines.push(''); lines.push((prov.indexOf('📦') === 0 ? prov : '🏪 ' + prov) + ':');
        porProv[prov].forEach(function (x) { lines.push('  – ' + x.p.name + ': ' + x.qty + ' ' + x.p.unidad + (x.costo ? ' ≈ ' + L(x.costo) : '')); });
      });
    }
    lines.push(''); lines.push('Reporte generado por ' + (u.name || 'Administrador') + ' · Rancho Sofía');
    return lines.join(String.fromCharCode(10));
  }

  function renderCierre() {
    var r = resumen(getState()); var week = r.week || {}; var dIdx = dayIndexFor(week);
    var html = '';
    if (r.sinContar) html += '<div class="rs-hint">⚠️ Faltan <b>' + r.sinContar + '</b> productos por contar hoy. El cierre se puede enviar igual, pero saldrá marcado con pendientes.</div>';
    html += '<div class="rs-kpis">' +
      '<div class="rs-kpi"><div class="rs-k-label">Contados (' + DAY_NAMES[dIdx] + ')</div><div class="rs-k-value">' + r.contados + '<small style="font-size:11px;color:#78716C"> / ' + r.total + '</small></div><div class="rs-k-sub">' + (r.sinContar ? r.sinContar + ' pendientes' : 'Completo ✔') + '</div></div>' +
      '<div class="rs-kpi"><div class="rs-k-label">Venta calculada</div><div class="rs-k-value">' + fmtNum(r.ventaUds) + '</div><div class="rs-k-sub">uds/lbs' + (r.ventaValor ? ' · ' + L(r.ventaValor) : '') + '</div></div>' +
      '<div class="rs-kpi ' + (r.mermaValor > 0 ? 'rs-kpi-bad' : '') + '"><div class="rs-k-label">Merma</div><div class="rs-k-value">' + fmtNum(r.mermaUds) + '</div><div class="rs-k-sub">' + (r.mermaValor ? L(r.mermaValor) : 'sin costo asignado') + '</div></div>' +
      '<div class="rs-kpi ' + (r.alertas ? 'rs-kpi-bad' : 'rs-kpi-good') + '"><div class="rs-k-label">Alertas</div><div class="rs-k-value">' + r.alertas + '</div><div class="rs-k-sub">' + r.agotados + ' agotados · ' + r.bajos + ' bajos</div></div></div>';
    if (r.valorInv) html += '<div class="rs-section"><div class="rs-section-title">💰 Valor del inventario</div><div class="rs-muted">Existencia final × costo unitario</div><div style="font-size:24px;font-weight:900;margin-top:4px">' + L(r.valorInv) + '</div><div class="rs-muted">Basado en ' + r.conCosto + ' de ' + r.total + ' productos con costo asignado</div></div>';
    html += '<div class="rs-section"><div class="rs-section-title">📄 Resumen para enviar</div><textarea readonly class="rs-cierre-text" id="rs-cierre-text">' + esc(cierreTexto()) + '</textarea>' +
      '<div class="rs-btn-row" style="margin-top:10px"><button class="rs-btn rs-btn-green" data-a="cierre-wa">WhatsApp</button>' +
      '<button class="rs-btn rs-btn-dark" data-a="cierre-copy">Copiar</button>' +
      '<button class="rs-btn rs-btn-ghost" data-a="cierre-pdf">PDF</button>' +
      '<button class="rs-btn rs-btn-ghost" data-a="cierre-csv">Excel</button></div></div>';
    panelBody.innerHTML = html;
    panelBody.querySelector('[data-a="cierre-copy"]').addEventListener('click', function () { copiar(cierreTexto()); });
    panelBody.querySelector('[data-a="cierre-wa"]').addEventListener('click', function () {
      var t = cierreTexto();
      try { if (navigator.share) { navigator.share({ text: t }).catch(function () { copiar(t); }); return; } } catch (e) { }
      copiar(t);
      try { window.open('https://wa.me/?text=' + encodeURIComponent(t), '_blank'); } catch (e) { }
    });
    panelBody.querySelector('[data-a="cierre-pdf"]').addEventListener('click', imprimirCierre);
    panelBody.querySelector('[data-a="cierre-csv"]').addEventListener('click', function () {
      var rr = resumen(getState());
      var rows = [['Producto', 'Categoría', 'Unidad', 'Inicial', 'Entradas', 'Merma', 'Final', 'Venta', 'Costo L', 'Valor final L', 'Costo venta L']];
      rr.rows.forEach(function (x) { rows.push([x.name, x.categoria, x.unidad, x.inicial ?? '', x.entradas, x.perdida, x.final ?? '', x.venta ?? '', x.costo ?? '', x.valorFinal ?? '', x.valorVenta ?? '']); });
      descargar('cierre_cafe_' + todayISO() + '.csv', toCSV(rows), 'text/csv');
    });
  }

  function imprimirCierre() {
    var r = resumen(getState()); var week = r.week || {}; var dIdx = dayIndexFor(week);
    var fecha = new Date().toLocaleDateString('es-HN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    var u = getUser();
    var filas = r.pedido.slice(0, 80).map(function (x) {
      return '<tr><td>' + esc(x.p.name) + '</td><td>' + esc(x.p.categoria) + '</td><td style="text-align:right">' + x.qty + ' ' + esc(x.p.unidad) + '</td><td style="text-align:right">' + (x.costo != null ? L(x.costo) : '—') + '</td></tr>';
    }).join('');
    var pw = window.open('', '_blank');
    var html = '<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Cierre Café</title>' +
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
        '<table><thead><tr><th>Producto</th><th>Categoría</th><th style="text-align:right">Cantidad</th><th style="text-align:right">Costo</th></tr></thead><tbody>' + filas + '</tbody></table>';
    }
    html += '<div class="foot">Generado por ' + esc(u.name || 'Administrador') + ' · Inventario Café Rancho Sofía · ' + new Date().toLocaleString('es-HN') + '</div></body></html>';
    if (!pw) { toast('Permite ventanas emergentes para generar el PDF'); return; }
    pw.document.write(html); pw.document.close();
    setTimeout(function () { try { pw.focus(); pw.print(); } catch (e) { } }, 350);
  }

  /* ---------------- 2) COSTOS ---------------- */
  var costosFiltro = '', costosCat = '';

  function renderCostos() {
    var st = getState(); var r = resumen(st);
    var cats = (st.categories || []).map(function (c) { return c.name; });
    var html = '<div class="rs-hint">Asigna el <b>costo unitario (L)</b> de cada producto. Con eso la app calcula el valor del inventario, el costo de la merma y el de la venta. Puedes llenarlo rápido con Excel (CSV) o por categoría.</div>';
    html += '<div class="rs-kpis">' +
      '<div class="rs-kpi"><div class="rs-k-label">Valor inventario</div><div class="rs-k-value">' + L(r.valorInv) + '</div><div class="rs-k-sub">existencia final × costo</div></div>' +
      '<div class="rs-kpi"><div class="rs-k-label">Costo de merma</div><div class="rs-k-value">' + L(r.mermaValor) + '</div><div class="rs-k-sub">' + fmtNum(r.mermaUds) + ' uds</div></div>' +
      '<div class="rs-kpi"><div class="rs-k-label">Costo de venta</div><div class="rs-k-value">' + L(r.ventaValor) + '</div><div class="rs-k-sub">' + fmtNum(r.ventaUds) + ' uds</div></div>' +
      '<div class="rs-kpi"><div class="rs-k-label">Con costo</div><div class="rs-k-value">' + r.conCosto + '<small style="font-size:11px;color:#78716C"> / ' + r.total + '</small></div><div class="rs-k-sub">' + (r.total - r.conCosto) + ' sin costo</div></div></div>';
    html += '<div class="rs-section"><div class="rs-section-title">📥 Llenar rápido</div>' +
      '<div class="rs-btn-row" style="margin-bottom:10px"><button class="rs-btn rs-btn-primary rs-btn-sm" data-a="cost-template">Descargar plantilla CSV</button>' +
      '<button class="rs-btn rs-btn-ghost rs-btn-sm" data-a="cost-import">Importar CSV</button>' +
      '<input type="file" accept=".csv,text/csv" id="rs-cost-file" style="display:none"></div>' +
      '<div style="display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap">' +
      '<div style="flex:1;min-width:140px"><label style="font-size:11px;font-weight:800;color:#78716C">CATEGORÍA</label><select class="rs-select rs-input-sm" id="rs-cost-cat"><option value="">Elegir…</option>' + cats.map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('') + '</select></div>' +
      '<div style="width:110px"><label style="font-size:11px;font-weight:800;color:#78716C">COSTO L</label><input class="rs-input rs-input-sm" id="rs-cost-cat-l" inputmode="decimal" placeholder="0.00"></div>' +
      '<button class="rs-btn rs-btn-dark rs-btn-sm" data-a="cost-apply-cat">Aplicar</button></div>' +
      '<div class="rs-muted" style="margin-top:6px">Se aplica solo a productos de esa categoría que aún no tienen costo.</div></div>';
    html += '<div class="rs-section"><div class="rs-section-title">✏️ Costos por producto</div>' +
      '<div style="display:flex;gap:8px;margin-bottom:8px;flex-wrap:wrap">' +
      '<input class="rs-input rs-input-sm" id="rs-cost-search" placeholder="Buscar producto…" style="flex:1;min-width:150px" value="' + esc(costosFiltro) + '">' +
      '<select class="rs-select rs-input-sm" id="rs-cost-filtercat" style="width:140px"><option value="">Todas</option>' + cats.map(function (c) { return '<option' + (costosCat === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select></div>' +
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
          var idx = {
            prod: header.findIndex(function (h) { return /producto|nombre/.test(h); }),
            costo: header.findIndex(function (h) { return /costo/.test(h); }),
            precio: header.findIndex(function (h) { return /precio/.test(h); }),
            prov: header.findIndex(function (h) { return /proveedor/.test(h); })
          };
          var st2 = getState(), pm = {};
          (st2.products || []).forEach(function (p) { pm[normName(p.name)] = p.id; });
          var cfg = getCfg(), n = 0;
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
      var cat = $('#rs-cost-cat').value, v = num($('#rs-cost-cat-l').value);
      if (!cat || v === null) { toast('Elige categoría y costo'); return; }
      var cfg = getCfg(), n = 0;
      (getState().products || []).forEach(function (p) { if (p.category === cat && num(cfg.costos[p.id]) === null) { cfg.costos[p.id] = v; n++; } });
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
    var r = resumen(getState()); var f = normName(costosFiltro);
    var rows = r.rows.filter(function (x) {
      if (f && normName(x.name).indexOf(f) < 0) return false;
      if (costosCat && x.categoria !== costosCat) return false;
      return true;
    });
    var html = '<div class="rs-tablewrap" style="max-height:46vh"><table class="rs-table"><thead><tr><th>Producto</th><th style="width:86px">Costo L</th><th style="width:86px">Precio L</th><th style="width:120px">Proveedor</th></tr></thead><tbody>';
    rows.forEach(function (x) {
      html += '<tr data-pid="' + esc(x.id) + '"><td><div style="font-weight:700">' + esc(x.name) + '</div><div style="font-size:10.5px;color:#a8a29e">' + esc(x.categoria) + ' · ' + esc(x.unidad) + '</div></td>' +
        '<td><input class="rs-input rs-input-sm rs-cost-in" data-f="costo" inputmode="decimal" value="' + (x.costo ?? '') + '" placeholder="—"></td>' +
        '<td><input class="rs-input rs-input-sm rs-cost-in" data-f="precio" inputmode="decimal" value="' + (x.precio ?? '') + '" placeholder="—"></td>' +
        '<td><input class="rs-input rs-input-sm rs-cost-in" data-f="prov" value="' + esc(x.proveedor) + '" placeholder="—"></td></tr>';
    });
    html += '</tbody></table></div><div class="rs-muted" style="margin-top:6px">' + rows.length + ' productos · se guarda al salir del campo</div>';
    cont.innerHTML = html;
    cont.querySelectorAll('.rs-cost-in').forEach(function (inp) {
      inp.addEventListener('change', function () {
        var tr = inp.closest('tr'), pid = tr.getAttribute('data-pid'), f2 = inp.getAttribute('data-f');
        var cfg = getCfg();
        if (f2 === 'prov') { var val = inp.value.trim(); if (val) cfg.proveedores[pid] = val; else delete cfg.proveedores[pid]; }
        else {
          var v = num(inp.value), map = f2 === 'costo' ? cfg.costos : cfg.precios;
          if (v === null) delete map[pid]; else map[pid] = v;
        }
        saveCfg(cfg); toast('Guardado');
        var r2 = resumen(getState());
        var kpis = panelBody.querySelectorAll('.rs-kpi .rs-k-value');
        if (kpis.length >= 4) {
          kpis[0].innerHTML = L(r2.valorInv); kpis[1].innerHTML = L(r2.mermaValor);
          kpis[2].innerHTML = L(r2.ventaValor); kpis[3].innerHTML = r2.conCosto + '<small style="font-size:11px;color:#78716C"> / ' + r2.total + '</small>';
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
    return lines.join(String.fromCharCode(10));
  }

  function renderCompras() {
    var r = resumen(getState());
    var html = '<div class="rs-hint">Pedido calculado con los productos en alerta: <b>cantidad = stock mínimo − existencia</b>. Asígnales proveedor en la pestaña <b>Costos L</b> para agrupar el pedido por proveedor.</div>';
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
        var items = grupos[g], total = items.reduce(function (a, x) { return a + (x.costo || 0); }, 0);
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
    var r = resumen(getState()); var week = r.week || {};
    if (!mermaDia) mermaDia = DAYS[dayIndexFor(week)];
    var conMerma = r.rows.filter(function (x) { return x.perdida > 0; });
    var html = '<div class="rs-hint">Registra el <b>motivo</b> de cada merma (se guarda por el día seleccionado). Al cerrar la semana sabrás si el problema es vencimiento, derrame o errores de preparación.</div>';
    html += '<div class="rs-section"><div class="rs-section-title">📅 Día</div><div class="rs-btn-row">';
    DAYS.forEach(function (d, i) { html += '<button class="rs-btn rs-btn-sm ' + (d === mermaDia ? 'rs-btn-primary' : 'rs-btn-ghost') + '" data-dia="' + d + '">' + DAY_NAMES[i].slice(0, 3) + '</button>'; });
    html += '</div></div>';
    if (!conMerma.length) {
      html += '<div class="rs-section" style="text-align:center;padding:24px"><div style="font-size:28px">🎉</div><div style="font-weight:800;margin-top:4px">Sin mermas registradas esta semana</div><div class="rs-muted">Cuando haya pérdidas aparecerán aquí para asignarles motivo.</div></div>';
    } else {
      html += '<div class="rs-section"><div class="rs-section-title">🔥 Mermas de la semana (' + conMerma.length + ' productos)</div>';
      conMerma.forEach(function (x) {
        var m = motivoDe(week.id, x.id, mermaDia);
        html += '<div class="rs-merma-row" data-mid="' + esc(x.id) + '"><div style="flex:1;min-width:0"><div class="rs-mname">' + esc(x.name) + '</div>' +
          '<div style="font-size:10.5px;color:#a8a29e">' + esc(x.categoria) + (x.costo != null ? ' · ' + L(x.perdida * x.costo) : '') + '</div></div>' +
          '<div class="rs-mqty">−' + fmtNum(x.perdida) + '</div>' +
          '<select class="rs-select rs-input-sm rs-motivo" style="width:138px"><option value="">Motivo…</option>' +
          motivos().map(function (mm) { return '<option' + (mm === m ? ' selected' : '') + '>' + esc(mm) + '</option>'; }).join('') + '</select></div>';
      });
      html += '</div>';
      var mm2 = mermasPorMotivo(week.id), keys = Object.keys(mm2);
      if (keys.length) {
        html += '<div class="rs-section"><div class="rs-section-title">📊 Por motivo (' + DAY_NAMES[DAYS.indexOf(mermaDia)] + ')</div>';
        keys.forEach(function (k) { html += '<div style="display:flex;align-items:center;gap:8px;margin:6px 0"><div style="flex:1;font-size:12px;font-weight:700">' + esc(k) + '</div><div class="rs-muted">' + mm2[k].registros + ' registro(s)</div></div>'; });
        html += '</div>';
      }
    }

    // --- Editor de la lista de motivos (solo admin) ---
    // Va SIEMPRE, haya o no mermas registradas: si no, no se puede
    // preparar la lista antes de empezar a usarla.
    if (esAdmin()) {
      var lista = motivos();
      html += '<div class="rs-section"><div class="rs-section-title">🏷️ Motivos disponibles (' + lista.length + ')</div>' +
        '<div class="rs-muted" style="margin-bottom:8px">Estos son los motivos que aparecen en la lista al registrar una merma. Agregá, borrá o restaurá según lo que necesites en el café.</div>';
      lista.forEach(function (m) {
        html += '<div class="rs-motivo-chip"><span>' + esc(m) + '</span>' +
          '<button class="rs-chip-del" data-del-motivo="' + esc(m) + '" aria-label="Borrar ' + esc(m) + '">✕</button></div>';
      });
      html += '<div class="rs-field" style="margin-top:10px"><label>Agregar un motivo nuevo</label>' +
        '<input class="rs-input rs-input-sm" id="rs-motivo-new" placeholder="Ej. Se agrió, Se mojó, Rotura de empaque…" maxlength="40"></div>' +
        '<div class="rs-btn-row">' +
        '<button class="rs-btn rs-btn-primary rs-btn-sm" data-a="motivo-add">+ Agregar motivo</button>' +
        '<button class="rs-btn rs-btn-ghost rs-btn-sm" data-a="motivo-reset">Restaurar originales</button>' +
        '</div>' +
        '<div class="rs-muted" style="margin-top:8px">Los motivos se comparten con el resto del equipo cuando la configuración está cifrada y conectada.</div>' +
        '</div>';
    }

    panelBody.innerHTML = html;
    panelBody.querySelectorAll('[data-dia]').forEach(function (b) { b.addEventListener('click', function () { mermaDia = b.getAttribute('data-dia'); renderPanel(); }); });
    panelBody.querySelectorAll('.rs-motivo').forEach(function (s) {
      s.addEventListener('change', function () {
        var pid = s.closest('[data-mid]').getAttribute('data-mid');
        setMerma((activeWeek(getState()) || {}).id, pid, mermaDia, s.value);
        toast(s.value ? 'Motivo guardado' : 'Motivo borrado');
        renderPanel();
      });
    });

    // --- Editor de motivos ---
    var bAddMotivo = panelBody.querySelector('[data-a="motivo-add"]');
    if (bAddMotivo) bAddMotivo.addEventListener('click', function () {
      var inp = document.getElementById('rs-motivo-new');
      var val = (inp && inp.value || '').trim();
      if (!val) { toast('Escribe el nombre del motivo'); return; }
      var lista = motivos().slice();
      if (lista.some(function (m) { return m.toLowerCase() === val.toLowerCase(); })) {
        toast('Ese motivo ya existe'); return;
      }
      lista.push(val);
      var c = getCfg(); c.motivos = lista; saveCfg(c);
      toast('Motivo agregado'); renderPanel();
    });
    panelBody.querySelectorAll('[data-del-motivo]').forEach(function (b) {
      b.addEventListener('click', function () {
        var nombre = b.getAttribute('data-del-motivo');
        var lista = motivos().filter(function (m) { return m !== nombre; });
        if (!lista.length) { toast('Debe quedar al menos un motivo'); return; }
        rsConfirm('¿Borrar el motivo "' + nombre + '"?\n\nLas mermas ya registradas con ese motivo NO se borran.', 'Borrar').then(function (ok) {
          if (!ok) return;
          var c = getCfg(); c.motivos = lista; saveCfg(c);
          toast('Motivo borrado'); renderPanel();
        });
      });
    });
    var bRestMotivos = panelBody.querySelector('[data-a="motivo-reset"]');
    if (bRestMotivos) bRestMotivos.addEventListener('click', function () {
      rsConfirm('¿Volver a los 7 motivos originales?', 'Restaurar').then(function (ok) {
        if (!ok) return;
        var c = getCfg(); delete c.motivos; saveCfg(c);
        toast('Motivos restaurados'); renderPanel();
      });
    });
  }

  /* ---------------- 5) ANÁLISIS Y PROYECCIÓN ---------------- */
  function tituloSemana(w) { return w.dateLabel || w.startDate || w.id; }

  function ventaDeSemana(st, week) {
    var out = {};
    (st.products || []).forEach(function (p) {
      var r = (week.records || {})[p.id] || {};
      var ini = num(r.inicial), fin = null;
      for (var i = 0; i < DAYS.length; i++) { var v = num(r[DAYS[i]]); if (v !== null) fin = v; }
      if (ini === null || fin === null) return;
      out[p.id] = Math.max(0, ini + (num(r.entradas) || 0) - (num(r.perdida) || 0) - fin);
    });
    return out;
  }

  function analitica(st) {
    var cfg = getCfg();
    var semanas = (st.weeks || []).slice().sort(function (a, b) { return (a.startDate || '').localeCompare(b.startDate || ''); }).slice(-8);
    var activa = activeWeek(st);
    var prods = (st.products || []).filter(function (p) { return p.active !== false; });
    var lista = prods.map(function (p) {
      var sem = semanas.map(function (w) {
        var v = ventaDeSemana(st, w)[p.id];
        return { id: w.id, label: tituloSemana(w), venta: v != null ? v : null };
      });
      var conDatos = sem.filter(function (x) { return x.venta !== null; });
      var prom = conDatos.length ? conDatos.reduce(function (a, x) { return a + x.venta; }, 0) / conDatos.length : 0;
      var stockFinal = null, actual = null;
      if (activa) {
        var r = (activa.records || {})[p.id] || {};
        for (var i = 0; i < DAYS.length; i++) { var v2 = num(r[DAYS[i]]); if (v2 !== null) stockFinal = v2; }
        var ini2 = num(r.inicial);
        if (ini2 !== null && stockFinal !== null) actual = Math.max(0, ini2 + (num(r.entradas) || 0) - (num(r.perdida) || 0) - stockFinal);
      }
      var costo = num(cfg.costos[p.id]);
      var diario = prom / 7;
      return {
        p: p, semanas: sem, promedio: prom, actual: actual, costo: costo, diario: diario,
        stockFinal: stockFinal,
        cobertura: (stockFinal !== null && diario > 0) ? stockFinal / diario : null,
        costoSemanal: costo !== null ? prom * costo : null
      };
    });
    lista.sort(function (a, b) { return b.promedio - a.promedio; });
    return { semanas: semanas, lista: lista, activa: activa };
  }

  function renderAnalisis() {
    var A = analitica(getState());
    if (!A.semanas.length) { panelBody.innerHTML = '<div class="rs-hint">Aún no hay semanas con datos. Cuando tengas tu primera semana cerrada aparecerá aquí el análisis.</div>'; return; }
    var top = A.lista.filter(function (x) { return x.promedio > 0; }).slice(0, 10);
    var criticos = A.lista.filter(function (x) { return x.cobertura !== null && x.cobertura < 2 && x.promedio > 0; }).slice(0, 8);
    var conCosto = A.lista.reduce(function (a, x) { return a + (x.costoSemanal || 0); }, 0);
    var html = '<div class="rs-hint">Basado en las últimas <b>' + A.semanas.length + ' semana(s)</b> con datos. La cobertura es cuántos días dura el stock actual al ritmo de consumo promedio.</div>';
    html += '<div class="rs-kpis"><div class="rs-kpi"><div class="rs-k-label">Semanas analizadas</div><div class="rs-k-value">' + A.semanas.length + '</div><div class="rs-k-sub">' + esc(tituloSemana(A.semanas[0])) + ' → ' + esc(tituloSemana(A.semanas[A.semanas.length - 1])) + '</div></div>' +
      '<div class="rs-kpi"><div class="rs-k-label">Consumo semanal (L)</div><div class="rs-k-value">' + L(conCosto) + '</div><div class="rs-k-sub">costo de lo que se vende</div></div></div>';
    html += '<div class="rs-section"><div class="rs-section-title">🔥 Top 10 con más salida</div>' +
      '<div class="rs-tablewrap"><table class="rs-table"><thead><tr><th>Producto</th><th class="rs-num">Prom/sem</th><th class="rs-num">Costo/sem</th><th class="rs-num">Dura</th></tr></thead><tbody>';
    top.forEach(function (x) {
      var cob = x.cobertura === null ? '—' : (Math.round(x.cobertura * 10) / 10) + ' d';
      var clase = x.cobertura !== null && x.cobertura < 2 ? 'rs-pill-out' : (x.cobertura !== null && x.cobertura < 4 ? 'rs-pill-low' : 'rs-pill-ok');
      html += '<tr><td style="font-weight:700">' + esc(x.p.name) + '<div style="font-size:10.5px;color:#a8a29e">' + esc(x.p.unit) + '</div></td>' +
        '<td class="rs-num">' + fmtNum(Math.round(x.promedio * 10) / 10) + '</td>' +
        '<td class="rs-num">' + (x.costoSemanal !== null ? L(x.costoSemanal) : '—') + '</td>' +
        '<td class="rs-num"><span class="rs-pill ' + clase + '">' + cob + '</span></td></tr>';
    });
    html += '</tbody></table></div></div>';
    html += '<div class="rs-section"><div class="rs-section-title">⏳ Se agotan pronto (menos de 2 días)</div>';
    if (!criticos.length) html += '<div class="rs-muted">Ningún producto en riesgo inmediato con el stock actual. ✔</div>';
    else {
      html += '<div class="rs-tablewrap"><table class="rs-table"><thead><tr><th>Producto</th><th class="rs-num">Hay</th><th class="rs-num">Consumo/día</th><th class="rs-num">Dura</th></tr></thead><tbody>';
      criticos.forEach(function (x) {
        html += '<tr><td style="font-weight:700">' + esc(x.p.name) + '</td><td class="rs-num">' + fmtNum(x.stockFinal) + '</td><td class="rs-num">' + fmtNum(Math.round(x.diario * 100) / 100) + '</td>' +
          '<td class="rs-num"><span class="rs-pill ' + (x.cobertura < 1 ? 'rs-pill-out' : 'rs-pill-low') + '">' + (Math.round(x.cobertura * 10) / 10) + ' d</span></td></tr>';
      });
      html += '</tbody></table></div>';
    }
    html += '</div>';
    html += '<div class="rs-section"><div class="rs-section-title">📈 Proyección de compra semanal</div>' +
      '<div class="rs-muted" style="margin-bottom:8px">Cantidad sugerida para cubrir el consumo promedio de la semana (stock actual incluido).</div>' +
      '<div class="rs-tablewrap" style="max-height:44vh"><table class="rs-table"><thead><tr><th>Producto</th><th class="rs-num">Prom/sem</th><th class="rs-num">Hay</th><th class="rs-num">Comprar</th></tr></thead><tbody>';
    A.lista.filter(function (x) { return x.promedio > 0; }).slice(0, 40).forEach(function (x) {
      var falta = Math.max(0, Math.ceil(x.promedio - (x.stockFinal || 0)));
      html += '<tr><td style="font-weight:700">' + esc(x.p.name) + '</td>' +
        '<td class="rs-num">' + fmtNum(Math.round(x.promedio * 10) / 10) + '</td>' +
        '<td class="rs-num">' + (x.stockFinal === null ? '—' : fmtNum(x.stockFinal)) + '</td>' +
        '<td class="rs-num" style="font-weight:900">' + (falta > 0 ? falta : '—') + '</td></tr>';
    });
    html += '</tbody></table></div><div class="rs-btn-row" style="margin-top:10px">' +
      '<button class="rs-btn rs-btn-dark rs-btn-sm" data-a="ana-copy">Copiar proyección</button>' +
      '<button class="rs-btn rs-btn-ghost rs-btn-sm" data-a="ana-csv">Excel (CSV)</button></div></div>';
    panelBody.innerHTML = html;

    function proyTexto() {
      var lines = ['📈 PROYECCIÓN DE COMPRA — ' + new Date().toLocaleDateString('es-HN'), 'Consumo promedio de las últimas ' + A.semanas.length + ' semana(s)', ''];
      A.lista.filter(function (x) { return x.promedio > 0; }).slice(0, 60).forEach(function (x) {
        var falta = Math.max(0, Math.ceil(x.promedio - (x.stockFinal || 0)));
        if (falta > 0) lines.push('• ' + x.p.name + ': comprar ' + falta + ' ' + x.p.unit + (x.costo !== null ? ' ≈ ' + L(falta * x.costo) : ''));
      });
      return lines.join(String.fromCharCode(10));
    }
    var c1 = panelBody.querySelector('[data-a="ana-copy"]'); if (c1) c1.addEventListener('click', function () { copiar(proyTexto()); });
    var c2 = panelBody.querySelector('[data-a="ana-csv"]'); if (c2) c2.addEventListener('click', function () {
      var rows = [['Producto', 'Unidad', 'Promedio semanal', 'Stock actual', 'Comprar', 'Costo unitario L', 'Costo compra L', 'Cobertura días']];
      A.lista.forEach(function (x) {
        var falta = Math.max(0, Math.ceil(x.promedio - (x.stockFinal || 0)));
        rows.push([x.p.name, x.p.unit, Math.round(x.promedio * 100) / 100, x.stockFinal ?? '', falta, x.costo ?? '', x.costo !== null ? Math.round(falta * x.costo * 100) / 100 : '', x.cobertura !== null ? Math.round(x.cobertura * 10) / 10 : '']);
      });
      descargar('proyeccion_compra_' + todayISO() + '.csv', toCSV(rows), 'text/csv');
    });
  }

  /* ---------------- 6) RESPALDO ---------------- */
  function renderRespaldo() {
    var st = getState();
    var last = ''; try { last = localStorage.getItem('rs_backup_ultimo') || ''; } catch (e) { }
    var dias = last ? daysBetween(last, todayISO()) : null;
    var u = getUser();
    var html = '<div class="rs-section"><div class="rs-section-title">🗂️ Estado de tus datos</div>' +
      '<div class="rs-muted">Productos: <b>' + (st.products || []).length + '</b> · Semanas guardadas: <b>' + (st.weeks || []).length + '</b></div>' +
      '<div class="rs-muted" style="margin-top:4px">Último respaldo: <b>' + (last ? (dias === 0 ? 'hoy' : 'hace ' + dias + ' días') : 'nunca') + '</b></div>' +
      '<div class="rs-muted" style="margin-top:8px">Dispositivo: <b>' + esc(u.deviceLabel || 'este teléfono') + '</b> · Nombre: <b>' + esc(u.name || 'sin nombre') + '</b> · Rol: <b>' + esc(u.role) + '</b></div></div>';
    html += '<div class="rs-section"><div class="rs-section-title">⬇️ Descargar</div><div class="rs-btn-row">' +
      '<button class="rs-btn rs-btn-primary" data-a="backup-json">Respaldo completo (.json)</button>' +
      '<button class="rs-btn rs-btn-ghost" data-a="backup-csv">Todo a Excel (CSV)</button></div>' +
      '<div class="rs-muted" style="margin-top:8px">El .json sirve para restaurar la app completa. El CSV es para revisar en Excel.</div></div>';
    html += '<div class="rs-section"><div class="rs-section-title">⬆️ Restaurar</div><div class="rs-btn-row">' +
      '<button class="rs-btn rs-btn-ghost" data-a="restore">Restaurar desde archivo .json</button>' +
      '<input type="file" accept=".json,application/json" id="rs-restore-file" style="display:none"></div>' +
      '<div class="rs-muted" style="margin-top:8px">Reemplaza los datos actuales por los del respaldo.</div></div>';
    html += '<div class="rs-section"><div class="rs-section-title">☁️ Sincronización</div>' +
      '<div class="rs-muted">La app sincroniza el inventario por la sala (botón <b>En Vivo</b>). Los costos y permisos se comparten cifrados si configuras el PIN del equipo en <b>Ajustes</b>.</div></div>';
    panelBody.innerHTML = html;
    panelBody.querySelector('[data-a="backup-json"]').addEventListener('click', descargarRespaldo);
    panelBody.querySelector('[data-a="backup-csv"]').addEventListener('click', function () {
      var rr = resumen(getState());
      var rows = [['Producto', 'Categoría', 'Unidad', 'Mínimo', 'Inicial', 'Entradas', 'Merma', 'Final', 'Venta', 'Costo L', 'Precio L', 'Proveedor', 'Valor final L', 'Costo venta L', 'Costo merma L']];
      rr.rows.forEach(function (x) { rows.push([x.name, x.categoria, x.unidad, x.minStock, x.inicial ?? '', x.entradas, x.perdida, x.final ?? '', x.venta ?? '', x.costo ?? '', x.precio ?? '', x.proveedor, x.valorFinal ?? '', x.valorVenta ?? '', x.valorMerma ?? '']); });
      descargar('inventario_cafe_completo_' + todayISO() + '.csv', toCSV(rows), 'text/csv');
    });
    panelBody.querySelector('[data-a="restore"]').addEventListener('click', function () { $('#rs-restore-file').click(); });
    $('#rs-restore-file').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0]; if (!f) return;
      rsConfirm('¿Reemplazar los datos actuales por el respaldo "' + f.name + '"?', 'Restaurar').then(function (ok) { if (ok) restaurarRespaldo(f); });
    });
  }

  /* ---------------- 7) AJUSTES ---------------- */
  function toggleHTML(id, checked, label, sub) {
    return '<div class="rs-toggle"><div><div class="rs-t-label">' + esc(label) + '</div><div class="rs-t-sub">' + esc(sub) + '</div></div>' +
      '<label class="rs-switch"><input type="checkbox" id="rs-tg-' + id + '"' + (checked ? ' checked' : '') + '><span class="rs-slider"></span></label></div>';
  }
  function bindToggle(id, fn) {
    var inp = $('#rs-tg-' + id); if (inp) inp.addEventListener('change', function () { fn(inp.checked); });
  }

  function renderAjustes() {
    var cfg = getCfg(); var u = getUser(); var perm = permisoNotif();
    var html = '';
    // PIN admin
    html += '<div class="rs-section"><div class="rs-section-title">🔐 PIN de administrador</div>' +
      '<div class="rs-muted" style="margin-bottom:8px">' + (cfg.pinHash ? 'PIN activo: se pide al abrir la app en modo admin.' : 'Sin PIN: cualquiera entra en modo administrador. Recomendado activarlo.') + '</div>' +
      '<div class="rs-field"><label>Nuevo PIN (4–8 dígitos)</label><input class="rs-input" id="rs-pin-new" type="password" inputmode="numeric" maxlength="8" placeholder="Ej. 1234"></div>' +
      '<div class="rs-field"><label>Confirmar PIN</label><input class="rs-input" id="rs-pin-confirm" type="password" inputmode="numeric" maxlength="8" placeholder="Repetir"></div>' +
      '<div class="rs-btn-row"><button class="rs-btn rs-btn-primary rs-btn-sm" data-a="pin-save">' + (cfg.pinHash ? 'Cambiar PIN' : 'Activar PIN') + '</button>' +
      (cfg.pinHash ? '<button class="rs-btn rs-btn-ghost rs-btn-sm" data-a="pin-lock">Bloquear ahora</button><button class="rs-btn rs-btn-danger rs-btn-sm" data-a="pin-remove">Quitar PIN</button>' : '') +
      '</div><div class="rs-muted" style="margin-top:8px">El PIN se guarda cifrado (SHA-256) solo en este teléfono y no se sincroniza.</div></div>';

    // Nube: diagnóstico y conexión
    var url = cloudUrl();
    html += '<div class="rs-section"><div class="rs-section-title">☁️ Sincronización entre teléfonos</div>';
    if (!url) {
      html += '<div class="rs-alerta rs-alerta-mal" style="margin-bottom:10px">' +
        '<b>⚠️ Sin servidor configurado</b><br>' +
        'Cada teléfono guarda sus propios datos. <b>Nada se comparte entre dispositivos.</b><br>' +
        'Mientras no configures Firebase, la app usa brokers públicos donde <b>cualquiera puede leer el inventario</b>.' +
        '</div>';
    } else {
      html += '<div class="rs-alerta rs-alerta-ok" style="margin-bottom:10px">' +
        '<b>✅ Servidor configurado</b><br>' +
        '<code style="font-size:11px">' + esc(url.replace('https://', '')) + '</code>' +
        '</div>' +
        '<div class="rs-muted" style="margin-bottom:8px">Se comparten <b>costos, precios, proveedores, permisos y motivos</b>, <b>cifrados con el PIN del equipo</b>. El PIN de administrador nunca sale del teléfono.</div>' +
        '<div class="rs-field"><label>PIN del equipo (para cifrar)</label><input class="rs-input rs-input-sm" id="rs-pin-equipo" type="password" inputmode="numeric" maxlength="8" placeholder="' + (cfg.pinEquipo ? '•••• (ya configurado)' : 'Ej. 2026') + '"></div>' +
        '<div class="rs-btn-row"><button class="rs-btn rs-btn-primary rs-btn-sm" data-a="nube-push">Guardar y subir</button>' +
        '<button class="rs-btn rs-btn-ghost rs-btn-sm" data-a="nube-pull">Traer del servidor</button></div>' +
        '<div class="rs-muted" style="margin-top:6px">Comparte ese PIN con el equipo: sin él, los demás no pueden leer la configuración.</div>';
    }

    // Conectar Firebase (siempre visible)
    html += '<div style="margin-top:12px;padding-top:12px;border-top:1px dashed var(--rs-line)">' +
      '<div class="rs-muted" style="margin-bottom:6px"><b>Conectar Firebase Realtime Database</b><br>' +
      'Pega la URL de tu base. Debe terminar en <code>firebaseio.com</code> o <code>firebasedatabase.app</code>.</div>' +
      '<div class="rs-field"><input class="rs-input rs-input-sm" id="rs-fb-url" type="url" spellcheck="false" ' +
      'placeholder="https://tu-proyecto-default-rtdb.firebaseio.com" value="' + esc(url || '') + '"></div>' +
      '<div class="rs-btn-row">' +
      '<button class="rs-btn rs-btn-primary rs-btn-sm" data-a="fb-connect">Conectar</button>' +
      '<button class="rs-btn rs-btn-ghost rs-btn-sm" data-a="fb-test">Probar conexión</button>' +
      (url ? '<button class="rs-btn rs-btn-danger rs-btn-sm" data-a="fb-disconnect">Desconectar</button>' : '') +
      '</div>' +
      '<div id="rs-fb-diag" class="rs-diag"></div>' +
      '</div>';

    html += '</div>';

    // Sala en vivo (MQTT) — esto es lo que realmente sincroniza hoy
    html += '<div class="rs-section"><div class="rs-section-title">📡 Sala en Vivo (lo que sincroniza hoy)</div>' +
      '<div class="rs-alerta rs-alerta-aviso" style="margin-bottom:10px">' +
      '<b>⚠️ Así funciona hoy la sincronización</b><br>' +
      'La app usa un <b>broker público</b> donde cualquiera puede leer. El último teléfono que abre la app ' +
      '<b>sobrescribe</b> lo que había. Si dos personas cuentan a la vez, <b>se pierden datos</b>.' +
      '</div>' +
      '<div class="rs-muted" style="margin-bottom:8px">Sala actual: <code>' + esc(salaActual()) + '</code></div>' +
      '<div class="rs-btn-row">' +
      '<button class="rs-btn rs-btn-primary rs-btn-sm" data-a="sala-subir">Publicar foto del inventario</button>' +
      '<button class="rs-btn rs-btn-ghost rs-btn-sm" data-a="sala-estado">Ver estado</button>' +
      '</div>' +
      '<div id="rs-sala-diag" class="rs-diag"></div>' +
      '</div>';

    var perms = permisos();
    var permDefs = [
      { id: 'compras', label: 'Compras / pedido sugerido', sub: 'El empleado puede ver y enviar el pedido (sin costos).' },
      { id: 'mermas', label: 'Mermas con motivo', sub: 'Registrar el motivo de cada merma.' },
      { id: 'cierre', label: 'Cierre del día', sub: 'Ver y enviar el resumen diario.' },
      { id: 'costos', label: 'Costos en Lempiras', sub: 'Dinero y márgenes. Recomendado: solo admin.' },
      { id: 'analisis', label: 'Análisis y proyección', sub: 'Consumo promedio y compras sugeridas.' },
      { id: 'respaldo', label: 'Respaldos', sub: 'Descargar/restaurar copias. Recomendado: solo admin.' },
      { id: 'ajustes', label: 'Ajustes', sub: 'PIN, notificaciones y permisos. Recomendado: solo admin.' }
    ];
    html += '<div class="rs-section"><div class="rs-section-title">👥 Permisos del empleado</div>' +
      '<div class="rs-muted" style="margin-bottom:6px">El <b>administrador ve todo</b>. Marca lo que también puede ver el <b>empleado</b>:</div>';
    permDefs.forEach(function (d) { html += toggleHTML('perm-' + d.id, !!perms[d.id], d.label, d.sub); });
    html += '</div>';

    // Conteo a ciegas
    html += '<div class="rs-section"><div class="rs-section-title">🕶️ Conteo a ciegas</div>' +
      toggleHTML('ciego', cfg.ciego, 'Ocultar cantidades anteriores', 'Oculta la referencia “Ant: N” y “Copiar anterior a vacíos” para que se cuente lo que hay en el estante.') + '</div>';

    // Notificaciones
    html += '<div class="rs-section"><div class="rs-section-title">🔔 Notificaciones</div>' +
      '<div class="rs-muted" style="margin-bottom:6px">Permiso: <b>' + (perm === 'granted' ? 'concedido ✔' : perm === 'denied' ? 'bloqueado ✕' : perm === 'unsupported' ? 'no disponible' : 'sin pedir') + '</b>' +
      (perm === 'unsupported' ? ' — en iPhone necesitas iOS 16.4+ e instalar la app en pantalla de inicio.' : '') + '</div>' +
      toggleHTML('notif', cfg.notifEnabled, 'Recordatorio diario por la noche', 'Avisa si quedan productos sin contar o hay alertas.') +
      '<div class="rs-field" style="margin-top:8px"><label>Hora del recordatorio</label><input class="rs-input rs-input-sm" id="rs-notif-hora" type="time" value="' + esc(cfg.notifHora || '20:00') + '" style="width:140px"></div>' +
      '<div class="rs-btn-row"><button class="rs-btn rs-btn-dark rs-btn-sm" data-a="notif-test">Probar aviso</button></div></div>';

    // General
    html += '<div class="rs-section"><div class="rs-section-title">⚙️ General</div>' +
      toggleHTML('upd', cfg.avisoActualizacion, 'Avisar cuando hay versión nueva', 'Muestra un aviso para actualizar y no quedarse con versiones viejas.') +
      toggleHTML('backup', cfg.respaldoSemanal, 'Recordar el respaldo cada semana', 'Aviso cuando pasan 7 días sin descargar una copia.') + '</div>';

    // Acerca
    html += '<div class="rs-section"><div class="rs-section-title">ℹ️ Acerca de</div>' +
      '<div class="rs-muted">Mejoras Rancho Sofía <b>v2.0</b> sobre Inventario Café v2.4.<br>Nombre en este dispositivo: <b>' + esc(u.name || '(sin nombre)') + '</b></div>' +
      '<div class="rs-btn-row" style="margin-top:8px"><button class="rs-btn rs-btn-ghost rs-btn-sm" data-a="name-edit">Cambiar mi nombre</button></div></div>';
    panelBody.innerHTML = html;

    // binds
    var bPush = panelBody.querySelector('[data-a="nube-push"]');
    if (bPush) bPush.addEventListener('click', function () {
      var pinE = ($('#rs-pin-equipo') && $('#rs-pin-equipo').value || '').trim();
      var c2 = getCfg();
      if (pinE) {
        if (!/^\d{4,8}$/.test(pinE)) { toast('El PIN del equipo debe tener 4 a 8 dígitos'); return; }
        c2.pinEquipo = pinE; saveCfg(c2, true);
      }
      if (!getCfg().pinEquipo) { toast('Escribe un PIN para cifrar la configuración'); return; }
      subirCfgNube().then(function (r) { toast(r === 'ok' ? 'Configuración compartida (cifrada)' : r === 'sin-pin' ? 'Falta el PIN del equipo' : 'No se pudo subir'); });
    });
    var bPull = panelBody.querySelector('[data-a="nube-pull"]');
    if (bPull) bPull.addEventListener('click', function () {
      bajarCfgNube().then(function (ch) {
        toast(ch === true ? 'Configuración actualizada desde el servidor' : ch === 'sin-pin' ? 'Configura el PIN del equipo primero' : 'Sin cambios nuevos');
        renderPanel();
      });
    });

    // --- Conectar / probar / desconectar Firebase ---
    var bFbConnect = panelBody.querySelector('[data-a="fb-connect"]');
    if (bFbConnect) bFbConnect.addEventListener('click', function () {
      var inp = document.getElementById('rs-fb-url');
      var raw = (inp && inp.value || '').trim();
      if (!raw) { toast('Escribe la URL de tu Firebase'); return; }
      var norm = raw.replace(/\/$/, '');
      if (!/^https:\/\/[a-z0-9-]+\.(firebaseio\.com|firebasedatabase\.app)$/i.test(norm)) {
        pintarDiag({ ok: false, msg: 'URL inválida. Debe verse como https://algo-default-rtdb.firebaseio.com' });
        return;
      }
      pintarDiag({ ok: false, msg: 'Probando…' });
      var box = document.getElementById('rs-fb-diag');
      if (box) { box.className = 'rs-diag'; box.textContent = '⏳ Probando conexión…'; }
      diagNube(norm).then(function (res) {
        if (res.ok) {
          try { localStorage.setItem(CLOUD_URL_KEY, norm); } catch (e) {}
          pintarDiag(res);
          toast('Firebase conectado');
          setTimeout(renderPanel, 900);
        } else {
          pintarDiag(res);
          toast('No se pudo conectar');
        }
      });
    });

    var bFbTest = panelBody.querySelector('[data-a="fb-test"]');
    if (bFbTest) bFbTest.addEventListener('click', function () {
      var inp = document.getElementById('rs-fb-url');
      var val = (inp && inp.value || '').trim() || cloudUrl();
      var box = document.getElementById('rs-fb-diag');
      if (box) { box.className = 'rs-diag'; box.textContent = '⏳ Probando conexión…'; }
      diagNube(val).then(pintarDiag);
    });

    var bFbDisc = panelBody.querySelector('[data-a="fb-disconnect"]');
    if (bFbDisc) bFbDisc.addEventListener('click', function () {
      try { localStorage.removeItem(CLOUD_URL_KEY); } catch (e) {}
      toast('Firebase desconectado en este teléfono');
      renderPanel();
    });

    // --- Sala en vivo: publicar foto / ver estado ---
    var bSalaSubir = panelBody.querySelector('[data-a="sala-subir"]');
    if (bSalaSubir) bSalaSubir.addEventListener('click', function () {
      pintarSala('⏳ Publicando…');
      publicarFoto().then(function (r) {
        if (r === 'ok') { pintarSala('✅ Publicado. Los demás teléfonos ya pueden traerlo al abrir la app.', true); toast('Foto publicada'); }
        else if (r === 'sin-libreria') pintarSala('❌ No se encontró la librería MQTT. Abre la app de nuevo e inténtalo.', false);
        else if (r === 'sin-datos') pintarSala('❌ Este teléfono todavía no tiene inventario cargado.', false);
        else pintarSala('❌ No se pudo publicar (' + r + '). Revisa el internet.', false);
      });
    });

    var bSalaEstado = panelBody.querySelector('[data-a="sala-estado"]');
    if (bSalaEstado) bSalaEstado.addEventListener('click', function () {
      var st = getState();
      if (!st) { pintarSala('❌ Sin inventario local.', false); return; }
      var w = (st.weeks || [])[0];
      var regs = w && w.records ? Object.keys(w.records).length : 0;
      pintarSala('📦 Productos: ' + (st.products || []).length +
        ' · Semanas: ' + (st.weeks || []).length +
        ' · Con conteos: ' + regs +
        '\nSala: ' + salaActual() +
        '\nPIN en el estado: ' + (st.adminPin ? '⚠️ PRESENTE' : '✅ limpio'), st.adminPin ? false : true);
    });

    permDefs.forEach(function (d) {
      bindToggle('perm-' + d.id, function (v) {
        var c3 = getCfg(); c3.permisos = c3.permisos || {}; c3.permisos[d.id] = v; saveCfg(c3);
        toast(v ? 'Empleado puede ver: ' + d.label : 'Oculto para empleados: ' + d.label);
      });
    });
    bindToggle('ciego', function (v) { var c4 = getCfg(); c4.ciego = v; saveCfg(c4); aplicarCiego(); toast(v ? 'Conteo a ciegas activado' : 'Conteo a ciegas desactivado'); });
    bindToggle('notif', function (v) {
      var c5 = getCfg();
      if (v) {
        pedirPermisoNotif().then(function (p) {
          c5.notifEnabled = true; saveCfg(c5);
          toast(p === 'granted' ? 'Recordatorios activados' : p === 'unsupported' ? 'Este navegador no permite avisos' : 'Permiso no concedido');
          renderPanel();
        });
      } else { c5.notifEnabled = false; saveCfg(c5); toast('Recordatorios desactivados'); }
    });
    bindToggle('upd', function (v) { var c6 = getCfg(); c6.avisoActualizacion = v; saveCfg(c6, true); toast(v ? 'Avisos activados' : 'Avisos desactivados'); });
    bindToggle('backup', function (v) { var c7 = getCfg(); c7.respaldoSemanal = v; saveCfg(c7, true); toast(v ? 'Recordatorio semanal activado' : 'Recordatorio desactivado'); });

    $('#rs-notif-hora').addEventListener('change', function () { var c8 = getCfg(); c8.notifHora = this.value || '20:00'; saveCfg(c8, true); });
    panelBody.querySelector('[data-a="notif-test"]').addEventListener('click', function () {
      pedirPermisoNotif().then(function (p) {
        if (p !== 'granted') { toast('Sin permiso de notificaciones en este navegador'); return; }
        enviarNotif('☕ Rancho Sofía · Prueba', 'Si ves este mensaje, los avisos funcionan.').then(function (ok) { toast(ok ? 'Aviso enviado' : 'El navegador no mostró el aviso'); });
      });
    });
    panelBody.querySelector('[data-a="pin-save"]').addEventListener('click', function () {
      var pin = ($('#rs-pin-new').value || '').trim(), c9 = ($('#rs-pin-confirm').value || '').trim();
      if (!/^\d{4,8}$/.test(pin)) { toast('El PIN debe tener 4 a 8 dígitos'); return; }
      if (pin !== c9) { toast('Los PIN no coinciden'); return; }
      var salt = randSalt();
      sha256(salt + '::' + pin).then(function (h) {
        var c = getCfg(); c.pinSalt = salt; c.pinHash = h; saveCfg(c, true);
        try { sessionStorage.setItem(SESSION_PIN, h); } catch (e) { }
        toast('PIN activado ✔'); renderPanel();
      });
    });
    var btnLock = panelBody.querySelector('[data-a="pin-lock"]');
    if (btnLock) btnLock.addEventListener('click', cerrarSesionAdmin);
    var btnRm = panelBody.querySelector('[data-a="pin-remove"]');
    if (btnRm) btnRm.addEventListener('click', function () {
      rsConfirm('¿Quitar el PIN? Cualquiera podrá entrar en modo administrador.', 'Quitar').then(function (ok) {
        if (!ok) return;
        var c = getCfg(); c.pinHash = null; c.pinSalt = null; saveCfg(c, true);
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
      capa().appendChild(ov);
      function done() { ov.remove(); }
      ov.querySelector('[data-x]').addEventListener('click', done);
      ov.querySelector('[data-ok]').addEventListener('click', function () { setUser({ name: $('#rs-name-in').value.trim() }); done(); toast('Nombre guardado'); renderPanel(); });
      ov.addEventListener('click', function (e) { if (e.target === ov) done(); });
    });
  }

  /* ---------------- FAB ---------------- */
  /* --------------------------------------------------------------
     Botón "Mejoras" — ahora ARRIBA, en el encabezado de la app
     --------------------------------------------------------------
     Antes era una burbuja flotante abajo a la izquierda que estorbaba
     y tapaba la tarjeta de "Pérdida / Merma". Ahora se inyecta dentro de
     la barra de acciones del encabezado, junto a "+ Producto" y "En Vivo".
     Si por algún motivo no existe el encabezado, cae de vuelta a la
     burbuja flotante de abajo (sin romperse).
  ---------------------------------------------------------------- */
  function crearFab() {
    // reutilizar el que ya exista (el header se redibuja a veces)
    var previo = $('#rs-fab');
    if (previo) {
      var yaArriba = !!(previo.parentElement && previo.parentElement.closest('header'));
      // Si ya está en el encabezado, no hay nada que hacer.
      if (yaArriba) { previo.__rsEnHeader = true; return; }
      // Si está en la capa de abajo pero el encabezado ya existe, se retira
      // para volver a colgarlo arriba (esa es toda la razón del reintento).
      try { previo.parentElement.removeChild(previo); } catch (e) { }
    }

    var b = el('button', 'rs-fab'); b.id = 'rs-fab';
    b.setAttribute('aria-label', 'Abrir mejoras del inventario');
    b.innerHTML = '<span class="rs-fab-spark">✦</span><span>Mejoras</span><span class="rs-fab-badge" id="rs-fab-badge" style="display:none">0</span>';
    b.addEventListener('click', function () { abrirPanel(); });

    // ¿dónde está la barra de acciones del encabezado?
    var barra = null;
    try {
      var cab = document.querySelector('header');
      if (cab) {
        var mejor = null, mejorPeso = -1;
        var todos = cab.querySelectorAll('div');
        for (var i = 0; i < todos.length; i++) {
          var d = todos[i];
          if (!/flex/.test(d.className || '')) continue;
          var susBotones = d.querySelectorAll('button').length;
          if (susBotones < 3) continue;
          // buscamos el grupo que contiene "+ Producto"
          var esBarraAcciones = /Producto/.test(d.textContent || '') && /En Vivo/.test(d.textContent || '');
          var peso = susBotones + (esBarraAcciones ? 100 : 0);
          // preferir el contenedor MÁS ESPECÍFICO (menos descendientes)
          if (peso > mejorPeso) { mejorPeso = peso; mejor = d; }
        }
        // refinar: bajar al hijo que realmente agrupa los botones
        if (mejor) {
          var hijos = mejor.querySelectorAll('div');
          for (var j = 0; j < hijos.length; j++) {
            var h = hijos[j];
            if (h.querySelectorAll('button').length >= 3 &&
                /Producto/.test(h.textContent || '') &&
                h.querySelectorAll('button').length < mejor.querySelectorAll('button').length) {
              mejor = h;
            }
          }
          barra = mejor;
        }
      }
    } catch (e) { }

    if (barra) {
      b.__rsEnHeader = true;
      b.classList.add('rs-fab-arriba');
      barra.appendChild(b);
    } else {
      b.__rsEnHeader = false;
      b.classList.remove('rs-fab-arriba');
      capa().appendChild(b);
    }
  }
  function actualizarBadge() {
    var badge = $('#rs-fab-badge'); if (!badge) return;
    var st = getState(); if (!st) { badge.style.display = 'none'; return; }
    var r = resumen(st);
    if (r.alertas > 0) { badge.textContent = r.alertas > 99 ? '99+' : String(r.alertas); badge.style.display = 'inline-flex'; }
    else badge.style.display = 'none';
  }

  /* ---------------- arranque ---------------- */
  function refreshAll() { evaluarGate(); aplicarCiego(); crearFab(); actualizarBadge(); if (panelAbierto()) renderPanel(); }

/* ============================================================
   ARREGLO: "se borra lo que escribo" en el modal de producto
   ------------------------------------------------------------
   CAUSA REAL (medida, no supuesta):
     app.js tiene  useState(Date.now())  +  setInterval(()=>T(Date.now()), 4500)
     Ese reloj actualiza el estado del componente raíz cada 4.5 s. Cuando el
     usuario está escribiendo el nombre de un producto nuevo, React vuelve a
     dibujar el modal y el campo se vacía. Se comprobó interceptando el
     setter de input.value: el cambio venía de React (stack: sp -> n2 en
     app.js), no de este archivo.

   SOLUCIÓN (sin poder tocar app.js, que está minificado):
     1. Mientras el usuario escribe en un campo de texto, se recuerda el
        valor y su posición del cursor.
     2. Un MutationObserver repone el valor si React lo vacía.
     3. Se evita que el re-render robe el foco.
   Se activa sola al detectar el foco en un input de texto y se apaga al
   salir del campo.
   ============================================================ */
  /* ------------------------------------------------------------------
     Protección MULTI-CAMPO contra el re-render de app.js
     ------------------------------------------------------------------
     app.js redibuja la app en varios momentos (reloj de 4,5 s, latidos de
     "En Vivo", etc.). Cada redibujado vaciaba los campos de texto del
     formulario de producto.

     Antes esto vigilaba UN solo campo (el último tocado), así que al pasar
     del Nombre a la Merma el Nombre quedaba desprotegido y se borraba.
     Medido con Playwright: escribir nombre → segundo toque en el nombre →
     tocar Inv. Inicial → el nombre desaparecía.

     Ahora se recuerdan TODOS los campos de texto que tengan contenido y se
     repone cualquiera que React vacíe, conservando el cursor del campo
     activo y sin robar el foco.
  ------------------------------------------------------------------ */
  var camposRecordados = [];          // [{ el, valor, cursor }]

  function esCampoDeTexto(e) {
    return !!e && e.tagName === 'INPUT' &&
      /^(text|search|url|email|tel|password|number|)$/i.test(e.type || 'text') &&
      !e.readOnly && !e.disabled;
  }

  function recordarCampo(e) {
    if (!esCampoDeTexto(e)) return;
    var reg = null;
    for (var i = 0; i < camposRecordados.length; i++) {
      if (camposRecordados[i].el === e) { reg = camposRecordados[i]; break; }
    }
    if (!reg) { reg = { el: e, valor: '', cursor: 0 }; camposRecordados.push(reg); }
    if (e.value !== '') {
      reg.valor = e.value;
      try { reg.cursor = e.selectionStart == null ? e.value.length : e.selectionStart; }
      catch (err) { reg.cursor = e.value.length; }
    }
    // limpiar campos que ya no están en el documento
    camposRecordados = camposRecordados.filter(function (r) { return document.body.contains(r.el); });
  }

  /* ------------------------------------------------------------------
     Escribir el valor "como lo haría una persona" para React
     ------------------------------------------------------------------
     Detalle CRÍTICO descubierto midiendo el bug de "no se agrega el producto":

     React engancha su propio setter de `value` en cada input (el
     "valueTracker") para saber si el cambio vino de él o del usuario. Si se
     escribe con `input.value = x` se pasa por ESE setter, el tracker queda
     sincronizado, y el evento `input` posterior no se ve como un cambio:
     React NO actualiza su estado.

     Consecuencia en esta app: el formulario de producto guarda el nombre en
     un estado de React (`useState`) y su `useEffect` lo limpia cada vez que
     el componente padre se vuelve a dibujar (dependencia `[e, u, y, i]`).
     Al reponer el texto en el DOM sin avisar a React, el estado quedaba
     vacío y el submit hacía `if (!d.trim()) return` — sin tocar nada y sin
     ningún mensaje. Era el 50% de los "no se agrega".

     Se usa el setter NATIVO del prototipo (el mismo truco de las librerías
     de testing) para que el tracker de React detecte la diferencia y su
     onChange se dispare de verdad.
  ------------------------------------------------------------------ */
  function escribirComoHumano(el, valor) {
    try {
      var proto = (el.tagName === 'TEXTAREA') ? window.HTMLTextAreaElement.prototype
        : (el.tagName === 'SELECT') ? window.HTMLSelectElement.prototype
          : window.HTMLInputElement.prototype;
      var desc = Object.getOwnPropertyDescriptor(proto, 'value');
      if (desc && desc.set) desc.set.call(el, valor);
      else el.value = valor;
    } catch (e) { try { el.value = valor; } catch (e2) { } }
  }

  function reponerCamposPerdidos() {
    for (var i = camposRecordados.length - 1; i >= 0; i--) {
      var r = camposRecordados[i];
      var e = r.el;
      if (!document.body.contains(e)) { camposRecordados.splice(i, 1); continue; }
      if (r.valor === '') continue;
      if (e.value === '') {
        try {
          var activo = (document.activeElement === e);
          // setter nativo + eventos: así React actualiza su estado
          escribirComoHumano(e, r.valor);
          e.dispatchEvent(new Event('input', { bubbles: true }));
          e.dispatchEvent(new Event('change', { bubbles: true }));
          if (activo) { try { e.setSelectionRange(r.cursor, r.cursor); } catch (err) { } }
          else { try { e.focus(); e.setSelectionRange(r.cursor, r.cursor); } catch (err) { } }
        } catch (err) { }
      } else if (e.value !== r.valor && e === document.activeElement) {
        r.valor = e.value;   // el usuario siguió escribiendo: actualizar
      }
    }
  }

  function vigilarCamposDeTexto() {
    document.addEventListener('input', function (ev) {
      if (esCampoDeTexto(ev.target)) recordarCampo(ev.target);
    }, true);
    document.addEventListener('focusin', function (ev) {
      if (esCampoDeTexto(ev.target)) recordarCampo(ev.target);
    }, true);
    document.addEventListener('keyup', function (ev) {
      if (esCampoDeTexto(ev.target)) recordarCampo(ev.target);
    }, true);
    // si el usuario borra a propósito un campo (lo deja vacío y sigue escribiendo),
    // se actualiza el recuerdo al salir del campo
    document.addEventListener('focusout', function (ev) {
      var t = ev.target;
      setTimeout(function () {
        for (var i = 0; i < camposRecordados.length; i++) {
          if (camposRecordados[i].el === t) { camposRecordados[i].valor = t.value || ''; break; }
        }
      }, 120);
    }, true);

    // reposición inmediata ante mutaciones y red de seguridad periódica
    try {
      var obs = new MutationObserver(function () { reponerCamposPerdidos(); });
      obs.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['value'] });
    } catch (e) { }
    setInterval(reponerCamposPerdidos, 200);

    // al cerrar o enviar el formulario, olvidar todo (para no reponer basura)
    document.addEventListener('submit', function () { camposRecordados = []; }, true);
    document.addEventListener('click', function (ev) {
      var b = ev.target && ev.target.closest ? ev.target.closest('button') : null;
      if (b && /cancelar|agregar|guardar|crear|añadir/i.test(b.textContent || '')) {
        setTimeout(function () { camposRecordados = []; }, 1200);
      }
    }, true);
  }

/* ============================================================
   CAUSA DE LA MERMA — aparece al escribir la cantidad
   ============================================================
   Pedido del usuario: "al introducir el número de merma debe salir la
   opción de cuál es la causa".

   Antes: la cantidad de merma se escribía en el formulario de producto y
   el motivo sólo se podía asignar después, en Mejoras → Mermas.
   Ahora: en cuanto se escribe un número mayor que 0 en "− Pérdida/Merma",
   justo debajo aparece un selector con los motivos configurados y un
   campo para anotar una observación. La causa se guarda como "pendiente"
   y se aplica al producto en cuanto se crea.

   El formulario de producto pertenece a app.js (React, minificado), así
   que se engancha desde afuera: se detecta el campo por su etiqueta y se
   inserta el bloque en su contenedor. No se toca app.js.
   ============================================================ */
  var PENDIENTE_KEY = 'rs_merma_pendiente_v1';

  function campoMerma() {
    // El campo "− Pérdida/Merma" se identifica por su ETIQUETA: el texto
    // "Pérdida / Merma" está en el mismo bloque pequeño que el input.
    var todos = document.querySelectorAll('.fixed input[type="number"]');
    var mejor = null, mejorLargo = 99999;
    for (var i = 0; i < todos.length; i++) {
      var cont = todos[i].parentElement;
      for (var n = 0; n < 3 && cont; n++) {
        var txt = (cont.textContent || '');
        if (/p[eé]rdida\s*\/\s*merma|merma/i.test(txt)) {
          // entre todos los que hagan match, elegir el contenedor MÁS PEQUEÑO
          // (el bloque exacto del campo), así no confundimos con otro input
          if (txt.length < mejorLargo) { mejor = todos[i]; mejorLargo = txt.length; }
          break;
        }
        cont = cont.parentElement;
      }
    }
    return mejor;
  }

  function inyectarCausaMerma() {
    var campo = campoMerma();
    if (!campo) return;
    var yaExiste = document.getElementById('rs-causa-merma');
    if (yaExiste && yaExiste.__para === campo && yaExiste.isConnected) return;

    // contenedor donde insertar: el bloque que envuelve al input
    var caja = campo.closest('div');
    for (var n = 0; n < 3 && caja; n++) {
      if (/p[eé]rdida|merma/i.test(caja.textContent || '')) break;
      caja = caja.parentElement;
    }
    if (!caja) return;

    var val = parseFloat(campo.value);
    var visible = !isNaN(val) && val > 0;
    if (!visible) {
      if (yaExiste) yaExiste.remove();
      return;
    }
    if (yaExiste && yaExiste.__para === campo) return;

    var bloque = el('div', 'rs-causa-merma');
    bloque.id = 'rs-causa-merma';
    bloque.__para = campo;

    var lista = motivos();
    bloque.innerHTML =
      '<div class="rs-causa-tit">¿Cuál es la causa de la merma?</div>' +
      '<select class="rs-input rs-input-sm rs-causa-sel"><option value="">Elegí el motivo…</option>' +
      lista.map(function (m) { return '<option>' + esc(m) + '</option>'; }).join('') +
      '</select>' +
      '<input class="rs-input rs-input-sm rs-causa-obs" maxlength="80" placeholder="Observación (opcional): Ej. se cayó la jarra">' +
      '<div class="rs-causa-aviso">Se guarda con el producto al agregarlo.</div>';

    // recuperar lo que hubiera pendiente
    var pend = {};
    try { pend = JSON.parse(localStorage.getItem(PENDIENTE_KEY) || '{}'); } catch (e) { }
    if (pend.motivo) { var sel0 = bloque.querySelector('.rs-causa-sel'); if (sel0) sel0.value = pend.motivo; }
    if (pend.obs) { var obs0 = bloque.querySelector('.rs-causa-obs'); if (obs0) obs0.value = pend.obs; }

    function guardarPendiente() {
      var s = bloque.querySelector('.rs-causa-sel');
      var o = bloque.querySelector('.rs-causa-obs');
      try {
        localStorage.setItem(PENDIENTE_KEY, JSON.stringify({
          motivo: (s && s.value) || '', obs: (o && o.value) || '', qty: campo.value, cuando: Date.now()
        }));
      } catch (e) { }
    }
    bloque.querySelector('.rs-causa-sel').addEventListener('change', guardarPendiente);
    bloque.querySelector('.rs-causa-obs').addEventListener('input', guardarPendiente);

    // Insertar a TODO EL ANCHO, al final del bloque "Ventas y Existencias"
    // (si se mete en la columna del campo queda aplastado y no se puede tocar).
    var seccion = caja;
    while (seccion && seccion.parentElement && !/Ventas y Existencias/i.test(seccion.textContent || '')) {
      seccion = seccion.parentElement;
    }
    if (seccion && /Ventas y Existencias/i.test(seccion.textContent || '')) {
      var hijoCol = seccion.querySelector('.grid');
      if (hijoCol && hijoCol.parentElement === seccion) seccion.appendChild(bloque);
      else seccion.appendChild(bloque);
    } else {
      var destino = campo.parentElement;
      if (destino && destino.parentElement) destino.parentElement.insertBefore(bloque, destino.nextSibling);
      else if (caja) caja.appendChild(bloque);
    }
  }

  /* Vigila el campo de merma para mostrar/ocultar el selector de causa */
  function vigilarCausaMerma() {
    document.addEventListener('input', function (ev) {
      var t = ev.target;
      if (!t || t.tagName !== 'INPUT' || t.type !== 'number') return;
      var esMerma = false;
      try {
        var c = t.closest('div');
        for (var n = 0; n < 4 && c; n++) {
          if (/p[eé]rdida|merma/i.test(c.textContent || '')) { esMerma = true; break; }
          c = c.parentElement;
        }
      } catch (e) { }
      if (!esMerma) return;
      setTimeout(inyectarCausaMerma, 30);
    }, true);

    // al abrir el modal también revisar (por si vuelve con valor)
    setInterval(function () {
      if (document.querySelector('.fixed')) inyectarCausaMerma();
    }, 1200);
  }

  /* Al crear un producto: si hay una causa pendiente, guardarla */
  function aplicarCausaPendiente() {
    var pend = null;
    try { pend = JSON.parse(localStorage.getItem(PENDIENTE_KEY) || 'null'); } catch (e) { }
    if (!pend || !pend.motivo) { try { localStorage.removeItem(PENDIENTE_KEY); } catch (e) { } return; }
    if (Date.now() - (pend.cuando || 0) > 15 * 60 * 1000) { try { localStorage.removeItem(PENDIENTE_KEY); } catch (e) { } return; }

    var st = getState(); if (!st) return;
    var week = activeWeek(st); if (!week) return;
    var hoy = DAYS[dayIndexFor(week)];

    // El producto recién creado es el último que se agregó a la lista.
    // Si todavía no tiene cantidad de merma guardada, igual se lea asigna
    // el motivo: lo que importa es no perderlo.
    var prods = st.products || [];
    var candidatos = [];
    for (var k = prods.length - 1; k >= 0 && candidatos.length < 8; k--) {
      if (prods[k] && prods[k].id) candidatos.push(prods[k]);
    }
    var objetivo = null;
    for (var i = 0; i < candidatos.length; i++) {
      if (!motivoDe(week.id, candidatos[i].id, hoy)) { objetivo = candidatos[i]; break; }
    }
    if (objetivo) {
      // asegurar su registro en la semana para que la merma quede ligada
      week.records = week.records || {};
      if (!week.records[objetivo.id]) week.records[objetivo.id] = {};
      if (pend.qty !== '' && pend.qty != null && week.records[objetivo.id].perdida == null) {
        week.records[objetivo.id].perdida = Number(pend.qty) || 0;
      }
      localStorage.setItem(STATE_KEY, JSON.stringify(st));
      setMerma(week.id, objetivo.id, hoy, pend.motivo + (pend.obs ? ' — ' + pend.obs : ''));
      toast('Causa de merma guardada: ' + pend.motivo);
    }
    try { localStorage.removeItem(PENDIENTE_KEY); } catch (e) { }
  }

  /* ============================================================
     ARREGLO: los productos creados salían SIN id
     ============================================================
     Medido: los 172 productos originales tienen id "prod-001"...
     "prod-172". Todo producto dado de alta desde el botón "+ Producto"
     quedaba con id = undefined. Consecuencias para el usuario:
       · no se le podía guardar conteo del día, merma, venta ni costo;
       · no entraba al historial ni a los respaldos por producto;
       · la "causa de la merma" no tenía a qué producto pegarse.

     Aquí se completa lo que falte: si un producto no tiene id, se le
     asigna uno estable (prod-XXX) apenas aparece en el estado, y se crea
     su registro vacío en la semana activa para que los conteos funcionen.
     ============================================================ */
  function repararProductosSinId() {
    try {
      var st = getState(); if (!st || !(st.products || []).length) return;
      var usados = {}, maxNum = 0, cambiado = false;
      (st.products || []).forEach(function (p) {
        if (p.id) {
          usados[p.id] = true;
          var m = /^prod-(\d+)$/.exec(p.id);
          if (m) maxNum = Math.max(maxNum, parseInt(m[1], 10));
        }
      });
      var week = activeWeek(st);
      (st.products || []).forEach(function (p) {
        if (p.id) return;                       // ya está bien
        var n = maxNum + 1;
        while (usados['prod-' + ('000' + n).slice(-3)]) n++;
        p.id = 'prod-' + ('000' + n).slice(-3);
        maxNum = n; usados[p.id] = true; cambiado = true;
        // registro vacío en la semana activa
        if (week) {
          week.records = week.records || {};
          if (!week.records[p.id]) week.records[p.id] = {};
        }
      });
      if (cambiado) {
        localStorage.setItem(STATE_KEY, JSON.stringify(st));
        try { if (window.__rsAvisarCambio) window.__rsAvisarCambio(); } catch (e) { }
      }
    } catch (e) { }
  }

  function init() {
    try {
      crearFab();
      vigilarCausaMerma();
      // El encabezado de React se dibuja DESPUÉS de este init(): se reintenta
      // hasta que exista, para poder colgar el botón arriba.
      var intentosFab = 0;
      var timerFab = setInterval(function () {
        intentosFab++;
        var f = $('#rs-fab');
        var arriba = !!(f && f.parentElement && f.parentElement.closest('header'));
        if (arriba || intentosFab > 40) { clearInterval(timerFab); return; }
        crearFab();
      }, 500);
      vigilarCamposDeTexto();
      evaluarGate();
      aplicarCiego();
      actualizarBadge();
      configurarActualizaciones();
      blindarEstado();
      limpiarPinDelEstado();
      setInterval(limpiarPinDelEstado, 30 * 1000);
      bajarCfgNube().then(function (ch) { if (ch) { toast('Configuración sincronizada'); if (panelAbierto()) renderPanel(); } });
      setInterval(function () { if (!esAdmin()) bajarCfgNube(); }, 5 * 60 * 1000);
      setTimeout(recordarRespaldo, 9000);
      setInterval(recordarRespaldo, 5 * 60 * 1000);
      setInterval(revisarRecordatorio, 30000);
      setTimeout(revisarRecordatorio, 5000);
      setInterval(function () { aplicarCiego(); actualizarBadge(); evaluarGate(); vigilarRol(); }, 3000);
      (function () {
        var nPrev = null;
        setInterval(function () {
          try {
            var st = getState(); if (!st) return;
            var n = (st.products || []).length;
            if (nPrev !== null && n > nPrev) {
              // el producto recién creado puede venir sin id: se completa
              repararProductosSinId();
              setTimeout(aplicarCausaPendiente, 600);
            }
            nPrev = n;
          } catch (e) { }
        }, 900);
      })();
      setTimeout(repararProductosSinId, 3000);
      window.addEventListener('storage', function (e) {
        if (!e.key || e.key === STATE_KEY || e.key === USER_KEY) { actualizarBadge(); if (panelAbierto()) renderPanel(); }
      });
      var vistoDatos = false;
      setInterval(function () {
        if (vistoDatos) return;
        var st = getState();
        if (st && (st.weeks || []).some(function (w) { return w.records && Object.keys(w.records).length > 0; })) { vistoDatos = true; recordarRespaldo(); }
      }, 5000);
    } catch (e) { console.warn('Mejoras: error al iniciar', e); }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  window.RSMejoras = {
    abrir: abrirPanel, cerrar: cerrarPanel,
    resumen: function () { var st = getState(); return st ? resumen(st) : null; },
    cierreTexto: cierreTexto, comprasTexto: comprasTexto,
    getCfg: getCfg, saveCfg: saveCfg, getUser: getUser, setUser: setUser,
    descargarRespaldo: descargarRespaldo, evaluarGate: evaluarGate,
    analitica: function () { var st = getState(); return st ? analitica(st) : null; },
    cifrarCfg: cifrarCfg, descifrarCfg: descifrarCfg,
    hoy: todayISO
  };
})();
