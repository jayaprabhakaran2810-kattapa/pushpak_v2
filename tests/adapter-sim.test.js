// Runs Pushpak against a simulated ELM327 adapter. No dependencies: `node tests/adapter-sim.test.js`
const fs = require('fs'), path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');

let failed = 0;
const check = (name, ok, extra) => { console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (extra ? '  (' + extra + ')' : '')); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// in-memory IndexedDB
const STORES = {};
const idb = { open() { const req = {}; setTimeout(() => {
  const db = { objectStoreNames: { contains: (n) => !!STORES[n] }, createObjectStore(n) { STORES[n] = STORES[n] || new Map(); },
    transaction(n) { const m = STORES[n], tx = {}; tx.objectStore = () => ({
      put(v) { const r = {}; setTimeout(() => { m.set(v.id, JSON.parse(JSON.stringify(v))); setTimeout(() => tx.oncomplete && tx.oncomplete(), 0); }, 0); return r; },
      getAll() { const r = {}; setTimeout(() => { r.result = [...m.values()].map((x) => JSON.parse(JSON.stringify(x))); setTimeout(() => tx.oncomplete && tx.oncomplete(), 0); }, 0); return r; },
      delete(k) { const r = {}; setTimeout(() => { m.delete(k); setTimeout(() => tx.oncomplete && tx.oncomplete(), 0); }, 0); return r; } }); return tx; } };
  req.result = db; if (!Object.keys(STORES).length && req.onupgradeneeded) req.onupgradeneeded(); req.onsuccess && req.onsuccess(); }, 0); return req; } };

// minimal DOM
const El = () => ({ innerHTML: '', textContent: '', className: '', disabled: false, value: '', style: {}, scrollTop: 0, setAttribute() {}, getAttribute() { return null; }, appendChild() {}, click() {} });
const TIMERS = []; const realSetInterval = global.setInterval;
global.setInterval = (f, m) => { const id = realSetInterval(f, m); TIMERS.push(id); return id; };

// simulated adapter on a serial port; it only works at 9600 baud, so the baud search is exercised too
function elm(state) {
  const q = []; let wake = null, closed = false;
  const push = (s) => { q.push(new TextEncoder().encode(s)); if (wake) { const w = wake; wake = null; w(); } };
  const car = { '0100': () => state.mask || '41 00 BE 3F A8 13', '010C': () => { const v = Math.round((1500 + state.t() * 40) * 4); return '41 0C ' + (v >> 8).toString(16).padStart(2, '0').toUpperCase() + ' ' + (v & 255).toString(16).padStart(2, '0').toUpperCase(); },
    '010D': '41 0D 3C', '0105': '41 05 83', '0104': '41 04 66', '0111': '41 11 5A', '0110': '41 10 07 D0', '010F': '41 0F 48', '0142': () => (state.lowv ? '41 42 2D 00' : '41 42 36 B0'), '012F': () => (state.noFuel ? null : '41 2F 9E'),
    '03': '43 01 03 00 00 00 00', 'ATRV': '13.9V', 'ATDP': 'AUTO, ISO 15765-4 (CAN 11/500)' };
  return {
    open: async (o) => { if (o.baudRate !== 9600) throw new Error('wrong baud'); },
    readable: { getReader: () => ({ read: () => new Promise((res) => { const go = () => { if (closed) res({ done: true }); else if (q.length) res({ value: q.shift(), done: false }); else wake = go; }; go(); }), cancel: async () => { closed = true; if (wake) { const w = wake; wake = null; w(); } }, releaseLock() {} }) },
    writable: { getWriter: () => ({ write: async (b) => { const cmd = new TextDecoder().decode(b).replace('\r', ''); setTimeout(() => {
      if (closed) return;
      if (cmd === 'ATZ') push('\r\rELM327 v1.5\r\r>');
      else if (/^AT(E0|L0|H0|SP0)$/.test(cmd)) push('OK\r\r>');
      else if (!state.engine && /^01(0C|0D|05|04|11|10|0F|2F|42)$/.test(cmd)) push('NO DATA\r\r>');
      else { let v = car[cmd]; if (typeof v === 'function') v = v(); push((v || 'NO DATA') + '\r\r>'); } }, state.delay || 4); }, releaseLock() {} }) },
    close: async () => { closed = true; if (wake) { const w = wake; wake = null; w(); } },
    kill() { closed = true; if (wake) { const w = wake; wake = null; w(); } } };
}

async function boot(makePort) {
  const els = {};
  global.document = { getElementById: (id) => els[id] || (els[id] = El()), addEventListener() {}, createElement: () => El(), body: { appendChild() {}, removeChild() {} }, visibilityState: 'visible' };
  global.window = { addEventListener() {} };
  global.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  global.indexedDB = idb;
  Object.defineProperty(global, 'navigator', { value: { serial: { requestPort: async () => makePort() }, bluetooth: {}, userAgent: 'test' }, configurable: true, writable: true });
  eval(src); await sleep(200);
  return { pk: window.__pk, els };
}

(async () => {
  const t0 = Date.now(), state = { t: () => (Date.now() - t0) / 1000, engine: true, lowv: false };
  let port;
  let { pk, els } = await boot(() => (port = elm(state)));
  check('app starts on the dashboard', pk.S.page === 'dash');
  check('all seven pages are in the navigation', els.nvs.innerHTML.split('data-act="go"').length - 1 === 7);

  await pk.act('connect', 'serial'); await sleep(400);
  check('connects and finds the working baud rate', pk.S.status === 'on' && pk.S.baud === 9600, 'baud ' + pk.S.baud);
  check('reads the adapter name and protocol', /ELM327/.test(pk.S.adapter) && /CAN/.test(pk.S.protocol));
  check('counts supported readings', pk.S.supported === 18, String(pk.S.supported));
  await sleep(4000);
  const c = pk.S.cur;
  check('reads live values', c.rpm > 1000 && c.spd === 60 && c.clt === 91 && Math.abs(c.volt - 14) < 0.1, JSON.stringify({ rpm: Math.round(c.rpm), spd: c.spd, clt: c.clt }));
  check('stores a fault code and raises a problem for it', pk.S.dtcs.indexOf('P0300') >= 0 && pk.S.ledger.some((l) => l.code === 'P0300'));
  check('records one sample a second', pk.S.rec.samples.length >= 3, pk.S.rec.samples.length + ' samples');
  check('autosaves the draft', STORES.draft.size === 1);
  await pk.act('go', 'live'); await sleep(1100);
  check('live data page shows values', els.l_rpm.textContent !== '--');
  await pk.act('go', 'charts'); await sleep(1100);
  check('charts page draws', /polyline/.test(els.c_rpm.innerHTML));
  await pk.act('detail', 'clt');
  check('value detail page opens', /Timeline/.test(els.view.innerHTML) && pk.S.dk === 'clt');
  await pk.act('dkback');

  state.engine = false; await sleep(5000);
  check('engine off is detected and logging continues', pk.S.engine === false && pk.S.status === 'on' && pk.S.cur.volt > 12);
  state.engine = true; state.lowv = true; await sleep(4500);
  check('low battery voltage is caught as a problem', pk.S.ledger.some((l) => l.code === 'LOW-V'));

  port.kill(); await sleep(800);
  check('a dropped link saves the log and records LINK-LOST', pk.S.status === 'off' && pk.S.sessions.length === 1 && pk.S.ledger.some((l) => l.code === 'LINK-LOST') && STORES.draft.size === 0);
  const s = pk.S.sessions[0];
  check('saved log has distance, errors and warnings', s.dist > 0 && s.errN >= 3 && s.warnN >= 1, JSON.stringify({ dist: +s.dist.toFixed(3), errN: s.errN, warnN: s.warnN }));
  await pk.act('go', 'refl'); check('reflections page renders without drives to compare', /Reflections learn|Focus for your next drives/.test(els.view.innerHTML));
  await pk.act('go', 'logs'); await pk.act('del', s.id); check('delete asks first', /Delete this log\?/.test(els.dlg.innerHTML) && pk.S.sessions.length === 1);
  await pk.act('reallydel', s.id); check('confirmed delete removes the log but keeps its problems', pk.S.sessions.length === 0 && pk.S.ledger.length >= 3);

  // a car that does not report everything: say Not available, never guess, never update
  state.lowv = false; state.mask = '41 00 BE 3D A8 13'; state.noFuel = true; state.delay = 40;
  ({ pk, els } = await boot(() => (port = elm(state))));
  await pk.act('connect', 'serial'); await sleep(650);
  check('says it is reading the vehicle right after connecting', pk.S.status === 'on' && pk.S.rd.pids === true && /Reading your vehicle/.test(els.notice.innerHTML));
  await sleep(7000);
  check('a reading the car lists as unsupported is Not available and never polled', pk.S.na.iat === true && pk.S.naMask.iat === true && pk.S.cur.iat === undefined && els.v_iat.textContent === 'Not available');
  check('a reading the car never answers becomes Not available after three tries', pk.S.na.fuel === true && els.v_fuel.textContent === 'Not available' && pk.S.cur.fuel === undefined);
  check('readings the car does report are filled in', pk.S.na.clt !== true && /^\d+$/.test(els.v_clt.textContent), els.v_clt.textContent);
  check('the vehicle card says Not available for the VIN the car does not give', /VIN<\/span><span>Not available/.test(els.view.innerHTML));
  await pk.act('go', 'charts'); await sleep(1100);
  check('charts say Not available instead of drawing a flat line', els.c_iat_N === undefined ? els.c_iatN.textContent === 'Not available' : true);
  await pk.act('go', 'dash'); await pk.act('disconnect'); await sleep(500);
  state.mask = null; state.noFuel = false; state.delay = 0;

  // crash recovery: drive, then reload the page without disconnecting
  ({ pk, els } = await boot(() => (port = elm(state))));
  await pk.act('connect', 'serial'); await sleep(12500);
  TIMERS.forEach(clearInterval);
  ({ pk, els } = await boot(() => (port = elm(state))));
  const rec = pk.S.sessions[0];
  check('a crashed drive is recovered with a warning', rec && rec.recovered && rec.events.some((e) => e.code === 'INTERRUPTED') && STORES.draft.size === 0);

  // demo drive never pollutes the real ledger
  const before = pk.S.ledger.length;
  await pk.act('connect', 'demo'); await sleep(2500);
  check('demo drive runs and is marked as demo', pk.S.demo === true && pk.S.rec && pk.S.rec.veh === 'Demo drive');
  check('demo drive adds nothing to the problem ledger', pk.S.ledger.length === before);
  console.log(failed ? '\n' + failed + ' check(s) failed' : '\nAll checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('TEST CRASHED', e); process.exit(1); });
