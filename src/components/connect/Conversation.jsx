/** One channel or conversation, and the thread that is open in it. */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, RotateCw, Search, Settings2, Star, Trash2, X } from 'lucide-react';
import { useConnect, useConnectState } from '../../context/ConnectContext.jsx';
import { useDialogs } from '../ui/Dialogs.jsx';
import { rootsOf, threadOf, waitingIn } from '../../services/connect/client.js';
import ChannelDialog from './ChannelDialog.jsx';
import Composer, { asksArgus } from './Composer.jsx';
import Message from './Message.jsx';
import { day, KindIcon, Presence } from './parts.jsx';

const JOIN = 5 * 60000;

/** Names of everybody who appears here, for reactions and receipts. */
function useNames(state, channel) {
  const items = state.messages[channel.id]?.items;
  return useMemo(() => {
    const names = Object.fromEntries((channel.people || []).map((p) => [p.id, p.name]));
    for (const m of Object.values(items || {})) names[m.author.id] = m.author.name;
    return names;
  }, [items, channel.people]);
}

function Waiting({ item }) {
  const { client } = useConnect();
  return (
    <li className={`cn-message cn-bubble cn-waiting ${item.state === 'failed' ? 'cn-tone--critical' : ''}`}>
      <div className="cn-card"><div className="cn-body">{item.text}{item.files.map((f) => <div key={f.name}>{f.name}</div>)}</div></div>
      <small role="status">{item.state === 'failed' ? `Not sent: ${item.error}` : item.error ? `Waiting to be sent: ${item.error}` : 'Sending…'}</small>
      {item.state !== 'sending' && (
        <span className="cn-actions">
          <button type="button" className="bl-btn" onClick={() => client.retry(item.client_id)}><RotateCw size={13} aria-hidden="true" /> Send again</button>
          <button type="button" className="bl-btn" onClick={() => client.discard(item.client_id)}><Trash2 size={13} aria-hidden="true" /> Discard</button>
        </span>
      )}
    </li>
  );
}

/** The list keeps to its end while one is there, and stays where one looks otherwise. */
function List({ channel, messages, waiting, target, inThread = false, onThread, onOlder, more, loading, newFrom = Infinity, onEnd }) {
  const state = useConnectState();
  const ref = useRef(null);
  const end = useRef(true);
  const top = useRef(0);
  const sent = useRef(0);
  const height = useRef(0);
  const first = useRef(null);
  const [away, setAway] = useState(false);
  const names = useNames(state, channel);
  const items = state.messages[channel.id]?.items || {};
  const can = useMemo(() => ({ ...channel.can, react: channel.can.read && !channel.archived_at }), [channel.can, channel.archived_at]);
  const last = messages.at(-1)?.id;

  useLayoutEffect(() => {
    const el = ref.current;
    // Who writes goes to the end, also from further up.
    if (waiting.length > sent.current) end.current = true;
    sent.current = waiting.length;
    // Older ones came in above: what was on the screen stays there.
    if (first.current && messages[0]?.id !== first.current && !end.current) el.scrollTop += el.scrollHeight - height.current;
    else if (end.current) el.scrollTop = el.scrollHeight;
    height.current = el.scrollHeight;
    first.current = messages[0]?.id;
  }, [messages, waiting.length]);
  // Pictures arrive after the text, and the panel changes size.
  useEffect(() => {
    const el = ref.current;
    const watch = new ResizeObserver(() => { if (end.current) el.scrollTop = el.scrollHeight; height.current = el.scrollHeight; });
    watch.observe(el); if (el.firstElementChild) watch.observe(el.firstElementChild);
    return () => watch.disconnect();
  }, []);
  const there = Boolean(target && messages.some((m) => m.id === target));
  useEffect(() => { if (there) { end.current = false; document.getElementById(`cn-${target}`)?.scrollIntoView({ block: 'center' }); } }, [there, target]);

  const look = () => {
    const el = ref.current;
    // Away from the end is who went up. A picture that arrives, or a message box that grows, also leaves a gap for a moment.
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 40) end.current = true;
    else if (el.scrollTop < top.current - 1 && el.scrollHeight === height.current) end.current = false;
    top.current = el.scrollTop;
    setAway(!end.current);
    if (end.current && document.hasFocus()) onEnd?.(); // a new message scrolls by itself, also where nobody is looking
    if (el.scrollTop < 80 && more && !loading) onOlder?.();
  };
  // Read is what was on the screen of a window somebody is using.
  useEffect(() => {
    const seen = () => { if (end.current && document.hasFocus()) onEnd?.(); };
    seen();
    window.addEventListener('focus', seen);
    return () => window.removeEventListener('focus', seen);
  }, [last, onEnd]);

  const receipts = state.receipts[channel.id] || {};
  const mineLast = ['direct', 'group'].includes(channel.kind) ? messages.findLast((m) => m.author.id === state.person && !m.deleted_at) : null;
  const seenBy = (m) => {
    const others = Object.values(receipts).filter((r) => r.person_id !== state.person);
    const read = others.filter((r) => r.read_seq >= m.seq);
    if (channel.kind === 'direct') return read.length ? 'Read' : others.some((r) => r.delivered_seq >= m.seq) ? 'Delivered' : 'Sent';
    return read.length ? `Read by ${read.length === others.length ? 'everybody' : read.map((r) => names[r.person_id] || 'somebody').join(', ')}` : 'Sent';
  };
  let newShown = false;
  return (
    <div className="cn-scroll" ref={ref} onScroll={look} tabIndex={0} role="log" aria-label={inThread ? 'Thread' : `Messages in ${channel.name}`}>
      <ol className="cn-list">
        {more && <li className="cn-older"><button type="button" className="bl-btn" disabled={loading} onClick={onOlder}>{loading ? 'Loading…' : 'Earlier messages'}</button></li>}
        {messages.map((m, i) => {
          const before = messages[i - 1];
          const newDay = !before || day(before.created_at) !== day(m.created_at);
          const isNew = !newShown && m.seq > newFrom && m.author.id !== state.person;
          if (isNew) newShown = true;
          const joined = !newDay && !isNew && before.author.id === m.author.id && !before.deleted_at && Date.parse(m.created_at) - Date.parse(before.created_at) < JOIN && m.type.startsWith('chat.') && m.type !== 'chat.broadcast';
          return [
            newDay && <li key={`d${m.id}`} className="cn-day"><span>{day(m.created_at)}</span></li>,
            isNew && <li key={`n${m.id}`} className="cn-new"><span>New</span></li>,
            <Message key={m.id} message={m} me={state.person} can={can} names={names} joined={joined} inThread={inThread} marked={m.id === target} onThread={onThread}
              quoted={m.reply_to ? items[m.reply_to] || null : null} seen={m.id === mineLast?.id && !inThread ? seenBy(m) : null} />,
          ];
        })}
        {waiting.map((o) => <Waiting key={o.client_id} item={o} />)}
      </ol>
      {away && <button type="button" className="cn-down ui-icon-btn" aria-label="To the newest message" title="To the newest message" onClick={() => { ref.current.scrollTop = ref.current.scrollHeight; }}><ArrowDown size={16} /></button>}
    </div>
  );
}

function Typing({ channel }) {
  const who = Object.values(useConnectState().typing[channel.id] || {}).map((t) => t.name);
  return <p className="cn-typing" aria-live="polite">{who.length > 2 ? 'Several people are writing…' : who.length ? `${who.join(' and ')} ${who.length > 1 ? 'are' : 'is'} writing…` : ''}</p>;
}

export function Thread({ channel, rootId, target, onClose }) {
  const { client } = useConnect();
  const state = useConnectState();
  const [error, setError] = useState('');
  useEffect(() => { setError(''); client.openThread(channel.id, rootId).catch((e) => setError(e.message)); }, [client, channel.id, rootId, state.synced]);
  // What the bell says of this thread is read when it is on the screen of a window somebody uses.
  const onEnd = useCallback(() => client.readThread(channel.id, rootId), [client, channel.id, rootId]);
  useEffect(() => { if (state.unread && document.hasFocus()) onEnd(); }, [state.unread, onEnd]);
  const root = state.messages[channel.id]?.items[rootId];
  const replies = threadOf(state, channel.id, rootId);
  return (
    <section className="cn-thread" aria-label="Thread">
      <header className="cn-bar"><strong>Thread</strong><span className="cn-topic">{channel.name}</span>
        <button type="button" className="ui-icon-btn" aria-label="Close the thread" title="Close the thread" onClick={onClose}><X size={16} /></button></header>
      {error && <p className="cn-error" role="alert">{error}</p>}
      <List channel={channel} messages={root ? [root, ...replies] : replies} waiting={waitingIn(state, channel.id, rootId)} target={target} inThread onEnd={onEnd} />
      {channel.can.reply && <Composer key={rootId} channel={channel} threadId={rootId} label="Reply in the thread" />}
    </section>
  );
}

export default function Conversation({ channel, place, onBack, wide = false }) {
  const { client, go } = useConnect();
  const dialogs = useDialogs();
  const state = useConnectState();
  const [settings, setSettings] = useState(false);
  const newFrom = useRef(channel.me.member && channel.unread ? channel.me.last_read_seq : Infinity);
  const box = state.messages[channel.id];
  const items = box?.items;
  const messages = useMemo(() => rootsOf(state, channel.id), [items]); // eslint-disable-line react-hooks/exhaustive-deps
  const { message: target, thread } = place;

  useEffect(() => { client.open(channel.id); }, [client, channel.id, box === undefined]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!target) return undefined;
    let on = true;
    client.goTo(channel.id, target).then((m) => { if (on && m.thread_id && m.thread_id !== thread) go({ view: 'chat', channel: channel.id, thread: m.thread_id, message: target }); })
      .catch((e) => { if (on) dialogs.toast(e.status === 404 ? 'This message is no longer there' : e.message, 'warning'); });
    return () => { on = false; };
  }, [client, channel.id, target]); // eslint-disable-line react-hooks/exhaustive-deps
  const onThread = useCallback((m) => go({ view: 'chat', channel: channel.id, thread: m.id }), [go, channel.id]);
  const onEnd = useCallback(() => client.read(channel.id), [client, channel.id]);
  // An event that goes on changes in its place, without a new number: it is read when it is on the screen.
  const feed = channel.kind === 'feed';
  useEffect(() => {
    if (!feed || !state.unread || !document.hasFocus()) return;
    client.readEvents(channel.id, (id) => { const r = document.getElementById(`cn-${id}`)?.getBoundingClientRect(); return Boolean(r && r.bottom > 0 && r.top < window.innerHeight); });
  }, [client, channel.id, feed, state.unread, items]);
  // ARGUS answers in the thread of the question: whoever asked sees it there, without looking for it.
  const question = useRef(null);
  const onSent = useCallback((id, text) => { question.current = asksArgus(text) ? id : null; }, []);
  useEffect(() => {
    const m = question.current && Object.values(items || {}).find((x) => x.client_id === question.current);
    if (!m) return;
    question.current = null;
    if (m.reply_count) onThread(m);
  }, [items, onThread]);
  const favorite = () => client.mine(channel.id, { favorite: !channel.me.favorite }).catch((e) => dialogs.toast(e.message, 'error'));
  const follow = () => client.mine(channel.id, { subscribed: true }).catch((e) => dialogs.toast(e.message, 'error'));
  const other = channel.kind === 'direct' ? channel.people.find((p) => p.id !== state.person) : null;

  const main = (
    <section className="cn-conversation" aria-label={channel.name}>
      <header className="cn-bar">
        {onBack && <button type="button" className="ui-icon-btn" aria-label="All channels" title="All channels" onClick={onBack}><ArrowLeft size={16} /></button>}
        <KindIcon kind={channel.kind} />
        <strong>{channel.name}</strong>
        {other && <Presence person={other.id} />}
        <span className="cn-topic" title={channel.topic}>{channel.topic}</span>
        {channel.can.read && <button type="button" className="ui-icon-btn" aria-pressed={channel.me.favorite} aria-label="Favorite" title={channel.me.favorite ? 'Remove from favorites' : 'Add to favorites'} onClick={favorite}><Star size={16} /></button>}
        {feed && <button type="button" className="ui-icon-btn" aria-label="Find in this channel" title="Find in this channel" onClick={() => go({ view: 'search', channel: channel.id })}><Search size={16} /></button>}
        <button type="button" className="ui-icon-btn" aria-label="About this channel" title="Members, notifications and settings" onClick={() => setSettings(true)}><Settings2 size={16} /></button>
      </header>
      {!channel.can.read ? <p className="cn-hint">Only its members read this channel. Ask one of its owners to add you.</p> : (
        <>
          {box?.error && <p className="cn-error" role="alert">{box.error} <button type="button" className="bl-btn" onClick={() => client.open(channel.id)}>Try again</button></p>}
          {box && !messages.length && !box.loading && !box.error && <p className="cn-hint">Nothing was written here yet.</p>}
          <List channel={channel} messages={messages} waiting={waitingIn(state, channel.id)} target={thread ? null : target} onThread={onThread}
            more={box?.more} loading={box?.loading} onOlder={() => client.older(channel.id)} newFrom={newFrom.current} onEnd={onEnd} />
          <Typing channel={channel} />
          {channel.archived_at ? <p className="cn-hint">This channel is archived: it can only be read.</p>
            : channel.can.post ? <Composer channel={channel} label={`Write to ${channel.name}`} onSent={onSent} />
              : <p className="cn-hint">{channel.kind === 'feed' ? 'Services write here. Reply to a message to discuss it.' : 'You can read this channel, not write in it.'}</p>}
          {!channel.me.subscribed && !channel.archived_at && <p className="cn-hint">This channel is not in your list. <button type="button" className="bl-btn" onClick={follow}>Follow it</button></p>}
        </>
      )}
      {settings && <ChannelDialog channel={channel} onClose={() => setSettings(false)} />}
    </section>
  );
  if (!thread) return main;
  const side = <Thread key={thread} channel={channel} rootId={thread} target={target} onClose={() => go({ view: 'chat', channel: channel.id })} />;
  return wide ? <>{main}{side}</> : side;
}
