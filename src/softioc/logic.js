/** What a soft IOC does, read from the config.yaml of a box or of a generated device IOC (iocmng format). */
import { isMap, parseValues } from '../config/beamlineFiles.js';
import { explain, evaluate, parse } from './expression.js';

const asMap = (v) => (isMap(v) ? v : {});
export const bareName = (pv) => String(pv).replace(/^(ca|pva):\/\//, '');
/** The PVs iocmng adds to every soft IOC. */
export const STATES = ['INIT', 'RUN', 'PAUSED', 'END', 'ERROR'];

const compile = (text) => { try { return { ...parse(text), error: null }; } catch (e) { return { ast: null, names: [], text: String(text ?? ''), error: e.message }; } };

/**
 * @param more  parameters declared elsewhere: those of a device IOC are in its pyioc.yaml
 * @returns {{ mode, interval, parameters, pvs: object[], steps: object[], defaults: object, problems: string[], used: the parameters that expressions use }}
 *   pvs:   { name, role: 'input'|'output', type, link, writes, value, unit, labels, latch, alarm, device, description, buffer }
 *          `link` is the PV of another IOC that is followed, or written when `writes`
 *   steps: { kind: 'expr', id, output, code } and
 *          { kind: 'rule', id, code, tolerance, message, messagePv, outputs, actuators }, in the order they run
 */
export function readLogic(text, more = {}) {
  const config = typeof text === 'string' ? parseValues(text) : text;
  if (!isMap(config)) throw new Error('config.yaml is not a mapping');
  const parameters = { ...more, ...asMap(config.parameters) };
  const args = asMap(config.arguments);
  const steps = [
    ...(Array.isArray(config.transforms) ? config.transforms : []).filter(isMap).map((t) => ({ kind: 'expr', id: String(t.output), output: String(t.output), code: compile(t.expression) })),
    ...(Array.isArray(config.rules) ? config.rules : []).filter(isMap).map((r, i) => ({
      kind: 'rule', id: String(r.id ?? `rule ${i + 1}`), code: compile(r.condition), tolerance: Number(r.tolerance) || 0,
      message: r.message || '', messagePv: r.message_pv || null, outputs: asMap(r.outputs), actuators: asMap(r.actuators),
    })),
  ];
  const written = new Set(steps.flatMap((s) => Object.keys(s.actuators || {})));
  const pvs = ['inputs', 'outputs'].flatMap((side) => Object.entries(asMap(args[side])).map(([name, raw]) => {
    const p = asMap(raw);
    const labels = Array.isArray(p.choices) ? p.choices.map(String) : p.znam !== undefined || p.onam !== undefined ? [String(p.znam ?? 'Off'), String(p.onam ?? 'On')] : null;
    return {
      name, role: side.slice(0, -1), type: p.type || 'float', link: p.link ? bareName(p.link) : null, writes: Boolean(p.link) && (side === 'outputs' || written.has(name)),
      follows: Boolean(p.link) && side === 'inputs', value: p.value, unit: p.unit || '', labels, latch: Boolean(p.latch), alarm: p.alarm_on || null,
      device: p.source === 'driver', settable: p.access === 'rw' || (side === 'inputs' && !p.link && p.source !== 'driver'), description: p.description || '', buffer: Number(p.buffer_size) || 0,
    };
  }));
  const names = new Set([...pvs.map((p) => p.name), ...pvs.filter((p) => p.buffer).map((p) => `${p.name}_buf`), ...Object.keys(parameters)]);
  const problems = [];
  for (const s of steps) {
    if (s.code.error) problems.push(`${s.id}: ${s.code.error}`);
    const unknown = s.code.names.filter((n) => !names.has(n));
    if (unknown.length) problems.push(`${s.id}: ${unknown.join(', ')} ${unknown.length > 1 ? 'are' : 'is'} not defined`);
  }
  const used = Object.fromEntries(Object.entries(parameters).filter(([n]) => steps.some((s) => s.code.names.includes(n))));
  return { used, mode: parameters.mode || 'continuous', interval: Number(parameters.interval) || 1, parameters, pvs, steps, defaults: asMap(config.rule_defaults), problems };
}

/** Other IOCs' PVs that a soft IOC follows and writes. */
export const linksOf = (logic) => ({
  follows: [...new Set(logic.pvs.filter((p) => p.follows).map((p) => p.link))],
  writes: [...new Set(logic.pvs.filter((p) => p.writes).map((p) => p.link))],
});

/**
 * What each step comes to with the values of now.
 * @param read  (name) => { connected, value, text } of a PV of the soft IOC
 * @returns Map(step → { holds, pieces } for a rule, { value } for an expression)
 */
export function follow(logic, read) {
  const byName = new Map(logic.pvs.map((p) => [p.name, p]));
  const get = (name) => {
    const p = byName.get(name);
    if (!p) return Object.hasOwn(logic.parameters, name) ? logic.parameters[name] : undefined;
    const now = read(name);
    if (!now?.connected) return undefined;
    return p.type === 'string' ? now.text ?? now.value : now.value ?? undefined;
  };
  return new Map(logic.steps.map((s) => {
    if (!s.code.ast) return [s, s.kind === 'rule' ? { holds: null, pieces: [{ text: s.code.text }] } : { value: undefined }];
    return [s, s.kind === 'rule' ? explain(s.code, get) : { value: evaluate(s.code.ast, get) }];
  }));
}

/** Lines of the diagram: { from, to, kind } between PV names and steps; `to` of the last ones is a PV name. */
export function edgesOf(logic) {
  const byName = new Set(logic.pvs.map((p) => p.name));
  const edges = [];
  logic.steps.forEach((s, i) => {
    for (const n of new Set(s.code.names.map((x) => (byName.has(x) ? x : x.replace(/_buf$/, ''))))) if (byName.has(n)) edges.push({ from: n, step: i, kind: 'in' });
    const outs = s.kind === 'expr' ? [s.output] : [...Object.keys(s.outputs), ...(s.messagePv ? [s.messagePv] : [])];
    for (const n of new Set(outs)) if (byName.has(n)) edges.push({ to: n, step: i, kind: 'out' });
    for (const n of Object.keys(s.actuators || {})) if (byName.has(n)) edges.push({ to: n, step: i, kind: 'act' });
  });
  return edges;
}
