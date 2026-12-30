/** Checks on a display description and on the .bob file built from it. Messages are written to be read by people and by the model alike. */
import { isSupported, parseDisplay } from '../display.js';
import { expand, mergeMacros, unresolved } from '../macros.js';
import { closest } from './catalog.js';
import { barePv, pvsOf } from './spec.js';

const WRITE_TYPES = new Set(['action_button', 'bool_button', 'slide_button', 'checkbox', 'choice', 'radio', 'combo']);
/** Filled in by Phoebus itself. */
const BUILT_IN = new Set(['pv_name', 'pv_value', 'actions', 'DID', 'DNAME', 'name']);

/**
 * Devices, displays and PVs of a description that do not exist.
 * @param lookup   async (pv) => true, false, or null when nobody can tell
 * @param request  what the user wrote: PVs named there are taken at their word when nobody can tell
 * @returns {{ errors: string[], warnings: string[], usable: object, missing: Set }}  `usable` is the description without what
 *          cannot be built; `missing` holds the PVs that are wrong, which stay in it
 */
export async function checkReferences(spec, { catalog, known, lookup = async () => null, request = '' }) {
  const errors = [];
  const warnings = [];
  const pvs = new Map();
  for (const s of spec.sections) for (const it of s.items) for (const p of pvsOf(it)) pvs.set(barePv(p.pv), pvs.get(barePv(p.pv)) || p.write);

  // A field such as .DRVH or .VAL belongs to a record: its record decides.
  const isKnown = (pv) => known.has(pv) || known.has(pv.replace(/\.[A-Z0-9]+$/, ''));
  const ask = [...pvs.keys()].filter((pv) => !isKnown(pv));
  const answers = new Map();
  for (let i = 0; i < Math.min(ask.length, 120); i += 8) await Promise.all(ask.slice(i, i + 8).map(async (pv) => answers.set(pv, await lookup(pv).catch(() => null))));
  const unsure = [];
  const missing = new Set();
  for (const pv of ask) {
    const answer = answers.get(pv) ?? null;
    if (answer === true) continue;
    if (answer === null && request.includes(pv)) { unsure.push(pv); continue; }
    missing.add(pv);
    const near = closest(pv, known.keys());
    errors.push(`PV ${pv} ${answer === false ? 'does not exist' : 'is not among the known PVs and does not connect'}.${near.length ? ` Closest: ${near.join(', ')}.` : ''}`);
  }
  if (unsure.length) warnings.push(`Could not confirm that ${unsure.length === 1 ? 'this PV exists' : 'these PVs exist'}: ${unsure.join(', ')}. See whether they connect in the preview.`);
  for (const [pv, write] of pvs) if (write && known.get(pv) === false) warnings.push(`${pv} is written here, but its own panels only show it.`);

  const usable = { ...spec, sections: spec.sections.map((s) => ({ ...s, items: s.items.filter((it) => {
    if (it.type === 'open' && !it.device) {
      if (catalog.bobs.includes(it.file)) return true;
      const near = closest(it.file, catalog.bobs);
      errors.push(`Display ${it.file} does not exist.${near.length ? ` Closest: ${near.join(', ')}.` : ''}`);
      return false;
    }
    if (!['panel', 'open', 'device'].includes(it.type)) return true;
    const d = catalog.find(it.device);
    if (!d) {
      const same = catalog.ambiguous(it.device);
      const near = same || closest(it.device, catalog.devices.map((x) => x.name));
      errors.push(same ? `Several devices are called ${it.device}. Use the PV prefix: ${same.slice(0, 5).join(', ')}.` : `Device ${it.device} does not exist.${near.length ? ` Closest: ${near.join(', ')}.` : ''}`);
      return false;
    }
    if (it.type === 'panel' && !d.panel) { errors.push(`${it.device} has no ready-made panel. Show its signals with value, input and buttons items.`); return false; }
    if (it.type === 'open' && !d.detail) { errors.push(`${it.device} has no detailed display to open. Remove that button.`); return false; }
    return true;
  }) })).filter((s) => s.items.length) };
  return { errors: [...new Set(errors)], warnings, usable, missing };
}

/** Problems of a display file itself: overlaps, files and macros that are missing, writes without a question. */
export async function checkDisplay(text, { path, files }) {
  const problems = [];
  let display;
  try { display = parseDisplay(text); } catch (e) { return [`The file cannot be read: ${e.message}`]; }
  const { files: tree } = await files.tree();
  const box = (w) => [w.props.x, w.props.y, w.props.x + w.props.width, w.props.y + w.props.height];
  const label = (w) => w.props.name || w.type;

  const visit = async (w, outer) => {
    const scope = mergeMacros(outer, w.macros);
    const { props: p } = w;
    if (w.type !== 'display' && !isSupported(w.type)) problems.push(`“${label(w)}”: the browser does not draw ${w.type}.`);
    const writes = WRITE_TYPES.has(w.type) && (w.type === 'action_button' ? p.actions.some((a) => a.type === 'write_pv') : Boolean(p.pv_name));
    if (writes && !p.show_confirm_dialog) problems.push(`“${label(w)}” writes without asking first.`);
    const left = unresolved(expand(p.pv_name || '', (n) => scope[n])).filter((m) => !BUILT_IN.has(m));
    if (left.length) problems.push(`“${label(w)}”: macro ${left.join(', ')} has no value.`);
    const linked = [...(w.type === 'embedded' && p.file ? [[p.file, scope]] : []), ...p.actions.filter((a) => a.type === 'open_display').map((a) => [a.file, null])];
    for (const [file, macros] of linked) {
      const full = files.resolve(expand(file, (n) => scope[n]), path);
      if (!full || !tree.includes(full)) { problems.push(`“${label(w)}”: ${file} does not exist.`); continue; }
      if (!macros) continue;
      const inside = (await files.display(full)).widget;
      const own = mergeMacros(macros, inside.macros);
      const missing = new Set();
      const look = (x, s) => { const here = mergeMacros(s, x.macros); for (const m of unresolved(expand(x.props.pv_name || '', (n) => here[n]))) if (!BUILT_IN.has(m)) missing.add(m); for (const c of x.children) look(c, here); };
      look(inside, own);
      if (missing.size) problems.push(`“${label(w)}”: ${full.split('/').pop()} needs the macro ${[...missing].join(', ')}.`);
    }
    for (let i = 0; i < w.children.length; i += 1) {
      const a = box(w.children[i]);
      if (a[0] < 0 || a[1] < 0 || a[2] > p.width + 1 || a[3] > p.height + 1) problems.push(`“${label(w.children[i])}” reaches outside “${label(w)}”.`);
      for (let j = i + 1; j < w.children.length; j += 1) {
        const b = box(w.children[j]);
        if (a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]) problems.push(`“${label(w.children[i])}” and “${label(w.children[j])}” overlap.`);
      }
      await visit(w.children[i], scope);
    }
  };
  await visit(display.widget, {});
  return [...new Set(problems)];
}
