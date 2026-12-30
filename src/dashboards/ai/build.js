/** From a description to the widgets of a dashboard, and back. Nothing here reads or writes a PV. */
import { deviceToWidgetConfig } from '../../models/dashboard.js';
import { checkReferences } from '../../opi/ai/check.js';
import { createCatalog } from '../../opi/ai/catalog.js';
import { deviceToWidgetType, getDefaultConfig, getWidgetType } from '../../widgets/registry.js';
import { barePv } from '../../opi/ai/spec.js';
import { readDashboardSpec } from './spec.js';

const COLS = 12;
const RANGES = [[5, '5m'], [15, '15m'], [60, '1h'], [360, '6h'], [1440, '24h'], [10080, '7d'], [43200, '30d']];
const RED = '#ef4444';
const GREEN = '#34d399';
const GREY = '#6b7280';
/** Sizes on the grid where the widget's own are too small for its frame and title. */
const SIZES = { 'text-update': [2, 2], 'text-entry': [2, 2], 'boolean-button': [2, 2], 'action-button': [2, 2], 'combo-box': [2, 2], led: [2, 2], gauge: [3, 3], label: [COLS, 1] };

const defined = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
/** Pressures are far below what two decimals can show. */
const isTiny = (it) => /PRES/i.test(it.pv) || /bar|torr/i.test(it.units || '');
const lastName = (pv) => pv.split(':').slice(-2).join(' ');
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, Math.round(n)));

/**
 * What an assistant may use: the devices of the displays (with their signals), and all others of the dashboard.
 * @param files  display files (../../opi/files.js), or null without a backend that has them
 */
export async function dashboardCatalog({ files, config, devices = [] }) {
  const none = { tree: async () => ({ root: '', files: [] }), display: async () => { throw new Error('no displays'); } };
  const extra = devices.filter((d) => d.pvPrefix).map((d) => ({ name: d.name, pvPrefix: d.pvPrefix, group: d.family || 'generic', type: d.type, zones: [].concat(d.zones || d.zone || []).flatMap((z) => String(z).split(',')).map((z) => z.trim()).filter(Boolean) }));
  const full = files ? await files.config('/deploy/values.yaml', '').catch(() => config) : config;
  const catalog = await createCatalog({ files: files || none, config: full, extra }).catch(() => createCatalog({ files: none, config, extra }));
  const byPrefix = new Map(devices.map((d) => [d.pvPrefix, d]));
  /** The device as the widgets want it. */
  catalog.deviceOf = (d) => byPrefix.get(d.id) || { id: d.id, name: d.name, pvPrefix: d.id, family: d.group, type: d.type, zone: d.zones.join(','), iocName: '' };
  return catalog;
}

function widgetOf(it, catalog) {
  const title = it.label || (it.pv && lastName(it.pv));
  const one = (type, config) => ({ type, config: { title, pv_name: it.pv, ...config } });
  switch (it.type) {
    case 'device': {
      const dev = catalog.deviceOf(catalog.find(it.device));
      return { type: deviceToWidgetType(dev), config: { ...deviceToWidgetConfig(dev), ...(it.view === 'detail' ? { viewMode: 'detail' } : {}) } };
    }
    case 'value': return one('text-update', { precision: it.precision, units: it.units, format: it.format === 'exponential' || (!it.format && isTiny(it)) ? 'exponential' : 'decimal', fontSize: 18 });
    case 'light': return one('led', it.on === 'alarm' ? { on_color: RED, off_color: GREEN } : { on_color: GREEN, off_color: GREY });
    case 'gauge': return one('gauge', { min: it.min, max: it.max, ...(it.max !== undefined ? { warningHigh: it.max, alarmHigh: it.max } : {}) });
    case 'trend': {
      const range = RANGES.find(([m]) => m >= (it.minutes || 60)) || RANGES.at(-1);
      return { type: 'data-browser', config: { title: it.label || 'Trend', pvs: it.pvs.map((p) => p.pv).join('\n'), timeRange: range[1] } };
    }
    case 'input': return one('text-entry', {});
    case 'slider': return one('slider', { min: it.min, max: it.max, step: it.step });
    case 'switch': return one('boolean-button', { on_label: it.on_label, off_label: it.off_label });
    case 'choice': return one('combo-box', { items: it.options.map((o) => o.value).join('\n') });
    case 'button': return one('action-button', { label: it.label, value: it.value, confirm: true, confirm_message: it.confirm || `${it.label || 'Write'}?` });
    default: return { type: 'label', config: { title: 'Text', text: it.text, frameless: true } };
  }
}

/** Widgets of a checked description, laid out in rows as they are read. */
export function buildWidgets(spec, catalog) {
  const widgets = [];
  let [x, y, rowH] = [0, 0, 0];
  const add = ({ type, config }, w, h, min) => {
    if (x + w > COLS) { x = 0; y += rowH; rowH = 0; }
    widgets.push({ id: `draft-${widgets.length}`, type, config: { ...getDefaultConfig(type), ...defined(config) }, layout: { x, y, w, h, minW: min?.minW || 1, minH: min?.minH || 1 } });
    x += w; rowH = Math.max(rowH, h);
  };
  const row = () => { x = 0; y += rowH; rowH = 0; };
  for (const s of spec.sections) {
    row();
    if (s.title) { add({ type: 'label', config: { title: 'Section', text: s.title, frameless: true, fontSize: 18 } }, COLS, 1); row(); }
    for (const it of s.items) {
      const made = widgetOf(it, catalog);
      const own = getWidgetType(made.type)?.defaultSize || { w: 3, h: 3 };
      const [w, h] = SIZES[made.type] || [own.w, own.h + (it.view === 'detail' ? 2 : 0)];
      add(made, clamp(it.width ?? w, own.minW || 1, COLS), clamp(it.height ?? h, own.minH || 1, 12), own);
    }
  }
  return widgets;
}

const FIELD = {
  'text-update': (c) => ({ type: 'value', precision: c.precision, units: c.units, format: c.format === 'exponential' ? 'exponential' : 'decimal' }),
  'text-entry': () => ({ type: 'input' }),
  led: (c) => ({ type: 'light', ...(c.on_color === RED ? { on: 'alarm' } : {}) }),
  gauge: (c) => ({ type: 'gauge', min: c.min, max: c.max }),
  slider: (c) => ({ type: 'slider', min: c.min, max: c.max, step: c.step }),
  'boolean-button': (c) => ({ type: 'switch', on_label: c.on_label, off_label: c.off_label }),
  'combo-box': (c) => ({ type: 'choice', options: (c.items || '').split('\n').map((v) => v.trim()).filter(Boolean) }),
  'action-button': (c) => ({ type: 'button', value: c.value, confirm: c.confirm_message }),
};

/**
 * The description of a dashboard that exists, so that it can be changed by asking.
 * @returns {{ spec: object|null, lost: string[] }}  `lost` names the widgets a description cannot hold
 */
export function specOf(dashboard, catalog) {
  const sections = [{ title: '', items: [] }];
  const lost = [];
  const sorted = [...dashboard.widgets].sort((a, b) => a.layout.y - b.layout.y || a.layout.x - b.layout.x);
  for (const { type, config: c, layout } of sorted) {
    const size = { width: layout.w, height: layout.h };
    if (type === 'label') {
      if (layout.w === COLS && layout.h === 1) sections.push({ title: c.text || '', items: [] }); else sections.at(-1).items.push({ type: 'text', text: c.text, ...size });
    } else if (type === 'data-browser') {
      sections.at(-1).items.push({ type: 'trend', label: c.title, minutes: (RANGES.find(([, r]) => r === c.timeRange) || RANGES[2])[0], pvs: (c.pvs || '').split('\n').map((p) => p.trim()).filter(Boolean).slice(0, 12), ...size });
    } else if (c.pvPrefix && catalog.find(c.pvPrefix)) sections.at(-1).items.push({ type: 'device', device: c.pvPrefix, ...(c.viewMode === 'detail' ? { view: 'detail' } : {}), ...size });
    else if (FIELD[type] && c.pv_name) sections.at(-1).items.push({ ...FIELD[type](c), pv: c.pv_name, label: c.title, ...size });
    else lost.push(c.title || type);
  }
  const { spec } = readDashboardSpec({ title: dashboard.name, sections: sections.filter((s) => s.items.length) });
  return { spec, lost };
}

/** How ../../opi/ai/draft.js reads, checks and builds a dashboard. */
export const dashboardFormat = {
  panels: false,
  read: readDashboardSpec,
  async assemble(spec, { catalog, known, lookup, request }) {
    const { errors, warnings, usable: found, missing } = await checkReferences(spec, { catalog, known, lookup, request });
    // A widget of a PV that does not exist would only look broken, or offer a command that does nothing.
    const there = (p) => !missing.has(barePv(p));
    const keep = (it) => (it.pvs ? { ...it, pvs: it.pvs.filter((p) => there(p.pv)) } : it);
    const usable = { ...found, sections: found.sections.map((s) => ({ ...s, items: s.items.map(keep).filter((it) => (it.pvs ? it.pvs.length > 0 : !it.pv || there(it.pv))) })).filter((s) => s.items.length) };
    if (!usable.sections.length) return { spec: null, widgets: [], errors, warnings };
    return { spec: usable, widgets: buildWidgets(usable, catalog), errors, warnings };
  },
};
