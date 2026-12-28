/** xyplot, stripchart, databrowser and image. Drawn on canvas with the colours the display's author chose. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { css, parseColor, plotAxes, plotTraces, readable } from '../display.js';
import { parseXml, child, childText } from '../xml.js';
import { isArray, limitsOf, numberOf } from '../pvs.js';
import { fontCss, textCss, usePv, usePvs, useRuntime, useSize } from './runtime.jsx';
import { tickText, ticks, useTick } from './widgets.jsx';

const clock = (t, span) => new Date(t).toLocaleTimeString([], span > 86400e3 ? { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' } : { hour: '2-digit', minute: '2-digit', second: span < 600e3 ? '2-digit' : undefined });

function extent(values, log) {
  let lo = Infinity; let hi = -Infinity;
  for (const v of values) if (Number.isFinite(v) && (!log || v > 0)) { if (v < lo) lo = v; if (v > hi) hi = v; }
  if (lo > hi) return null;
  if (lo === hi) return [lo - (Math.abs(lo) || 1) * 0.1, hi + (Math.abs(hi) || 1) * 0.1];
  const pad = log ? 0 : (hi - lo) * 0.05;
  return [lo - pad, hi + pad];
}

function rangeOf(axis, series, key) {
  const fixed = axis.maximum > axis.minimum ? [axis.minimum, axis.maximum] : [0, 1];
  if (!axis.autoscale) return axis.log_scale && fixed[0] <= 0 ? [Math.min(1e-3, fixed[1] / 1000), fixed[1]] : fixed;
  let r = null;
  for (const s of series) { const e = extent(s[key], axis.log_scale); if (e) r = r ? [Math.min(r[0], e[0]), Math.max(r[1], e[1])] : e; }
  return r || fixed;
}

/** Points of a trace that matter at this width: the extremes in each column of pixels. */
function thin(x, y, sx, width) {
  const n = Math.min(x.length, y.length);
  if (n <= width * 4) return Array.from({ length: n }, (_, i) => i);
  const out = []; let col = null; let lo = 0; let hi = 0; let last = 0;
  const flush = () => { out.push(...[...new Set([lo, hi, last])].sort((a, b) => a - b)); };
  for (let i = 0; i < n; i += 1) {
    const c = Math.round(sx(x[i]));
    if (c !== col) { if (col !== null) flush(); col = c; lo = i; hi = i; }
    if (y[i] < y[lo]) lo = i;
    if (y[i] > y[hi]) hi = i;
    last = i;
  }
  flush();
  return out;
}

function mark(ctx, type, x, y, s) {
  const h = s / 2;
  ctx.beginPath();
  if (type === 1) ctx.rect(x - h, y - h, s, s);
  else if (type === 2) ctx.arc(x, y, h, 0, 7);
  else if (type === 3) { ctx.moveTo(x, y - h); ctx.lineTo(x + h, y); ctx.lineTo(x, y + h); ctx.lineTo(x - h, y); ctx.closePath(); } else if (type === 4) { ctx.moveTo(x - h, y - h); ctx.lineTo(x + h, y + h); ctx.moveTo(x + h, y - h); ctx.lineTo(x - h, y + h); ctx.stroke(); return; } else { ctx.moveTo(x, y - h); ctx.lineTo(x + h, y + h); ctx.lineTo(x - h, y + h); ctx.closePath(); }
  ctx.fill();
}

/**
 * @param series [{ name, x, y, err?, color, axis, trace_type, line_width, point_type, point_size, visible }]
 * Drag to zoom, double click for the full range, move to read values.
 */
export function Plot({ p: given, x, ys, series, time = false, markers = [] }) {
  const p = { ...given, foreground_color: readable(given.foreground_color, given.background_color) };
  const box = useRef(null); const canvas = useRef(null); const geo = useRef(null);
  const { w, h } = useSize(box);
  const [zoom, setZoom] = useState(null);
  const [drag, setDrag] = useState(null);
  const [at, setAt] = useState(null);
  const shown = series.filter((s) => s.visible !== false && s.trace_type !== 0 || s.point_type > 0);

  useEffect(() => {
    const c = canvas.current;
    if (!c || w < 10 || h < 10) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = w * dpr; c.height = h * dpr;
    const ctx = c.getContext('2d');
    ctx.scale(dpr, dpr);
    const fg = css(p.foreground_color); const bgc = css(p.background_color);
    ctx.fillStyle = bgc; ctx.fillRect(0, 0, w, h);
    const fs = 11; ctx.font = `${fs}px "Liberation Sans", Arial, sans-serif`;
    const axes = ys.filter((a) => a.visible);
    const xr = zoom?.x || rangeOf(x, shown, 'x');
    const yr = ys.map((a, i) => (zoom?.y?.[i]) || rangeOf(a, shown.filter((s) => (s.axis || 0) === i), 'y'));
    const label = yr.map((r) => ticks(...r, Math.max(2, h / 45)).map(tickText));
    const wide = ys.map((a, i) => (a.visible ? Math.max(18, ...label[i].map((t) => ctx.measureText(t).width)) + 8 + (a.title ? fs + 3 : 0) : 0));
    const pad = { l: 6, r: 10, t: 6, b: (x.visible ? fs + 8 : 4) + (x.visible && x.title ? fs + 3 : 0) };
    ys.forEach((a, i) => { pad[a.on_right ? 'r' : 'l'] += wide[i]; });
    const W = w - pad.l - pad.r; const H = h - pad.t - pad.b;
    if (W < 10 || H < 10) return;
    const scale = (r, log, from, to) => { const f = log ? Math.log10 : (v) => v; const [a, b] = [f(r[0]), f(r[1])]; return (v) => from + (f(v) - a) / (b - a) * (to - from); };
    const sx = scale(xr, x.log_scale, pad.l, pad.l + W);
    const sy = yr.map((r, i) => scale(r, ys[i].log_scale, pad.t + H, pad.t));
    geo.current = { pad, W, H, xr, yr, sx, sy };

    const grid = (draw) => { ctx.save(); ctx.strokeStyle = fg; ctx.globalAlpha = 0.18; ctx.lineWidth = 1; ctx.beginPath(); draw(); ctx.stroke(); ctx.restore(); };
    ctx.fillStyle = fg; ctx.strokeStyle = fg; ctx.lineWidth = 1;
    const xt = ticks(...xr, Math.max(2, W / (time ? 90 : 60)));
    if (x.show_grid) grid(() => xt.forEach((t) => { const X = Math.round(sx(t)) + 0.5; ctx.moveTo(X, pad.t); ctx.lineTo(X, pad.t + H); }));
    if (x.visible) {
      ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      xt.forEach((t) => ctx.fillText(time ? clock(t, xr[1] - xr[0]) : tickText(t), sx(t), pad.t + H + 5));
      if (x.title) ctx.fillText(x.title, pad.l + W / 2, h - fs - 2);
    }
    let left = pad.l; let right = pad.l + W;
    ys.forEach((a, i) => {
      if (!a.visible) return;
      const yt = ticks(...yr[i], Math.max(2, h / 45));
      if (a.show_grid) grid(() => yt.forEach((t) => { const Y = Math.round(sy[i](t)) + 0.5; ctx.moveTo(pad.l, Y); ctx.lineTo(pad.l + W, Y); }));
      ctx.fillStyle = a.color ? css(readable(a.color, p.background_color)) : fg;
      ctx.textBaseline = 'middle'; ctx.textAlign = a.on_right ? 'left' : 'right';
      const X = a.on_right ? right + 5 : left - 5;
      yt.forEach((t) => ctx.fillText(tickText(t), X, sy[i](t)));
      if (a.title) { ctx.save(); ctx.translate(a.on_right ? right + wide[i] - fs / 2 : left - wide[i] + fs / 2 + 2, pad.t + H / 2); ctx.rotate(-Math.PI / 2); ctx.textAlign = 'center'; ctx.fillText(a.title, 0, 0); ctx.restore(); }
      if (a.on_right) right += wide[i]; else left -= wide[i];
    });
    ctx.strokeStyle = fg; ctx.strokeRect(pad.l + 0.5, pad.t + 0.5, W, H);
    ctx.save(); ctx.beginPath(); ctx.rect(pad.l, pad.t, W, H); ctx.clip();
    for (const s of shown) {
      const Y = sy[s.axis || 0] || sy[0];
      if (!Y || !s.x.length) continue;
      ctx.strokeStyle = css(s.color); ctx.fillStyle = css(s.color); ctx.lineWidth = s.line_width || 1;
      const pts = thin(s.x, s.y, sx, W);
      const ok = (i) => Number.isFinite(s.x[i]) && Number.isFinite(s.y[i]);
      if (s.trace_type === 5) {
        const zero = Y(Math.max(0, (yr[s.axis || 0] || yr[0])[0])); const bw = Math.max(1, W / s.x.length * 0.8);
        for (const i of pts) if (ok(i)) ctx.fillRect(sx(s.x[i]) - bw / 2, Math.min(zero, Y(s.y[i])), bw, Math.abs(zero - Y(s.y[i])));
      } else if ([1, 2, 4].includes(s.trace_type)) {
        ctx.beginPath(); let pen = false; let py = 0;
        for (const i of pts) {
          if (!ok(i)) { pen = false; continue; }
          const X = sx(s.x[i]); const V = Y(s.y[i]);
          if (!pen) ctx.moveTo(X, V); else { if (s.trace_type === 2) ctx.lineTo(X, py); ctx.lineTo(X, V); }
          pen = true; py = V;
        }
        ctx.stroke();
      }
      if (s.err && [3, 4].includes(s.trace_type)) { ctx.beginPath(); for (const i of pts) if (ok(i)) { const X = sx(s.x[i]); const e = numberOf({ value: s.err[i] ?? s.err[0] }) || 0; ctx.moveTo(X, Y(s.y[i] - e)); ctx.lineTo(X, Y(s.y[i] + e)); } ctx.stroke(); }
      const point = s.point_type || (s.trace_type === 3 ? 2 : 0);
      if (point) for (const i of pts) if (ok(i)) mark(ctx, point, sx(s.x[i]), Y(s.y[i]), s.point_size || 6);
    }
    for (const m of markers) if (Number.isFinite(m.at)) { ctx.strokeStyle = css(m.color) || fg; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(sx(m.at), pad.t); ctx.lineTo(sx(m.at), pad.t + H); ctx.stroke(); }
    ctx.restore();
  });

  const local = (e) => { const r = box.current.getBoundingClientRect(); const k = r.width / box.current.offsetWidth || 1; return [(e.clientX - r.left) / k, (e.clientY - r.top) / k]; };
  const inv = (v, r, log, from, size) => { const f = Math.min(1, Math.max(0, (v - from) / size)); return log ? 10 ** (Math.log10(r[0]) + f * (Math.log10(r[1]) - Math.log10(r[0]))) : r[0] + f * (r[1] - r[0]); };
  const finish = (e) => {
    const g = geo.current; const [ax, ay] = drag; const [bx, by] = local(e);
    setDrag(null);
    if (!g || Math.abs(bx - ax) < 6 || Math.abs(by - ay) < 6) return;
    setZoom({
      x: [Math.min(ax, bx), Math.max(ax, bx)].map((v) => inv(v, g.xr, x.log_scale, g.pad.l, g.W)),
      y: g.yr.map((r, i) => [Math.max(ay, by), Math.min(ay, by)].map((v) => inv(g.pad.t + g.H - v, r, ys[i].log_scale, 0, g.H))),
    });
  };
  const read = useMemo(() => {
    const g = geo.current;
    if (!at || !g || at[0] < g.pad.l || at[0] > g.pad.l + g.W) return null;
    const X = inv(at[0], g.xr, x.log_scale, g.pad.l, g.W);
    return { X, rows: shown.map((s) => {
      let best = -1; let d = Infinity;
      for (let i = 0; i < s.x.length; i += 1) { const k = Math.abs(s.x[i] - X); if (k < d) { d = k; best = i; } }
      return best < 0 ? null : { name: s.name, color: s.color, x: s.x[best], y: s.y[best] };
    }).filter(Boolean).slice(0, 12) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at, series]);

  return (
    <div className="opi-plot" style={{ ...textCss(p), background: css(p.background_color) }}>
      {p.title && <div style={{ ...fontCss(p.title_font), textAlign: 'center', whiteSpace: 'nowrap', overflow: 'hidden' }}>{p.title}</div>}
      <div className="opi-plot-area" ref={box}
        onPointerDown={(e) => { if (!e.button) { e.currentTarget.setPointerCapture(e.pointerId); setDrag(local(e)); } }}
        onPointerMove={(e) => setAt(local(e))} onPointerUp={(e) => drag && finish(e)} onPointerCancel={() => setDrag(null)}
        onPointerLeave={() => setAt(null)} onDoubleClick={() => setZoom(null)}>
        <canvas ref={canvas} style={{ width: w, height: h }} role="img" aria-label={p.title || shown.map((s) => s.name).join(', ') || 'Plot'} />
        {drag && at && <span className="opi-plot-zoom" style={{ left: Math.min(drag[0], at[0]), top: Math.min(drag[1], at[1]), width: Math.abs(at[0] - drag[0]), height: Math.abs(at[1] - drag[1]) }} />}
        {read && !drag && read.rows.length > 0 && (
          <div className="opi-plot-read" style={at[0] > w / 2 ? { right: w - at[0] + 12, top: 8 } : { left: at[0] + 12, top: 8 }}>
            <b>{time ? new Date(read.rows[0].x).toLocaleTimeString() : tickText(Number(read.X.toPrecision(5)))}</b>
            {read.rows.map((r, i) => <span key={i}><i style={{ background: css(r.color) }} />{r.name} {Number.isFinite(r.y) ? Number(r.y.toPrecision(6)) : '—'}</span>)}
          </div>
        )}
        {zoom && <button type="button" className="opi-plot-reset" onPointerDown={(e) => e.stopPropagation()} onClick={() => setZoom(null)}>Full range</button>}
      </div>
      {p.show_legend && shown.length > 0 && <div className="opi-legend">{shown.map((s, i) => <span key={i}><i style={{ background: css(s.color) }} />{s.name}</span>)}</div>}
    </div>
  );
}

const array = (pv) => (isArray(pv.value) ? pv.value : Number.isFinite(numberOf(pv)) ? [numberOf(pv)] : []);

export function XYPlot({ p }) {
  const traces = plotTraces(p);
  const markers = [].concat(p.marker || []).filter((m) => m.pv_name && String(m.visible ?? 'true') !== 'false');
  const pvs = usePvs([...traces.flatMap((t) => [t.x_pv, t.y_pv, t.err_pv || '']), ...markers.map((m) => m.pv_name)]);
  const series = traces.map((t, i) => {
    const y = t.y_pv ? array(pvs[i * 3 + 1]) : [];
    const x = t.x_pv ? array(pvs[i * 3]) : Array.from(y, (_, k) => k);
    return { ...t, name: t.name || t.y_pv, x, y, err: t.err_pv ? array(pvs[i * 3 + 2]) : null };
  });
  const { x, ys } = plotAxes(p);
  return <Plot p={p} x={x} ys={ys} series={series} markers={markers.map((m, i) => ({ at: numberOf(pvs[traces.length * 3 + i]), color: m.color }))} />;
}

/** "3 minutes", "-1.5 hours", "1 day", "00:05:00" → milliseconds. */
export function duration(text) {
  const s = String(text || '');
  const hms = /(\d+):(\d+):(\d+)/.exec(s);
  if (hms) return ((+hms[1] * 60 + +hms[2]) * 60 + +hms[3]) * 1000;
  let ms = 0;
  for (const [, n, u] of s.matchAll(/([\d.]+)\s*(ms|mi|se|h|d|w|mo|m|s|y)/gi)) ms += Number(n) * { ms: 1, s: 1e3, se: 1e3, mi: 6e4, m: 6e4, h: 36e5, d: 864e5, w: 6048e5, mo: 2592e6, y: 31536e6 }[u.toLowerCase()];
  return ms || 60000;
}

const MAX_POINTS = 20000;

/** Live history of some PVs, filled from the archiver where there is one. */
function useHistory(names, span) {
  const { hub, archiver } = useRuntime();
  const key = names.join('\n');
  const data = useRef(new Map());
  useEffect(() => {
    const list = [...new Set(key.split('\n').filter(Boolean))];
    data.current = new Map(list.map((n) => [n, { x: [], y: [] }]));
    let live = true;
    const offs = list.map((n) => hub.subscribe(n, (pv) => {
      const d = data.current.get(n);
      const v = numberOf(pv);
      d.x.push(Date.now()); d.y.push(pv.connected ? v : NaN);
      const old = Date.now() - span * 1.1;
      if (d.x.length > MAX_POINTS || d.x[Math.min(200, d.x.length - 1)] < old) { let k = 0; while (d.x[k] < old && k < d.x.length - 1) k += 1; k = Math.max(k - 1, d.x.length - MAX_POINTS, 0); d.x.splice(0, k); d.y.splice(0, k); }
    }));
    if (archiver) {
      for (const n of list) {
        if (/^(loc|sim):|^=/.test(n)) continue;
        archiver.fetchData(n.replace(/^(ca|pva):\/\//, ''), new Date(Date.now() - span), new Date(), 5000).then((rows) => {
          const d = data.current.get(n);
          if (!live || !d) return;
          const first = d.x[0] ?? Infinity;
          const past = rows.filter((r) => r.timestamp < first && typeof r.value === 'number');
          d.x.unshift(...past.map((r) => r.timestamp)); d.y.unshift(...past.map((r) => r.value));
        }).catch(() => { /* not archived: live values only */ });
      }
    }
    return () => { live = false; offs.forEach((off) => off()); };
  }, [hub, archiver, key, span]);
  return data;
}

export function StripChart({ p }) {
  const span = duration(p.start);
  const traces = plotTraces(p);
  const { ys } = plotAxes(p);
  const data = useHistory(traces.map((t) => t.y_pv), span);
  useTick(span > 36e5 ? 5000 : 1000);
  const now = Date.now();
  const series = traces.map((t) => {
    const d = data.current.get(t.y_pv);
    // The last value holds until the next one arrives.
    return { ...t, name: t.name || t.y_pv, trace_type: t.trace_type === 1 ? 2 : t.trace_type, x: d ? [...d.x, now] : [], y: d ? [...d.y, d.y[d.y.length - 1] ?? NaN] : [] };
  });
  return <Plot p={p} time x={{ title: '', visible: true, show_grid: p.show_grid, minimum: now - span, maximum: now }} ys={ys.map((a) => ({ ...a, show_grid: a.show_grid || p.show_grid }))} series={series} />;
}

/** A .plt file of the Data Browser as strip chart properties. */
export function readPlt(text) {
  const root = parseXml(text);
  const color = (n) => { const c = n && child(n, 'color'); return c ? parseColor(childText(c, 'red'), childText(c, 'green'), childText(c, 'blue')) : undefined; };
  const color2 = (tag) => { const c = child(root, tag); return c && child(c, 'red') ? parseColor(childText(c, 'red'), childText(c, 'green'), childText(c, 'blue')) : undefined; };
  const yes = (n, t) => childText(n, t)?.trim() === 'true';
  const [fg, back] = [color2('foreground'), color2('background')];
  return {
    ...(fg ? { foreground_color: fg } : {}),
    ...(back ? { background_color: back } : {}),
    title: childText(root, 'title') || '',
    start: childText(root, 'start') || '1 hour',
    show_legend: !child(root, 'show_legend') || yes(root, 'show_legend'),
    show_grid: yes(root, 'grid'),
    y_axes: (child(root, 'axes')?.children || []).map((a) => ({
      title: childText(a, 'name') || '', autoscale: yes(a, 'autoscale'), log_scale: yes(a, 'log_scale'), minimum: Number(childText(a, 'min')) || 0, maximum: Number(childText(a, 'max')) || 10,
      show_grid: yes(a, 'grid'), on_right: yes(a, 'right'), visible: !child(a, 'visible') || yes(a, 'visible'),
    })),
    traces: (child(root, 'pvlist')?.children || []).filter((v) => childText(v, 'name')).map((v) => ({
      name: childText(v, 'display_name') || childText(v, 'name'), y_pv: childText(v, 'name').trim(), axis: Number(childText(v, 'axis')) || 0,
      line_width: Number(childText(v, 'linewidth')) || 2, visible: !child(v, 'visible') || yes(v, 'visible'), ...(color(v) ? { color: color(v) } : {}),
    })),
  };
}

export function DataBrowser({ p, inst }) {
  const { files } = useRuntime();
  const [plt, setPlt] = useState(null);
  useEffect(() => {
    let live = true;
    const path = p.file && files.resolve(p.file, inst.path);
    setPlt(null);
    if (path) files.text(path).then((t) => live && setPlt({ props: readPlt(t) })).catch((e) => live && setPlt({ error: e.message }));
    return () => { live = false; };
  }, [files, p.file, inst.path]);
  if (!p.file) return <div className="opi-note">No plot file</div>;
  if (!plt) return null;
  if (plt.error) return <div className="opi-note">{p.file}: {plt.error}</div>;
  return <StripChart p={{ ...p, ...plt.props }} />;
}

// ─── Images ───────────────────────────────────────────────────────────────

const MAPS = {
  VIRIDIS: [[68, 1, 84], [59, 82, 139], [33, 145, 140], [94, 201, 98], [253, 231, 37]],
  GRAY: [[0, 0, 0], [255, 255, 255]],
  JET: [[0, 0, 143], [0, 0, 255], [0, 255, 255], [255, 255, 0], [255, 0, 0], [128, 0, 0]],
  SPECTRUM: [[0, 0, 143], [0, 0, 255], [0, 255, 255], [0, 255, 0], [255, 255, 0], [255, 0, 0]],
  HOT: [[0, 0, 0], [255, 0, 0], [255, 255, 0], [255, 255, 255]],
  COOL: [[0, 255, 255], [255, 0, 255]],
  SHADED: [[0, 0, 0], [255, 0, 255], [255, 255, 255]],
  MAGMA: [[0, 0, 4], [81, 18, 124], [183, 55, 121], [252, 137, 97], [252, 253, 191]],
};
function lut(name) {
  const stops = MAPS[String(name || '').trim().toUpperCase()] || MAPS.VIRIDIS;
  return Array.from({ length: 256 }, (_, i) => { const f = i / 255 * (stops.length - 1); const k = Math.min(stops.length - 2, Math.floor(f)); return stops[k].map((v, c) => v + (stops[k + 1][c] - v) * (f - k)); });
}

export function ImageView({ p }) {
  const { cameraStream } = useRuntime();
  const pv = usePv(p.pv_name);
  const canvas = useRef(null);
  const [failed, setFailed] = useState(false);
  const data = isArray(pv.value) ? pv.value : null;
  const [W, H] = [Math.trunc(p.data_width), Math.trunc(p.data_height)];
  const table = useMemo(() => lut(p.color_map), [p.color_map]);
  const good = data && W > 0 && H > 0 && data.length >= W * H;
  useEffect(() => {
    if (!good) return;
    const c = canvas.current; c.width = W; c.height = H;
    const ctx = c.getContext('2d'); const img = ctx.createImageData(W, H);
    const at = p.unsigned && data instanceof Int16Array ? (i) => data[i] & 0xffff : (i) => data[i];
    let [lo, hi] = limitsOf(pv, p);
    if (p.autoscale) { lo = Infinity; hi = -Infinity; for (let i = 0; i < W * H; i += 1) { const v = at(i); if (v < lo) lo = v; if (v > hi) hi = v; } }
    const k = hi > lo ? 255 / (hi - lo) : 0;
    for (let i = 0; i < W * H; i += 1) { const rgb = table[Math.max(0, Math.min(255, Math.round((at(i) - lo) * k)))]; img.data.set(rgb, i * 4); img.data[i * 4 + 3] = 255; }
    ctx.putImageData(img, 0, 0);
  });
  // PVWS does not carry area detector images; the camera's own video stream shows the same picture.
  const stream = !good && cameraStream(p.pv_name);
  return (
    <div className="opi-fill" style={{ background: css(p.background_color) }}>
      {good ? <canvas ref={canvas} className="opi-img" role="img" aria-label={p.pv_name} />
        : stream && !failed ? <><img className="opi-img" src={stream} alt={`Video of ${p.pv_name}`} onError={() => setFailed(true)} /><span className="opi-index">Video stream</span></>
          : <div className="opi-note">{pv.connected ? 'No image in this PV' : `No image from ${p.pv_name || 'an unnamed PV'}`}</div>}
    </div>
  );
}
