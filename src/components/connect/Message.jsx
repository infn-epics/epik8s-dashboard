/** One message, by the rules of services/connect/card.js. */
import { memo, useRef, useState } from 'react';
import { Copy, Link as LinkIcon, MessageSquareReply, Pencil, SmilePlus, Trash2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useApp } from '../../context/AppContext.jsx';
import { useConnect } from '../../context/ConnectContext.jsx';
import { useDialogs } from '../ui/Dialogs.jsx';
import Markdown from '../common/Markdown.jsx';
import { card, isMarkdown, line } from '../../services/connect/card.js';
import { copyText } from '../../services/pageMenu.js';
import { Attachment, Plain, time, useOutside, when } from './parts.jsx';

const EMOJI = ['👍', '✅', '👀', '🎉', '🙏', '❗', '❓', '❤️'];
const LIVE = 'As it was reported then. The alarm server and the PVs say what it is now.';

function Emoji({ onPick, onClose }) {
  const ref = useRef(null);
  useOutside(ref, onClose);
  return (
    <div ref={ref} className="cn-emoji" role="menu" aria-label="Reactions" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
      {EMOJI.map((e, i) => <button key={e} type="button" role="menuitem" autoFocus={i === 0} onClick={() => { onPick(e); onClose(); }}>{e}</button>)}
    </div>
  );
}

/** Entry 12 of another beamline's logbook is not entry 12 of this one's. */
export const fitsHere = (action, beamline) => !action.target?.beamline || action.target.beamline === (beamline || '').toLowerCase();

/** What a service offers beside its message, as far as this dashboard can do it. */
function Actions({ message }) {
  const { apart } = useConnect();
  const { config } = useApp();
  const here = useNavigate();
  const navigate = apart ? (path) => window.open(path, '_blank') : here; // Connect's own window stays what it is
  const all = [...message.actions];
  const pv = message.payload?.pv;
  if (pv && !all.some((a) => a.kind === 'live_values')) all.push({ kind: 'live_values', target: { pv } });
  const known = all.map((a) => {
    if (a.kind === 'live_values' && a.target.pv) return [a.label || 'Value now', () => navigate(`/channels?name=${encodeURIComponent(a.target.pv)}`)];
    if (!fitsHere(a, config?.beamline)) return null;
    // Only a page of this dashboard, never another address.
    if (a.kind === 'open_dashboard' && /^\/(?![/\\])/.test(a.target.path || '')) return [a.label || 'Open the page', () => navigate(a.target.path)];
    return null;
  }).filter(Boolean);
  if (!known.length) return null;
  return <div className="cn-actions">{known.map(([label, run]) => <button key={label} type="button" className="bl-btn" onClick={run}>{label}</button>)}</div>;
}

function Edit({ message, onDone }) {
  const { client } = useConnect();
  const [text, setText] = useState(message.text);
  const [error, setError] = useState('');
  const save = async () => {
    if (text.trim() === message.text) return onDone();
    try { await client.edit(message, text.trim()); return onDone(); } catch (e) { return setError(e.code === 'stale' ? 'It was changed on another device in the meantime. Close this and look again.' : e.message); }
  };
  return (
    <div className="cn-edit">
      <textarea value={text} autoFocus rows={Math.min(8, text.split('\n').length + 1)} aria-label="Change the message" onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onDone(); } if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); save(); } }} />
      {error && <p className="cn-error" role="alert">{error}</p>}
      <div className="cn-actions"><button type="button" className="bl-btn bl-btn--primary" onClick={save}>Save</button><button type="button" className="bl-btn" onClick={onDone}>Cancel</button></div>
    </div>
  );
}

function Message({ message: m, me, can, names, joined = false, inThread = false, quoted = null, marked = false, seen = null, onThread }) {
  const { client } = useConnect();
  const dialogs = useDialogs();
  const [editing, setEditing] = useState(false);
  const [picking, setPicking] = useState(false);
  const c = card(m);
  const mine = m.author.id === me;
  const badge = c.badge === m.author.name ? null : c.badge; // ARGUS is named above its words
  const words = m.type.startsWith('chat.') && m.type !== 'chat.broadcast';
  const attempt = async (p) => { try { await p; } catch (e) { dialogs.toast(e.message, 'error'); } };
  const remove = async () => {
    if (await dialogs.confirm({ title: 'Delete this message?', message: 'It disappears for everybody. Its text stays in the history that the channel’s moderators can read.', action: 'Delete', danger: true })) attempt(client.remove(m));
  };
  const link = async () => {
    const ok = await copyText(`${window.location.origin}/connect?c=${m.channel_id}&m=${m.id}`);
    dialogs.toast(ok ? 'Link copied' : 'The browser did not allow copying', ok ? 'success' : 'error');
  };
  const person = (id) => (id === me ? 'You' : names[id] || 'Somebody');
  if (m.deleted_at) return (
    <li id={`cn-${m.id}`} className="cn-message cn-line"><span>{c.body}</span> <time dateTime={m.created_at}>{time(m.created_at)}</time>
      {!inThread && m.reply_count > 0 && <button type="button" className="cn-replies" onClick={() => onThread(m)}>{m.reply_count === 1 ? '1 reply' : `${m.reply_count} replies`}</button>}
    </li>
  );
  return (
    <li id={`cn-${m.id}`} className={`cn-message cn-${c.style} cn-tone--${c.tone} ${joined ? 'cn-joined' : ''} ${m.mentions.includes(me) ? 'cn-for-me' : ''} ${marked ? 'cn-marked' : ''}`}>
      {!joined && (
        <div className="cn-head">
          <strong>{m.author.name}</strong>
          {m.author.kind !== 'human' && <span className="cn-tag">{m.author.kind === 'argus' ? 'assistant' : 'service'}</span>}
          <time dateTime={m.created_at} title={new Date(m.created_at).toLocaleString()}>{time(m.created_at)}</time>
        </div>
      )}
      {quoted && <p className="cn-quote">{quoted.author.name}: {line(quoted)}</p>}
      <div className="cn-card">
        {(badge || c.title) && (
          <p className="cn-title">{badge && <span className="cn-badge">{badge}</span>} {c.title}{c.live && <span className="cn-then" title={LIVE}> at {time(m.payload.occurred_at || m.created_at)}</span>}</p>
        )}
        {editing ? <Edit message={m} onDone={() => setEditing(false)} />
          : c.body && <div className="cn-body">{isMarkdown(m) ? <Markdown text={c.body} /> : <Plain text={c.body} />}{m.edited_at && <small title={`Changed ${when(m.edited_at)}`}> (edited)</small>}</div>}
        {c.facts.length > 0 && <dl className="cn-facts">{c.facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
        {m.refs.length > 0 && m.type !== 'asset.reference' && <p className="cn-refs">{m.refs.map((r) => <span key={r.uid} className="cn-tag">{r.label || r.uid}</span>)}</p>}
        {m.payload?.state === 'writing' && !c.body && <p className="cn-dots" role="status"><span className="ui-sr-only">ARGUS is writing</span><i /><i /><i /></p>}
        {m.attachments.length > 0 && <div className="cn-files">{m.attachments.map((f) => <Attachment key={f.id} file={f} />)}</div>}
        {m.type.startsWith('argus.') && m.payload?.sources?.length > 0 && (
          <p className="cn-sources">Looked at: {m.payload.sources.map((s) => (s.url ? <a key={s.title} href={s.url} target="_blank" rel="noopener noreferrer">{s.title}</a> : <span key={s.title}>{s.title}</span>))}</p>
        )}
        {c.style !== 'line' && <Actions message={m} />}
      </div>
      {m.reactions.length > 0 && (
        <div className="cn-reactions">{m.reactions.map((r) => (
          <button key={r.emoji} type="button" aria-pressed={r.people.includes(me)} title={r.people.map(person).join(', ')} disabled={!can.react}
            onClick={() => attempt(client.react(m, r.emoji, !r.people.includes(me)))}>{r.emoji} {r.people.length}</button>
        ))}</div>
      )}
      {!inThread && m.reply_count > 0 && (
        <button type="button" className="cn-replies" onClick={() => onThread(m)}>{m.reply_count === 1 ? '1 reply' : `${m.reply_count} replies`}{m.last_reply_at && <small> last {when(m.last_reply_at)}</small>}</button>
      )}
      {seen && <small className="cn-seen">{seen}</small>}
      {!editing && (
        <div className="cn-tools" role="group" aria-label="Actions on this message">
          {can.react && <button type="button" className="ui-icon-btn" aria-label="Add a reaction" title="Add a reaction" onClick={() => setPicking(true)}><SmilePlus size={15} /></button>}
          {!inThread && can.reply && <button type="button" className="ui-icon-btn" aria-label="Reply in a thread" title="Reply in a thread" onClick={() => onThread(m)}><MessageSquareReply size={15} /></button>}
          {m.text && <button type="button" className="ui-icon-btn" aria-label="Copy the text" title="Copy the text" onClick={async () => { if (await copyText(m.text)) dialogs.toast('Text copied'); }}><Copy size={15} /></button>}
          <button type="button" className="ui-icon-btn" aria-label="Copy a link to this message" title="Copy a link to this message" onClick={link}><LinkIcon size={15} /></button>
          {mine && words && can.react && <button type="button" className="ui-icon-btn" aria-label="Edit" title="Edit" onClick={() => setEditing(true)}><Pencil size={15} /></button>}
          {(mine || can.moderate) && m.type !== 'chat.broadcast' && <button type="button" className="ui-icon-btn" aria-label="Delete" title="Delete" onClick={remove}><Trash2 size={15} /></button>}
          {picking && <Emoji onClose={() => setPicking(false)} onPick={(e) => attempt(client.react(m, e, true))} />}
        </div>
      )}
    </li>
  );
}
export default memo(Message);
