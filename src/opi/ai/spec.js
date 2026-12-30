/**
 * The display description the AI writes, and the user refines: titled sections holding items.
 * It says what is on the screen, never where in pixels nor in XML; build.js turns it into a .bob.
 *
 *   { title, reply?, sections: [ { title, width?: full|half|third, columns?: 1-6, items: [ { type, … } ] } ] }
 *
 * The prompt in k8s-backend/opi-ai.js explains the same format to the model: keep the two in step
 * (tests/opiAi.test.js reads the example in the prompt with this file).
 */
const TEXT = 'text';
const PV = 'pv';
const NUMBER = 'number';

/** Fields of each item type. `!` marks the required ones. */
export const ITEMS = {
  panel: { device: `${TEXT}!` },
  value: { pv: `${PV}!`, label: TEXT, precision: NUMBER, units: 'flag' },
  light: { pv: `${PV}!`, label: TEXT, on: TEXT },
  bar: { pv: `${PV}!`, label: TEXT, min: NUMBER, max: NUMBER },
  gauge: { pv: `${PV}!`, label: TEXT, min: NUMBER, max: NUMBER },
  input: { pv: `${PV}!`, label: TEXT, readback: PV },
  buttons: { pv: `${PV}!`, label: TEXT, options: 'options!', confirm: TEXT },
  trend: { pvs: 'pvs!', label: TEXT, minutes: NUMBER },
  waveform: { pvs: 'pvs!', label: TEXT, x: PV },
  image: { pv: `${PV}!`, label: TEXT },
  open: { device: TEXT, file: TEXT, label: TEXT },
  text: { text: `${TEXT}!` },
};
/** Types that change the machine. */
export const WRITES = new Set(['input', 'buttons', 'slider', 'switch', 'choice', 'button']); // the last four: ../../dashboards/ai/spec.js
const WIDTHS = ['full', 'half', 'third'];
const LIMIT = { sections: 24, items: 200, text: 400 };

const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const line = (v) => String(v).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, LIMIT.text);
/** A plain channel name: no formula, no local PV, no macro. */
export const isPvName = (s) => typeof s === 'string' && /^((ca|pva):\/\/)?[A-Za-z0-9_:.\-[\]{}<>;+/*]{1,200}$/.test(s) && !/^(loc|sim|eq):/.test(s);
export const barePv = (s) => s.replace(/^(ca|pva):\/\//, '');

function readField(kind, value) {
  const k = kind.replace('!', '');
  if (k === TEXT) return ['string', 'number'].includes(typeof value) && line(value) ? { value: line(value) } : { wrong: 'must be a text' };
  if (k === PV) return isPvName(value) ? { value } : { wrong: 'must be the full name of one PV, without formulas or macros' };
  if (k === NUMBER) { const n = typeof value === 'string' && value.trim() ? Number(value) : value; return typeof n === 'number' && Number.isFinite(n) ? { value: n } : { wrong: 'must be a number' }; }
  if (k === 'flag') return { value: value !== false && value !== 'false' };
  if (k === 'pvs') {
    if (!Array.isArray(value) || !value.length) return { wrong: 'must be a list of { "pv", "label" }' };
    const list = value.map((v) => (typeof v === 'string' ? { pv: v } : v));
    if (!list.every((v) => isMap(v) && isPvName(v.pv))) return { wrong: 'has an entry without a full PV name' };
    return list.length > 12 ? { wrong: 'has more than 12 PVs: split it' } : { value: list.map((v) => ({ pv: v.pv, ...(v.label ? { label: line(v.label) } : {}) })) };
  }
  if (k === 'options') {
    const list = Array.isArray(value) ? value.map((v) => (isMap(v) ? v : { value: v })) : [];
    if (!list.length || !list.every((v) => ['string', 'number'].includes(typeof v.value) && line(v.value) !== '')) return { wrong: 'must be a list of { "label", "value" }' };
    return list.length > 12 ? { wrong: 'has more than 12 choices' } : { value: list.map((v) => ({ label: line(v.label || v.value), value: typeof v.value === 'number' ? v.value : line(v.value) })) };
  }
  return { wrong: 'is not understood' };
}

/**
 * Read what a model answered. `kinds` are the items it may use (ITEMS, or those of a dashboard). Unknown fields are dropped; an item that cannot be read is left out and reported.
 * @returns {{ spec: object|null, problems: string[] }}
 */
export function readSpec(raw, kinds = ITEMS) {
  const problems = [];
  if (!isMap(raw)) return { spec: null, problems: ['The answer must be one JSON object with "title" and "sections".'] };
  if (!Array.isArray(raw.sections) || !raw.sections.length) return { spec: null, problems: ['"sections" must be a list with at least one section.'] };
  if (raw.sections.length > LIMIT.sections) problems.push(`There are ${raw.sections.length} sections; keep to ${LIMIT.sections}.`);
  let count = 0;
  const sections = [];
  raw.sections.slice(0, LIMIT.sections).forEach((s, i) => {
    const where = `Section ${i + 1}${s?.title ? ` “${line(s.title)}”` : ''}`;
    if (!isMap(s) || !Array.isArray(s.items)) { problems.push(`${where}: "items" must be a list.`); return; }
    if (s.width !== undefined && !WIDTHS.includes(s.width)) problems.push(`${where}: "width" must be full, half or third.`);
    const items = [];
    s.items.forEach((it, j) => {
      const at = `${where}, item ${j + 1}`;
      const fields = isMap(it) && Object.hasOwn(kinds, it.type) ? kinds[it.type] : null;
      if (!fields) { problems.push(`${at}: "type" must be one of ${Object.keys(kinds).join(', ')}.`); return; }
      const out = { type: it.type };
      let ok = true;
      for (const [k, kind] of Object.entries(fields)) {
        if (it[k] === undefined || it[k] === null || it[k] === '') {
          if (kind.endsWith('!')) { problems.push(`${at} (${it.type}): "${k}" is missing.`); ok = false; }
          continue;
        }
        const r = readField(kind, it[k]);
        if (r.wrong) { problems.push(`${at} (${it.type}): "${k}" ${r.wrong}.`); if (kind.endsWith('!')) ok = false; } else out[k] = r.value;
      }
      if (it.type === 'open' && !out.device && !out.file) { problems.push(`${at} (open): give "device" or "file".`); ok = false; }
      if (out.min !== undefined && out.max !== undefined && out.min >= out.max) { problems.push(`${at}: "min" must be below "max".`); delete out.min; delete out.max; }
      count += 1;
      if (ok && count <= LIMIT.items) items.push(out);
    });
    const columns = Number(s.columns);
    if (items.length) sections.push({ title: line(s.title || ''), width: WIDTHS.includes(s.width) ? s.width : 'full', ...(columns >= 1 && columns <= 6 ? { columns: Math.trunc(columns) } : {}), items });
    else if (!s.items.length) problems.push(`${where} is empty.`);
  });
  if (count > LIMIT.items) problems.push(`There are ${count} items; keep to ${LIMIT.items}.`);
  if (!raw.title) problems.push('"title" is missing.');
  if (!sections.length) return { spec: null, problems: problems.length ? problems : ['No section has a usable item.'] };
  return { spec: { title: line(raw.title || 'New display'), sections }, problems };
}

/** Every PV an item uses, with whether it is written. */
export function pvsOf(item) {
  const out = [];
  if (item.pv) out.push({ pv: item.pv, write: WRITES.has(item.type) });
  if (item.readback) out.push({ pv: item.readback, write: false });
  if (item.x) out.push({ pv: item.x, write: false });
  for (const p of item.pvs || []) out.push({ pv: p.pv, write: false });
  return out;
}

/** One line per section and item, for showing what changed between two versions. */
export function outline(spec) {
  if (!spec) return [];
  const say = (it) => {
    const name = it.label ? `${it.label}: ` : '';
    if (it.type === 'panel') return `panel of ${it.device}`;
    if (it.type === 'device') return `device ${it.device}${it.view === 'detail' ? ', all details' : ''}`;
    if (it.type === 'text') return `text “${it.text}”`;
    if (it.type === 'open') return `button opening ${it.device || it.file}`;
    if (it.type === 'buttons') return `${name}buttons ${it.options.map((o) => (o.label === String(o.value) ? o.label : `${o.label} (${o.value})`)).join(' / ')} → ${it.pv}`;
    if (it.type === 'input') return `${name}input → ${it.pv}${it.readback ? `, shows ${it.readback}` : ''}`;
    const range = it.min !== undefined || it.max !== undefined ? ` (${it.min ?? '…'} to ${it.max ?? '…'})` : '';
    return `${name}${it.type} ${(it.pvs ? it.pvs.map((p) => p.pv) : [it.pv]).join(', ')}${range}${it.minutes ? `, ${it.minutes} min` : ''}`;
  };
  return [spec.title, ...spec.sections.flatMap((s) => [`${s.title || 'Section'} [${s.width}${s.columns ? `, ${s.columns} columns` : ''}]`, ...s.items.map((it) => `  ${say(it)}`)])];
}

/** Line differences: [{ sign: ' ' | '+' | '-', text }]. */
export function diffLines(a, b) {
  const L = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i -= 1) for (let j = b.length - 1; j >= 0; j -= 1) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = [];
  let i = 0; let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { out.push({ sign: ' ', text: a[i] }); i += 1; j += 1; } else if (i < a.length && (j >= b.length || L[i + 1][j] >= L[i][j + 1])) { out.push({ sign: '-', text: a[i] }); i += 1; } else { out.push({ sign: '+', text: b[j] }); j += 1; }
  }
  return out;
}
