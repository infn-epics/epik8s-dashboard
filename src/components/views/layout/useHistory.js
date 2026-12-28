import { useCallback, useEffect, useRef, useState } from 'react';

const LIMIT = 100;

/**
 * Undo / redo over a state made of immutable parts.
 *
 * `record()` marks that the current render's state is an edit; the state
 * before it becomes an undo step. `reset(state)` starts afresh after a load.
 */
export function useHistory(state, restore) {
  const [revision, setRevision] = useState(0);
  const [depth, setDepth] = useState({ undo: 0, redo: 0 });
  const past = useRef([]);
  const future = useRef([]);
  const last = useRef(state);
  const latest = useRef(state);
  latest.current = state;

  const same = (a, b) => Object.keys(a).every(k => a[k] === b[k]);
  const report = () => setDepth({ undo: past.current.length, redo: future.current.length });

  useEffect(() => {
    if (revision === 0 || same(last.current, latest.current)) return;
    past.current = [...past.current.slice(1 - LIMIT), last.current];
    future.current = [];
    last.current = latest.current;
    report();
  }, [revision]);

  const record = useCallback(() => setRevision(r => r + 1), []);
  const reset = useCallback((next) => {
    past.current = [];
    future.current = [];
    last.current = next;
    report();
  }, []);
  const step = useCallback((from, to) => {
    if (from.current.length === 0) return false;
    to.current.push(latest.current);
    last.current = from.current.pop();
    restore(last.current);
    report();
    return true;
  }, [restore]);
  const undo = useCallback(() => step(past, future), [step]);
  const redo = useCallback(() => step(future, past), [step]);

  return { record, reset, undo, redo, canUndo: depth.undo > 0, canRedo: depth.redo > 0 };
}
