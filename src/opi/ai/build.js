/**
 * Display description (spec.js) → Phoebus display file (.bob).
 *
 * Positions are computed here, so sections and items cannot overlap whatever the model wrote.
 * Everything that writes through a button asks first; typed values are sent with Enter.
 */
import { escapeXml, parseXml } from '../xml.js';
import { NAMED } from '../display.js';

const WIDTH = 1200;
const PAD = 12;
const GAP = 8;
const ROW = 26;
/** Height of a group's title bar with the font below, as Phoebus draws it. */
const BAR = 22;
/** Panels may be drawn this much smaller to fit one more beside them. */
const SHRINK = 0.85;
/** A caption and a value do not fit in less. */
const NARROWEST = 160;
const UNITS = { full: 6, half: 3, third: 2 };
const TRACES = [[45, 105, 190], [214, 60, 50], [40, 140, 70], [200, 120, 0], [120, 70, 170], [0, 140, 150], [150, 90, 50], [90, 90, 90], [220, 90, 160], [110, 130, 20], [20, 60, 120], [130, 20, 40]];

// ─── XML ──────────────────────────────────────────────────────────────────

const named = (name) => { const c = NAMED[name]; return `<color name="${name}" red="${c.r}" green="${c.g}" blue="${c.b}"${c.a === 255 ? '' : ` alpha="${c.a}"`}/>`; };
const rgb = ([r, g, b]) => `<color red="${r}" green="${g}" blue="${b}"/>`;
const font = (name, size, style = 'REGULAR') => `<font name="${name}" family="Liberation Sans" style="${style}" size="${size}"/>`;
const H1 = font('Header 1', 22, 'BOLD');
const H3 = font('Header 3', 16, 'BOLD');
/** Property values: { xml } goes in as it is, everything else as text. */
const raw = (xml) => ({ xml });
const tag = (name, v) => `<${name}>${v?.xml ?? escapeXml(v)}</${name}>`;
const props = (o) => Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => tag(k, v)).join('');

const VERSION = { action_button: '3.0.0', xyplot: '3.0.0', meter: '3.0.0', stripchart: '2.1.0', group: '3.0.0' };
function widget(type, name, [x, y, width, height], o = {}, inner = '') {
  return `<widget type="${type}" version="${VERSION[type] || '2.0.0'}">${props({ name, ...o, x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) })}${inner}</widget>`;
}
const label = (text, box, o = {}) => widget('label', `Label ${text}`.slice(0, 60), box, { text, vertical_alignment: 1, ...o });
const range = (it) => (it.min === undefined && it.max === undefined ? { limits_from_pv: true } : { limits_from_pv: false, minimum: it.min ?? 0, maximum: it.max ?? 100 });

/** Path of `to` as written in the display `from`; both relative to the repository. */
export function relativePath(from, to) {
  const a = from.split('/').slice(0, -1);
  const b = to.split('/');
  let n = 0;
  while (n < a.length && n < b.length - 1 && a[n] === b[n]) n += 1;
  return [...a.slice(n).map(() => '..'), ...b.slice(n)].join('/');
}
const shortName = (pv) => pv.replace(/^(ca|pva):\/\//, '').split(':').slice(-2).join(':');
const openAction = (file, macros, description) => `<action type="open_display"><file>${escapeXml(file)}</file><target>tab</target>${macros ? `<macros>${props(macros)}</macros>` : ''}<description>${escapeXml(description)}</description></action>`;

// ─── Items ────────────────────────────────────────────────────────────────

/** Space for the caption in a cell of width w. */
const caption = (w) => Math.min(220, Math.max(70, Math.round(w * 0.42)));
const buttonLines = (it, w) => { const room = w - caption(w) - GAP; const perLine = Math.max(1, Math.floor((room + 4) / 84)); return { perLine, lines: Math.ceil(it.options.length / perLine) }; };

/** Columns an item takes and its height in cells of width `cell`. */
function measure(it, cell, columns, inner, ctx) {
  const widthOf = (n) => n * cell + (n - 1) * GAP;
  if (it.type === 'panel') {
    const size = ctx.panel(it.device);
    let span = 1;
    while (span < columns && widthOf(span) < size.width * SHRINK) span += 1;
    const w = widthOf(span);
    const scale = Math.min(1, w / size.width);
    return { span, h: Math.ceil(size.height * scale), scale };
  }
  if (it.type === 'trend' || it.type === 'waveform') return { span: columns, h: 240 };
  if (it.type === 'image') return { span: columns, h: Math.min(480, Math.round(inner * 0.6)) + ROW };
  if (it.type === 'text') return { span: columns, h: Math.max(1, Math.ceil(it.text.length / Math.max(20, inner / 7))) * 18 + 4 };
  if (it.type === 'gauge') return { span: 1, h: ROW + Math.min(150, Math.max(80, Math.round(cell / 2))) };
  if (it.type === 'buttons') return { span: 1, h: buttonLines(it, cell).lines * (ROW + 4) - 4 };
  return { span: 1, h: ROW };
}

function draw(it, [x, y, w, h], ctx) {
  const cap = caption(w);
  const name = it.label || (it.pv ? shortName(it.pv) : it.device || '');
  const right = [x + cap + GAP, y, w - cap - GAP, ROW];
  const title = label(name, [x, y, cap, ROW], { tooltip: it.pv });
  switch (it.type) {
    case 'panel': {
      const p = ctx.panel(it.device);
      return widget('embedded', `Panel ${it.device}`, [x, y, Math.min(w, p.width), h], { file: relativePath(ctx.path, p.file), resize: h < p.height ? 1 : 0, macros: raw(props(p.macros)) });
    }
    case 'value':
      return title + widget('textupdate', name, right, { pv_name: it.pv, vertical_alignment: 1, show_units: it.units !== false, ...(it.precision === undefined ? {} : { format: 1, precision: Math.trunc(it.precision) }) });
    case 'light':
      return title + widget('led', name, [right[0], y + 3, 20, 20], { pv_name: it.pv, ...(/alarm|red|fault|error/i.test(it.on || '') ? { on_color: raw(named('MAJOR')) } : {}) });
    case 'bar':
      return title + widget('progressbar', name, [right[0], y + 3, right[2], 20], { pv_name: it.pv, ...range(it) });
    case 'gauge':
      return label(name, [x, y, w, ROW], { horizontal_alignment: 1, tooltip: it.pv }) + widget('meter', name, [x, y + ROW, w, h - ROW], { pv_name: it.pv, ...range(it) });
    case 'input': {
      const half = it.readback ? (right[2] - GAP) / 2 : right[2];
      return title + widget('textentry', name, [right[0], y, half, ROW], { pv_name: it.pv })
        + (it.readback ? widget('textupdate', `${name} readback`, [right[0] + half + GAP, y, half, ROW], { pv_name: it.readback, vertical_alignment: 1 }) : '');
    }
    case 'buttons': {
      const { perLine } = buttonLines(it, w);
      const n = Math.min(perLine, it.options.length);
      const bw = Math.min(140, (right[2] - (n - 1) * 4) / n);
      return title + it.options.map((o, i) => widget('action_button', `${name} ${o.label}`, [right[0] + (i % perLine) * (bw + 4), y + Math.floor(i / perLine) * (ROW + 4), bw, ROW], {
        text: o.label, pv_name: it.pv, tooltip: `Write ${o.value} to ${it.pv}`, show_confirm_dialog: true,
        confirm_message: `${it.confirm || `Set ${name} to ${o.label}?`} (${it.pv} = ${o.value})`,
        actions: raw(`<action type="write_pv"><pv_name>${escapeXml(it.pv)}</pv_name><value>${escapeXml(o.value)}</value><description>${escapeXml(o.label)}</description></action>`),
      })).join('');
    }
    case 'trend':
    case 'waveform': {
      const trend = it.type === 'trend';
      const traces = it.pvs.map((p, i) => `<trace>${props({ name: p.label || shortName(p.pv), x_pv: trend ? undefined : it.x || '', y_pv: p.pv, axis: 0, trace_type: trend ? 2 : 1, color: raw(rgb(TRACES[i % TRACES.length])), line_width: 2, point_type: 0, point_size: 10, visible: true })}</trace>`).join('');
      return widget(trend ? 'stripchart' : 'xyplot', it.label || 'Plot', [x, y, w, h], {
        title: it.label || '', show_legend: true, ...(trend ? { start: `${Math.min(1440, Math.max(1, Math.round(it.minutes || 10)))} minutes` } : {}),
        y_axes: raw(`<y_axis>${props({ title: '', autoscale: true, show_grid: true, visible: true })}</y_axis>`), traces: raw(traces),
      });
    }
    case 'image':
      return label(name, [x, y, w, ROW], { tooltip: it.pv }) + widget('image', name, [x, y + ROW, Math.min(w, (h - ROW) / 0.6), h - ROW], { pv_name: it.pv });
    case 'open': {
      const t = ctx.target(it);
      return widget('action_button', `Open ${name}`, [x, y, Math.min(w, 260), ROW], { text: it.label || `Open ${it.device || it.file.split('/').pop().replace(/\.bob$/, '')}`, tooltip: t.file, actions: raw(openAction(relativePath(ctx.path, t.file), t.macros, it.label || it.device || it.file)) });
    }
    default:
      return label(it.text, [x, y, w, h], { wrap_words: true, vertical_alignment: 0 });
  }
}

/** Lay out the items of a section: rows filled left to right. */
function layoutSection(s, outer, ctx) {
  const inner = outer - 2 * PAD;
  const panels = s.items.filter((it) => it.type === 'panel').map((it) => ctx.panel(it.device).width);
  const fit = panels.length ? Math.max(1, Math.floor((inner + GAP) / (Math.max(...panels) * SHRINK + GAP))) : s.width === 'full' ? 2 : 1;
  const columns = Math.max(1, Math.min(s.columns || Math.min(6, fit), Math.floor((inner + GAP) / (NARROWEST + GAP))));
  const cell = (inner - (columns - 1) * GAP) / columns;
  let [col, y, high] = [0, PAD, 0];
  const out = [];
  for (const it of s.items) {
    const m = measure(it, cell, columns, inner, ctx);
    if (col + m.span > columns) { y += high + GAP; col = 0; high = 0; }
    out.push(draw(it, [PAD + col * (cell + GAP), y, m.span * cell + (m.span - 1) * GAP, m.h], ctx));
    col += m.span; high = Math.max(high, m.h);
  }
  return { body: out.join(''), height: BAR + y + high + PAD };
}

const MARK = 'epik8s-display-spec ';
/** "--" may not stand in an XML comment. */
const toComment = (spec) => JSON.stringify(spec).replace(/[-<>]/g, (c) => `\\u00${c.charCodeAt(0).toString(16)}`);

/**
 * @param spec  a description from readSpec()
 * @param ctx   { path: where the file will live, panel(device) => { file, width, height, macros }, target(openItem) => { file, macros } }
 * @returns the text of the .bob file. The description travels with it as a comment, see readSpecOf().
 */
export function buildDisplay(spec, ctx) {
  const room = WIDTH - 2 * PAD;
  const unit = (room - 5 * GAP) / 6;
  let [x, y] = [0, 56];
  const rows = [[]];
  for (const s of spec.sections) {
    const u = UNITS[s.width] || 6;
    if (x + u > 6) { rows.push([]); x = 0; }
    rows[rows.length - 1].push({ s, u, x });
    x += u;
  }
  const groups = [];
  let n = 0;
  for (const row of rows) {
    const parts = row.map((r) => { const w = r.u * unit + (r.u - 1) * GAP; return { ...r, w, ...layoutSection(r.s, w, ctx) }; });
    const h = Math.max(...parts.map((p) => p.height));
    for (const p of parts) {
      n += 1;
      groups.push(widget('group', p.s.title || `Section ${n}`, [PAD + p.x * (unit + GAP), y, p.w, h], {
        style: 1, font: raw(H3), foreground_color: raw(named('Header_ForeGround')), line_color: raw(named('Header_Background')), background_color: raw(named('Background')),
      }, p.body));
    }
    y += h + GAP;
  }
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<!--${MARK}${toComment(spec)}-->\n<display version="2.0.0">${props({ name: spec.title, width: WIDTH, height: Math.round(y - GAP + PAD), background_color: raw(named('Read_Background')) })}${label(spec.title, [PAD, 12, room, 34], { font: raw(H1) })}${groups.join('')}</display>`;
  return indent(xml);
}

/** One element per line, as the Phoebus editor saves them, so that Git shows readable differences. */
function indent(xml) {
  const [head, comment] = xml.split('\n');
  const out = [head, comment];
  const print = (n, pad) => {
    const attrs = Object.entries(n.attrs).map(([k, v]) => ` ${k}="${escapeXml(v)}"`).join('');
    if (n.children.length) { out.push(`${pad}<${n.tag}${attrs}>`); for (const c of n.children) print(c, `${pad}  `); out.push(`${pad}</${n.tag}>`); } else out.push(n.text ? `${pad}<${n.tag}${attrs}>${escapeXml(n.text)}</${n.tag}>` : `${pad}<${n.tag}${attrs}/>`);
  };
  print(parseXml(xml), '');
  return `${out.join('\n')}\n`;
}

/** The description a display was built from, or null for displays drawn by hand. */
export function readSpecOf(text) {
  const m = new RegExp(`<!--${MARK}(.*?)-->`).exec(text);
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch { return null; }
}
