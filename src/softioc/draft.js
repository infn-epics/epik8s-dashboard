/**
 * From a request to a tested soft IOC: the model writes a description, epik8s-pyioc checks it and generates
 * the project, its links are looked up, and its scenarios run on the bench. What fails goes back to the model.
 * Nothing here writes a PV of the beamline or a file.
 */
import { closest, describe } from '../opi/ai/catalog.js';
import { bareName } from './logic.js';

const REPAIRS = 2;
const linkOf = (pv) => { const s = pv?.source; return s && typeof s === 'object' ? bareName(s.link ?? s.target ?? '') : ''; };

/** PVs of other IOCs a description follows and writes. */
export function outsideOf(description) {
  const pvs = Array.isArray(description?.pvs) ? description.pvs : [];
  const acted = new Set((Array.isArray(description?.rules) ? description.rules : []).flatMap((r) => Object.keys(r?.actuators || {})));
  const out = new Map();
  for (const p of pvs) { const link = linkOf(p); if (link) out.set(link, out.get(link) || acted.has(p.name)); }
  return out;
}

/** Links to PVs that do not exist, and writes to PVs that only seem to be read. */
export async function checkLinks(description, { known, lookup, request = '' }) {
  const [errors, warnings, unsure] = [[], [], []];
  const all = [...outsideOf(description)];
  const base = (pv) => pv.replace(/\.[A-Z0-9]+$/, '');
  const ask = all.filter(([pv]) => !known.has(pv) && !known.has(base(pv)));
  const answers = new Map();
  for (let i = 0; i < ask.length; i += 8) await Promise.all(ask.slice(i, i + 8).map(async ([pv]) => answers.set(pv, await lookup(pv).catch(() => null))));
  for (const [pv] of ask) {
    const answer = answers.get(pv) ?? null;
    if (answer === true) continue;
    if (request.includes(pv)) { unsure.push(pv); continue; }
    const near = closest(pv, known.keys());
    errors.push(`PV ${pv} ${answer === false ? 'does not exist' : 'is not among the known PVs and does not connect'}.${near.length ? ` Closest: ${near.join(', ')}.` : ''}`);
  }
  if (unsure.length) warnings.push(`Not found on the beamline now, taken from your request: ${unsure.join(', ')}.`);
  for (const [pv, write] of all) if (write && known.get(pv) === false) warnings.push(`${pv} is written here, but its displays only show it.`);
  return { errors, warnings };
}

/**
 * Run the scenarios of a description once.
 * @param bench  (body, onMessage, signal) => promise; act (id, action) => promise
 * @returns {{ results: { name, state, why }[], log: string[], why: string|null }}
 */
export async function runScenarios(description, { bench, act, signal, onStep = () => {} }) {
  const stop = new AbortController();
  const abort = () => stop.abort(signal.reason);
  signal?.addEventListener('abort', abort);
  const results = (description.tests || []).map((t) => ({ name: t.name, state: 'waiting', why: '' }));
  const log = [];
  let id = null;
  let why = null;
  let finished = false;
  try {
    await bench({ description }, (m) => {
      if (m.t === 'bench') id = m.id;
      if (m.t === 'log') log.push(m.line);
      if (m.t === 'ready') act(id, { do: 'test' }).catch((e) => { why = e.message; stop.abort(); });
      if (m.t === 'test' && results[m.i]) { Object.assign(results[m.i], { state: m.state, why: m.why || '' }); onStep(results); }
      if (m.t === 'tested' || m.t === 'end') { finished = true; why = m.why || null; stop.abort(); }
    }, stop.signal);
    if (!finished) why ||= 'The bench closed before the tests were over';
  } catch (e) {
    if (signal?.aborted) throw e;
    if (!finished) why ||= e.message;
  } finally { signal?.removeEventListener('abort', abort); }
  return { results, log: log.slice(-200), why };
}

/** Check a description and look its links up. `errors` stop it, `warnings` do not. */
export async function assemble(description, { check, known = new Map(), lookup = async () => null, request = '', signal }) {
  const made = await check({ description }, signal);
  const links = made.description ? await checkLinks(made.description, { known, lookup, request }) : { errors: [], warnings: [] };
  return {
    description: made.description, kind: made.kind || null, files: made.files || null, entry: made.entry || null, defaults: made.defaults || null,
    errors: [...made.errors, ...links.errors], warnings: [...(made.warnings || []), ...links.warnings], tests: null, log: [],
  };
}

export const failuresOf = (tests) => (tests ? [...tests.results.filter((r) => r.state !== 'passed').map((r) => `Test “${r.name}” ${r.state === 'failed' ? `failed: ${r.why}` : 'did not run'}`), ...(tests.why ? [`The bench stopped: ${tests.why}`] : [])] : []);
const problemsOf = (v) => [...v.errors, ...failuresOf(v.tests)];

/** Devices whose PVs a description already uses, so that the model still sees them when changing it. */
export const devicesIn = (description, catalog) => { const pvs = [...outsideOf(description).keys()]; return catalog.devices.filter((d) => pvs.some((pv) => pv.startsWith(`${d.id}:`))).map((d) => d.id); };

/**
 * @param ask     async ({ request, context, description, problems, history }) => { description, reply, model }
 * @param check, bench, act, lookup  as above
 * @param onStep  told what is happening: { step: 'ask' | 'repair' | 'check' | 'test', problems?, results? }
 * @returns the best version; `description` is null when the model only answered
 */
export async function draftSoftIoc({ request, description = null, history = [], picked = [], beamline = '', others = [], catalog, lookup, ask, check, bench, act, signal, onStep = () => {}, repairs = REPAIRS }) {
  const words = [request, ...history].join('\n');
  const about = await describe(catalog, { beamline, request: words, picked, keep: devicesIn(description, catalog) });
  const context = [
    about.text.replaceAll('Devices for this display', 'Devices this request may be about').replace('No device matches the request. Say so in "reply" and ask which devices are meant.', 'No device of the configuration matches the words of the request. PVs may be written in the request itself.'),
    ...(others.length ? ['', 'Soft IOCs that exist already, name | PV prefix | what they do:', ...others.slice(0, 60).map((s) => `${s.name} | ${s.prefix} | ${s.description}`)] : []),
  ].join('\n');
  let best = null;
  let current = description;
  let problems = [];
  for (let round = 0; round <= repairs; round += 1) {
    onStep({ step: round ? 'repair' : 'ask', problems });
    let answer;
    try { answer = await ask({ request, context, description: current, problems, history }); } catch (e) {
      // A repair that fails must not lose the version we already have.
      if (!best || signal?.aborted) throw e;
      best.warnings.push(`The last correction failed: ${e.message}`);
      break;
    }
    const said = { reply: answer.reply || '', model: answer.model || '', rounds: round + 1 };
    if (!answer.description) { best ||= { description: null, errors: [], warnings: [], tests: null, ...said }; break; }
    onStep({ step: 'check' });
    const made = { ...await assemble(answer.description, { check, known: about.known, lookup, request: words, signal }), ...said };
    if (!made.errors.length) {
      onStep({ step: 'test', results: [] });
      made.tests = await runScenarios(made.description, { bench, act, signal, onStep: (results) => onStep({ step: 'test', results: [...results] }) });
      made.log = made.tests.log;
      // The bench itself being unavailable is nothing the model can repair.
      if (made.tests.why && !made.tests.results.some((r) => r.state !== 'waiting') && !made.log.length) { made.warnings.push(`The tests did not run: ${made.tests.why}`); made.tests = null; }
    }
    const rank = (v) => (v.errors.length ? 1000 + v.errors.length : failuresOf(v.tests).length);
    if (!best || rank(made) < rank(best)) best = made;
    problems = problemsOf(made).slice(0, 40);
    if (!problems.length) break;
    current = answer.description;
  }
  return best;
}
