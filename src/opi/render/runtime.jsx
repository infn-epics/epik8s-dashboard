/** What widgets share: PVs, files, writing, and opening displays. */
import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useSyncExternalStore } from 'react';
import { expand, mergeMacros } from '../macros.js';
import { compile } from '../expression.js';
import { css, withProp } from '../display.js';
import { isArray, numberOf, stringOf, valueToWrite } from '../pvs.js';

/**
 * Runtime, one per display page:
 *   hub, files, control (writes allowed), write(pv, value), openDisplay({ file, macros, target, title }),
 *   closeDisplay(), report(path, issues), dialogs, cameraStream(pv), archiver,
 *   live: the LiveDisplay (opi/engine.js) when the display runs on the server, which then also asks for confirmations
 */
export const Runtime = createContext(null);
/** Instance, one per open or embedded display: path, macros, overrides by widget name. */
export const Instance = createContext(null);
export const useRuntime = () => useContext(Runtime);

const NO_PV = Object.freeze({ connected: false, none: true, severity: 'NONE' });

export function usePv(name) {
  const { hub } = useRuntime();
  const subscribe = useCallback((cb) => hub.subscribe(name, cb), [hub, name]);
  return useSyncExternalStore(subscribe, () => (name ? hub.peek(name) : NO_PV));
}

/** Several PVs at once, as an array of states in the same order. */
export function usePvs(names) {
  const { hub } = useRuntime();
  const key = names.join('\n');
  const [, redraw] = useReducer((n) => n + 1, 0);
  useEffect(() => {
    const offs = [...new Set(key.split('\n').filter(Boolean))].map((n) => hub.subscribe(n, redraw));
    redraw();
    return () => offs.forEach((off) => off());
  }, [hub, key]);
  return names.map((n) => hub.peek(n));
}

// ─── Rules ────────────────────────────────────────────────────────────────

const SEVERITY = { NONE: 0, MINOR: 1, MAJOR: 2, INVALID: 3, UNDEFINED: 4 };
const LEGACY_SEVERITY = { NONE: 0, MINOR: 2, MAJOR: 1, INVALID: -1, UNDEFINED: -1 };

function ruleInput(states) {
  return (name) => {
    const m = /^pv(Int|Str|Sev|LegacySev)?(\d+)$/.exec(name);
    const pv = m && states[Number(m[2])];
    if (!pv) return undefined;
    if (m[1] === 'Str') return stringOf(pv);
    if (m[1] === 'Sev') return SEVERITY[pv.severity] ?? 0;
    if (m[1] === 'LegacySev') return LEGACY_SEVERITY[pv.severity] ?? 0;
    if (isArray(pv.value) && !m[1]) return pv.value;
    const n = numberOf(pv);
    return m[1] === 'Int' ? Math.trunc(n) : Number.isNaN(n) ? stringOf(pv) : n;
  };
}

/** Compile a widget's rules once per macro scope. A rule that cannot be read is skipped. */
export function compileRules(rules, lookup) {
  const functions = { macroStr: (n) => lookup(String(n)) ?? '' };
  return rules.map((r) => {
    try {
      return {
        prop: r.prop,
        pvs: r.pvs.map((n) => expand(n, lookup).trim()),
        cases: r.cases.map((c) => ({
          when: compile(expand(c.when, lookup) || 'false', { functions }),
          value: c.expression ? compile(expand(c.value, lookup), { functions }) : typeof c.value === 'string' ? expand(c.value, lookup) : c.value,
          expression: c.expression,
        })),
      };
    } catch { return null; }
  }).filter(Boolean);
}

/** Properties after the rules. As in Phoebus, a rule waits until all its PVs have a value. */
export function applyRules(plan, props, peek) {
  let out = props;
  for (const r of plan) {
    const states = r.pvs.map(peek);
    if (states.some((s) => !s.connected)) continue;
    const get = ruleInput(states);
    try {
      const hit = r.cases.find((c) => c.when.test(get));
      if (hit) out = withProp(out, r.prop, hit.expression ? hit.value.run(get) : hit.value);
    } catch { /* a rule that fails leaves the property as it was */ }
  }
  return out;
}

const NONE = [];
export function useRules(rules, props) {
  const { hub } = useRuntime();
  const plan = useMemo(() => (rules.length ? compileRules(rules, props.lookup) : NONE), [rules, props]);
  const names = useMemo(() => (plan.length ? plan.flatMap((r) => r.pvs) : NONE), [plan]);
  usePvs(names);
  return plan.length ? applyRules(plan, props, (n) => hub.peek(n)) : props;
}

// ─── Writing and actions ──────────────────────────────────────────────────

/** Ask what the display's author wanted asked before a write. Resolves to true to go on. */
async function confirmed(p, dialogs, what) {
  if (p.password) {
    const given = await dialogs.prompt({ title: p.confirm_message || 'Password', label: 'Password', type: 'password', action: 'Continue' });
    if (given === null) return false;
    if (given !== p.password) { dialogs.toast('Wrong password', 'error'); return false; }
    return true;
  }
  return p.show_confirm_dialog ? dialogs.confirm({ title: p.confirm_message || 'Are you sure?', message: what, action: 'Continue' }) : true;
}

export const LOCKED = 'Read-only: turn on “Enable control” to write';

/**
 * May the widget write its PV? A PV marked as read-only does not say no: browsers can be given a PV server that takes
 * no writes and marks them all. Writes go through the backend, which finds out and says so.
 */
export const canWrite = (p, pv, control) => p.enabled !== false && Boolean(p.pv_name) && (control || p.pv_name.startsWith('loc://')) && Boolean(pv.connected);

/** Writer for a widget: write(value) goes to its PV after the widget's own confirmation. */
export function useWriter(p) {
  const rt = useRuntime();
  const pv = usePv(p.pv_name);
  const local = p.pv_name?.startsWith('loc://');
  const locked = !local && !rt.control;
  const enabled = canWrite(p, pv, rt.control);
  const write = useCallback(async (value, { ask = true } = {}) => {
    const v = valueToWrite(value, rt.hub.peek(p.pv_name));
    if (rt.live) return rt.live.act({ do: 'write', widget: p.$id, value: v, ask });
    if (ask && !await confirmed(p, rt.dialogs, `${p.pv_name} = ${typeof value === 'string' ? value : JSON.stringify(v)}`)) return false;
    return rt.write(p.pv_name, v);
  }, [rt, p]);
  const why = locked ? LOCKED : undefined;
  return { pv, enabled, locked, write, why };
}

/** Run one action of a widget. `scope` holds the macros in force at the widget. */
export async function runAction(action, { rt, inst, scope, props, ask = true, index }) {
  const { dialogs } = rt;
  if (rt.live) { await rt.live.act({ do: 'click', widget: props.$id, action: index }); return; }
  switch (action.type) {
    case 'open_display': {
      if (!action.file) return;
      const own = Object.fromEntries(Object.entries(action.macros).map(([k, v]) => [k, expand(v, props.lookup)]));
      rt.openDisplay({ file: action.file, from: inst.path, macros: mergeMacros(scope, own), target: action.target, title: action.description });
      return;
    }
    case 'write_pv': {
      const pv = action.pv_name.trim();
      if (ask && !await confirmed(props, dialogs, `${pv} = ${action.value}`)) return;
      await rt.write(pv, valueToWrite(action.value, rt.hub.peek(pv)));
      return;
    }
    case 'open_webpage':
      if (/^https?:\/\//i.test(action.url)) window.open(action.url, '_blank', 'noopener,noreferrer');
      else dialogs.toast(`Not a web address: ${action.url}`, 'warning');
      return;
    case 'execute': {
      const run = rt.buttonScript(action.script, props.pv_name);
      if (run?.close) { rt.closeDisplay(); return; }
      if (run) { await writeSelected(run, rt); return; }
      dialogs.toast(`“${action.description || 'This button'}” runs a script. Use Phoebus for it.`, 'warning');
      return;
    }
    default:
      dialogs.toast(`“${action.description || action.type}” is only available in Phoebus.`, 'warning');
  }
}

async function writeSelected({ devices, verb, writes, quiet, problem }, rt) {
  const { dialogs } = rt;
  if (!devices.length) { dialogs.toast('No device is ticked', 'warning'); return; }
  if (problem) { dialogs.toast(problem, 'warning'); return; }
  const n = `${devices.length} device${devices.length > 1 ? 's' : ''}`;
  if (!rt.control) { await rt.write(writes[0].pv, writes[0].value); return; }
  const shown = devices.slice(0, 12).join('\n') + (devices.length > 12 ? `\n… and ${devices.length - 12} more` : '');
  if (!quiet && !await dialogs.confirm({ title: `${verb} ${n}?`, message: shown, action: `${verb} ${n}`, danger: true })) return;
  let done = 0;
  for (const w of writes) if (await rt.write(w.pv, w.value)) done += 1;
  if (!quiet || done < writes.length) dialogs.toast(`${done} of ${writes.length} written`, done === writes.length ? 'success' : 'error');
}

// ─── Look ─────────────────────────────────────────────────────────────────

const SANS = '"Liberation Sans", Arial, Helvetica, sans-serif';
const FAMILY = { 'liberation sans': SANS, 'liberation mono': '"Liberation Mono", "Courier New", monospace', 'liberation serif': '"Liberation Serif", "Times New Roman", serif' };
export const fontCss = (f) => (f ? {
  fontFamily: FAMILY[f.family?.toLowerCase()] || `"${String(f.family).replace(/["\\]/g, '')}", ${SANS}`,
  fontSize: f.size, fontWeight: f.bold ? 700 : 400, fontStyle: f.italic ? 'italic' : 'normal',
} : {});
const H = ['flex-start', 'center', 'flex-end'];
export const alignCss = (p) => ({ justifyContent: H[p.horizontal_alignment] ?? 'flex-start', alignItems: H[p.vertical_alignment] ?? 'flex-start', textAlign: ['left', 'center', 'right'][p.horizontal_alignment] });
export const textCss = (p) => ({ ...fontCss(p.font), color: css(p.foreground_color) });
export const bg = (p) => (p.transparent ? 'transparent' : css(p.background_color));

/** Size of an element, kept up to date. */
export function useSize(ref) {
  const [size, set] = useReducer((a, b) => (a.w === b.w && a.h === b.h ? a : b), { w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const read = () => set({ w: el.clientWidth, h: el.clientHeight });
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

export function useImage(file, from) {
  const { files } = useRuntime();
  const [state, set] = useReducer((_, n) => n, {});
  const live = useRef(0);
  useEffect(() => {
    live.current += 1;
    const id = live.current;
    const path = file && files.resolve(file, from);
    if (!path) { set({}); return; }
    files.image(path).then((url) => { if (live.current === id) set({ url }); }, () => { if (live.current === id) set({ missing: true }); });
  }, [files, file, from]);
  return state;
}
