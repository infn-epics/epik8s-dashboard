/**
 * What a person is told of: kinds of events of a beamline from a severity on, and single PVs.
 * Everything is in the events' channels anyway; this decides what is also a notification.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Trash2, TriangleAlert } from 'lucide-react';
import { useApp } from '../../context/AppContext.jsx';
import { useConnect, useConnectState } from '../../context/ConnectContext.jsx';
import { searchChannels } from '../../services/channelFinderApi.js';
import { Modal } from '../ui/Dialogs.jsx';

const AGAIN = 3000;
const FROM = [['', 'all'], ['major', 'major and worse'], ['critical', 'critical only']];
// The kind, its name, and the severities one can choose to begin from.
const KINDS = [
  ['alarm', 'Alarms', [['', 'all'], ['major', 'major and invalid']]], ['cluster', 'Trouble with programs and computers', FROM],
  ['pod', 'Restarts of IOCs and services', [['', 'all'], ['minor', 'only those that crashed']]], ['git', 'Changes of the configuration in Git, and its tags'],
  ['snapshot', 'New snapshots in Save & Restore'], ['logbook', 'New logbook entries'], ['argus', 'What ARGUS finds', FROM], ['people', 'Who opens the dashboard'],
];
const WHEN = { change: 'each change', above: 'above', below: 'below', alarm: 'in alarm' };

/** "above 1e-8", in the words of the list. */
export const wish = (s) => (s.value === null || s.value === undefined ? WHEN[s.when] : `${WHEN[s.when]} ${s.value}`);
/** What a followed PV says now: { text, bad }. */
export function nowOf(s, up = true) {
  if (!up) return { text: 'not watched now', bad: true };
  if (!s.now) return { text: 'one moment…', bad: false };
  if (!s.now.connected) return { text: 'does not answer', bad: true };
  return s.now.note ? { text: s.now.note, bad: true } : { text: [s.now.value, s.now.units].filter(Boolean).join(' '), bad: false };
}
/** The beamlines one can choose from, this dashboard's first, and the facility last. */
export function placesOf(topics, here) {
  const all = [...new Set(topics.map((t) => t.scope ?? ''))];
  return all.sort((a, b) => (b === here) - (a === here) || (a === '') - (b === '') || a.localeCompare(b));
}

function Kind({ topic, label, from, mine, onChange }) {
  const [want, setWant] = useState(null); // what was just chosen, until the server has answered: { on, min }
  const on = want ? want.on : Boolean(mine);
  const min = (want ? want.min : mine?.min_severity) || '';
  const choose = async (next) => { setWant(next); await onChange(next.on, next.min || null); setWant(null); };
  return (
    <li>
      <label className="cn-check"><input type="checkbox" checked={on} disabled={Boolean(want)} onChange={(e) => choose({ on: e.target.checked, min })} /> {label}</label>
      {from && on && (
        <select aria-label={`${label}: from which severity`} value={min} disabled={Boolean(want)} onChange={(e) => choose({ on: true, min: e.target.value })}>
          {from.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      )}
      {!topic.up && <small className="cn-bad"><TriangleAlert size={13} aria-hidden="true" /> {topic.note || 'Its source does not answer'}</small>}
    </li>
  );
}

/** Names as they are typed, from ChannelFinder. Only for the beamline of this dashboard: it has one. */
function useNames(text, on) {
  const [names, setNames] = useState([]);
  useEffect(() => {
    if (!on || text.trim().length < 3) { setNames([]); return undefined; }
    let wanted = true;
    const t = setTimeout(() => searchChannels({ name: `*${text.trim()}*` }, 0, 20).then((r) => { if (wanted) setNames(r.channels.map((c) => c.name)); }).catch(() => {}), 300);
    return () => { wanted = false; clearTimeout(t); };
  }, [text, on]);
  return names;
}

function NewPv({ scope, here, start, onAdd }) {
  const [form, setForm] = useState({ pv: start, when: 'change', value: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const names = useNames(form.pv, here);
  const list = useId();
  const limit = ['above', 'below'].includes(form.when);
  const field = (k) => ({ value: form[k], onChange: (e) => { setForm({ ...form, [k]: e.target.value }); setError(''); } });
  const add = async (e) => {
    e.preventDefault();
    const value = limit ? Number(form.value.trim().replace(',', '.')) : null;
    if (limit && (!form.value.trim() || !Number.isFinite(value))) { setError(`${WHEN[form.when][0].toUpperCase()}${WHEN[form.when].slice(1)} which number? For example 1e-8`); return; }
    setBusy(true);
    try { await onAdd({ scope: scope || null, topic: 'pv', pv: form.pv.trim(), when: form.when, value }); setForm({ pv: '', when: form.when, value: '' }); } catch (x) { setError(x.message); }
    setBusy(false);
  };
  return (
    <form className="cn-follow" onSubmit={add}>
      <input className="settings-input" type="text" aria-label="Name of the PV" placeholder="Name of the PV" list={list} spellCheck={false} autoComplete="off" data-autofocus={start ? '' : undefined} {...field('pv')} />
      <datalist id={list}>{names.map((n) => <option key={n} value={n} />)}</datalist>
      <select aria-label="When to tell me" {...field('when')}>{Object.entries(WHEN).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      {limit && <input className="settings-input cn-limit" type="text" inputMode="decimal" aria-label="Value" placeholder="Value" {...field('value')} />}
      <button type="submit" className="bl-btn bl-btn--primary" disabled={busy || !form.pv.trim()}>Follow</button>
      {error && <p className="cn-error" role="alert">{error}</p>}
    </form>
  );
}

/** `pv`: a name to begin with, when it was opened from that PV. */
export default function Subscriptions({ pv = '', onClose }) {
  const { config } = useApp();
  const { client } = useConnect();
  const state = useConnectState();
  const here = (config?.beamline || '').toLowerCase();
  const [got, setGot] = useState(null);
  const [error, setError] = useState('');
  const [place, setPlace] = useState(null);
  const turn = useRef(0); // an answer that was asked for before a change does not undo it on the screen
  const load = useCallback(async () => {
    const mine = ++turn.current;
    try { const r = await client.api.subscriptions(); if (mine === turn.current) { setGot(r); setError(''); } } catch (e) { if (mine === turn.current) setError(e.message); }
  }, [client]);
  useEffect(() => { load(); const t = setInterval(load, AGAIN); return () => { clearInterval(t); turn.current = -1e9; }; }, [load]);
  const attempt = async (what) => { try { await what(); } catch (e) { setError(e.message); } await load(); };

  const places = got ? placesOf(got.topics, here) : [];
  const scope = place ?? places[0] ?? '';
  const there = (got?.topics || []).filter((t) => (t.scope ?? '') === scope);
  const mine = (got?.subscriptions || []).filter((s) => (s.scope ?? '') === scope);
  const pvs = mine.filter((s) => s.topic === 'pv');
  const source = there.find((t) => t.topic === 'pv');
  const elsewhere = (got?.subscriptions || []).length - mine.length;
  return (
    <Modal title="What I am told of" onClose={onClose} wide footer={<button type="button" className="bl-btn" onClick={onClose}>Close</button>}>
      <p className="cn-hint">All events are in the channels called “events”. What you choose here also gives you a notification. Announcements always reach you.</p>
      {error && <p className="cn-error" role="alert">{error}</p>}
      {!got && !error && <p className="cn-hint" role="status">Loading…</p>}
      {got && !places.length && <p className="cn-hint">Nothing reports events yet.</p>}
      {got && places.length > 0 && (
        <>
          <div className="cn-form">
            <label>Of
              <select value={scope} onChange={(e) => setPlace(e.target.value)}>{places.map((s) => <option key={s} value={s}>{s ? s.toUpperCase() : `${state?.meta?.facility || 'The whole facility'}, outside the beamlines`}</option>)}</select>
            </label>
          </div>
          <ul className="cn-kinds">{KINDS.map(([topic, label, from]) => {
            const t = there.find((x) => x.topic === topic);
            const s = mine.find((x) => x.topic === topic);
            return t && <Kind key={topic} topic={t} label={label} from={from} mine={s} onChange={(on, min) => attempt(() => (on ? client.api.subscribe({ scope: scope || null, topic, min_severity: min }) : client.api.unsubscribe(s.id)))} />;
          })}</ul>
          {source && (
            <>
              <h3 className="cn-section">PVs</h3>
              {!source.up && <p className="cn-bad"><TriangleAlert size={13} aria-hidden="true" /> {source.note || 'The PV server does not answer'}: nobody is told of a PV until it does.</p>}
              {pvs.length > 0 && (
                <ul className="cn-followed">{pvs.map((s) => {
                  const n = nowOf(s, source.up);
                  return (
                    <li key={s.id}>
                      <span className="cn-pv" title={s.pv}>{s.pv}</span><span>{wish(s)}</span>
                      <span className={n.bad ? 'cn-bad' : 'cn-now'}>{n.text}</span>
                      <button type="button" className="ui-icon-btn" aria-label={`Stop following ${s.pv}, ${wish(s)}`} title="Stop following" onClick={() => attempt(() => client.api.unsubscribe(s.id))}><Trash2 size={15} /></button>
                    </li>
                  );
                })}</ul>
              )}
              <NewPv key={scope} scope={scope} here={scope === here} start={pv} onAdd={async (body) => { await client.api.subscribe(body); await load(); }} />
              <p className="cn-hint">It tells what changed. Who changed it is known only when it was set from a dashboard.</p>
            </>
          )}
          {elsewhere > 0 && <p className="cn-hint">{elsewhere === 1 ? 'One more subscription is' : `${elsewhere} more subscriptions are`} under another beamline.</p>}
        </>
      )}
    </Modal>
  );
}
