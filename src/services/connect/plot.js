/**
 * A plot that ARGUS made from the archiver (application/vnd.argus.chart+json, contracts/rendering.md of argus-connect):
 * what it takes to draw it, without the drawing.
 */
export const PLOT = 'application/vnd.argus.chart+json';
const STYLES = ['steps', 'line', 'dashed', 'points', 'bars'];
const numbers = (list, gaps = false) => Array.isArray(list) && list.every((v) => Number.isFinite(v) || (gaps && v === null));

/** The plot, when it is one that we can draw; null otherwise. */
export function readPlot(text) {
  let p;
  try { p = JSON.parse(text); } catch { return null; }
  const fine = p?.version === 1 && ['time', 'number', 'log'].includes(p.x?.type) && Array.isArray(p.panels) && p.panels.length > 0 && p.panels.every((panel) => (
    Array.isArray(panel.series) && panel.series.length > 0 && panel.series.every((s) => STYLES.includes(s.style) && numbers(s.x) && numbers(s.y, true)
      && s.x.length === s.y.length + (s.style === 'bars' ? 1 : 0) && (!s.low || (numbers(s.low, true) && numbers(s.high, true) && s.low.length === s.x.length && s.high.length === s.x.length)))));
  if (!fine || !p.panels.some((panel) => panel.series.some((s) => s.y.some((v) => v !== null)))) return null;
  const url = /^https?:\/\//.test(p.url || '') ? p.url : null;
  let n = 0; // a PV has the same colour in every panel, and another one than its neighbours
  return { ...p, url, title: String(p.title || ''), panels: p.panels.map((panel) => ({ label: String(panel.label || ''), series: panel.series.map((s) => ({ ...s, name: String(s.name || ''), colour: (n++ % 6) + 1 })) })) };
}

/** Round numbers from `min` to `max`, about `n` of them. `whole`: of things that are counted. */
export function ticks(min, max, n = 4, whole = false) {
  const raw = (max - min) / n;
  const ten = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * ten).find((s) => s >= raw * 0.999 && (!whole || Number.isInteger(s))) || (whole ? 1 : raw);
  const out = [];
  for (let k = Math.ceil(min / step - 1e-9); k * step <= max + step * 1e-9; k += 1) out.push(k * step || 0); // never -0
  return { step, at: out };
}

export function number(v, step = null) {
  if (v === null || v === undefined || !Number.isFinite(v)) return '–';
  if (v === 0) return '0';
  const size = Math.abs(v);
  if (size < 1e-3 || size >= 1e6) {
    if (step && size < step * 1e-6) return '0';
    return v.toExponential(step ? Math.max(0, Math.min(6, Math.floor(Math.log10(size)) - Math.floor(Math.log10(step) + 1e-9))) : 3).replace(/(\.\d*?)0+e/, '$1e').replace('.e', 'e').replace('e+', 'e');
  }
  if (step) return v.toFixed(Math.max(0, Math.min(9, -Math.floor(Math.log10(step) + 1e-9) + (/^25/.test(step.toExponential().replace('.', '')) ? 1 : 0))));
  return String(Number(v.toPrecision(6)));
}

const S = 1000; const M = 60 * S; const H = 60 * M; const D = 24 * H;
const STEPS = [S, 2 * S, 5 * S, 10 * S, 30 * S, M, 2 * M, 5 * M, 10 * M, 15 * M, 30 * M, H, 2 * H, 3 * H, 6 * H, 12 * H, D, 2 * D, 7 * D, 14 * D, 30 * D, 90 * D, 365 * D];
/** Where to write the time, in the time of who reads: full hours and days, `n` at most. */
export function timeTicks(from, to, n = 5) {
  const step = STEPS.find((s) => (to - from) / s <= n) || (to - from) / n;
  const midnight = new Date(from);
  midnight.setHours(0, 0, 0, 0);
  const out = [];
  let last = null;
  for (let k = 0; k < 1e5; k += 1) {
    let t;
    if (step >= D) { const d = new Date(midnight); d.setDate(d.getDate() + k * Math.round(step / D)); t = d.getTime(); } else {
      t = midnight.getTime() + Math.floor((from - midnight.getTime()) / step) * step + k * step;
    }
    if (t > to) break;
    if (t < from) continue;
    const d = new Date(t);
    const date = d.toLocaleDateString([], { day: 'numeric', month: 'short' });
    const hour = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', ...(step < M ? { second: '2-digit' } : {}) });
    out.push({ t, label: step >= D || (d.getHours() === 0 && d.getMinutes() === 0 && d.getSeconds() === 0) ? date : hour });
    last = t;
  }
  return last === null ? [] : out;
}

/** What is drawn of a panel lies between these. */
export function extent(panel, x) {
  let [low, high] = [Infinity, -Infinity];
  for (const s of panel.series) {
    s.y.forEach((v, i) => {
      if (v === null || (x && s.style !== 'bars' && s.style !== 'steps' && (s.x[i] < x[0] || s.x[i] > x[1]))) return;
      low = Math.min(low, v, s.low?.[i] ?? v); high = Math.max(high, v, s.high?.[i] ?? v);
    });
    if (s.style === 'bars') low = Math.min(low, 0);
  }
  if (!(low <= high)) return [0, 1];
  // A value that never changes is a line in the middle, not noise on the whole height.
  const room = high - low > Math.abs(high) * 1e-12 ? (high - low) * 0.06 : Math.abs(high) * 0.05 || 1;
  return panel.series.some((s) => s.style === 'bars') ? [low, high + room * 3] : [low - room, high + room];
}

export function across(plot) {
  if (plot.x.type === 'time' && plot.x.to > plot.x.from) return [plot.x.from, plot.x.to];
  let [low, high] = [Infinity, -Infinity];
  for (const p of plot.panels) for (const s of p.series) for (const v of s.x) { if (plot.x.type === 'log' && v <= 0) continue; if (v < low) low = v; if (v > high) high = v; }
  return low < high ? [low, high] : [low - (Math.abs(low) * 0.05 || 1), low + (Math.abs(low) * 0.05 || 1)];
}

/** Which point of a series is meant at `x`: for steps the one that holds then, otherwise the nearest. -1: none. */
export function indexAt(s, x) {
  const n = s.y.length;
  let [a, b] = [0, n]; // the first point after x
  while (a < b) { const m = (a + b) >> 1; if (s.x[m] <= x) a = m + 1; else b = m; }
  if (s.style === 'bars') return x > s.x[n] ? -1 : a - 1;
  if (s.style === 'steps') return a - 1;
  return a > 0 && (a >= n || x - s.x[a - 1] <= s.x[a] - x) ? a - 1 : Math.min(a, n - 1);
}

/** A line, as the path of an SVG. `to` is where the last step ends. */
export function path(s, px, py, to = null) {
  let d = '';
  let on = false;
  s.y.forEach((v, i) => {
    if (v === null) { on = false; return; }
    const [x, y] = [px(s.x[i]).toFixed(1), py(v).toFixed(1)];
    d += !on ? `M${x} ${y}` : s.style === 'steps' ? `H${x}V${y}` : `L${x} ${y}`;
    on = true;
  });
  if (s.style === 'steps' && on && to !== null && to > s.x[s.x.length - 1]) d += `H${px(to).toFixed(1)}`;
  return d;
}

/** From the lowest to the highest that each point stands for. */
export function band(s, px, py) {
  if (!s.low) return '';
  const there = []; const back = [];
  s.x.forEach((x, i) => { if (s.low[i] === null || s.high[i] === null) return; there.push(`${px(x).toFixed(1)} ${py(s.high[i]).toFixed(1)}`); back.push(`${px(x).toFixed(1)} ${py(s.low[i]).toFixed(1)}`); });
  return there.length > 1 ? `M${there.join('L')}L${back.reverse().join('L')}Z` : '';
}

/** Every point, for a spreadsheet. */
export function csv(plot) {
  const cell = (v) => { const t = v === null || v === undefined ? '' : String(v); const safe = typeof v === 'string' && /^[=+@\t-]/.test(t) ? `'${t}` : t; return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe; };
  const x = (v) => (plot.x.type === 'time' ? new Date(v).toISOString() : v);
  const all = plot.panels.flatMap((p) => p.series);
  const bars = all.some((s) => s.style === 'bars');
  const rows = bars ? [['series', 'from', 'to', 'count']] : [['series', plot.x.type === 'time' ? 'time' : plot.x.label || 'x', 'value', 'min', 'max']];
  for (const s of all) s.y.forEach((v, i) => rows.push(bars ? [s.name, s.x[i], s.x[i + 1], v] : [s.name, x(s.x[i]), v, s.low?.[i], s.high?.[i]]));
  return `${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
}
