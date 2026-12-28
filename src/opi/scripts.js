/**
 * Native replacements for the Python and JavaScript helpers shared by the epik8s
 * displays. Scripts themselves are never run here: a script without a replacement is
 * reported, and the display says which widgets depend on it.
 *
 * `ctx`: { hub, files, from (path of the display), macros, pvs (names), setProps(widgetName, props), addChildren(widgets) }
 */
import { choicesOf, deviceRows, locSafe, locUnsafe } from './devices.js';
import { stringOf } from './pvs.js';

const base = (file) => String(file || '').replace(/\\/g, '/').split('/').pop();

/** A selector: the macro wins, then the attached local PV, else everything. */
function selector(ctx, name) {
  if (Object.hasOwn(ctx.macros, name)) return ctx.macros[name];
  const pv = ctx.pvs.find((p) => p.includes(name));
  const v = pv && ctx.hub.peek(pv).vtype === 'VString' ? stringOf(ctx.hub.peek(pv)) : '';
  return v || 'ALL';
}

async function rows(ctx, filter) {
  const { macros } = ctx;
  if (!macros.CONFFILE) throw new Error('The CONFFILE macro is not set, so the device list cannot be read');
  if (!macros.GROUP) throw new Error('The GROUP macro is not set, so the device list cannot be read');
  const sources = macros.SOURCES?.split(',').map((s) => s.trim()).filter(Boolean);
  return deviceRows(await ctx.files.config(macros.CONFFILE, ctx.from), {
    group: macros.GROUP, opi: macros.OPI, sources: sources?.length ? sources : null, facility: facilityOf(ctx), ...filter,
  });
}

/** A combo box writes the index of its choice; the FACILITIES macro lists the names. */
function facilityOf(ctx) {
  const v = selector(ctx, 'FACILITY').trim() || 'ALL';
  const names = ctx.macros.FACILITIES?.split(',').map((s) => s.trim());
  return names && /^\d+$/.test(v) ? names[Number(v)] ?? 'none' : v;
}

const filtered = (ctx) => rows(ctx, { zone: selector(ctx, 'ZONE'), type: selector(ctx, 'TYPE'), func: selector(ctx, 'FUNC') });

/** Run when the display opens, and again when one of the script's PVs changes. */
const ON_VALUE = {
  async 'YAMLLoadDevicePopulateArray.py'(ctx) {
    const list = await filtered(ctx);
    if (!list.length && !(await rows(ctx, {})).length) { ctx.addChildren([]); throw new Error(`The configuration has no devices in group “${ctx.macros.GROUP}”`); }
    const template = ctx.find('element_template');
    const width = template?.props.width ?? 400;
    const height = (template?.props.height ?? 30) + 5;
    ctx.addChildren(list.map((macros, i) => ctx.embedded({
      name: `Instance_${ctx.macros.GROUP}${i}`, file: ctx.macros.BOBITEM || `${ctx.macros.GROUP}_channel.bob`, x: 0, y: i * height, width, height, macros: { RL: locSafe(macros.R), ...macros },
    })));
    // Newer displays keep the list on screen in two local PVs, for "save what is shown".
    if (ctx.macros.GROUP === 'mag' && ctx.pvs.length > 4) {
      ctx.hub.writeLocal(ctx.pvs[3], list.map((r) => `${r.P}:${r.R}`).join('\n'));
      ctx.hub.writeLocal(ctx.pvs[4], ctx.pvs.slice(0, 3).map((n) => stringOf(ctx.hub.peek(n))).join('\t'));
    }
  },
  async 'LoadZoneTypes.py'(ctx) {
    const { zones, types, funcs } = choicesOf(await rows(ctx, {}));
    ctx.setProps('Zonecombo', { items: zones, items_from_pv: false });
    ctx.setProps('Typecombo', { items: types, items_from_pv: false });
    ctx.setProps('Funccombo', { items: funcs, items_from_pv: false });
  },
  async 'LoadDevice.py'(ctx) {
    const names = (await filtered(ctx)).map((r) => r.NAME);
    ctx.setProps('DeviceCombo', { items: names, items_from_pv: false });
    const pv = ctx.pvs[0];
    if (names.length && pv?.startsWith('loc://') && !(ctx.hub.peek(pv).text || '')) ctx.hub.writeLocal(pv, names[0]);
  },
  async 'LoadMotorDevice.py'(ctx) {
    const zone = selector(ctx, 'ZONE');
    const excluded = new Set((ctx.macros.EXCLUDE_MOTORS || '').split(',').map((s) => s.trim()).filter(Boolean));
    const all = await rows(ctx, {});
    ctx.setProps('DeviceZone', { items: choicesOf(all).zones, items_from_pv: false });
    ctx.setProps('DeviceCombo', {
      items: all.filter((r) => !excluded.has(r.NAME) && !excluded.has(`${r.P}:${r.NAME}`)).filter((r) => zone === 'ALL' || r.ZONE.split(',').includes(zone)).map((r) => `${r.P}:${r.NAME}`), items_from_pv: false,
    });
  },
  // Shows the DEVICE macro in the selector instead of an empty field.
  async 'DeviceSelectDefault.py'(ctx) {
    const pv = ctx.widget.pv_name;
    if (pv?.startsWith('loc://') && ctx.macros.DEVICE && !(ctx.hub.peek(pv).text || '')) ctx.hub.writeLocal(pv, ctx.macros.DEVICE);
  },
  async 'SelectionAll.py'(ctx) {
    const on = Number(ctx.hub.peek(ctx.pvs[0]).value) === 1;
    const names = new Set((await rows(ctx, {
      zone: selector(ctx, 'ZONE'), type: selector(ctx, 'TYPE'), func: selector(ctx, 'FUNC'),
    })).map((r) => `${r.P}:${r.R}`));
    let n = 0;
    for (const [key] of ctx.hub.locals(SELECTION)) {
      const pick = on && names.has(locUnsafe(key.slice(SELECTION.length)));
      n += pick;
      ctx.hub.writeLocal(key, pick ? 1 : 0);
    }
    ctx.hub.writeLocal(ctx.pvs[1], n);
  },
  // Marks a flag as "out"; only where the result goes to a local PV.
  async 'flaghome.py'(ctx) {
    const pv = ctx.hub.peek(ctx.pvs[0]);
    if (pv.connected && ctx.pvs[1]?.startsWith('loc://')) ctx.hub.writeLocal(ctx.pvs[1], stringOf(pv) === 'OUT' || Number(pv.value) === 1 ? 1 : 0);
  },
};
ON_VALUE['DeviceSelectDefault.js'] = ON_VALUE['DeviceSelectDefault.py'];

const SELECTION = 'loc://selection:';

/** Buttons that write one PV of every ticked device: suffix, value and what the operator is asked. */
const ON_SELECTED = {
  'TurnOnSelected.py': { suffix: 'STATE_SP', value: 'ON', verb: 'Turn on' },
  'TurnOffSelected.py': { suffix: 'STATE_SP', value: 'OFF', verb: 'Turn off' },
  'ResetSelected.py': { suffix: 'STATE_SP', value: 'RESET', verb: 'Reset' },
  'ZeroSelected.py': { suffix: 'CURRENT_SP', value: 0, verb: 'Set the current to 0 for' },
};

export const onValueScript = (s) => (s.embedded ? undefined : Object.hasOwn(ON_VALUE, base(s.file)) ? ON_VALUE[base(s.file)] : undefined);

const STEP = { 'StepSelectedUp.py': 1, 'StepSelectedDown.py': -1 };

/** What a button's script does here: { close } or { devices, writes, … } — or null when it has no replacement. */
export function buttonScript(script, hub, pvName) {
  if (!script) return null;
  if (script.embedded) return /^\s*(from [\w.]+ import [\w, ]+\s+)*ScriptUtil\.closeDisplay\(widget\)\s*$/.test(script.text || '') ? { close: true } : null;
  const file = base(script.file);
  const sign = Object.hasOwn(STEP, file) ? STEP[file] : 0;
  const s = Object.hasOwn(ON_SELECTED, file) ? ON_SELECTED[file] : null;
  if (!s && !sign) return null;
  const devices = hub.locals(SELECTION).filter(([, v]) => Number(v.value) === 1).map(([k]) => locUnsafe(k.slice(SELECTION.length)));
  if (sign) {
    const step = Math.abs(Number(pvName ? hub.peek(pvName).value : NaN));
    if (!(step > 0)) return { devices, writes: [], problem: 'Enter the quantity to add or subtract' };
    const now = devices.map((d) => [d, hub.peek(`${d}:CURRENT_SP`)]);
    const unread = now.filter(([, v]) => !v.connected || !Number.isFinite(Number(v.value))).map(([d]) => d);
    if (unread.length) return { devices, writes: [], problem: `No setpoint read from ${unread.slice(0, 3).join(', ')}${unread.length > 3 ? ` and ${unread.length - 3} more` : ''}: nothing written` };
    // Rounded so that 10.1 + 0.1 does not become 10.200000000000001. Not confirmed: these buttons are for repeated clicks.
    return { devices, quiet: true, writes: now.map(([d, v]) => ({ pv: `${d}:CURRENT_SP`, value: Number((Number(v.value) + sign * step).toFixed(6)) })) };
  }
  return { devices, verb: s.verb, writes: devices.map((d) => ({ pv: `${d}:${s.suffix}`, value: s.value })) };
}

export const scriptName = (s) => (s.embedded ? 'embedded script' : base(s.file) || 'script');
