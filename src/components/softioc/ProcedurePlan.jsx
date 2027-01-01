/** What a procedure does, line by line, with what it writes, asks for and gives back. The words come from epik8s-pyioc. */
import { PenLine, RotateCcw, ShieldCheck } from 'lucide-react';
import { shown } from './LogicDiagram.jsx';

/** **names** and `expressions` of a line. */
const words = (text) => text.split(/(\*\*[^*]+\*\*|`[^`]*`)/).map((s, i) => (s.startsWith('**') ? <b key={i}>{s.slice(2, -2)}</b> : s.startsWith('`') ? <code key={i}>{s.slice(1, -1)}</code> : s));

/** A PV of a procedure as the value fields of the bench know it. */
export const fieldOf = (p) => ({ name: p.name, type: p.type, labels: p.choices?.length ? p.choices : null, link: p.source.kind === 'link' ? p.source.link : null, unit: p.unit || '', description: p.description || '', writes: p.access === 'rw', soft: p.source.kind === 'soft' });
const rangeOf = (p) => (p.limits ? `${p.limits[0]} to ${p.limits[1]}${p.unit ? ` ${p.unit}` : ''}` : p.choices?.length ? p.choices.join(', ') : 'any text');

/** What a person approves about a PV: where it is, what may be written, how it starts, in which unit. */
export const termsOf = (p) => JSON.stringify([p.source.link, p.access, p.limits, p.choices, p.unit, p.access === 'rw' && p.source.kind === 'soft' ? p.default : null]);
/** Lines and PVs of the version before that are gone: nothing in the new plan would show it. */
export function goneFrom(before, plan, pvs) {
  if (!before?.plan) return [];
  const [texts, names] = [new Set(plan.map((x) => x.text)), new Set(pvs.map((p) => p.name))];
  return [...before.plan.filter((x) => !texts.has(x.text)).map((x) => x.text), ...(before.pvs || []).filter((p) => !names.has(p.name)).map((p) => `**${p.name}**${p.source.link ? ` (\`${p.source.link}\`)` : ''}`)];
}
const Changed = () => <span className="sio-tag sio-plan-new">changed</span>;

function Pvs({ title, note, list, read, range, starts, old }) {
  if (!list.length) return null;
  return (
    <section>
      <h3>{title}</h3>
      {note && <p className="sio-note">{note}</p>}
      <table className="sio-table sio-plan-pvs">
        <thead><tr><th scope="col">Name</th>{range && <th scope="col">Allowed</th>}{starts && <th scope="col">At first</th>}{read && <th scope="col">Now</th>}<th scope="col">{list.some((p) => p.source.kind === 'link') ? 'PV' : 'Meaning'}</th></tr></thead>
        <tbody>{list.map((p) => <tr key={p.name}><td>{p.name}{old && old.get(p.name) !== termsOf(p) && <Changed />}</td>{range && <td>{rangeOf(p)}</td>}{starts && <td className="sio-value">{p.default ?? '—'}</td>}{read && <td className="sio-value">{shown(fieldOf(p), read(p.name))} {read(p.name)?.connected ? p.unit : ''}</td>}<td>{p.source.kind === 'link' ? <code>{p.source.link}</code> : p.description}</td></tr>)}</tbody>
      </table>
    </section>
  );
}

/**
 * @param plan    [{ kind: guard | step | end, n, depth, id, do, text }]
 * @param pvs     its PVs, as epik8s-pyioc read them
 * @param before  the version before, { plan, pvs }: what is new, changed or gone since is marked
 * @param read    (name) => value on the bench, @param step  id of the step that runs there
 */
export default function ProcedurePlan({ plan, pvs, before = null, read = null, step = '' }) {
  const old = before?.plan && new Set(before.plan.map((x) => x.text));
  const terms = before?.pvs && new Map(before.pvs.map((p) => [p.name, termsOf(p)]));
  const gone = goneFrom(before, plan, pvs);
  const of = (kind, access) => pvs.filter((p) => p.source.kind === kind && p.access === access);
  const row = (x, i) => (
    <li key={`${x.id}${i}`} className={`sio-plan-line${step && x.id === step ? ' sio-plan-line--now' : ''}`} style={{ marginLeft: `${x.depth * 28}px` }} aria-current={step && x.id === step ? 'step' : undefined}>
      <span className="sio-plan-n">{x.n || (x.kind === 'guard' ? <ShieldCheck size={14} aria-hidden="true" /> : <RotateCcw size={14} aria-hidden="true" />)}</span>
      <span>{words(x.text)}{x.do === 'set' && <PenLine size={12} className="sio-plan-writes" aria-label="Writes to another IOC" />}{old && !old.has(x.text) && <Changed />}</span>
    </li>
  );
  const part = (kind, title) => { const l = plan.filter((x) => x.kind === kind); return l.length > 0 && <section><h3>{title}</h3><ol className="sio-plan">{l.map(row)}</ol></section>; };
  return (
    <div className="sio-pad sio-planned">
      {gone.length > 0 && <section><h3>No longer in the plan, or worded differently</h3><ul className="sio-plan-gone">{gone.map((x) => <li key={x}>{words(x)}</li>)}</ul></section>}
      {part('guard', 'Watched during the whole run')}
      {part('step', 'Steps')}
      {part('end', 'How it leaves the machine')}
      <Pvs title="Writes" note="It can write nothing else, and no number outside these limits." list={of('link', 'rw')} read={read} old={terms} range />
      <Pvs title="Reads" list={of('link', 'ro')} read={read} old={terms} />
      <Pvs title="Settings of the operator" list={of('soft', 'rw')} read={read} old={terms} range starts={!read} />
      <Pvs title="Results" list={of('soft', 'ro')} read={read} old={terms} />
    </div>
  );
}
