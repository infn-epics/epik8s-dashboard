/** The notification center, and the timeline of everything one may read, with its filters. */
import { useCallback, useEffect, useState } from 'react';
import { BellPlus, CheckCheck } from 'lucide-react';
import { useConnect, useConnectState } from '../../context/ConnectContext.jsx';
import { useDialogs } from '../ui/Dialogs.jsx';
import { card, line } from '../../services/connect/card.js';
import { when } from './parts.jsx';
import Subscriptions from './Subscriptions.jsx';

const WHY = { mention: 'named you', direct: 'wrote to you', thread: 'answered in a thread', broadcast: 'announced', message: 'wrote' };

export function Notifications() {
  const { client, show, desktop, setDesktop } = useConnect();
  const state = useConnectState();
  const dialogs = useDialogs();
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const [choosing, setChoosing] = useState(false);
  const events = state.meta?.features?.includes('events');
  const load = useCallback(() => client.api.notifications({ limit: 100 }).then((p) => { setList(p.notifications); setError(''); }).catch((e) => setError(e.message)), [client]);
  useEffect(() => { load(); }, [load, state.notified, state.synced]);
  const open = (n) => { client.api.readNotification(n.id).catch(() => {}); show(n.channel_id, { message: n.message_id }); };
  const toggle = async (on) => { if (!(await setDesktop(on))) dialogs.toast('The browser does not allow notifications for this page', 'warning'); };
  return (
    <section className="cn-news" aria-label="Notifications">
      <div className="cn-find">
        <label className="cn-check"><input type="checkbox" checked={desktop} onChange={(e) => toggle(e.target.checked)} /> Also outside the browser window</label>
        <button type="button" className="bl-btn" disabled={!state.unread} onClick={() => client.api.readNotifications().then(load).catch((e) => dialogs.toast(e.message, 'error'))}><CheckCheck size={14} aria-hidden="true" /> All read</button>
      </div>
      {events && <p className="cn-choose"><button type="button" className="bl-btn" onClick={() => setChoosing(true)}><BellPlus size={14} aria-hidden="true" /> What I am told of…</button></p>}
      {choosing && <Subscriptions onClose={() => setChoosing(false)} />}
      {error && <p className="cn-error" role="alert">{error}</p>}
      {list && !list.length && <p className="cn-hint">Nobody has named you or written to you yet.</p>}
      <ul>{(list || []).map((n) => (
        <li key={n.id}><button type="button" className={`cn-notice ${n.read_at ? '' : 'unread'}`} onClick={() => open(n)}>
          <span>{n.kind === 'event' ? <strong>{n.channel_name}</strong> : <><strong>{n.author?.name || 'Connect'}</strong> {WHY[n.kind]} in {n.channel_name}</>} <time dateTime={n.created_at}>{when(n.created_at)}</time></span>
          <span className="cn-excerpt">{n.excerpt}</span>
        </button></li>
      ))}</ul>
    </section>
  );
}

// What the timeline can be reduced to. `type` is the beginning of a message type.
const TYPES = [['', 'Everything'], ['chat', 'Conversations'], ['chat.broadcast', 'Announcements'], ['alarm', 'Alarms'], ['machine', 'Machine'], ['maintenance', 'Maintenance'], ['system', 'Systems'], ['asset', 'Equipment'], ['logbook', 'Logbook'], ['argus', 'ARGUS']];
// The same, of the events: by what they are about.
const TOPICS = [['pv', 'PVs'], ['cluster', 'Programs and computers in trouble'], ['pod', 'Restarts of IOCs and services'], ['git', 'Configuration changes in Git'], ['snapshot', 'Snapshots'], ['people', 'Who opened a dashboard']];
const DAYS = [['', 'Any time'], ['1', 'Last 24 hours'], ['7', 'Last 7 days'], ['30', 'Last 30 days']];

export function Timeline() {
  const { client, show, place } = useConnect();
  const state = useConnectState();
  const [f, setF] = useState({ q: '', type: '', severity: '', channel: place.channel || '', days: '' });
  const [got, setGot] = useState(null); // { messages, next }
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const ask = useCallback((cursor, signal) => client.api.timeline({
    q: f.q.trim(), ...(f.type.startsWith('topic:') ? { topic: f.type.slice(6) } : { type: f.type }), severity: f.severity, channel: f.channel, since: f.days ? new Date(Date.now() - Number(f.days) * 86400000).toISOString() : '', cursor, limit: 40,
  }, signal), [client, f]);
  useEffect(() => {
    const stop = new AbortController();
    const t = setTimeout(() => { setBusy(true); ask(null, stop.signal).then((r) => { setGot(r); setError(''); }).catch((e) => { if (!stop.signal.aborted) setError(e.message); }).finally(() => { if (!stop.signal.aborted) setBusy(false); }); }, 250);
    return () => { clearTimeout(t); stop.abort(); };
  }, [ask]);
  const more = async () => { setBusy(true); try { const r = await ask(got.next); setGot({ messages: [...got.messages, ...r.messages], next: r.next }); } catch (e) { setError(e.message); } setBusy(false); };
  const field = (k) => ({ value: f[k], onChange: (e) => setF({ ...f, [k]: e.target.value }) });
  const channels = Object.values(state.channels).filter((c) => c.can.read).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <section className="cn-news" aria-label="Search">
      <div className="cn-filters">
        <input className="settings-input" type="search" placeholder="Words or a PV name" aria-label="Words or a PV name" {...field('q')} autoFocus />
        <select aria-label="Kind" {...field('type')}>{TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          {state.meta?.features?.includes('events') && <optgroup label="Events">{TOPICS.map(([v, l]) => <option key={v} value={`topic:${v}`}>{l}</option>)}</optgroup>}</select>
        <select aria-label="Severity" {...field('severity')}><option value="">Any severity</option>{['critical', 'major', 'minor', 'invalid', 'info', 'ok'].map((s) => <option key={s}>{s}</option>)}</select>
        <select aria-label="Channel" {...field('channel')}><option value="">Every channel</option>{channels.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <select aria-label="Time" {...field('days')}>{DAYS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      </div>
      {error && <p className="cn-error" role="alert">{error}</p>}
      {got && !got.messages.length && <p className="cn-hint">Nothing found in the channels you can read.</p>}
      <ul aria-busy={busy}>{(got?.messages || []).map((m) => {
        const c = card(m);
        return (
          <li key={m.id}><button type="button" className={`cn-notice cn-tone--${c.tone}`} onClick={() => show(m.channel_id, { message: m.id })}>
            <span>{c.badge && <span className="cn-badge">{c.badge}</span>} <strong>{m.author.name}</strong> in {state.channels[m.channel_id]?.name || 'a channel'} <time dateTime={m.created_at}>{when(m.created_at)}</time></span>
            <span className="cn-excerpt">{line(m)}</span>
          </button></li>
        );
      })}</ul>
      {got?.next && <button type="button" className="bl-btn" disabled={busy} onClick={more}>{busy ? 'Loading…' : 'More'}</button>}
    </section>
  );
}
