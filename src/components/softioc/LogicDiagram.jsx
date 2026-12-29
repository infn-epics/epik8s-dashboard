/**
 * The logic of a soft IOC as three columns: what it reads, what it works out, what it sets and writes.
 * With live values every condition shows which of its parts hold.
 */
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Clock, Lock, PenLine } from 'lucide-react';
import AlarmMark from '../common/AlarmMark.jsx';
import { edgesOf, follow } from '../../softioc/logic.js';

const NO_VALUE = { connected: false };

/** Text of a value: the state name for a switch, the number as short as it can be otherwise. */
export function shown(pv, now) {
  if (!now?.connected) return '—';
  const { value, text } = now;
  if (pv.labels && typeof value === 'number' && pv.labels[value] !== undefined) return pv.labels[value];
  if (pv.type === 'string') return text ?? String(value ?? '');
  if (typeof value === 'number') { const a = Math.abs(value); return a !== 0 && (a < 1e-3 || a >= 1e6) ? value.toExponential(2) : String(Number(value.toPrecision(6))); }
  return text ?? String(value ?? '');
}
const setting = (pv, value) => (pv?.labels && Number.isInteger(Number(value)) ? pv.labels[Number(value)] ?? value : String(value));

function PvCard({ id, pv, now, link, live, writes = null, children = null }) {
  return (
    <li className={`sio-card${live && (!now.connected || now.held) ? ' sio-card--off' : ''}`} data-node={id}>
      <div className="sio-card-top">
        <b title={pv.description || undefined}>{pv.name}</b>
        {pv.latch && <Lock size={12} aria-label="Stays set until cleared" />}
        {live && <span className="sio-value"><AlarmMark severity={now.connected ? now.severity : 'UNDEFINED'} />{shown(pv, now)}{now.connected && pv.unit ? <small> {pv.unit}</small> : null}</span>}
      </div>
      {link && <div className="sio-link" title={link}>{writes && <PenLine size={11} aria-hidden="true" />}{writes ? <span>writes {writes}</span> : null}<code>{link}</code></div>}
      {live && now.held && <div className="sio-link">does not answer: value held by the soft IOC</div>}
      {!link && pv.device && <div className="sio-link">from the device</div>}
      {children}
    </li>
  );
}

const HOLDS = { true: ['sio-holds', 'True now'], false: ['sio-fails', 'Not true'], null: ['sio-unknown', 'Unknown'] };

function Step({ step, id, result, live, pvs }) {
  if (step.kind === 'expr') {
    const pv = pvs.get(step.output) || { name: step.output };
    return (
      <li className="sio-step" data-node={id}>
        <div className="sio-card-top"><b>{step.output}</b><span className="sio-tag">Computed</span>{live && <span className="sio-value">{result.value === undefined ? '—' : shown({ ...pv, type: 'float' }, { connected: true, value: Number(result.value) })} <small>{pv.unit}</small></span>}</div>
        <code className="sio-code">{step.code.text}</code>
      </li>
    );
  }
  const [cls, word] = HOLDS[String(live ? result.holds : null)];
  const sets = Object.entries(step.outputs);
  const acts = Object.entries(step.actuators || {});
  return (
    <li className={`sio-step${live && result.holds ? ' sio-step--on' : ''}`} data-node={id}>
      <div className="sio-card-top"><b>{step.id}</b>{live && <span className={`sio-tag ${cls}`}>{word}</span>}</div>
      <code className="sio-code">{result.pieces.map((p, i) => (p.holds === undefined || !live ? p.text : <span key={i} className={HOLDS[String(p.holds)][0]} title={HOLDS[String(p.holds)][1]}>{p.text}</span>))}</code>
      {step.tolerance > 0 && <p className="sio-note"><Clock size={12} aria-hidden="true" /> acts when it has held for {step.tolerance} s</p>}
      {sets.length > 0 && <p className="sio-note"><ArrowRight size={12} aria-hidden="true" /> sets {sets.map(([n, v]) => `${n} to ${setting(pvs.get(n), v)}`).join(', ')}</p>}
      {acts.length > 0 && <p className="sio-note"><PenLine size={12} aria-hidden="true" /> writes {acts.map(([n, v]) => `${setting(pvs.get(n), v)} to ${n}`).join(', ')}</p>}
      {step.message && <p className="sio-note">“{step.message}”</p>}
    </li>
  );
}

/** Lines between the cards, measured after layout, so that cards may take the height their text needs. */
function useLines(box, edges, key) {
  const [lines, setLines] = useState({ w: 0, h: 0, paths: [] });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const measure = () => {
      const at = el.getBoundingClientRect();
      const nodes = new Map([...el.querySelectorAll('[data-node]')].map((n) => [n.dataset.node, n.getBoundingClientRect()]));
      const paths = edges.map((e) => {
        const [a, b] = [nodes.get(e.a), nodes.get(e.b)];
        if (!a || !b) return null;
        const [x1, y1, x2, y2] = [a.right - at.left, a.top + a.height / 2 - at.top, b.left - at.left, b.top + b.height / 2 - at.top];
        const bend = Math.max(16, (x2 - x1) / 2);
        return `M${x1},${y1}C${x1 + bend},${y1} ${x2 - bend},${y2} ${x2},${y2}`;
      });
      setLines({ w: at.width, h: at.height, paths });
    };
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    for (const n of el.querySelectorAll('[data-node]')) watch.observe(n);
    measure();
    return () => watch.disconnect();
    // The cards change with the logic only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return lines;
}

/**
 * @param logic  from readLogic()
 * @param read   (name) => value of a PV of the soft IOC; without it the diagram is not live
 */
export default function LogicDiagram({ logic, read = null }) {
  const box = useRef(null);
  const live = Boolean(read);
  const now = (name) => (read ? read(name) || NO_VALUE : NO_VALUE);
  const pvs = useMemo(() => new Map(logic.pvs.map((p) => [p.name, p])), [logic]);
  const plan = useMemo(() => {
    const edges = edgesOf(logic);
    const mean = (name, end) => { const l = edges.filter((e) => e[end] === name).map((e) => e.step); return l.reduce((s, x) => s + x, 0) / l.length; };
    const names = (end, kinds) => [...new Set(edges.filter((e) => e[end] && kinds.includes(e.kind)).map((e) => e[end]))].sort((a, b) => mean(a, end) - mean(b, end));
    const computed = new Set(logic.steps.filter((s) => s.kind === 'expr').map((s) => s.output));
    const inputs = names('from', ['in']).filter((n) => !computed.has(n));
    const sets = names('to', ['out']).filter((n) => !computed.has(n));
    const acts = names('to', ['act']);
    const used = new Set([...inputs, ...sets, ...acts, ...computed]);
    return {
      inputs, sets, acts, rest: logic.pvs.filter((p) => !used.has(p.name)),
      lines: edges.map((e) => ({ step: e.step, kind: e.kind, a: e.kind === 'in' ? `in:${e.from}` : `step:${e.step}`, b: e.kind === 'in' ? `step:${e.step}` : `${e.kind}:${e.to}` })),
    };
  }, [logic]);
  const results = follow(logic, now);
  const { w, h, paths } = useLines(box, plan.lines, logic);
  if (!logic.steps.length) return <p className="opi-empty">Its config.yaml has no rules and no expressions: what it does is in its program.</p>;

  return (
    <div className="sio-diagram-scroll">
      <div className="sio-diagram" ref={box}>
        <svg className="sio-lines" width={w} height={h} aria-hidden="true">
          {paths.map((d, i) => d && <path key={i} d={d} className={`sio-line--${plan.lines[i].kind}${live && plan.lines[i].kind !== 'in' && results.get(logic.steps[plan.lines[i].step])?.holds ? ' sio-line--on' : ''}`} />)}
        </svg>
        <section aria-label="Reads"><h3>Reads</h3><ul>{plan.inputs.map((n) => <PvCard key={n} id={`in:${n}`} pv={pvs.get(n)} now={now(n)} link={pvs.get(n).link} live={live} />)}</ul></section>
        <section aria-label="Works out"><h3>Works out{logic.mode === 'reactive' ? ' when a reading changes' : ` every ${logic.interval} s`}</h3><ol>{logic.steps.map((s, i) => <Step key={`${s.kind}${i}`} id={`step:${i}`} step={s} result={results.get(s)} live={live} pvs={pvs} />)}</ol></section>
        <section aria-label="Sets and writes">
          <h3>Sets and writes</h3>
          <ul>
            {plan.acts.map((n) => <PvCard key={`act${n}`} id={`act:${n}`} pv={pvs.get(n)} now={now(n)} link={pvs.get(n).link} live={live && (pvs.get(n).follows || now(n).connected)} writes={[...new Set(logic.steps.filter((s) => s.actuators && Object.hasOwn(s.actuators, n)).map((s) => setting(pvs.get(n), s.actuators[n])))].join(' or ')} />)}
            {plan.sets.map((n) => <PvCard key={`out${n}`} id={`out:${n}`} pv={pvs.get(n)} now={now(n)} live={live} />)}
          </ul>
        </section>
      </div>
      {Object.keys(logic.used).length > 0 && <p className="sio-note sio-used">Parameters: {Object.entries(logic.used).map(([n, v]) => `${n} = ${v}`).join(', ')}.</p>}
      {plan.rest.length > 0 && <p className="sio-note">Not used by any rule: {plan.rest.map((p) => p.name).join(', ')}.</p>}
      {logic.problems.length > 0 && <ul className="opib-bad sio-problems">{logic.problems.map((p) => <li key={p}>{p}</li>)}</ul>}
    </div>
  );
}
