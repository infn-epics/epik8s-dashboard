/**
 * One snapshot: its values against the machine now, restoring the ones a person ticks, and editing them.
 * Nothing is written without the window that lists every change (RestoreDialog).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArchiveRestore, NotebookPen, Pencil, RefreshCw, Sparkles, Star, TriangleAlert } from 'lucide-react';
import { Modal, useDialogs } from '../ui/Dialogs.jsx';
import { askSaveRestore, compareSnapshot, restoreSnapshot, setTag, updateSnapshot, withVTypeValue } from '../../services/saveAndRestoreApi.js';
import { canRestore, caution, change, diffTable, groupRows, showValue } from '../../services/snapshotDiff.js';
import { startEntry } from '../../services/logbookApi.js';

const STATE = { same: 'Same', differs: 'Differs', silent: 'No answer', nothing: 'Nothing stored', close: 'Close enough' };
const when = (ms) => (ms ? new Date(ms).toLocaleString() : '');
const bad = (done) => Boolean(done.unread || done.missing.length || done.failed.length);
const signed = (d) => (d === null ? '' : `${d > 0 ? '+' : ''}${Number(d.toPrecision(4))}`);
const linkTo = (node) => `${window.location.origin}/tools/saverestore?node=${node.uniqueId}`;

function RestoreDialog({ node, rows, single, busy, error, onCancel, onRestore }) {
  const [keep, setKeep] = useState(single);
  const [checked, setChecked] = useState(false);
  const careful = rows.filter(caution);
  return (
    <Modal title={`Restore ${rows.length} value${rows.length > 1 ? 's' : ''} from “${node.name}”?`} wide onClose={busy ? () => {} : onCancel}
      footer={(
        <>
          <button type="button" className="bl-btn" disabled={busy} onClick={onCancel} data-autofocus>Cancel</button>
          <button type="button" className="bl-btn ui-btn--danger" disabled={busy || (careful.length > 0 && !checked)} onClick={() => onRestore(keep)}>{busy ? 'Writing…' : `Write ${rows.length} value${rows.length > 1 ? 's' : ''} to the machine`}</button>
        </>
      )}>
      <p>These values are written to the control system at once, all together. The action is logged with your name.</p>
      <div className="snp-scroll">
        <table className="snp-table">
          <thead><tr><th>PV</th><th>Now</th><th>Will be</th><th>Check</th></tr></thead>
          <tbody>{[...rows].sort((a, b) => Boolean(caution(b)) - Boolean(caution(a))).map((r) => (
            <tr key={r.pv}><td>{r.pv}</td><td className="snp-num">{showValue(r.live)}</td><td className="snp-num"><b>{showValue(r.stored)}</b></td><td>{caution(r) && <span className="snp-careful"><TriangleAlert size={13} aria-hidden="true" /> {caution(r)}</span>}</td></tr>
          ))}</tbody>
        </table>
      </div>
      {single && <label className="snp-check"><input type="checkbox" checked={keep} disabled={busy} onChange={(e) => setKeep(e.target.checked)} /> Save the present values as a snapshot first, so that you can go back</label>}
      {careful.length > 0 && <label className="snp-check"><input type="checkbox" checked={checked} disabled={busy} onChange={(e) => setChecked(e.target.checked)} /> I checked the {careful.length} marked value{careful.length > 1 ? 's' : ''}</label>}
      {error && <p className="opib-bad" role="alert">{error}</p>}
    </Modal>
  );
}

/** The stored values, to be corrected by hand. */
function EditValues({ node, items, onDone, onCancel }) {
  const [rows, setRows] = useState(items);
  const [busy, setBusy] = useState(false);
  const dialogs = useDialogs();
  const set = (i, value) => setRows((all) => all.map((r, j) => (j === i ? { ...r, value } : r)));
  const save = async () => {
    setBusy(true);
    try { await updateSnapshot(node, rows); dialogs.toast('Snapshot saved'); onDone(); } catch (e) { dialogs.toast(`Not saved: ${e.message}`, 'error'); setBusy(false); }
  };
  return (
    <>
      <p className="snp-note">You change what is stored, not the machine.</p>
      <div className="snp-scroll">
        <table className="snp-table">
          <thead><tr><th>PV</th><th>Stored value</th></tr></thead>
          <tbody>{rows.map((r, i) => {
            const names = r.value?.enum?.labels;
            const fixed = r.value == null || Array.isArray(r.value.value);
            const label = `Stored value of ${r.configPv.pvName}`;
            return (
              <tr key={r.configPv.pvName}>
                <td>{r.configPv.pvName}</td>
                <td>{fixed ? showValue(r.value) || 'nothing stored'
                  : names ? <select className="search-input" aria-label={label} value={r.value.value} onChange={(e) => set(i, { ...r.value, value: Number(e.target.value) })}>{names.map((n, k) => <option key={n} value={k}>{n}</option>)}</select>
                    : <input className="search-input" aria-label={label} value={r.value.value} onChange={(e) => set(i, withVTypeValue(r.value, e.target.value))} />}</td>
              </tr>
            );
          })}</tbody>
        </table>
      </div>
      <div className="snp-actions">
        <button type="button" className="bl-btn bl-btn--primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save snapshot'}</button>
        <button type="button" className="bl-btn" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </>
  );
}

export default function SnapshotPanel({ node, items, connection, canEdit, mayRestore, onChanged }) {
  const dialogs = useDialogs();
  const navigate = useNavigate();
  const [found, setFound] = useState(null);     // { at, rows }
  const [state, setState] = useState('');       // '', 'comparing', 'restoring'
  const [error, setError] = useState('');
  const [show, setShow] = useState('differ');
  const [tolerance, setTolerance] = useState({ amount: 0, unit: '%' });
  const [ticked, setTicked] = useState(() => new Set());
  const [asking, setAsking] = useState(false);
  const [refusal, setRefusal] = useState('');
  const [done, setDone] = useState(null);
  const [editing, setEditing] = useState(false);
  const [talk, setTalk] = useState(null);       // { busy } | { reply, warnings } | { error }
  const stop = useRef(null);
  const single = node.nodeType === 'SNAPSHOT';
  const golden = node.tags?.some((t) => t.name === 'golden');

  const compare = useCallback(async () => {
    stop.current?.abort();
    const me = new AbortController();
    stop.current = me;
    setState('comparing'); setError(''); setTalk(null);
    try {
      const result = await compareSnapshot(node.uniqueId, me.signal);
      if (stop.current !== me) return;
      setFound(result);
      setTicked(new Set());
    } catch (e) { if (stop.current === me) setError(e.message); } finally { if (stop.current === me) setState(''); }
  }, [node.uniqueId]);
  useEffect(() => {
    if (connection?.enabled) compare();
    return () => { stop.current?.abort(); stop.current = null; };
  }, [connection?.enabled, compare]);

  const groups = useMemo(() => (found ? groupRows(found.rows, tolerance) : null), [found, tolerance]);
  const stateOf = (r) => (r.state === 'differs' && groups.close.includes(r) ? 'close' : r.state);
  const shown = !groups ? [] : show === 'differ' ? [...groups.differ, ...groups.silent] : found.rows;
  const chosen = found ? found.rows.filter((r) => ticked.has(r.pv) && canRestore(r)) : [];
  const offered = shown.filter((r) => canRestore(r) && r.state === 'differs');
  const all = offered.length > 0 && offered.every((r) => ticked.has(r.pv));
  const tick = (pv, on) => setTicked((t) => { const n = new Set(t); if (on) n.add(pv); else n.delete(pv); return n; });

  const restore = async (keep) => {
    setState('restoring'); setRefusal('');
    const wrote = chosen;
    try {
      const result = await restoreSnapshot(node.uniqueId, wrote.map((r) => r.pv), keep);
      setAsking(false);
      setDone({ ...result, rows: wrote, at: Date.now() });
      if (result.kept) onChanged?.();
      await compare();
    } catch (e) { setRefusal(e.message); setState(''); }
  };
  const explain = async () => {
    setTalk({ busy: true });
    try { setTalk(await askSaveRestore({ task: 'explain', snapshot: node.uniqueId })); } catch (e) { setTalk({ error: e.message }); }
  };
  const note = () => {
    const head = `Snapshot [${node.name}](${linkTo(node)}), taken ${when(node.created)}.`;
    if (done) {
      const ok = done.rows.filter((r) => done.written.includes(r.pv));
      const text = [`${head}\n\nRestored ${ok.length} of ${done.rows.length} values on ${when(done.at)}${ok.length ? ':' : '.'}`, ok.length ? diffTable(ok).replace('| Now | Stored |', '| Before | Restored |') : '',
        done.unread ? `The values could not be read back: ${done.unread}.` : '', done.missing.length ? `Not taken by the machine:\n${done.missing.map((m) => `- ${m.pv}: ${m.now ? `still ${showValue(m.now)}` : 'no answer'}`).join('\n')}` : '',
        done.failed.length ? `Not written:\n${done.failed.map((f) => `- ${f.pv}: ${f.why}`).join('\n')}` : '', done.kept ? `The values before are in the snapshot "${done.kept.name}".` : ''].filter(Boolean).join('\n\n');
      navigate(startEntry({ title: `Restored ${node.name}`, text, facts: text }));
      return;
    }
    const text = groups ? `${head}\n\nCompared with the machine on ${when(found.at)}: ${groups.differ.length} of ${found.rows.length} PVs differ, ${groups.silent.length} do not answer.${groups.differ.length ? `\n\n${diffTable(groups.differ)}` : ''}` : head;
    navigate(startEntry({ title: node.name, text, facts: text }));
  };
  const star = async () => {
    try { await setTag([node.uniqueId], 'golden', !golden); onChanged?.(); } catch (e) { dialogs.toast(e.message, 'error'); }
  };

  return (
    <article className="snp">
      <header className="snp-head">
        <h2>{node.name}{golden && <span className="sio-tag"><Star size={11} aria-hidden="true" /> Golden</span>}</h2>
        <p className="snp-note">{single ? 'Snapshot' : 'Combined snapshot'} of {items.length} PVs, {when(node.created)}</p>
        {node.description && <p className="snp-about">{node.description}</p>}
        <div className="snp-actions">
          <button type="button" className="bl-btn bl-btn--primary" disabled={!connection?.enabled || Boolean(state)} title={connection?.enabled ? undefined : connection?.reason} onClick={compare}><RefreshCw size={14} aria-hidden="true" className={state === 'comparing' ? 'ui-spin' : ''} /> {state === 'comparing' ? 'Reading the machine…' : 'Compare again'}</button>
          {connection?.ai?.enabled && <button type="button" className="bl-btn" disabled={!found || Boolean(state) || talk?.busy} onClick={explain}><Sparkles size={14} aria-hidden="true" /> {talk?.busy ? 'Reading the differences…' : 'Explain the differences'}</button>}
          <button type="button" className="bl-btn" onClick={note}><NotebookPen size={14} aria-hidden="true" /> Write to the logbook</button>
          {single && canEdit && <button type="button" className="bl-btn" onClick={() => setEditing(!editing)} aria-pressed={editing}><Pencil size={14} aria-hidden="true" /> Edit stored values</button>}
          {single && canEdit && <button type="button" className="bl-btn" onClick={star} title="Golden marks the snapshot to go back to"><Star size={14} aria-hidden="true" /> {golden ? 'Not golden any more' : 'Mark as golden'}</button>}
        </div>
      </header>

      {!connection?.enabled && <p className="snp-remark">{connection ? `Comparing and restoring are not available here: ${connection.reason}.` : 'Asking the backend…'}</p>}
      {error && <p className="snp-remark snp-remark--bad" role="alert">{error}</p>}
      {done && (
        <div className={`snp-remark${bad(done) ? ' snp-remark--bad' : ' snp-remark--ok'}`} role={bad(done) ? 'alert' : 'status'}>
          <p>{done.unread ? `${done.sent.length} values were sent, but they could not be read back: ${done.unread}. Compare again.` : `${done.written.length} of ${done.rows.length} value${done.rows.length === 1 ? '' : 's'} written and read back at ${new Date(done.at).toLocaleTimeString()}.`}</p>
          {done.missing.length > 0 && <p>The machine did not take: {done.missing.map((m) => `${m.pv} (${m.now ? `still ${showValue(m.now)}` : 'no answer'})`).join(', ')}. Look at them before you try again.</p>}
          {done.failed.length > 0 && <p>Not written: {done.failed.map((f) => `${f.pv} (${f.why})`).join(', ')}.</p>}
          {done.kept && <p>The values before are in “{done.kept.name}”.</p>}
        </div>
      )}
      {talk && !talk.busy && (
        <section className="snp-talk" aria-label="Assistant" aria-live="polite">
          {talk.error ? <p className="opib-bad">{talk.error}</p> : (
            <>
              <p>{talk.reply}</p>
              {talk.warnings?.length > 0 && <ul>{talk.warnings.map((w) => <li key={w.pv}><b>{w.pv}</b>: {w.why}</li>)}</ul>}
              <small>Written by the assistant from the values below. Check them yourself before restoring.</small>
            </>
          )}
        </section>
      )}

      {editing ? <EditValues node={node} items={items} onCancel={() => setEditing(false)} onDone={() => { setEditing(false); onChanged?.(); if (connection?.enabled) compare(); }} />
        : groups ? (
          <>
            <div className="snp-bar">
              <div className="snp-switch" role="group" aria-label="Which PVs">
                <button type="button" aria-pressed={show === 'differ'} onClick={() => setShow('differ')}>To look at ({groups.differ.length + groups.silent.length})</button>
                <button type="button" aria-pressed={show === 'all'} onClick={() => setShow('all')}>All ({found.rows.length})</button>
              </div>
              <label>Ignore differences up to <input type="number" min="0" step="any" className="search-input snp-small" value={tolerance.amount} onChange={(e) => setTolerance({ ...tolerance, amount: Math.max(0, Number(e.target.value)) })} /></label>
              <select className="search-input snp-small" aria-label="Unit of the difference" value={tolerance.unit} onChange={(e) => setTolerance({ ...tolerance, unit: e.target.value })}><option value="%">%</option><option value="abs">PV units</option></select>
              <span className="snp-note">Machine read at {new Date(found.at).toLocaleTimeString()}</span>
            </div>
            {shown.length === 0 ? <p className="snp-remark snp-remark--ok">The machine has the stored values{groups.nothing.length ? `, apart from ${groups.nothing.length} PV${groups.nothing.length > 1 ? 's' : ''} with nothing stored` : ''}.</p> : (
              <div className="snp-scroll">
                <table className="snp-table">
                  <thead><tr>
                    <th className="snp-tick"><input type="checkbox" aria-label="Choose all that differ" checked={all} disabled={!offered.length || !mayRestore} onChange={(e) => setTicked(e.target.checked ? new Set(offered.map((r) => r.pv)) : new Set())} /></th>
                    <th>PV</th><th>Now</th><th>Stored</th><th>Difference</th><th>State</th>
                  </tr></thead>
                  <tbody>{shown.map((r) => {
                    const s = stateOf(r);
                    const why = caution(r);
                    return (
                      <tr key={r.pv} className={`snp-row--${s}`}>
                        <td><input type="checkbox" aria-label={`Restore ${r.pv}`} checked={ticked.has(r.pv)} disabled={!canRestore(r) || r.state === 'same' || !mayRestore} onChange={(e) => tick(r.pv, e.target.checked)} /></td>
                        <td>{r.pv}</td><td className="snp-num">{showValue(r.live)}</td><td className="snp-num">{showValue(r.stored)}</td>
                        <td className="snp-num">{r.state === 'differs' ? signed(change(r)) : ''}</td>
                        <td>{STATE[s]}{r.readOnly ? ', read-only' : ''}{why && s === 'differs' && <span className="snp-careful"><TriangleAlert size={13} aria-hidden="true" /> {why}</span>}</td>
                      </tr>
                    );
                  })}</tbody>
                </table>
              </div>
            )}
            <div className="snp-actions snp-foot">
              <button type="button" className="bl-btn ui-btn--danger" disabled={!chosen.length || !mayRestore || Boolean(state)} title={mayRestore ? undefined : 'Needs the role pv.write'} onClick={() => { setRefusal(''); setAsking(true); }}><ArchiveRestore size={14} aria-hidden="true" /> Restore {chosen.length || ''} chosen…</button>
              {!mayRestore && <span className="snp-note">Your account may compare but not restore.</span>}
            </div>
          </>
        ) : !state && (
          <div className="snp-scroll"><table className="snp-table"><thead><tr><th>PV</th><th>Stored</th></tr></thead><tbody>{items.map((r) => <tr key={r.configPv.pvName}><td>{r.configPv.pvName}</td><td className="snp-num">{showValue(r.value) || 'nothing stored'}</td></tr>)}</tbody></table></div>
        )}
      {asking && <RestoreDialog node={node} rows={chosen} single={single} busy={state === 'restoring'} error={refusal} onCancel={() => setAsking(false)} onRestore={restore} />}
    </article>
  );
}
