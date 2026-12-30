/**
 * From a request to a checked display: ask the model, check the answer, hand the problems
 * back for repair, and keep the best version. Nothing here writes a PV or a file.
 */
import { buildDisplay } from './build.js';
import { describe } from './catalog.js';
import { checkDisplay, checkReferences } from './check.js';
import { readSpec } from './spec.js';

const REPAIRS = 2;

/** Build a description and check the result. Also used when the user edits or reopens one. */
export async function assemble(spec, { catalog, files, known, lookup, path, request }) {
  const { errors, warnings, usable } = await checkReferences(spec, { catalog, known, lookup, request });
  if (!usable.sections.length) return { spec: null, text: '', errors, warnings };
  const panels = new Map();
  for (const s of usable.sections) {
    for (const it of s.items) {
      if (it.type !== 'panel' || panels.has(it.device)) continue;
      const d = catalog.find(it.device);
      panels.set(it.device, { file: d.panel, macros: d.macros, ...await catalog.panelSize(d) });
    }
  }
  const text = buildDisplay(usable, {
    path, panel: (name) => panels.get(name),
    target: (it) => { const d = it.device && catalog.find(it.device); return d ? { file: d.detail, macros: d.macros } : { file: it.file, macros: null }; },
  });
  return { spec: usable, text, errors, warnings: [...warnings, ...await checkDisplay(text, { path, files })] };
}

const devicesOf = (spec) => (spec ? [...new Set(spec.sections.flatMap((s) => s.items.map((it) => it.device).filter(Boolean)))] : []);

/** Devices whose PVs a description already uses, so that the model still sees them when changing it. */
export function devicesIn(spec, catalog) {
  const ids = new Set(devicesOf(spec).map((n) => catalog.find(n)?.id).filter(Boolean));
  const text = JSON.stringify(spec || '');
  for (const d of catalog.devices) if (text.includes(`${d.id}:`)) ids.add(d.id);
  return [...ids];
}

/**
 * @param ask     async ({ request, context, spec, problems, history }) => { spec, reply, model }
 * @param format  how the answer is read, checked and built, and what the model is told; a display unless given
 * @param onStep  told what is happening: { step: 'ask' | 'repair' | 'check', problems? }
 * @returns {{ spec, text, reply, errors, warnings, rounds, model }}
 */
export async function draftDisplay({ request, spec = null, history = [], picked = [], beamline, catalog, files, lookup, path, ask, onStep = () => {}, repairs = REPAIRS, format = { read: readSpec, assemble, panels: true } }) {
  const context = await describe(catalog, { beamline, request: [request, ...history].join('\n'), picked, keep: devicesIn(spec, catalog), panels: format.panels });
  if (!context.devices.length && !spec) throw new Error('No device of this beamline matches the request. Name the devices, their kind or their zone, or choose them from the list.');
  let best = null;
  let current = spec;
  let problems = [];
  for (let round = 0; round <= repairs; round += 1) {
    onStep({ step: round ? 'repair' : 'ask', problems });
    let answer;
    try { answer = await ask({ request, context: context.text, spec: current, problems, history }); } catch (e) {
      // A repair that fails must not lose the version we already have.
      if (!best || e.name === 'AbortError') throw e;
      best.warnings.push(`The last correction failed: ${e.message}`);
      break;
    }
    onStep({ step: 'check' });
    const read = format.read(answer.spec);
    const made = read.spec ? await format.assemble(read.spec, { catalog, files, known: context.known, lookup, path, request: [request, ...history].join('\n') }) : { spec: null, text: '', errors: [], warnings: [] };
    const result = { ...made, errors: [...read.problems, ...made.errors], reply: answer.reply || '', model: answer.model || '', rounds: round + 1, known: context.known, devices: context.devices };
    if (!best || (!best.spec && result.spec) || (result.spec && result.errors.length < best.errors.length)) best = result;
    if (result.spec && !result.errors.length) break;
    problems = result.errors.slice(0, 40);
    current = read.spec || current;
  }
  return best;
}
