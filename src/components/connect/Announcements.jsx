/** Announcements: the banners over the page, writing one, and who has confirmed it. */
import { useEffect, useRef, useState } from 'react';
import { CircleAlert, Info, Siren, TriangleAlert, X } from 'lucide-react';
import { useConnect, useConnectState } from '../../context/ConnectContext.jsx';
import { Modal, useDialogs } from '../ui/Dialogs.jsx';
import Markdown from '../common/Markdown.jsx';
import { unmarked } from '../../services/connect/card.js';
import { Plain, when } from './parts.jsx';

const LEVEL = { info: [Info, 'Announcement', 'info'], warning: [TriangleAlert, 'Warning', 'warning'], critical: [CircleAlert, 'Critical', 'critical'], emergency: [Siren, 'Emergency', 'critical'] };
const ORDER = ['emergency', 'critical', 'warning', 'info'];
const HIDDEN = 'epik8s-connect-hidden-banners';
const hiddenNow = () => { try { return JSON.parse(sessionStorage.getItem(HIDDEN)) || []; } catch { return []; } };

/** Those to show now. One that asks for confirmation stays until it is confirmed; its author knows of it already. */
export function toShow(broadcasts, me, hidden, at = Date.now()) {
  return broadcasts.filter((b) => !b.cancelled_at && !(b.expires_at && Date.parse(b.expires_at) <= at) && !b.acknowledged_at
    && !((!b.ack_required || b.author.id === me) && hidden.includes(b.id)))
    .sort((a, b) => ORDER.indexOf(a.priority) - ORDER.indexOf(b.priority) || b.created_at.localeCompare(a.created_at));
}

export function Banners() {
  const { client } = useConnect();
  const state = useConnectState();
  const dialogs = useDialogs();
  const [hidden, setHidden] = useState(hiddenNow);
  const [all, setAll] = useState(false);
  const [, tick] = useState(0);
  const said = useRef(new Set());
  const list = state ? toShow(state.broadcasts, state.person, hidden) : [];
  const ids = list.map((b) => b.id).join();
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 30000); return () => clearInterval(t); }, []);
  useEffect(() => {
    if (!document.hasFocus()) return;
    for (const b of list) if (!b.seen_at && !said.current.has(b.id)) { said.current.add(b.id); client.seen(b.id).catch(() => said.current.delete(b.id)); }
  }, [ids]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!list.length) return null;
  const hide = (b) => { const next = [...hidden, b.id].slice(-200); setHidden(next); sessionStorage.setItem(HIDDEN, JSON.stringify(next)); };
  const shown = all ? list : list.slice(0, 2);
  return (
    <section className="cn-banners" aria-label="Announcements">
      {shown.map((b) => {
        const [Shape, word, tone] = LEVEL[b.priority];
        return (
          <div key={b.id} className={`cn-banner cn-tone--${tone} ${b.priority === 'emergency' ? 'cn-banner--emergency' : ''}`} role={tone === 'critical' ? 'alert' : 'status'}>
            <Shape size={18} aria-hidden="true" />
            <div><strong>{word}: {b.title}</strong> {b.text && <span className="cn-body"><Plain text={unmarked(b.text)} /></span>} <small>{b.author.name}, {when(b.created_at)}{b.expires_at ? `, until ${when(b.expires_at)}` : ''}</small></div>
            {b.ack_required && b.author.id !== state.person
              ? <button type="button" className="bl-btn bl-btn--primary" onClick={() => client.acknowledge(b.id).catch((e) => dialogs.toast(e.message, 'error'))}>I have read it</button>
              : <button type="button" className="ui-icon-btn" aria-label={`Hide: ${b.title}`} title="Hide" onClick={() => hide(b)}><X size={16} /></button>}
          </div>
        );
      })}
      {list.length > 2 && <button type="button" className="cn-more" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `${list.length - 2} more`}</button>}
    </section>
  );
}

/** Where this person may announce to. The server decides again. */
export function announceable(state) {
  const { me } = state;
  if (!me) return [];
  const may = (c) => me.is_admin || (c.scope && (me.capabilities[c.scope] || []).includes('broadcast')) || (c.kind === 'announcement' && c.can.post);
  return Object.values(state.channels).filter((c) => ['announcement', 'public'].includes(c.kind) && !c.archived_at && c.can.post && may(c))
    .sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'announcement' ? -1 : 1));
}

const HOURS = [['', 'Until I withdraw it'], ['1', 'One hour'], ['4', 'Four hours'], ['8', 'Eight hours'], ['24', 'One day'], ['168', 'One week']];

export function Announce({ onClose }) {
  const { client } = useConnect();
  const state = useConnectState();
  const dialogs = useDialogs();
  const places = announceable(state);
  const key = useRef(crypto.randomUUID?.());
  const [form, setForm] = useState({ title: '', text: '', priority: 'info', hours: '8', ack: false, channels: places.filter((c) => c.kind === 'announcement').slice(0, 1).map((c) => c.id) });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const change = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const publish = async (e) => {
    e.preventDefault();
    if (form.priority === 'emergency' && !(await dialogs.confirm({
      title: 'Announce an emergency?', message: 'It covers the top of every dashboard of these beamlines. It is a message to people: it stops no machine and calls nobody.', action: 'Announce', danger: true }))) return;
    setBusy(true); setError('');
    try {
      await client.api.announce({
        client_id: key.current, title: form.title, text: form.text, priority: form.priority, ack_required: form.ack, targets: { channels: form.channels },
        expires_at: form.hours ? new Date(Date.now() + Number(form.hours) * 3600000).toISOString() : null,
      });
      dialogs.toast('Announced'); onClose();
    } catch (x) { setError(x.message); setBusy(false); }
  };
  return (
    <Modal title="New announcement" onClose={onClose}>
      <form className="cn-form" onSubmit={publish}>
        <label>Title <input className="settings-input ui-input" data-autofocus required maxLength={200} value={form.title} onChange={(e) => change('title', e.target.value)} /></label>
        <label>Text <textarea className="settings-input ui-input" rows={3} maxLength={4000} value={form.text} onChange={(e) => change('text', e.target.value)} /></label>
        <label>Priority <select value={form.priority} onChange={(e) => change('priority', e.target.value)}><option value="info">Information</option><option value="warning">Warning</option><option value="critical">Critical</option><option value="emergency">Emergency</option></select></label>
        <label>Shown for <select value={form.hours} onChange={(e) => change('hours', e.target.value)}>{HOURS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <fieldset><legend className="ui-label">To</legend>
          {places.map((c) => (
            <label key={c.id} className="cn-check"><input type="checkbox" checked={form.channels.includes(c.id)} onChange={(e) => change('channels', e.target.checked ? [...form.channels, c.id] : form.channels.filter((x) => x !== c.id))} /> {c.name}</label>
          ))}
        </fieldset>
        <label className="cn-check"><input type="checkbox" checked={form.ack} onChange={(e) => change('ack', e.target.checked)} /> Everybody has to confirm that they read it</label>
        <p className="cn-hint">A confirmation says that somebody read this text. It acknowledges no machine alarm.</p>
        {error && <p className="cn-error" role="alert">{error}</p>}
        <footer className="ui-dialog-footer"><button type="button" className="bl-btn" onClick={onClose}>Cancel</button><button type="submit" className="bl-btn bl-btn--primary" disabled={busy || !form.title.trim() || !form.channels.length}>Announce</button></footer>
      </form>
    </Modal>
  );
}

/** Announcements in force, with who has confirmed them, for their author and administrators; and the way to a new one. */
export function Tracking({ onClose }) {
  const [writing, setWriting] = useState(false);
  const { client } = useConnect();
  const state = useConnectState();
  const dialogs = useDialogs();
  const [open, setOpen] = useState(null); // { id, receipts }
  const mine = (b) => b.author.id === state.person || state.me?.is_admin;
  const look = async (b) => { try { setOpen({ id: b.id, receipts: await client.api.tracking(b.id) }); } catch (e) { dialogs.toast(e.message, 'error'); } };
  const withdraw = async (b) => {
    if (await dialogs.confirm({ title: `Withdraw “${b.title}”?`, message: 'The banner goes away for everybody. The message stays in the channel, marked as withdrawn.', action: 'Withdraw' })) client.withdraw(b.id).catch((e) => dialogs.toast(e.message, 'error'));
  };
  if (writing) return <Announce onClose={() => setWriting(false)} />;
  return (
    <Modal title="Announcements in force" onClose={onClose} wide footer={(
      <>
        {announceable(state).length > 0 && <button type="button" className="bl-btn bl-btn--primary" onClick={() => setWriting(true)}>New announcement</button>}
        <button type="button" className="bl-btn" onClick={onClose}>Close</button>
      </>
    )}>
      {!state.broadcasts.length && <p className="cn-hint">There are none.</p>}
      {state.broadcasts.map((b) => (
        <article key={b.id} className={`cn-announced cn-tone--${LEVEL[b.priority][2]}`}>
          <p><span className="cn-badge">{LEVEL[b.priority][1]}</span> <strong>{b.title}</strong> <small>{b.author.name}, {when(b.created_at)}</small></p>
          {b.text && <div className="cn-body"><Markdown text={b.text} /></div>}
          {mine(b) && <div className="cn-actions"><button type="button" className="bl-btn" onClick={() => look(b)}>Who has read it</button><button type="button" className="bl-btn" onClick={() => withdraw(b)}>Withdraw</button></div>}
          {open?.id === b.id && (
            <>
              <p>{b.ack_required ? `${open.receipts.acknowledged} of ${open.receipts.expected} confirmed` : `${open.receipts.seen} of ${open.receipts.expected} saw it`}. Counted are the people who have used Connect.</p>
              <ul className="cn-members">{open.receipts.people.map((r) => <li key={r.person.id}><span>{r.person.name}</span> <small>{r.acknowledged_at ? `confirmed ${when(r.acknowledged_at)}` : r.seen_at ? `saw it ${when(r.seen_at)}` : 'not yet'}</small></li>)}</ul>
            </>
          )}
        </article>
      ))}
    </Modal>
  );
}
