/** Phoebus widgets as React components. Each gets `p`, its properties after macros and rules. */
import { useEffect, useRef, useState, useMemo } from 'react';
import { css } from '../display.js';
import { formatPv, isArray, limitsOf, numberOf, stringOf } from '../pvs.js';
import { LOCKED, alignCss, bg, fontCss, textCss, useImage, usePv, useRuntime, useWriter } from './runtime.jsx';

const ROTATE = [0, 90, 180, 270];

function Text({ p, children, wrap = p.wrap_words }) {
  const turn = ROTATE[p.rotation_step] || 0;
  // Phoebus counts rotation anticlockwise.
  const side = turn % 180 !== 0;
  return (
    <div className={`opi-text${p.auto_size ? ' opi-text--auto' : ''}`} style={{
      ...textCss(p), ...alignCss(p), background: bg(p), whiteSpace: wrap && !p.auto_size ? 'pre-wrap' : 'pre',
      ...(p.border_width > 0 ? { border: `${p.border_width}px solid ${css(p.border_color)}` } : {}),
      ...(turn ? { width: side ? p.height : p.width, height: side ? p.width : p.height, position: 'absolute', left: '50%', top: '50%', transform: `translate(-50%, -50%) rotate(${-turn}deg)` } : {}),
    }}>
      <span>{children}</span>
    </div>
  );
}

function Label({ p }) { return <Text p={p}>{p.text}</Text>; }

function TextUpdate({ p }) {
  const pv = usePv(p.pv_name);
  // A script on the server may show something else than the PV, for instance other units.
  if (p.live_text !== undefined) return <Text p={p}>{p.live_text}</Text>;
  return <Text p={p}>{pv.none ? '' : pv.connected ? formatPv(pv, p) : `<${p.pv_name}>`}</Text>;
}

function TextEntry({ p }) {
  const { pv, enabled, write, why } = useWriter(p);
  const [draft, setDraft] = useState(null);
  const shown = pv.connected ? formatPv(pv, p) : pv.none ? '' : `<${p.pv_name}>`;
  const Field = p.multi_line ? 'textarea' : 'input';
  const send = async () => { const v = draft; setDraft(null); if (v !== null) await write(v); };
  return (
    <Field
      className={`opi-field${draft !== null ? ' opi-field--editing' : ''}`}
      style={{ ...textCss(p), background: draft !== null ? undefined : css(p.background_color), textAlign: ['left', 'center', 'right'][p.horizontal_alignment] }}
      value={draft ?? shown} readOnly={!enabled} title={why} aria-label={p.pv_name || p.name} spellCheck={false}
      onFocus={(e) => { if (enabled) { setDraft(shown); const el = e.target; requestAnimationFrame(() => { if (document.activeElement === el) el.select(); }); } }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => setDraft(null)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') { setDraft(null); e.target.blur(); }
        if (e.key === 'Enter' && (!p.multi_line || e.ctrlKey || e.metaKey) && draft !== null) { e.preventDefault(); send(); e.target.blur(); }
      }}
    />
  );
}

function Spinner({ p }) {
  const { pv, enabled, write, why } = useWriter(p);
  const [min, max] = limitsOf(pv, p);
  const step = (d) => { const v = numberOf(pv); if (Number.isFinite(v)) write(Math.min(max, Math.max(min, Number((v + d * p.increment).toPrecision(12))))); };
  const buttons = (
    <span className="opi-spin">
      <button type="button" disabled={!enabled} title={why} aria-label={`Increase ${p.pv_name}`} onClick={() => step(1)}>▲</button>
      <button type="button" disabled={!enabled} title={why} aria-label={`Decrease ${p.pv_name}`} onClick={() => step(-1)}>▼</button>
    </span>
  );
  return <div className="opi-row">{p.buttons_on_left && buttons}<TextEntry p={p} />{!p.buttons_on_left && buttons}</div>;
}

// ─── Buttons ──────────────────────────────────────────────────────────────

const buttonCss = (p) => ({ ...textCss(p), ...alignCss(p), background: bg(p) });

function ActionButton({ p, run }) {
  const { control } = useRuntime();
  const pv = usePv(p.pv_name);
  const needsControl = p.actions.length > 0 && p.actions.every((a) => a.type === 'write_pv' && !a.pv_name.trim().startsWith('loc://'));
  const locked = needsControl && !control;
  const turn = ROTATE[p.rotation_step] || 0;
  return (
    <button type="button" className={`opi-btn${p.transparent ? ' opi-btn--clear' : ''}`} style={buttonCss(p)}
      disabled={!p.enabled || locked} onClick={run}
      title={locked ? LOCKED : undefined}>
      <span style={turn ? { transform: `rotate(${-turn}deg)`, whiteSpace: 'nowrap' } : undefined}>{p.text.includes('$(pv_value)') ? p.text.replaceAll('$(pv_value)', formatPv(pv, {})) : p.text}</span>
    </button>
  );
}

const bitOf = (pv, bit) => { const n = Math.trunc(numberOf(pv)); return bit < 0 ? Boolean(n) : Math.floor(n / 2 ** bit) % 2 !== 0; };
/** Value with one bit changed; -1 means the whole value is 0 or 1. */
const withBit = (pv, bit, on) => { const n = Math.trunc(numberOf(pv)) || 0; return bit < 0 ? Number(on) : bitOf(pv, bit) === on ? n : n + (on ? 1 : -1) * 2 ** bit; };

function BoolButton({ p, inst }) {
  const { pv, enabled, write, why } = useWriter(p);
  const on = pv.connected && bitOf(pv, p.bit);
  const label = p.labels_from_pv && pv.labels?.length > 1 ? pv.labels[on ? 1 : 0] : on ? p.on_label : p.off_label;
  const image = useImage(on ? p.on_image : p.off_image, inst.path);
  const set = (v) => {
    const when = p.confirm_when || 1;
    write(withBit(pv, p.bit, v), { ask: when === 1 || (when === 2 ? v : !v) });
  };
  const held = useRef(false);
  const push = p.mode > 0 && {
    // Momentary: active while held; releasing outside the button counts as releasing.
    onPointerDown: (e) => { if (!enabled || e.button) return; e.currentTarget.setPointerCapture(e.pointerId); held.current = true; set(p.mode === 1); },
    onPointerUp: () => { if (held.current) { held.current = false; set(p.mode !== 1); } },
    onPointerCancel: () => { if (held.current) { held.current = false; set(p.mode !== 1); } },
  };
  return (
    <button type="button" className="opi-btn" style={buttonCss(p)} disabled={!enabled} title={why} aria-pressed={on}
      onClick={p.mode ? undefined : () => set(!on)} {...push}>
      {image.url ? <img src={image.url} alt="" /> : p.show_led && <span className="opi-dot" style={{ background: pv.connected ? css(on ? p.on_color : p.off_color) : undefined }} />}
      <span>{label}</span>
    </button>
  );
}

function SlideButton({ p }) {
  const { pv, enabled, write, why } = useWriter(p);
  const on = pv.connected && bitOf(pv, p.bit);
  return (
    <button type="button" className="opi-slide" role="switch" aria-checked={on} style={textCss(p)} disabled={!enabled} title={why}
      onClick={() => write(withBit(pv, p.bit, !on))}>
      <span className="opi-slide-track" style={{ background: css(on ? p.on_color : p.off_color) }}><i style={{ left: on ? 'calc(100% - 1em)' : 0 }} /></span>
      <span>{p.label}</span>
    </button>
  );
}

function CheckBox({ p }) {
  const { pv, enabled, write, why } = useWriter(p);
  const on = pv.connected && bitOf(pv, p.bit);
  return (
    <label className="opi-check" style={textCss(p)} title={why}>
      <input type="checkbox" checked={on} disabled={!enabled} aria-label={p.label || p.pv_name} onChange={() => write(withBit(pv, p.bit, !on))} />
      <span>{p.label}</span>
    </label>
  );
}

/** Items of a selector, the one in force, and how to write another. */
function useChoice(p) {
  const w = useWriter(p);
  const items = p.items_from_pv && w.pv.labels?.length ? w.pv.labels : p.items;
  const current = !w.pv.connected ? '' : w.pv.labels || w.pv.text !== undefined ? stringOf(w.pv) : items.find((i) => Number(i) === numberOf(w.pv)) ?? (Number.isInteger(numberOf(w.pv)) && items.every((i) => Number.isNaN(Number(i))) ? items[numberOf(w.pv)] : undefined) ?? stringOf(w.pv);
  const pick = (item) => {
    const i = items.indexOf(item);
    // A numeric PV with text items takes the position of the item.
    const numeric = typeof w.pv.value === 'number' && !w.pv.labels;
    return w.write(numeric && Number.isNaN(Number(item)) ? i : item);
  };
  return { ...w, items, current, pick };
}

function Combo({ p }) {
  const { items, current, pick, enabled, why } = useChoice(p);
  return (
    <select className="opi-combo" style={{ ...textCss(p), background: css(p.background_color) }} value={current} disabled={!enabled} title={why}
      aria-label={p.pv_name || p.name} onChange={(e) => pick(e.target.value)}>
      {!items.includes(current) && <option value={current}>{current}</option>}
      {items.map((i, n) => <option key={`${i}${n}`} value={i}>{i}</option>)}
    </select>
  );
}

function Choice({ p }) {
  const { items, current, pick, enabled, why } = useChoice(p);
  return (
    <div className="opi-choice" role="radiogroup" aria-label={p.pv_name} style={{ flexDirection: p.horizontal ? 'row' : 'column' }} title={why}>
      {items.map((i, n) => (
        <button type="button" key={`${i}${n}`} role="radio" aria-checked={i === current} disabled={!enabled} className="opi-btn"
          style={{ ...textCss(p), ...alignCss(p), background: css(i === current ? p.selected_color : p.background_color) }} onClick={() => pick(i)}>
          <span>{i}</span>
        </button>
      ))}
    </div>
  );
}

function Radio({ p }) {
  const { items, current, pick, enabled, why } = useChoice(p);
  return (
    <div className="opi-radio" role="radiogroup" aria-label={p.pv_name} style={{ ...textCss(p), flexDirection: p.horizontal ? 'row' : 'column' }} title={why}>
      {items.map((i, n) => (
        <label key={`${i}${n}`}><input type="radio" checked={i === current} disabled={!enabled} onChange={() => pick(i)} /><span>{i}</span></label>
      ))}
    </div>
  );
}

// ─── Indicators ───────────────────────────────────────────────────────────

function Lamp({ color, square, line, label, p, off }) {
  return (
    <span className={`opi-lamp${off ? ' opi-lamp--off' : ''}`} style={{ background: off ? undefined : css(color), borderColor: css(line), borderRadius: square ? 0 : '50%', ...textCss(p) }}>
      {label}
    </span>
  );
}

function Led({ p }) {
  const pv = usePv(p.pv_name);
  const on = pv.connected && bitOf(pv, p.bit);
  const label = p.labels_from_pv && pv.labels?.length > 1 ? pv.labels[on ? 1 : 0] : on ? p.on_label : p.off_label;
  return <Lamp p={p} color={on ? p.on_color : p.off_color} square={p.square} line={p.line_color} label={label} off={!pv.connected && !pv.none} />;
}

function MultiStateLed({ p }) {
  const pv = usePv(p.pv_name);
  const n = numberOf(pv);
  const s = p.states.find((x) => Number(x.value) === n);
  return <Lamp p={p} color={s ? s.color : p.fallback_color} square={p.square} line={p.line_color} label={s ? s.label : pv.connected ? p.fallback_label : ''} off={!pv.connected && !pv.none} />;
}

function ByteMonitor({ p }) {
  const pv = usePv(p.pv_name);
  const n = Math.max(1, p.numBits);
  return (
    <div className="opi-bits" style={{ flexDirection: p.horizontal ? 'row' : 'column' }}>
      {Array.from({ length: n }, (_, i) => {
        // The highest bit comes first unless reversed.
        const bit = p.startBit + (p.bitReverse ? i : n - 1 - i);
        const label = p.labels[i] ?? '';
        const wide = !p.horizontal && p.labels.length > 0;
        const lamp = <Lamp p={p} color={pv.connected && bitOf(pv, bit) ? p.on_color : p.off_color} square={p.square} line={{ r: 50, g: 50, b: 50, a: 178 }} label={wide ? '' : label} off={!pv.connected && !pv.none} />;
        return <div key={bit} style={wide ? { display: 'flex', alignItems: 'center', gap: 4 } : undefined}>{wide ? <><span className="opi-bit">{lamp}</span><span style={textCss(p)}>{label}</span></> : lamp}</div>;
      })}
    </div>
  );
}

const fraction = (v, [lo, hi]) => (Number.isFinite(v) ? Math.min(1, Math.max(0, (v - lo) / (hi - lo))) : 0);

function ProgressBar({ p }) {
  const pv = usePv(p.pv_name);
  const f = fraction(numberOf(pv), limitsOf(pv, p)) * 100;
  return (
    <div className="opi-bar" style={{ background: css(p.background_color) }}>
      <i style={{ background: css(p.fill_color), ...(p.horizontal ? { width: `${f}%`, height: '100%' } : { height: `${f}%`, width: '100%', bottom: 0 }) }} />
    </div>
  );
}

export function ticks(lo, hi, count) {
  const raw = (hi - lo) / Math.max(1, count);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].find((s) => s * mag >= raw) * mag;
  const out = [];
  for (let k = Math.ceil(lo / step - 1e-9); k * step <= hi + step * 1e-9; k += 1) out.push(Number((k * step).toPrecision(12)));
  return out;
}
export const tickText = (v) => (v !== 0 && (Math.abs(v) >= 1e5 || Math.abs(v) < 1e-3) ? v.toExponential(1).replace('e+', 'E').replace('e', 'E') : String(v));

function Tank({ p }) {
  const pv = usePv(p.pv_name);
  const [lo, hi] = limitsOf(pv, p);
  const f = fraction(numberOf(pv), [lo, hi]) * 100;
  const across = p.horizontal;
  const marks = p.scale_visible ? ticks(lo, hi, (across ? p.width : p.height) / 45) : [];
  return (
    <div className="opi-tank" style={{ ...textCss(p), background: css(p.background_color), flexDirection: across ? 'column' : 'row' }}>
      {p.scale_visible && (
        <div className="opi-scale" style={across ? { height: '1.4em' } : { width: '3.2em' }}>
          {marks.map((t) => <span key={t} style={across ? { left: `${fraction(t, [lo, hi]) * 100}%`, transform: 'translateX(-50%)' } : { bottom: `${fraction(t, [lo, hi]) * 100}%`, right: 4, transform: 'translateY(50%)' }}>{tickText(t)}</span>)}
        </div>
      )}
      <div className="opi-bar" style={{ background: css(p.empty_color), flex: 1 }}>
        <i style={{ background: css(p.fill_color), ...(across ? { width: `${f}%`, height: '100%' } : { height: `${f}%`, width: '100%', bottom: 0 }) }} />
      </div>
    </div>
  );
}

function Thermometer({ p }) {
  const pv = usePv(p.pv_name);
  const f = fraction(numberOf(pv), limitsOf(pv, p));
  const r = Math.min(p.width / 2 - 1, p.height / 6);
  const top = r * 0.6;
  const tube = p.height - 2 * r - top;
  return (
    <svg width={p.width} height={p.height} aria-hidden="true">
      <rect x={p.width / 2 - r / 2} y={top / 2} width={r} height={tube + r + top / 2} rx={r / 2} fill="#eee" stroke="#777" />
      <rect x={p.width / 2 - r / 4} y={top + tube * (1 - f)} width={r / 2} height={tube * f + r} fill={css(p.fill_color)} />
      <circle cx={p.width / 2} cy={p.height - r - 1} r={r} fill={css(p.fill_color)} stroke="#777" />
    </svg>
  );
}

function Meter({ p }) {
  const pv = usePv(p.pv_name);
  const range = limitsOf(pv, p);
  const text = p.show_value ? p.font.size * 1.4 : 0;
  const cx = p.width / 2;
  const r = Math.max(10, Math.min(p.width / 2 - 26, p.height - text - 20));
  const cy = Math.min(p.height - text - 4, r + 18);
  const at = (f, k) => { const a = Math.PI * (1 - f); return [cx + Math.cos(a) * k, cy - Math.sin(a) * k]; };
  const [nx, ny] = at(fraction(numberOf(pv), range), r * 0.9);
  const arc = (a, b, color, key) => {
    const [f, g] = [fraction(a, range), fraction(b, range)];
    if (!(g > f)) return null;
    const [x1, y1] = at(f, r); const [x2, y2] = at(g, r);
    return <path key={key} d={`M${x1} ${y1}A${r} ${r} 0 0 1 ${x2} ${y2}`} fill="none" stroke={color} strokeWidth="5" />;
  };
  const lim = p.show_limits ? [
    arc(range[0], pv.alarm_low, 'rgb(255,0,0)', 'll'), arc(Number.isFinite(pv.alarm_low) ? pv.alarm_low : range[0], pv.warn_low, 'rgb(255,128,0)', 'l'),
    arc(pv.warn_high, Number.isFinite(pv.alarm_high) ? pv.alarm_high : range[1], 'rgb(255,128,0)', 'h'), arc(pv.alarm_high, range[1], 'rgb(255,0,0)', 'hh'),
  ] : [];
  return (
    <svg width={p.width} height={p.height} style={{ background: css(p.background_color), ...fontCss({ ...p.font, size: Math.min(p.font.size, 12) }) }} fill={css(p.foreground_color)} aria-hidden="true">
      <path d={`M${at(0, r).join(' ')}A${r} ${r} 0 0 1 ${at(1, r).join(' ')}`} fill="none" stroke={css(p.foreground_color)} strokeOpacity="0.35" />
      {lim}
      {ticks(...range, 5).map((t) => { const f = fraction(t, range); const [a, b] = at(f, r); const [c, d] = at(f, r - 7); const [x, y] = at(f, r + 12); return <g key={t}><line x1={a} y1={b} x2={c} y2={d} stroke={css(p.foreground_color)} /><text x={x} y={y} textAnchor="middle" dominantBaseline="middle">{tickText(t)}</text></g>; })}
      {pv.connected && <line x1={cx} y1={cy} x2={nx} y2={ny} stroke={css(p.needle_color)} strokeWidth="3" strokeLinecap="round" />}
      <circle cx={cx} cy={cy} r="6" fill={css(p.knob_color)} />
      {p.show_value && <text x={cx} y={p.height - 5} textAnchor="middle" style={fontCss(p.font)}>{formatPv(pv, p)}</text>}
    </svg>
  );
}

function Slider({ p, bar }) {
  const { pv, enabled, write, why } = useWriter(p);
  const [lo, hi] = limitsOf(pv, p);
  const [draft, setDraft] = useState(null);
  const v = numberOf(pv);
  // Written when released, not while moving: a drag must not send a train of setpoints.
  const send = () => { if (draft !== null) { write(draft); setDraft(null); } };
  const across = p.horizontal;
  return (
    <div className={`opi-slider${across ? '' : ' opi-slider--up'}`} style={{ ...textCss(p), background: bar ? undefined : bg(p) }} title={why}>
      <input type="range" min={lo} max={hi} step={p.increment || 'any'} value={draft ?? (Number.isFinite(v) ? v : lo)} disabled={!enabled}
        aria-label={p.pv_name} style={across ? undefined : { writingMode: 'vertical-lr', direction: 'rtl' }}
        onChange={(e) => setDraft(Number(e.target.value))} onPointerUp={send} onKeyUp={(e) => { if (/Arrow|Page|Home|End/.test(e.key)) send(); }} onBlur={() => setDraft(null)} />
      {!bar && p.show_scale && across && (
        <div className="opi-scale" style={{ height: '1.3em' }}>
          {ticks(lo, hi, p.width / 60).map((t) => <span key={t} style={{ left: `${fraction(t, [lo, hi]) * 100}%`, transform: 'translateX(-50%)' }}>{tickText(t)}</span>)}
        </div>
      )}
      {draft !== null && <output className="opi-slider-tip">{Number(draft.toPrecision(8))}</output>}
    </div>
  );
}

// ─── Shapes and pictures ──────────────────────────────────────────────────

const DASH = [undefined, [10, 5], [2, 3], [10, 4, 2, 4], [10, 4, 2, 4, 2, 4]];
const dash = (p) => DASH[p.line_style]?.map((d) => d * Math.max(1, p.line_width / 2)).join(' ');

function Rectangle({ p }) {
  const w = p.line_width;
  return (
    <svg className="opi-shape" width={p.width} height={p.height} aria-hidden="true">
      <rect x={w / 2} y={w / 2} width={Math.max(0, p.width - w)} height={Math.max(0, p.height - w)} rx={p.corner_width / 2} ry={p.corner_height / 2}
        fill={bg(p)} stroke={w ? css(p.line_color) : 'none'} strokeWidth={w} strokeDasharray={dash(p)} />
    </svg>
  );
}
function Ellipse({ p }) {
  const w = p.line_width;
  return (
    <svg className="opi-shape" width={p.width} height={p.height} aria-hidden="true">
      <ellipse cx={p.width / 2} cy={p.height / 2} rx={Math.max(0, (p.width - w) / 2)} ry={Math.max(0, (p.height - w) / 2)} fill={bg(p)} stroke={w ? css(p.line_color) : 'none'} strokeWidth={w} strokeDasharray={dash(p)} />
    </svg>
  );
}
function Arc({ p }) {
  const [rx, ry] = [(p.width - p.line_width) / 2, (p.height - p.line_width) / 2];
  const at = (deg) => [p.width / 2 + rx * Math.cos(deg * Math.PI / 180), p.height / 2 - ry * Math.sin(deg * Math.PI / 180)];
  const a = Number(p.start_angle); const t = Math.min(359.9, Number(p.total_angle));
  const d = `M${at(a).join(' ')}A${rx} ${ry} 0 ${t > 180 ? 1 : 0} 0 ${at(a + t).join(' ')}`;
  return <svg className="opi-shape" width={p.width} height={p.height} aria-hidden="true"><path d={p.transparent ? d : `${d}L${p.width / 2} ${p.height / 2}Z`} fill={bg(p)} stroke={css(p.line_color)} strokeWidth={p.line_width} /></svg>;
}
function Arrow({ from, to, p }) {
  const a = Math.atan2(to[1] - from[1], to[0] - from[0]);
  const n = p.arrow_length;
  const pt = (d) => `${to[0] - n * Math.cos(a + d)},${to[1] - n * Math.sin(a + d)}`;
  return <polygon points={`${to.join(',')} ${pt(0.35)} ${pt(-0.35)}`} fill={css(p.line_color)} />;
}
function Polyline({ p }) {
  const n = p.points.length;
  return (
    <svg className="opi-shape" width={p.width} height={p.height} aria-hidden="true">
      <polyline points={p.points.map((q) => q.join(',')).join(' ')} fill="none" stroke={css(p.line_color)} strokeWidth={p.line_width} strokeDasharray={dash(p)} />
      {n > 1 && (p.arrows & 1) !== 0 && <Arrow from={p.points[1]} to={p.points[0]} p={p} />}
      {n > 1 && (p.arrows & 2) !== 0 && <Arrow from={p.points[n - 2]} to={p.points[n - 1]} p={p} />}
    </svg>
  );
}
function Polygon({ p }) {
  return (
    <svg className="opi-shape" width={p.width} height={p.height} aria-hidden="true">
      <polygon points={p.points.map((q) => q.join(',')).join(' ')} fill={bg(p)} stroke={p.line_width ? css(p.line_color) : 'none'} strokeWidth={p.line_width} strokeDasharray={dash(p)} />
    </svg>
  );
}

function Image({ file, inst, p, stretch }) {
  const { url, missing } = useImage(file, inst.path);
  if (missing) return <span className="opi-missing" title={file}>No image</span>;
  if (!url) return null;
  return <img className="opi-img" src={url} alt="" draggable={false} style={{ objectFit: stretch ? 'fill' : 'contain', transform: p.rotation ? `rotate(${p.rotation}deg)` : undefined, opacity: p.opacity }} />;
}
function Picture({ p, inst }) { return <Image p={p} file={p.file} inst={inst} stretch={p.stretch_image} />; }

const indexOf = (pv, p) => (!pv.connected ? p.initial_index ?? 0 : isArray(pv.value) ? Math.trunc(pv.value[Math.min(p.array_index, pv.value.length - 1)]) : Math.trunc(numberOf(pv)));
function Symbol({ p, inst }) {
  const pv = usePv(p.pv_name);
  const i = indexOf(pv, p);
  return (
    <div className="opi-fill" style={{ background: bg(p), opacity: pv.connected || pv.none ? 1 : 0.35 }}>
      <Image p={p} file={p.symbols[i] ?? p.fallback_symbol} inst={inst} stretch={!p.preserve_ratio} />
      {p.show_index && <b className="opi-index">{i}</b>}
    </div>
  );
}
function TextSymbol({ p }) {
  const pv = usePv(p.pv_name);
  return <Text p={p}>{p.symbols[indexOf(pv, p)] ?? ''}</Text>;
}

// ─── Tables, pages and what is left to Phoebus ────────────────────────────

function Table({ p }) {
  return p.live_rows === undefined ? <PvTable p={p} /> : <LiveTable p={p} />;
}

const fromJson = (text) => { try { return JSON.parse(text) || []; } catch { return []; } };

/** A table kept by a script on the server, which may also read what is selected. Phoebus numbers rows from 0. */
function LiveTable({ p }) {
  const { live } = useRuntime();
  const rows = useMemo(() => fromJson(p.live_rows), [p.live_rows]);
  const colors = useMemo(() => (p.live_colors ? fromJson(p.live_colors) : []), [p.live_colors]);
  const [picked, setPicked] = useState([]);
  const last = useRef(0);
  // New contents: the rows that were picked are other rows now.
  useEffect(() => { setPicked([]); }, [p.live_rows]);
  const pick = (row, column, e) => {
    let next;
    if (e.shiftKey) next = Array.from({ length: Math.abs(row - last.current) + 1 }, (_, i) => Math.min(row, last.current) + i);
    else if (e.metaKey || e.ctrlKey) next = picked.includes(row) ? picked.filter((r) => r !== row) : [...picked, row].sort((a, b) => a - b);
    else next = [row];
    if (!e.shiftKey) last.current = row;
    setPicked(next);
    live.act({ do: 'select', widget: p.$id, rows: next, column });
  };
  const columns = p.columns.length ? p.columns : [{ name: 'Value' }];
  return (
    <div className="opi-table opi-table--live" style={{ ...textCss(p), background: css(p.background_color) }}>
      <table aria-label={p.name} aria-multiselectable="true" role="grid">
        <thead><tr>{columns.map((c, i) => <th key={i} style={{ minWidth: Number(c.width) || undefined }}>{c.name}</th>)}</tr></thead>
        <tbody>
          {rows.slice(0, 2000).map((r, i) => (
            <tr key={i} aria-selected={picked.includes(i)} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(i, 0, e); } }}>
              {columns.map((_, j) => <td key={j} style={colors[i]?.[j] ? { background: colors[i][j] } : undefined} onClick={(e) => pick(i, j, e)}>{r[j] ?? ''}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p>No rows</p>}
    </div>
  );
}

function PvTable({ p }) {
  const pv = usePv(p.pv_name);
  const cell = usePv(p.selection_pv);
  const rows = isArray(pv.value) ? Array.from(pv.value) : [];
  return (
    <div className="opi-table" style={{ ...textCss(p), background: css(p.background_color) }} data-selection={cell.none ? undefined : stringOf(cell)}>
      <table>
        <thead><tr>{(p.columns.length ? p.columns : [{ name: 'Value' }]).map((c, i) => <th key={i} style={{ minWidth: Number(c.width) || undefined }}>{c.name}</th>)}</tr></thead>
        <tbody>{rows.slice(0, 1000).map((r, i) => <tr key={i}>{(isArray(r) ? [...r] : [r]).map((v, j) => <td key={j}>{String(v)}</td>)}</tr>)}</tbody>
      </table>
      {!rows.length && <p>{p.pv_name ? 'No rows' : 'Filled by a script in Phoebus'}</p>}
    </div>
  );
}

function WebBrowser({ p }) {
  const ok = /^https?:\/\//i.test(p.url);
  return <div className="opi-note">{ok ? <a href={p.url} target="_blank" rel="noopener noreferrer">Open {p.url}</a> : 'No web address'}</div>;
}

function FileSelector() {
  return <button type="button" className="opi-btn" disabled title="Choosing a file on the control room computer needs Phoebus">…</button>;
}

/** The live clock of the display's own data: redraw every second. */
export function useTick(ms) {
  const [, set] = useState(0);
  useEffect(() => { const t = setInterval(() => set((n) => n + 1), ms); return () => clearInterval(t); }, [ms]);
}

export const VIEWS = {
  label: Label, textupdate: TextUpdate, textentry: TextEntry, spinner: Spinner, action_button: ActionButton, bool_button: BoolButton,
  slide_button: SlideButton, checkbox: CheckBox, combo: Combo, choice: Choice, radio: Radio, led: Led, multi_state_led: MultiStateLed,
  byte_monitor: ByteMonitor, progressbar: ProgressBar, tank: Tank, thermometer: Thermometer, meter: Meter, scaledslider: Slider,
  scrollbar: ({ p }) => <Slider p={p} bar />, rectangle: Rectangle, ellipse: Ellipse, arc: Arc, polyline: Polyline, polygon: Polygon,
  picture: Picture, symbol: Symbol, 'text-symbol': TextSymbol, table: Table, webbrowser: WebBrowser, fileselector: FileSelector,
};
