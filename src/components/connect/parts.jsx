/** Small pieces that more than one part of Connect uses. */
import { useEffect, useRef, useState } from 'react';
import { Bell, CircleAlert, FileText, Hash, Lock, Megaphone, Radio, ShieldCheck, User, Users } from 'lucide-react';
import { useConnect, useConnectState } from '../../context/ConnectContext.jsx';
import { PLOT, readPlot } from '../../services/connect/plot.js';
import Plot from './Plot.jsx';

const KIND = {
  public: [Hash, 'Open channel'], restricted: [ShieldCheck, 'Restricted channel'], private: [Lock, 'Private channel'], direct: [User, 'Direct conversation'],
  group: [Users, 'Group conversation'], announcement: [Megaphone, 'Announcements'], feed: [Radio, 'Operational feed'], argus: [Bell, 'Conversation with ARGUS'],
};
export const kindOf = (kind) => (KIND[kind] || KIND.public)[1];
export function KindIcon({ kind, size = 15 }) {
  const [Shape, label] = KIND[kind] || KIND.public;
  return <Shape size={size} aria-label={label} role="img" className="cn-kind" />;
}

export const time = (iso) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
export function day(iso, today = new Date()) {
  const d = new Date(iso);
  const days = Math.round((new Date(today).setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86400000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', ...(d.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }) });
}
export const when = (iso) => { const d = day(iso); return d === 'Today' ? time(iso) : `${d}, ${time(iso)}`; };

const LINK = /(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]}'])/g;
/** Words as they were written. Only a web address becomes a link. */
export function Plain({ text }) {
  return String(text || '').split(LINK).map((t, i) => (i % 2 ? <a key={i} href={t} target="_blank" rel="noopener noreferrer">{t}</a> : t));
}

export function Presence({ person }) {
  const on = useConnectState()?.online[person];
  return <span className={`cn-presence ${on ? 'on' : ''}`} title={on ? 'Here now' : 'Not here now'}><span className="ui-sr-only">{on ? '(here now)' : '(not here now)'}</span></span>;
}

const PICTURES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const size = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} kB` : `${(n / 1048576).toFixed(1)} MB`);

/** A file of a message. The browser cannot load it by its address, which needs the token: it is fetched and shown from memory. */
export function Attachment({ file }) {
  const { client } = useConnect();
  const picture = PICTURES.includes(file.media_type) && file.size < 5e6;
  const drawn = file.media_type === PLOT && file.size < 5e6;
  const [plot, setPlot] = useState(drawn ? undefined : null); // null: cannot be drawn, and is a file to save
  const [url, setUrl] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!drawn) return undefined;
    let on = true;
    client.api.file(file.id).then((b) => b.text()).then((t) => { if (on) setPlot(readPlot(t)); }).catch((e) => { if (on) { setPlot(null); setError(e.message); } });
    return () => { on = false; };
  }, [client, file.id, drawn]);
  useEffect(() => {
    if (!picture) return undefined;
    let made = null;
    let on = true;
    client.api.file(file.id).then((b) => { if (on) { made = URL.createObjectURL(b); setUrl(made); } }).catch((e) => { if (on) setError(e.message); });
    return () => { on = false; if (made) URL.revokeObjectURL(made); };
  }, [client, file.id, picture]);
  const save = async () => {
    try {
      const made = URL.createObjectURL(await client.api.file(file.id));
      Object.assign(document.createElement('a'), { href: made, download: file.name }).click();
      setTimeout(() => URL.revokeObjectURL(made), 1000);
    } catch (e) { setError(e.message); }
  };
  if (plot === undefined) return <div className="cn-plot cn-plot-coming" role="status">Loading the plot…</div>;
  if (plot) return <Plot plot={plot} />;
  return (
    <span className="cn-file">
      {picture && url && <button type="button" className="cn-picture" onClick={save} title={`Save ${file.name}`}><img src={url} alt={file.name} /></button>}
      {!(picture && url) && <button type="button" className="cn-file-button" onClick={save}><FileText size={15} aria-hidden="true" /> {file.name} <small>{size(file.size)}</small></button>}
      {error && <small className="cn-error" role="alert"><CircleAlert size={13} aria-hidden="true" /> {error}</small>}
    </span>
  );
}

/** Finds people among those of one's own beamlines and picks them. */
export function PeoplePicker({ chosen, onChange, label = 'People', without = [] }) {
  const { client } = useConnect();
  const [q, setQ] = useState('');
  const [found, setFound] = useState([]);
  const [error, setError] = useState('');
  useEffect(() => {
    const stop = new AbortController();
    const t = setTimeout(() => {
      client.api.people({ q, limit: 30 }, stop.signal).then((list) => { setFound(list); client.setOnline(list); setError(''); }).catch((e) => { if (!stop.signal.aborted) setError(e.message); });
    }, 200);
    return () => { clearTimeout(t); stop.abort(); };
  }, [client, q]);
  const hidden = new Set([...without, ...chosen.map((p) => p.id)]);
  const list = found.filter((p) => !hidden.has(p.id));
  return (
    <fieldset className="cn-people">
      <legend className="ui-label">{label}</legend>
      {chosen.length > 0 && (
        <ul className="cn-chips">{chosen.map((p) => (
          <li key={p.id}><button type="button" onClick={() => onChange(chosen.filter((x) => x.id !== p.id))} aria-label={`Remove ${p.name}`}>{p.name} ×</button></li>
        ))}</ul>
      )}
      <input className="settings-input ui-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find by name" aria-label="Find people by name" data-autofocus />
      <ul className="cn-pick">
        {list.map((p) => (
          <li key={p.id}><button type="button" onClick={() => onChange([...chosen, p])}><Presence person={p.id} /> {p.name} <small>{p.scopes.join(', ')}</small></button></li>
        ))}
        {!list.length && !error && <li className="cn-hint">{q ? 'Nobody of your beamlines has this name' : 'Nobody else has signed in to Connect yet'}</li>}
      </ul>
      {error && <p className="cn-error" role="alert">{error}</p>}
    </fieldset>
  );
}

/** What the connection is doing, only when it is not simply working. */
export function Status() {
  const s = useConnectState();
  const { signedIn } = useConnect();
  const text = !signedIn ? 'Sign in to use Connect'
    : { offline: 'No connection. Trying again…', connecting: 'Connecting…', signin: 'Waiting for the login to be renewed…', refused: s?.reason }[s?.status];
  return text ? <p className={`cn-status cn-status--${s?.status}`} role="status">{text}</p> : null;
}

export function useOutside(ref, onAway) {
  const away = useRef(onAway);
  away.current = onAway;
  useEffect(() => {
    const down = (e) => { if (!ref.current?.contains(e.target)) away.current(); };
    document.addEventListener('pointerdown', down);
    return () => document.removeEventListener('pointerdown', down);
  }, [ref]);
}
