/** Try a procedure: it runs for real, on a simulated machine, with the buttons an operator will have. */
import { useMemo } from 'react';
import { CircleStop, Pause, Play, Square } from 'lucide-react';
import { Input, Tests } from './Bench.jsx';
import ProcedurePlan, { fieldOf } from './ProcedurePlan.jsx';

const RUNNING = new Set(['RUNNING', 'WAITING', 'PAUSED', 'RESTORING']);
const number = (v) => (typeof v === 'number' ? String(Number(v.toPrecision(6))) : v === null ? '—' : String(v));

/** What the last run wrote and recorded. */
function Report({ text }) {
  const report = useMemo(() => { try { return JSON.parse(text); } catch { return null; } }, [text]);
  if (!report?.state) return null;
  const columns = Object.keys(report.table[0] || {});
  return (
    <details className="sio-log">
      <summary>{report.rehearsal ? 'Last rehearsal' : 'Last run'}: {report.state.toLowerCase()}, {report.writes.length} {report.rehearsal ? 'writes it would make' : 'writes'}, {report.table.length} rows</summary>
      {report.notes.length > 0 && <ul className="sio-problems">{report.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
      {report.writes.length > 0 && (
        <table className="sio-table">
          <caption>{report.rehearsal ? 'It would write' : 'It wrote'}</caption>
          <thead><tr><th scope="col">Step</th><th scope="col">PV</th><th scope="col">From</th><th scope="col">To</th></tr></thead>
          <tbody>{report.writes.map((w, i) => <tr key={i}><td>{w.step}</td><td><code>{w.pv}</code></td><td className="sio-value">{number(w.from)}</td><td className="sio-value">{number(w.to)}</td></tr>)}</tbody>
        </table>
      )}
      {columns.length > 0 && (
        <table className="sio-table">
          <caption>{report.rehearsal ? 'It read this without moving anything, so it is not a measurement' : 'It recorded'}</caption>
          <thead><tr>{columns.map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead>
          <tbody>{report.table.map((r, i) => <tr key={i}>{columns.map((c) => <td key={c} className="sio-value">{number(r[c])}</td>)}</tr>)}</tbody>
        </table>
      )}
    </details>
  );
}

function Switch({ name, label, bench, disabled }) {
  const on = Number(bench.values.get(name)?.value) === 1;
  return <label className="sio-switch"><input type="checkbox" checked={on} disabled={disabled} onChange={() => bench.act({ do: 'set', name, value: on ? 0 : 1 })} /> {label}</label>;
}

/**
 * @param bench      from useBench()
 * @param version    a checked version: { description, plan, pvs, scenarios }
 */
export default function ProcedureBench({ bench, version }) {
  const up = bench.state === 'starting' || bench.state === 'ready';
  const ready = bench.state === 'ready';
  const testing = bench.tests.some((t) => t.state === 'running');
  const text = (name) => bench.values.get(name)?.text ?? '';
  const state = text('STATE');
  const runs = RUNNING.has(state);
  const press = (name) => bench.act({ do: 'set', name, value: 1 });
  const paused = Number(bench.values.get('PAUSE')?.value) === 1;
  const read = (name) => bench.values.get(name);
  const fields = version.pvs.filter((p) => p.source.kind === 'link' || p.access === 'rw').map(fieldOf);
  const [machine, settings] = [fields.filter((f) => f.link), fields.filter((f) => !f.link)];
  const input = (p) => <Input key={p.name} pv={p} now={read(p.name)} disabled={!ready || testing} onSet={(value) => bench.act({ do: 'set', name: p.name, value })} />;
  return (
    <div className="sio-bench">
      <div className="sio-bench-bar">
        {up ? <button type="button" className="bl-btn" onClick={bench.stop}><Square size={14} aria-hidden="true" /> Close it</button>
          : <button type="button" className="bl-btn bl-btn--primary" onClick={() => bench.start({ description: version.description }, version.scenarios || [])}><Play size={14} aria-hidden="true" /> {bench.state === 'idle' ? 'Open it here' : 'Open it again'}</button>}
        <span role="status">
          {bench.state === 'idle' && 'Runs the real procedure on a simulated machine. It cannot reach the beamline.'}
          {bench.state === 'starting' && 'Starting…'}
          {ready && testing && 'The tests are running…'}
          {bench.state === 'ended' && bench.why}
        </span>
      </div>
      {ready && !testing && (
        <div className="sio-bench-bar sio-run">
          <button type="button" className="bl-btn bl-btn--primary" disabled={runs} onClick={() => press('START')}><Play size={14} aria-hidden="true" /> Start</button>
          <button type="button" className="bl-btn" disabled={!runs} onClick={() => press('ABORT')}><CircleStop size={14} aria-hidden="true" /> Abort</button>
          <button type="button" className="bl-btn" disabled={!runs && !paused} onClick={() => bench.act({ do: 'set', name: 'PAUSE', value: paused ? 0 : 1 })}><Pause size={14} aria-hidden="true" /> {paused ? 'Resume' : 'Pause'}</button>
          {state === 'WAITING' && <button type="button" className="bl-btn bl-btn--primary" onClick={() => press('CONTINUE')}>Continue</button>}
          <Switch name="REHEARSE" label="Rehearse: write nothing" bench={bench} disabled={runs} />
          <Switch name="STEP_BY_STEP" label="Step by step" bench={bench} />
          <span role="status"><b className={`sio-run-state sio-run-state--${state.toLowerCase()}`}>{state}</b> {text('DETAIL')}</span>
        </div>
      )}
      {bench.refused && <p className="opib-bad" role="alert">{bench.refused.name ? `${bench.refused.name}: ` : ''}{bench.refused.why}</p>}
      {bench.state !== 'idle' && (
        <div className="sio-bench-main">
          <section className="sio-inputs" aria-label="Inputs">
            {settings.length > 0 && <h3>Settings</h3>}
            {settings.map(input)}
            <h3>Simulated machine</h3>
            {machine.map(input)}
            {ready && <button type="button" className="bl-btn" disabled={testing || runs} onClick={() => bench.act({ do: 'test' })}>Run the tests</button>}
            <Tests tests={bench.tests} />
          </section>
          <div className="sio-diagram-scroll">
            <Report text={text('REPORT')} />
            <ProcedurePlan plan={version.plan} pvs={version.pvs} read={bench.values.size ? read : null} step={runs ? text('STEP') : ''} />
          </div>
        </div>
      )}
      {bench.log.length > 0 && <details className="sio-log"><summary>Messages of the procedure ({bench.log.length})</summary><pre>{bench.log.join('\n')}</pre></details>}
    </div>
  );
}
