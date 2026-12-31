/** Try a soft IOC: it runs for real, on inputs set by hand, cut off from the beamline. */
import { useMemo, useState } from 'react';
import { CircleAlert, CircleCheck, CircleDashed, FlaskConical, Loader, Play, RotateCcw, Square } from 'lucide-react';
import LogicDiagram, { shown } from './LogicDiagram.jsx';

export function Tests({ tests, title = 'Tests' }) {
  if (!tests?.length) return null;
  return (
    <div className="sio-tests">
      <h3>{title}</h3>
      <ul>
        {tests.map((t, i) => (
          <li key={`${t.name}${i}`} className={`sio-test sio-test--${t.state}`}>
            {t.state === 'passed' ? <CircleCheck size={14} aria-hidden="true" /> : t.state === 'failed' ? <CircleAlert size={14} aria-hidden="true" /> : t.state === 'running' ? <Loader size={14} aria-hidden="true" /> : <CircleDashed size={14} aria-hidden="true" />}
            <span>{t.name}<small>{t.state === 'waiting' ? ' not run' : ` ${t.state}`}{t.why ? `: ${t.why}` : ''}</small></span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Input({ pv, now, onSet, disabled }) {
  const [text, setText] = useState('');
  // Not a number field: browsers report nothing for "5e" on the way to "5e-7", and the typing is lost.
  const bad = pv.type !== 'string' && !Number.isFinite(Number(text));
  const send = (e) => { e.preventDefault(); if (text.trim() === '' || bad) return; onSet(pv.type === 'string' ? text : Number(text)); setText(''); };
  return (
    <form className="sio-input" onSubmit={send}>
      <label htmlFor={`bench-${pv.name}`}><b>{pv.name}</b><small>{pv.link ? `${pv.link}${pv.writes ? ' (written)' : ''}` : pv.description || (pv.device ? 'reading of the device' : 'setting')}</small></label>
      {pv.labels || pv.type === 'bool' ? (
        <select id={`bench-${pv.name}`} className="search-input" disabled={disabled || !now?.connected} value={now?.connected ? String(now.value) : ''} onChange={(e) => onSet(Number(e.target.value))}>
          {!now?.connected && <option value="">—</option>}
          {(pv.labels || ['0', '1']).map((l, i) => <option key={l} value={i}>{l}</option>)}
        </select>
      ) : (
        <span className="sio-input-field">
          <input id={`bench-${pv.name}`} className="search-input" type="text" inputMode={pv.type === 'string' ? undefined : 'decimal'} autoComplete="off" aria-invalid={bad} disabled={disabled} placeholder={shown(pv, now)} value={text} onChange={(e) => setText(e.target.value)} />
          <button type="submit" className="bl-btn" disabled={disabled || bad || text.trim() === ''}>Set</button>
        </span>
      )}
    </form>
  );
}

/**
 * @param bench  from useBench()
 * @param body   what the workshop runs: { description } or { config, name }
 * @param logic  its logic, from readLogic()
 * @param tests  its scenarios
 */
export default function Bench({ bench, body, logic, tests = [], off = null }) {
  const [log, setLog] = useState(false);
  const running = bench.state === 'starting' || bench.state === 'ready';
  const ready = bench.state === 'ready';
  const read = useMemo(() => (bench.values.size ? (name) => bench.values.get(name) : null), [bench.values]);
  const inputs = logic.pvs.filter((p) => p.follows || (p.device && p.type !== 'waveform') || (!p.link && p.settable));
  const testing = bench.tests.some((t) => t.state === 'running');
  const task = (name) => bench.values.get(name)?.text || '—';
  if (off) return <div className="opi-blank"><FlaskConical size={28} aria-hidden="true" /><h2>Trying it out is not available</h2><p>{off}</p></div>;
  return (
    <div className="sio-bench">
      <div className="sio-bench-bar">
        {running ? <button type="button" className="bl-btn" onClick={bench.stop}><Square size={14} aria-hidden="true" /> Stop</button>
          : <button type="button" className="bl-btn bl-btn--primary" onClick={() => bench.start(body, tests)}><Play size={14} aria-hidden="true" /> {bench.state === 'idle' ? 'Start it here' : 'Start again'}</button>}
        {ready && tests.length > 0 && <button type="button" className="bl-btn" disabled={testing} onClick={() => bench.act({ do: 'test' })}>Run the tests</button>}
        {ready && <button type="button" className="bl-btn" disabled={testing} onClick={() => bench.act({ do: 'set', name: 'RESET', value: 1 })}><RotateCcw size={14} aria-hidden="true" /> Reset</button>}
        <span role="status">
          {bench.state === 'idle' && 'Runs the real soft IOC on inputs you set. It cannot reach the beamline.'}
          {bench.state === 'starting' && 'Starting…'}
          {ready && `${task('STATUS')}. ${task('MESSAGE')}`}
          {bench.state === 'ended' && bench.why}
        </span>
      </div>
      {bench.refused && <p className="opib-bad" role="alert">{bench.refused.name ? `${bench.refused.name}: ` : ''}{bench.refused.why}</p>}
      {bench.state !== 'idle' && (
        <div className="sio-bench-main">
          <section className="sio-inputs" aria-label="Inputs">
            <h3>Inputs</h3>
            {inputs.map((p) => <Input key={p.name} pv={p} now={bench.values.get(p.name)} disabled={!ready || testing} onSet={(value) => bench.act({ do: 'set', name: p.name, value })} />)}
            <Tests tests={bench.tests} />
          </section>
          <LogicDiagram logic={logic} read={read} />
        </div>
      )}
      {bench.log.length > 0 && <details className="sio-log" open={log} onToggle={(e) => setLog(e.currentTarget.open)}><summary>Messages of the soft IOC ({bench.log.length})</summary><pre>{bench.log.join('\n')}</pre></details>}
    </div>
  );
}
