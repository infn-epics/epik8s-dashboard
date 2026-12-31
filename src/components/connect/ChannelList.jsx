/** The channels and conversations of a person, with what is unread. */
import { useMemo, useState } from 'react';
import { BellOff, Plus, SquarePen } from 'lucide-react';
import { useConnect, useConnectState } from '../../context/ConnectContext.jsx';
import { isMuted } from '../../services/connect/client.js';
import { NewChannel, NewConversation } from './ChannelDialog.jsx';
import { KindIcon, Presence } from './parts.jsx';

const TALKS = ['direct', 'group', 'argus'];
const recent = (a, b) => (b.last_message_at || '').localeCompare(a.last_message_at || '') || a.name.localeCompare(b.name);
const byName = (a, b) => a.name.localeCompare(b.name);

/** [title, channels] in the order they are shown. Each channel is in one place only. */
export function sections(channels, q = '') {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const all = Object.values(channels).filter((c) => words.every((w) => `${c.name} ${c.scope || ''} ${c.topic}`.toLowerCase().includes(w)));
  const mine = all.filter((c) => c.me.subscribed && !c.archived_at);
  const rest = mine.filter((c) => !c.me.favorite && !TALKS.includes(c.kind));
  const scopes = [...new Set(rest.map((c) => c.scope))].sort((a, b) => (a === null) - (b === null) || String(a).localeCompare(String(b)));
  return [
    ['Favorites', mine.filter((c) => c.me.favorite).sort(byName)],
    ...scopes.map((s) => [s ? s.toUpperCase() : 'Facility', rest.filter((c) => c.scope === s).sort(byName)]),
    ['Conversations', mine.filter((c) => !c.me.favorite && TALKS.includes(c.kind)).sort(recent)],
    ['Other channels', all.filter((c) => !c.me.subscribed && !c.archived_at).sort(byName)],
    ['Archived', all.filter((c) => c.archived_at).sort(byName)],
  ].filter(([, list]) => list.length);
}

function Entry({ channel: c, active, person, onOpen }) {
  const muted = isMuted(c);
  const other = c.kind === 'direct' ? c.people.find((p) => p.id !== person) : null;
  const count = c.unread > 99 ? '99+' : c.unread;
  return (
    <li>
      <button type="button" className={`cn-channel ${active ? 'active' : ''} ${c.unread && !muted ? 'unread' : ''}`} aria-current={active || undefined} onClick={() => onOpen(c)}>
        <KindIcon kind={c.kind} /><span className="cn-channel-name">{c.name}</span>
        {other && <Presence person={other.id} />}
        {muted && <BellOff size={13} aria-label="Muted" />}
        {c.unread > 0 && !muted && <span className={`cn-count ${c.unread_mentions ? 'cn-count--me' : ''}`} aria-label={`${count} unread${c.unread_mentions ? ', some for you' : ''}`}>{count}</span>}
      </button>
    </li>
  );
}

export default function ChannelList({ active }) {
  const { show, draft, setDraft } = useConnect();
  const state = useConnectState();
  const [q, setQ] = useState('');
  const [dialog, setDialog] = useState(null);
  const list = useMemo(() => sections(state.channels, q), [state.channels, q]);
  const folded = (title) => ['Other channels', 'Archived'].includes(title) && !q;
  return (
    <nav className="cn-channels" aria-label="Channels">
      <div className="cn-find">
        <input className="settings-input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a channel" aria-label="Find a channel" />
        <button type="button" className="ui-icon-btn" aria-label="New conversation" title="New conversation" onClick={() => setDialog('talk')}><SquarePen size={16} /></button>
        <button type="button" className="ui-icon-btn" aria-label="New channel" title="New channel" onClick={() => setDialog('channel')}><Plus size={16} /></button>
      </div>
      {draft && <p className="cn-hint">Choose where to discuss it. <button type="button" className="bl-btn" onClick={() => setDraft(null)}>Do not</button></p>}
      {!list.length && <p className="cn-hint">{q ? 'No channel has this name.' : state.synced ? 'There is no channel you can read.' : 'Loading…'}</p>}
      {list.map(([title, channels]) => {
        const entries = <ul>{channels.map((c) => <Entry key={c.id} channel={c} active={c.id === active} person={state.person} onOpen={() => show(c.id)} />)}</ul>;
        return folded(title) ? <details key={title}><summary>{title} ({channels.length})</summary>{entries}</details> : <section key={title}><h3>{title}</h3>{entries}</section>;
      })}
      {dialog === 'talk' && <NewConversation onClose={() => setDialog(null)} />}
      {dialog === 'channel' && <NewChannel onClose={() => setDialog(null)} />}
    </nav>
  );
}
