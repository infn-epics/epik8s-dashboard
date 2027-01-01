import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { bareName } from '../../softioc/logic.js';
import { actOnBench, openBench } from '../../services/softiocApi.js';

/**
 * Live values of PVs. A soft IOC may be reachable over PV Access only, so each name is tried both ways.
 * @returns read(name) → { connected, value, text, severity, units, … }
 */
export function useReadings(hub, names) {
  const [, changed] = useReducer((n) => n + 1, 0);
  const key = [...new Set(names.filter(Boolean))].sort().join(' ');
  useEffect(() => {
    if (!hub || !key) return undefined;
    const offs = key.split(' ').flatMap((pv) => [`pva://${pv}`, pv].map((n) => hub.subscribe(n, changed)));
    return () => offs.forEach((off) => off());
  }, [hub, key]);
  return useCallback((name) => {
    const bare = bareName(name);
    const pva = hub?.peek(`pva://${bare}`);
    return pva?.connected ? pva : hub?.peek(bare) || { connected: false };
  }, [hub]);
}

/** Name under which a PV answers, for writing to it. */
export const addressFor = (hub, name) => (hub.peek(`pva://${name}`).connected ? `pva://${name}` : name);

const SEVERITY = ['NONE', 'MINOR', 'MAJOR', 'INVALID'];
const NOTHING = { state: 'idle', values: new Map(), log: [], tests: [], refused: null, why: null, summary: null, names: [] };

/** One soft IOC running on simulated inputs in the workshop. */
export function useBench() {
  const [bench, setBench] = useState(NOTHING);
  const run = useRef(null);

  const stop = useCallback(() => {
    const now = run.current;
    run.current = null;
    now?.stop.abort();
    setBench((b) => (b.state === 'idle' ? b : { ...b, state: 'ended', why: b.why || 'Stopped' }));
  }, []);
  useEffect(() => () => { run.current?.stop.abort(); run.current = null; }, []);
  /** Stop and forget: for another version, whose plan these values do not belong to. */
  const clear = useCallback(() => { run.current?.stop.abort(); run.current = null; setBench(NOTHING); }, []);

  const start = useCallback(async (body, scenarios = []) => {
    run.current?.stop.abort();
    const me = { stop: new AbortController(), id: null };
    run.current = me;
    let next = { ...NOTHING, state: 'starting', values: new Map(), tests: scenarios.map((t) => ({ name: t.name, state: 'waiting', why: '' })) };
    setBench(next);
    // Values come in bursts: show them together.
    let waiting = false;
    const show = (change) => {
      next = { ...next, ...change };
      if (waiting) return;
      waiting = true;
      setTimeout(() => { waiting = false; if (run.current === me) setBench(next); }, 60);
    };
    try {
      await openBench(body, (m) => {
        if (m.t === 'bench') me.id = m.id;
        else if (m.t === 'ready') show({ state: 'ready', names: m.pvs });
        else if (m.t === 'pv') show({ values: new Map(next.values).set(m.name, { connected: m.ok, value: m.v ?? undefined, text: m.text, severity: m.ok ? SEVERITY[m.sev] || 'INVALID' : 'UNDEFINED' }) });
        else if (m.t === 'log') show({ log: [...next.log, m.line].slice(-400) });
        else if (m.t === 'refused') show({ refused: { name: m.name, why: m.why } });
        else if (m.t === 'test') show({ tests: next.tests.map((t, i) => (i === m.i ? { ...t, state: m.state, why: m.why || '' } : t)) });
        else if (m.t === 'tested') show({ summary: { passed: m.passed, of: m.of, why: m.why || '' } });
        else if (m.t === 'end') show({ state: 'ended', why: m.why });
      }, me.stop.signal);
      if (next.state !== 'ended') show({ state: 'ended', why: 'The bench closed' });
    } catch (e) {
      if (run.current === me) { next = { ...next, state: 'ended', why: e.message }; setBench(next); }
    }
  }, []);

  const act = useCallback(async (action) => {
    const id = run.current?.id;
    if (!id) return;
    if (action.do === 'test') setBench((b) => ({ ...b, summary: null, tests: b.tests.map((t) => ({ ...t, state: 'waiting', why: '' })) }));
    setBench((b) => ({ ...b, refused: null }));
    try { await actOnBench(id, action); } catch (e) { setBench((b) => ({ ...b, refused: { name: action.name || '', why: e.message } })); }
  }, []);

  return useMemo(() => ({ ...bench, start, stop, clear, act }), [bench, start, stop, clear, act]);
}
