/**
 * PV access for displays, over the dashboard's PVWS client.
 *
 *   loc://name<VType>(init)   kept in this browser tab, shared by all open displays
 *   sim://sine|ramp|noise     simulated here
 *   =expression               formula over other PVs
 *   ca://, pva:// and plain   PVWS
 *
 * Updates are merged and delivered once per frame, so that a screen with hundreds
 * of PVs redraws each widget at most once per frame.
 */
import { compile } from './expression.js';
import { getPvText } from '../components/common/pvText.js';

export const SEVERITIES = ['NONE', 'MINOR', 'MAJOR', 'INVALID', 'UNDEFINED'];
const EMPTY = Object.freeze({ connected: false, value: undefined, text: undefined, severity: 'UNDEFINED' });
const frame = typeof requestAnimationFrame === 'function' && typeof document !== 'undefined'
  // A hidden tab gets no animation frames; keep its values fresh all the same.
  ? (fn) => (document.hidden ? setTimeout(fn, 250) : requestAnimationFrame(fn)) : (fn) => setTimeout(fn, 0);

// ─── Reading PVWS updates ─────────────────────────────────────────────────

const B64 = { b64dbl: Float64Array, b64flt: Float32Array, b64int: Int32Array, b64srt: Int16Array };

function bytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

/** Turn a PVWS update into the fields it changes. */
export function readUpdate(msg) {
  const out = { ...msg };
  delete out.type; delete out.pv;
  // PVWS answers with a bare time stamp for a PV that it cannot reach, even one that does not exist:
  // only data shows a connection. A time stamp alone changes nothing for one that is connected.
  if (['value', 'text', 'vtype', 'b64byt', ...Object.keys(B64)].some((k) => k in msg)) out.connected = true;
  for (const [k, Type] of Object.entries(B64)) {
    if (msg[k] !== undefined) { const b = bytes(msg[k]); out.value = new Type(b.buffer, 0, Math.floor(b.length / Type.BYTES_PER_ELEMENT)); delete out[k]; delete out.text; }
  }
  if (msg.b64byt !== undefined) { out.value = bytes(msg.b64byt); out.text = getPvText(msg); delete out.b64byt; }
  // A new value without its text makes the old text wrong.
  if ('value' in msg && !('text' in msg) && !('b64byt' in msg)) out.text = undefined;
  if ('text' in msg && !('value' in msg)) out.value = undefined;
  // PVWS sends null for a PV that dropped its connection.
  if (msg.value === null) out.connected = false;
  return out;
}

export const isArray = (v) => Array.isArray(v) || ArrayBuffer.isView(v);

/** Number of a PV: the index for an enum, the first element for an array. */
export function numberOf(pv) {
  const v = isArray(pv?.value) ? pv.value[0] : pv?.value;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number') return v;
  const s = v ?? pv?.text;
  return s === undefined || s === null || String(s).trim() === '' ? NaN : Number(s);
}
/** Text of a PV as Phoebus gives it to scripts and rules: the label for an enum. */
export function stringOf(pv) {
  if (!pv?.connected) return '';
  if (pv.labels && typeof pv.value === 'number') return pv.labels[pv.value] ?? String(pv.value);
  if (pv.text !== undefined) return String(pv.text);
  if (isArray(pv.value)) return [...pv.value].slice(0, 1000).join(', ');
  return pv.value === undefined ? '' : String(pv.value);
}

// ─── Local PVs ────────────────────────────────────────────────────────────

/** loc://name<VType>(1, "a") → { core, type, init }. */
export function parseLocal(name) {
  const m = /^loc:\/\/([^<(]+)(?:<(\w+)>)?(?:\((.*)\))?\s*$/s.exec(name);
  if (!m) return { core: name, kind: 'vdouble', init: null };
  const init = m[3] === undefined ? null
    : [...m[3].matchAll(/"((?:[^"\\]|\\.)*)"|([^,\s][^,]*)/g)].map((x) => (x[1] !== undefined ? x[1].replace(/\\(.)/g, '$1') : Number.isFinite(Number(x[2])) ? Number(x[2]) : x[2].trim()));
  const kind = (m[2] || (init?.length > 1 ? (typeof init[0] === 'string' ? 'VStringArray' : 'VDoubleArray') : typeof init?.[0] === 'string' ? 'VString' : 'VDouble')).toLowerCase();
  return { core: `loc://${m[1].trim()}`, kind, init };
}

function localState(kind, init, value = init?.[0]) {
  const base = { connected: true, severity: 'NONE' };
  if (kind === 'vstring') return { ...base, vtype: 'VString', text: String(value ?? ''), value: undefined };
  if (kind === 'venum') return { ...base, vtype: 'VEnum', labels: (init || []).slice(1).map(String), value: Number(value ?? 0) };
  if (kind.endsWith('array')) return { ...base, vtype: 'VArray', value: isArray(value) ? value : init || [] };
  if (kind === 'vtable') return { ...base, vtype: 'VTable', value: [] };
  const n = Number(value ?? 0);
  return { ...base, vtype: 'VDouble', value: /^v(int|long|short|byte)/.test(kind) ? Math.trunc(n) : n };
}

// ─── Hub ──────────────────────────────────────────────────────────────────

export default class PvHub {
  /**
   * @param {object} client  PvwsClient: subscribe(pv, callback) returning an unsubscribe function
   */
  constructor(client) {
    this.client = client;
    this.pvs = new Map();
    this.dirty = new Set();
    this.scheduled = false;
    this.off = client?.onStatusChange?.((up) => { if (!up) for (const e of this.pvs.values()) if (e.remote) this._set(e, { connected: false }); });
  }

  close() { this.off?.(); for (const e of this.pvs.values()) e.stop?.(); this.pvs.clear(); }

  /** Key under which a name is shared: loc://x<VInt>(1) and loc://x are one PV. */
  key(name) { return name.startsWith('loc://') ? parseLocal(name).core : name; }

  peek(name) { return (name && this.pvs.get(this.key(name))?.state) || EMPTY; }

  subscribe(name, cb) {
    if (!name) return () => {};
    const key = this.key(name);
    let e = this.pvs.get(key);
    if (!e) { e = { key, state: EMPTY, listeners: new Set() }; this.pvs.set(key, e); this._start(e, name); } else if (name.startsWith('loc://') && !e.typed) this._local(e, name);
    e.listeners.add(cb);
    clearTimeout(e.timer);
    return () => {
      e.listeners.delete(cb);
      // Local PVs keep their value for the life of the page: other displays rely on it.
      if (e.listeners.size || e.local) return;
      e.timer = setTimeout(() => { if (!e.listeners.size) { e.stop?.(); this.pvs.delete(key); } }, 1000);
    };
  }

  /** Local PVs in use on screen: a tick on a row that was filtered away does not count, as in Phoebus. */
  locals(prefix) { return [...this.pvs.values()].filter((e) => e.local && e.listeners.size > 0 && e.key.startsWith(prefix)).map((e) => [e.key, e.state]); }

  writeLocal(name, value) {
    const key = this.key(name);
    if (!this.pvs.has(key)) this.subscribe(name, () => {})();
    const e = this.pvs.get(key);
    let v = value;
    if (e.kind === 'venum' && typeof v === 'string' && !Number.isFinite(Number(v))) v = Math.max(0, (e.state.labels || []).indexOf(v));
    // An untyped local PV takes the type of what is written to it.
    if (!e.typed && typeof v === 'string' && !Number.isFinite(Number(v))) e.kind = 'vstring';
    this._set(e, localState(e.kind, e.init, v), true);
  }

  _local(e, name) {
    const { kind, init } = parseLocal(name);
    const typed = init !== null || /</.test(name);
    if (e.local && !typed) return;
    Object.assign(e, { local: true, typed, kind, init });
    this._set(e, localState(kind, init), true);
  }

  _start(e, name) {
    if (name.startsWith('loc://')) { this._local(e, name); return; }
    if (name.startsWith('sim://')) { this._sim(e, name); return; }
    if (name.startsWith('=')) { this._formula(e, name.slice(1)); return; }
    if (!this.client) return;
    e.remote = true;
    e.stop = this.client.subscribe(name, (msg) => this._set(e, readUpdate(msg)));
  }

  _sim(e, name) {
    const kind = /^sim:\/\/(\w+)/.exec(name)?.[1] || '';
    const t0 = Date.now();
    const step = () => {
      const t = (Date.now() - t0) / 1000;
      const value = kind === 'sine' ? 5 * Math.sin(t / 5) : kind === 'ramp' ? (t % 10) : kind === 'noise' ? Math.random() * 10 - 5 : kind === 'flipflop' ? Math.floor(t) % 2 : 0;
      this._set(e, { connected: true, value, severity: 'NONE', vtype: 'VDouble', min: -5, max: 5, precision: 2 });
    };
    step();
    const timer = setInterval(step, 500);
    e.stop = () => clearInterval(timer);
  }

  _formula(e, src) {
    let f;
    try { f = compile(src, { formula: true }); } catch (err) { this._set(e, { connected: true, value: NaN, severity: 'INVALID', error: err.message }); return; }
    const run = () => {
      const ins = f.names.map((n) => this.peek(n));
      if (ins.some((s) => !s.connected)) { this._set(e, { connected: false }); return; }
      const value = f.run((n) => { const s = this.peek(n); return isArray(s.value) ? s.value : s.labels ? s.value : s.value ?? s.text; });
      const severity = SEVERITIES[Math.max(0, ...ins.map((s) => SEVERITIES.indexOf(s.severity)))];
      this._set(e, { connected: true, severity, ...(typeof value === 'string' ? { text: value, value: undefined, vtype: 'VString' } : { value: typeof value === 'boolean' ? Number(value) : value, text: undefined, vtype: 'VDouble' }) });
    };
    const offs = f.names.map((n) => this.subscribe(n, run));
    e.stop = () => offs.forEach((off) => off());
    run();
  }

  _set(e, patch, replace = false) {
    e.state = Object.freeze(replace ? patch : { ...e.state, ...patch, ...(patch.connected === false ? { severity: 'UNDEFINED' } : {}) });
    this.dirty.add(e);
    if (this.scheduled) return;
    this.scheduled = true;
    frame(() => {
      this.scheduled = false;
      const dirty = [...this.dirty];
      this.dirty.clear();
      for (const d of dirty) for (const cb of [...d.listeners]) cb(d.state);
    });
  }
}

// ─── Showing values ───────────────────────────────────────────────────────

const trimZeros = (s) => s.replace(/(\.\d*?)0+(e|$)/, '$1$2').replace(/\.(e|$)/, '$1');

function formatNumber(v, format, precision) {
  if (Number.isNaN(v)) return 'NaN';
  if (!Number.isFinite(v)) return v > 0 ? 'Infinity' : '-Infinity';
  const p = precision >= 0 ? precision : 2;
  switch (format) {
    case 2: return v.toExponential(p).replace(/e([+-])(\d)$/, 'E$10$2').replace('e', 'E').replace('E+', 'E');
    case 3: { // engineering: exponent in steps of three
      if (v === 0) return `${(0).toFixed(p)}E0`;
      const e = Math.floor(Math.log10(Math.abs(v)) / 3) * 3;
      return `${(v / 10 ** e).toFixed(p)}E${e}`;
    }
    case 4: return `0x${(Math.trunc(v) < 0 ? Math.trunc(v) + 2 ** 32 : Math.trunc(v)).toString(16).toUpperCase().padStart(precision > 0 ? precision : 0, '0')}`;
    case 5: { const a = Math.abs(v); return a !== 0 && (a < 0.001 || a >= 10000) ? formatNumber(v, 2, precision) : v.toFixed(p); }
    case 7: { const s = v < 0 ? '-' : ''; const a = Math.abs(v); const h = Math.floor(a); const m = Math.floor((a - h) * 60); return `${s}${h}:${String(m).padStart(2, '0')}:${((a - h) * 60 - m) * 60 < 10 ? '0' : ''}${(((a - h) * 60 - m) * 60).toFixed(Math.max(0, p - 4))}`; }
    case 10: return `0b${(Math.trunc(v) >>> 0).toString(2)}`;
    default: return Number.isInteger(v) && precision < 0 ? String(v) : v.toFixed(p);
  }
}

/** Text of a PV for a field: format 0–10 as in Phoebus, precision -1 takes the PV's own. */
export function formatPv(pv, { format = 0, precision = -1, show_units: units = false } = {}) {
  if (!pv?.connected) return '';
  const unit = units && pv.units ? ` ${pv.units}` : '';
  const p = precision >= 0 ? precision : Number.isInteger(pv.precision) ? pv.precision : -1;
  if (pv.labels && typeof pv.value === 'number') return format === 1 || format === 4 ? formatNumber(pv.value, format, 0) : pv.labels[pv.value] ?? String(pv.value);
  if (isArray(pv.value)) {
    if (format === 6 || (pv.text !== undefined && format === 0)) return pv.text ?? getPvText({ value: [...pv.value] });
    const shown = Array.from(pv.value.slice(0, 200), (v) => (typeof v === 'number' ? formatNumber(v, format, p) : String(v)));
    return `[${shown.join(', ')}${pv.value.length > 200 ? ', …' : ''}]${unit}`;
  }
  if (typeof pv.value === 'number') {
    if (precision < 0 && p < 0 && format === 0) return trimZeros(Math.abs(pv.value) >= 1e10 || (pv.value !== 0 && Math.abs(pv.value) < 1e-5) ? pv.value.toExponential(6) : pv.value.toFixed(6)) + unit;
    return formatNumber(pv.value, format, p) + unit;
  }
  return stringOf(pv);
}

/** What to send for a text typed or configured for a PV: a number when both allow it. */
export function valueToWrite(text, pv) {
  if (typeof text !== 'string') return text;
  const s = text.trim();
  if (pv?.labels) { const i = pv.labels.indexOf(s); if (i >= 0) return i; }
  if (pv?.vtype === 'VString' || (pv?.text !== undefined && pv?.value === undefined)) return text;
  // Operators may leave the unit in the field they edit.
  const bare = pv?.units && s.endsWith(pv.units) ? s.slice(0, -pv.units.length).trim() : s;
  if (/^0x[0-9a-f]+$/i.test(bare)) return parseInt(bare, 16);
  return bare !== '' && Number.isFinite(Number(bare)) ? Number(bare) : text;
}

/** Limits for a scale: the PV's own when asked for and sensible, else the widget's. */
export function limitsOf(pv, p) {
  if (p.limits_from_pv && Number.isFinite(pv?.min) && Number.isFinite(pv?.max) && pv.max > pv.min) return [pv.min, pv.max];
  return p.maximum > p.minimum ? [p.minimum, p.maximum] : [0, 100];
}
