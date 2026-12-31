/**
 * From a conversation to a tested soft IOC: the model asks what it does not know and writes a description, epik8s-pyioc
 * checks it and generates the project, and its links are looked up. Once a person has approved it, its scenarios run
 * on the bench. Nothing here writes a PV of the beamline or a file.
 */
import { closest, describe } from '../opi/ai/catalog.js';
import { bareName } from './logic.js';

const REPAIRS = 2;
const linkOf = (pv) => { const s = pv?.source; return s && typeof s === 'object' ? bareName(s.link ?? s.target ?? '') : ''; };

/** PVs of other IOCs a description follows and writes. */
export function outsideOf(description) {
  const pvs = Array.isArray(description?.pvs) ? description.pvs : [];
  const acted = new Set((Array.isArray(description?.rules) ? description.rules : []).flatMap((r) => Object.keys(r?.actuators || {})));
  for (const p of pvs) if (p?.access === 'rw') acted.add(p.name); // a link with access: rw is written by a procedure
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
 * @param scenarios  its tests as the workshop runs them: for a procedure some come before those of the description
 * @param bench  (body, onMessage, signal) => promise; act (id, action) => promise
 * @returns {{ results: { name, state, why }[], log: string[], why: string|null }}
 */
export async function runScenarios(description, { scenarios = description.tests || [], bench, act, signal, onStep = () => {} }) {
  const stop = new AbortController();
  const abort = () => stop.abort(signal.reason);
  signal?.addEventListener('abort', abort);
  const results = scenarios.map((t) => ({ name: t.name, state: 'waiting', why: '' }));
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
    plan: made.plan || null, pvs: made.normalized?.pvs || null, scenarios: made.tests || null,
    errors: [...made.errors, ...links.errors], warnings: [...(made.warnings || []), ...links.warnings], tests: null, log: [],
  };
}

export const failuresOf = (tests) => (tests ? [...tests.results.filter((r) => r.state !== 'passed').map((r) => `Test “${r.name}” ${r.state === 'failed' ? `failed: ${r.why}` : 'did not run'}`), ...(tests.why ? [`The bench stopped: ${tests.why}`] : [])] : []);
export const problemsOf = (v) => [...v.errors, ...failuresOf(v.tests)];

/** Devices whose PVs a description already uses, so that the model still sees them when changing it. */
export const devicesIn = (description, catalog) => { const pvs = [...outsideOf(description).keys()]; return catalog.devices.filter((d) => pvs.some((pv) => pv.startsWith(`${d.id}:`))).map((d) => d.id); };

/** What an IOC does, without its tests: an approval holds for this. */
export function behaviourOf(description) {
  const { tests: _tests, simulate: _simulate, ...rest } = description || {};
  return JSON.stringify(rest);
}

/** What changed in how an IOC is tested. A test bent until it passes proves nothing, so the person must see it. */
export function testChanges(before, after) {
  if (!before || !after) return [];
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const named = (d) => new Map((d.tests || []).map((t) => [t.name, t]));
  const [old, now] = [named(before), named(after)];
  const out = [];
  for (const [name, t] of now) {
    const was = old.get(name);
    if (!was || same(was, t)) continue;
    const keys = [...new Set([...Object.keys(was.expect || {}), ...Object.keys(t.expect || {})])].filter((k) => !same(was.expect?.[k], t.expect?.[k]));
    const say = (v) => (v === undefined ? 'not checked' : String(v));
    out.push(`Test “${name}” ${keys.length ? `now expects ${keys.map((k) => `${k} ${say(t.expect?.[k])} (was ${say(was.expect?.[k])})`).join(', ')}` : 'now does something else'}`);
  }
  for (const name of old.keys()) if (!now.has(name)) out.push(`Test “${name}” was removed`);
  for (const name of now.keys()) if (!old.has(name)) out.push(`Test “${name}” is new`);
  if (!same(before.simulate, after.simulate)) out.push('The simulated machine behaves differently');
  return out;
}

/** The conversation as the model reads it: the last turns, each with who said it. */
export const historyOf = (talk) => talk.filter((t) => !t.bad && t.text).slice(-24)
  .map((t) => `${t.who === 'user' ? 'Person' : 'You'}: ${[t.text, ...(t.questions || []).map((q) => `- ${q.text}`)].join('\n')}`.slice(0, 3900));

/**
 * One turn of the conversation: the model asks, or writes a description, which is checked. Problems the checks find go
 * back to it. Nothing runs here: the tests wait until a person has approved the plan.
 * @param talk      [{ who: 'user' | 'ai', text, questions?, bad? }] before this request
 * @param problems  what to correct in `description`: errors, or tests that failed
 * @param ask       async ({ request, context, description, problems, history }) => { description, questions, reply, model }
 * @param check, lookup  as above
 * @param onStep    told what is happening: { step: 'ask' | 'repair' | 'check', problems? }
 * @returns the best version; `description` is null when the model only answered or asked
 */
export async function draftSoftIoc({ request, description = null, problems = [], talk = [], picked = [], beamline = '', others = [], catalog, lookup, ask, check, signal, onStep = () => {}, repairs = REPAIRS }) {
  // Only what the person wrote counts as a PV they named.
  const words = [request, ...talk.filter((t) => t.who === 'user').map((t) => t.text)].join('\n');
  const about = await describe(catalog, { beamline, request: words, picked, keep: devicesIn(description, catalog) });
  const context = [
    about.text.replaceAll('Devices for this display', 'Devices this request may be about').replace('No device matches the request. Say so in "reply" and ask which devices are meant.', 'No device of the configuration matches the words of the person. PVs may be written in the conversation itself.'),
    ...(others.length ? ['', 'Soft IOCs that exist already, name | PV prefix | what they do:', ...others.slice(0, 60).map((s) => `${s.name} | ${s.prefix} | ${s.description}`)] : []),
  ].join('\n');
  const history = historyOf(talk);
  let best = null;
  let current = description;
  for (let round = 0; round <= repairs; round += 1) {
    onStep({ step: problems.length ? 'repair' : 'ask', problems });
    let answer;
    try { answer = await ask({ request, context, description: current, problems: problems.slice(0, 40).map((p) => p.slice(0, 3900)), history }); } catch (e) {
      // A repair that fails must not lose the version we already have.
      if (!best || signal?.aborted) throw e;
      best.warnings.push(`The last correction failed: ${e.message}`);
      break;
    }
    const said = { reply: answer.reply || '', questions: answer.questions || [], model: answer.model || '', rounds: round + 1 };
    if (!answer.description) { best ||= { description: null, errors: [], warnings: [], tests: null, ...said }; break; }
    onStep({ step: 'check' });
    const made = { ...await assemble(answer.description, { check, known: about.known, lookup, request: words, signal }), ...said };
    if (!best || made.errors.length < best.errors.length) best = made;
    problems = made.errors;
    if (!problems.length) break;
    current = answer.description;
  }
  return best;
}
