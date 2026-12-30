/**
 * Phoebus display files (.bob) as plain widget objects:
 *   { type, props, own, macros, rules, scripts, children, file? }
 * `props` holds the values from the file over the Phoebus defaults of that widget
 * type, so the renderer never has to know what Phoebus assumes when a value is absent.
 */
import { parseXml, child } from './xml.js';
import { expand } from './macros.js';

const rgb = (r, g, b, a = 255) => ({ r, g, b, a });
/** Named colours, as shipped with Phoebus (color.def). */
export const NAMED = {
  OK: rgb(0, 255, 0), MINOR: rgb(255, 128, 0), MAJOR: rgb(255, 0, 0), INVALID: rgb(255, 0, 255), DISCONNECTED: rgb(200, 0, 200, 200),
  Text: rgb(0, 0, 0), ActiveText: rgb(255, 255, 0), Background: rgb(255, 255, 255), Read_Background: rgb(240, 240, 240),
  Write_Background: rgb(128, 255, 255), Button_Background: rgb(210, 210, 210), Header_Background: rgb(77, 77, 77),
  Header_ForeGround: rgb(255, 255, 255), STOP: rgb(255, 0, 0), Attention: rgb(255, 160, 0), On: rgb(0, 255, 0), Off: rgb(60, 100, 60),
};
const NAMED_LOWER = Object.fromEntries(Object.entries(NAMED).map(([k, v]) => [k.toLowerCase(), v]));
const font = (size, bold = false, italic = false, family = 'Liberation Sans') => ({ family, size, bold, italic });
const FONTS = {
  default: font(14), 'default bold': font(14, true), 'header 1': font(22, true), 'header 2': font(18, true),
  'header 3': font(16, true), comment: font(14, false, true), 'fine print': font(12),
};
export const css = (c) => (c ? (c.a === 255 ? `rgb(${c.r},${c.g},${c.b})` : `rgba(${c.r},${c.g},${c.b},${(c.a / 255).toFixed(3)})`) : undefined);
const PALETTE = [rgb(0, 0, 255), rgb(255, 0, 0), rgb(0, 255, 0), rgb(128, 128, 0), rgb(0, 128, 128), rgb(128, 0, 128), rgb(255, 165, 0), rgb(0, 0, 0)];

const luminance = (c) => (0.299 * c.r + 0.587 * c.g + 0.114 * c.b) / 255;
/** `fg`, or black or white where it could not be read on `back`. */
export const readable = (fg, back) => (!fg || !back || back.a < 128 || Math.abs(luminance(fg) - luminance(back)) > 0.12 ? fg : luminance(back) > 0.5 ? NAMED.Text : NAMED.Background);

// ─── Defaults ─────────────────────────────────────────────────────────────

const N = NAMED;
const BASE = { x: 0, y: 0, width: 100, height: 20, visible: true, tooltip: '', actions: [] };
const PV = { pv_name: '', border_alarm_sensitive: true };
const BORDER = { border_width: 0, border_color: rgb(0, 128, 255) };
const TEXT = { font: FONTS.default, foreground_color: N.Text };
const FIELD = { ...TEXT, format: 0, precision: -1, show_units: true, horizontal_alignment: 0, vertical_alignment: 0, ...BORDER };
const CONFIRM = { show_confirm_dialog: false, confirm_message: 'Are you sure you want to do this?', password: '' };
const LIMITS = { limits_from_pv: true, minimum: 0, maximum: 100 };
const SHAPE = { line_width: 3, line_color: rgb(0, 0, 255), line_style: 0, background_color: rgb(30, 144, 255), transparent: false };
const LED = { ...PV, ...TEXT, width: 20, height: 20, line_color: rgb(50, 50, 50, 178), square: false };
const PLOT = {
  ...TEXT, background_color: N.Background, title: '', title_font: FONTS['header 2'], show_toolbar: false, show_legend: true,
  traces: [], y_axes: [],
};

export const DEFAULTS = {
  label: { ...TEXT, text: '', background_color: N.Background, transparent: true, horizontal_alignment: 0, vertical_alignment: 0, rotation_step: 0, auto_size: false, wrap_words: true, ...BORDER },
  textupdate: { ...PV, ...FIELD, background_color: N.Read_Background, transparent: false, wrap_words: true, rotation_step: 0 },
  textentry: { ...PV, ...FIELD, background_color: N.Write_Background, vertical_alignment: 1, enabled: true, wrap_words: false, multi_line: false },
  spinner: { ...PV, ...FIELD, ...LIMITS, background_color: N.Write_Background, show_units: false, format: 1, increment: 1, enabled: true, buttons_on_left: false },
  combo: { ...PV, ...TEXT, ...CONFIRM, height: 30, background_color: N.Button_Background, items: [], items_from_pv: true, editable: false, enabled: true },
  action_button: { ...PV, ...TEXT, ...CONFIRM, height: 30, text: '$(actions)', background_color: N.Button_Background, transparent: false, horizontal_alignment: 1, vertical_alignment: 1, rotation_step: 0, enabled: true },
  bool_button: { ...PV, ...TEXT, ...CONFIRM, height: 30, bit: 0, off_label: 'Off', off_color: rgb(60, 100, 60), on_label: 'On', on_color: rgb(60, 255, 60), off_image: '', on_image: '', show_led: true, background_color: N.Button_Background, horizontal_alignment: 1, vertical_alignment: 1, labels_from_pv: false, enabled: true, mode: 0 },
  slide_button: { ...PV, ...TEXT, ...CONFIRM, height: 30, bit: 0, label: 'Label', off_color: N.Button_Background, on_color: N.OK, auto_size: false, enabled: true },
  checkbox: { ...PV, ...TEXT, ...CONFIRM, bit: 0, label: 'Label', auto_size: false, enabled: true },
  choice: { ...PV, ...TEXT, ...CONFIRM, height: 43, background_color: N.Button_Background, selected_color: rgb(200, 200, 200), items: ['Item 1', 'Item 2'], items_from_pv: true, horizontal: true, horizontal_alignment: 1, vertical_alignment: 1, enabled: true },
  radio: { ...PV, ...TEXT, ...CONFIRM, height: 60, items: ['Item 1', 'Item 2'], items_from_pv: true, horizontal: true, enabled: true },
  led: { ...LED, bit: -1, off_label: '', off_color: rgb(60, 100, 60), on_label: '', on_color: rgb(0, 255, 0), labels_from_pv: false },
  multi_state_led: { ...LED, states: [{ value: 0, label: '', color: rgb(60, 100, 60) }, { value: 1, label: '', color: rgb(0, 255, 0) }], fallback_label: 'Err', fallback_color: N.INVALID },
  byte_monitor: { ...PV, ...TEXT, width: 160, startBit: 0, numBits: 8, bitReverse: false, horizontal: true, square: false, off_color: rgb(60, 100, 60), on_color: rgb(60, 255, 60), labels: [] },
  rectangle: { ...SHAPE, corner_width: 0, corner_height: 0 },
  ellipse: { ...SHAPE, height: 50 },
  arc: { ...SHAPE, width: 100, height: 100, start_angle: 0, total_angle: 90 },
  polyline: { ...SHAPE, points: [], arrows: 0, arrow_length: 20 },
  polygon: { ...SHAPE, points: [], background_color: rgb(50, 50, 255) },
  picture: { width: 150, height: 100, file: '', stretch_image: false, rotation: 0, opacity: 1 },
  symbol: { ...PV, width: 100, height: 100, symbols: [], fallback_symbol: '', background_color: N.Background, initial_index: 0, rotation: 0, show_index: false, transparent: true, array_index: 0, preserve_ratio: true, enabled: true, run_actions_on_mouse_click: false },
  'text-symbol': { ...PV, ...TEXT, width: 32, height: 32, symbols: [], background_color: N.Background, transparent: true, horizontal_alignment: 1, vertical_alignment: 1, rotation_step: 0, wrap_words: true, array_index: 0, enabled: true },
  progressbar: { ...PV, ...LIMITS, fill_color: rgb(60, 255, 60), background_color: rgb(250, 250, 250), log_scale: false, horizontal: true },
  tank: { ...PV, ...TEXT, ...LIMITS, width: 150, height: 200, background_color: N.Read_Background, fill_color: rgb(0, 0, 255), empty_color: rgb(192, 192, 192), scale_visible: true, horizontal: false },
  thermometer: { ...PV, ...LIMITS, width: 40, height: 160, fill_color: rgb(60, 255, 60) },
  meter: { ...PV, ...TEXT, ...LIMITS, width: 240, height: 120, background_color: N.Background, format: 0, precision: -1, show_value: true, show_units: true, show_limits: true, needle_color: rgb(255, 5, 7), knob_color: rgb(177, 166, 155) },
  scaledslider: { ...PV, ...TEXT, ...LIMITS, width: 400, height: 55, horizontal: true, increment: 1, background_color: N.Background, transparent: true, enabled: true, show_scale: true },
  scrollbar: { ...PV, ...LIMITS, horizontal: true, bar_length: 10, increment: 1, enabled: true },
  group: { ...TEXT, width: 300, height: 200, style: 0, line_color: N.Text, background_color: N.Background, transparent: false },
  tabs: { ...TEXT, width: 400, height: 300, background_color: N.Background, active_tab: 0, tabs: [], direction: 0, tab_height: 30 },
  navtabs: { font: FONTS.default, width: 500, height: 300, tabs: [], direction: 1, tab_width: 100, tab_height: 30, tab_spacing: 2, selected_color: rgb(236, 236, 236), deselected_color: rgb(200, 200, 200), active_tab: 0 },
  embedded: { width: 400, height: 300, file: '', resize: 0, group_name: '', transparent: false, ...BORDER },
  template: { width: 400, height: 300, file: '', instances: [], horizontal: false, gap: 10, wrap_count: 0, transparent: false },
  xyplot: { ...PLOT, width: 400, height: 300, x_axis: null, marker: [] },
  stripchart: { ...PLOT, width: 400, height: 300, start: '1 minute', end: 'now', show_grid: false },
  databrowser: { ...TEXT, width: 400, height: 300, file: '', show_toolbar: true },
  image: { ...PV, ...LIMITS, ...TEXT, width: 400, height: 300, background_color: N.Background, data_width: 100, data_height: 100, color_map: 'VIRIDIS', autoscale: true, minimum: 0, maximum: 255, unsigned: false, x_axis: null, y_axis: null },
  table: { ...PV, ...TEXT, width: 500, height: 300, background_color: N.Background, columns: [], editable: true, selection_pv: '' },
  fileselector: { ...PV, width: 40, height: 25, enabled: true },
  webbrowser: { width: 800, height: 600, url: '', show_toolbar: true },
};
/** Types that are drawn. The rest are shown as a labelled placeholder. */
export const isSupported = (type) => Object.hasOwn(DEFAULTS, type);

// ─── Reading values ───────────────────────────────────────────────────────

function readColor(node) {
  const c = child(node, 'color');
  if (!c) return undefined;
  const { red, green, blue, alpha, name } = c.attrs;
  if (red !== undefined) return rgb(Number(red), Number(green), Number(blue), alpha === undefined ? 255 : Number(alpha));
  return NAMED_LOWER[(name || '').toLowerCase()];
}

function readFont(node) {
  const f = child(node, 'font');
  if (!f) return undefined;
  const { name, family, style = '', size } = f.attrs;
  if (family === undefined) return FONTS[(name || '').toLowerCase()] || FONTS.default;
  return font(Number(size) || 14, /BOLD/i.test(style), /ITALIC/i.test(style), family);
}

const readMacros = (node) => Object.fromEntries((node?.children || []).map((c) => [c.tag, c.text]));
const flag = (v) => /^\s*true\s*$/i.test(v || '');

function readAction(node) {
  const t = (tag) => child(node, tag)?.text ?? '';
  const type = (node.attrs.type || '').toLowerCase();
  const a = { type, description: t('description') };
  if (type === 'open_display') return { ...a, file: t('file') || t('path'), target: (t('target') || 'replace').toLowerCase(), macros: readMacros(child(node, 'macros')) };
  if (type === 'write_pv') return { ...a, pv_name: t('pv_name') || '$(pv_name)', value: t('value') };
  if (type === 'open_webpage') return { ...a, url: t('url') };
  if (type === 'open_file') return { ...a, file: t('file') };
  if (type === 'execute') { const s = child(node, 'script'); return { ...a, script: s ? readScript(s) : null }; }
  return a;
}

function readRule(node) {
  const expression = flag(node.attrs.out_exp);
  return {
    name: node.attrs.name || '',
    prop: node.attrs.prop_id || '',
    cases: node.children.filter((c) => c.tag === 'exp').map((c) => {
      const v = child(c, 'value') || child(c, 'expression');
      return { when: c.attrs.bool_exp || '', value: v ? (child(v, 'color') ? readColor(v) : child(v, 'font') ? readFont(v) : v.text) : '', expression };
    }),
    pvs: node.children.filter((c) => c.tag === 'pv_name').map((c) => c.text),
  };
}

const readScript = (node) => ({
  file: node.attrs.file || node.attrs.pathString || '',
  embedded: /^Embedded(Py|Js)$/i.test(node.attrs.file || ''),
  text: child(node, 'text')?.text ?? '',
  pvs: node.children.filter((c) => c.tag === 'pv_name').map((c) => c.text),
  /** For each PV: whether a change of it runs the script again. */
  triggers: node.children.filter((c) => c.tag === 'pv_name').map((c) => c.attrs.trigger !== 'false'),
});

const STRUCT = { trace: {}, x_axis: {}, y_axis: {}, state: {}, column: {}, marker: {}, roi: {} };
const readStruct = (node) => Object.fromEntries(node.children.map((c) => [c.tag, readValue(c)]));

/** Text stays text here: it may hold macros. coerce() turns it into the type of the default. */
function readValue(node) {
  const { tag } = node;
  if (tag === 'font' || tag.endsWith('_font')) return readFont(node);
  if (child(node, 'color') && node.children.length === 1) return readColor(node);
  // The list of plot markers is called <marker>, like its items.
  if (tag in STRUCT && !(tag === 'marker' && node.children.every((c) => c.tag === 'marker'))) return readStruct(node);
  if (tag === 'points') return node.children.map((p) => [Number(p.attrs.x), Number(p.attrs.y)]);
  if (tag === 'columns') return node.children.map((c) => ({ name: '', width: '100', editable: 'true', ...readStruct(c), options: child(c, 'options')?.children.map((o) => o.text) }));
  if (tag === 'color_map') return child(node, 'name')?.text ?? node.text;
  if (node.children.length) return node.children.map((c) => (c.children.length ? readValue(c) : c.text));
  return node.text;
}

function coerce(value, def) {
  if (typeof value !== 'string') return value;
  if (typeof def === 'number') { const n = Number(value.trim()); return value.trim() !== '' && Number.isFinite(n) ? n : /\$[({]/.test(value) ? value : def; }
  if (typeof def === 'boolean') return /\$[({]/.test(value) ? value : flag(value);
  return value;
}

// ─── Widgets ──────────────────────────────────────────────────────────────

const SPECIAL = new Set(['widget', 'rules', 'scripts', 'macros', 'actions', 'tabs', 'instances']);

function readWidget(node, warnings) {
  const type = node.attrs.type || (node.attrs.typeId ? `BOY ${node.attrs.typeId.split('.').pop()}` : 'unknown');
  const def = { ...BASE, ...DEFAULTS[type] };
  const own = {};
  for (const c of node.children) if (!SPECIAL.has(c.tag)) own[c.tag] = coerce(readValue(c), def[c.tag]);
  // Older files spell some properties differently.
  if (flag(own.confirm_dialog) || (typeof own.confirm_dialog === 'string' && /^[1-3]$/.test(own.confirm_dialog.trim()))) own.show_confirm_dialog = true;
  if (typeof own.show_confirm_dialog === 'string') own.show_confirm_dialog = !/^\s*(false|0)?\s*$/.test(own.show_confirm_dialog);
  // bool_button and friends store a number: 0 none, 1 both, 2 on push, 3 on release.
  const confirm = child(node, 'show_confirm_dialog')?.text.trim();
  if (/^[1-3]$/.test(confirm || '')) { own.show_confirm_dialog = true; own.confirm_when = Number(confirm); }
  const actions = child(node, 'actions');
  const tabs = child(node, 'tabs');
  const w = {
    type,
    props: { ...def, name: '', ...own },
    own,
    macros: readMacros(child(node, 'macros')),
    rules: (child(node, 'rules')?.children || []).filter((r) => r.tag === 'rule').map(readRule),
    scripts: (child(node, 'scripts')?.children || []).filter((s) => s.tag === 'script').map(readScript),
    children: node.children.filter((c) => c.tag === 'widget').map((c) => readWidget(c, warnings)),
  };
  // Given by the display engine, which refers to widgets by number.
  if (/^\d+$/.test(node.attrs.id || '')) { w.id = Number(node.attrs.id); w.props.$id = w.id; }
  if (actions) {
    w.props.actions = actions.children.filter((a) => a.tag === 'action').map(readAction);
    w.props.execute_all = flag(actions.attrs.execute_as_one);
  }
  if (tabs) {
    w.props.tabs = tabs.children.map((t) => ({
      name: child(t, 'name')?.text ?? '',
      file: child(t, 'file')?.text ?? '',
      group_name: child(t, 'group_name')?.text ?? '',
      macros: readMacros(child(t, 'macros')),
      children: (child(t, 'children')?.children || []).filter((c) => c.tag === 'widget').map((c) => readWidget(c, warnings)),
    }));
  }
  const instances = child(node, 'instances');
  if (instances) w.props.instances = instances.children.map((c) => readMacros(child(c, 'macros')));
  if (!isSupported(type)) warnings.push(`Widget type "${type}" is not drawn`);
  return w;
}

/** Read a .bob file. Throws when it is not a readable display. */
export function parseDisplay(text) {
  const root = parseXml(text);
  if (root.tag !== 'display') throw new Error(`Not a display file: <${root.tag}>`);
  const warnings = [];
  const w = readWidget({ ...root, attrs: { type: 'display' } }, warnings);
  const legacy = Boolean(root.attrs.typeId);
  if (legacy) warnings.push('Old BOY format: convert it with Phoebus first');
  return {
    legacy,
    widget: {
      ...w,
      props: { ...w.props, width: Number(w.own.width) || 800, height: Number(w.own.height) || 600, background_color: w.own.background_color || NAMED.Background },
    },
    warnings: [...new Set(warnings)].filter((x) => !x.includes('"display"')),
  };
}

/** One <widget> on its own. */
export const parseWidget = (text) => readWidget(parseXml(text), []);

/** Every widget of a parsed display, tabs included. */
export function* walk(widget) {
  yield widget;
  for (const c of widget.children) yield* walk(c);
  if (widget.type === 'tabs') for (const t of widget.props.tabs) for (const c of t.children) yield* walk(c);
}

// ─── Macros in properties ─────────────────────────────────────────────────

const actionLabel = (a) => a.description || { open_display: a.file, write_pv: `Write ${a.pv_name}`, open_webpage: a.url }[a.type] || a.type;

/**
 * Property values with macros replaced. $(name) falls back to the widget's own
 * properties, so "$(pv_name)" and "$(actions)" work as in Phoebus.
 */
export function resolveProps(widget, macros) {
  const { props } = widget;
  const def = DEFAULTS[widget.type] || {};
  const lookup = (name) => {
    if (Object.hasOwn(macros, name)) return macros[name];
    if (name === 'actions') return props.actions.length === 1 ? actionLabel(props.actions[0]) : props.actions.length ? `Choose 1 of ${props.actions.length}` : '';
    if (name === 'pv_value') return undefined;
    const trace = /^traces\[(\d+)\]\.(\w+)$/.exec(name);
    const v = trace ? props.traces?.[trace[1]]?.[trace[2]] : Object.hasOwn(props, name) ? props[name] : undefined;
    return typeof v === 'string' && !v.includes(`$(${name})`) ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : undefined;
  };
  const deep = (v, d) => {
    if (typeof v === 'string') return v.includes('$') ? coerce(expand(v, lookup), d) : v;
    if (Array.isArray(v)) return v.some((x) => typeof x === 'number') ? v : v.map((x) => deep(x));
    if (v && typeof v === 'object' && v.r === undefined) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'children' || k === 'macros' ? x : deep(x)]));
    return v;
  };
  const out = {};
  for (const [k, v] of Object.entries(props)) out[k] = k === 'points' ? v : deep(v, k in def ? def[k] : BASE[k]);
  if (typeof out.pv_name === 'string') out.pv_name = out.pv_name.trim();
  out.lookup = lookup;
  out.expand = (text) => expand(text, lookup);
  return out;
}

const axis = (a, title) => ({
  title, autoscale: false, log_scale: false, minimum: 0, maximum: 100, show_grid: false, visible: true, on_right: false,
  ...Object.fromEntries(Object.entries(a || {}).map(([k, v]) => [k, coerce(v, { autoscale: false, log_scale: false, minimum: 0, maximum: 100, show_grid: false, visible: true, on_right: false }[k])])),
});
export const plotAxes = (p) => ({
  x: axis(p.x_axis, ''),
  ys: (p.y_axes?.length ? p.y_axes : [{}]).map((a) => axis(a, 'Y')),
});
export const plotTraces = (p) => (p.traces || []).map((t, i) => ({
  name: '', x_pv: '', y_pv: '', color: PALETTE[i % PALETTE.length], axis: 0, trace_type: 1, line_width: 1, line_style: 0, point_type: 0, point_size: 10, visible: true,
  ...Object.fromEntries(Object.entries(t).map(([k, v]) => [k, coerce(v, { axis: 0, trace_type: 1, line_width: 1, line_style: 0, point_type: 0, point_size: 10, visible: true }[k])])),
}));

/** Set `path` ("visible", "traces[2].name", "y_axis.minimum") on a copy of the properties. */
export function withProp(props, path, value) {
  const keys = path.replace(/\[(\d+)\]/g, '.$1').split('.');
  if (keys[0] === 'opi_file') keys[0] = 'file';
  const set = (obj, i) => {
    const k = keys[i];
    const copy = Array.isArray(obj) ? [...obj] : { ...obj };
    if (i === keys.length - 1) {
      const d = copy[k];
      copy[k] = typeof value === 'string' && typeof d === 'boolean' ? flag(value) : typeof value === 'string' && typeof d === 'number' ? (Number.isFinite(Number(value)) ? Number(value) : d)
        : typeof d === 'boolean' ? !!value : value;
    } else copy[k] = set(copy[k] ?? {}, i + 1);
    return copy;
  };
  return set(props, 0);
}

export { actionLabel };
export const parseColor = (r, g, b) => rgb(Number(r), Number(g), Number(b));
