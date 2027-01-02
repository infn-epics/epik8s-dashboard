/** Where a message is written: text, files, pictures of the screen or from the clipboard, and @names. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Camera, Paperclip, SendHorizontal, X } from 'lucide-react';
import { useConnect, useConnectState } from '../../context/ConnectContext.jsx';
import { canCapture, captureScreen } from '../../services/connect/capture.js';
import { minute, takePicture } from '../../services/picture.js';
import { useOutside } from './parts.jsx';

const MAX_FILES = 10;
/** The word being written after an @, up to the cursor: a name may have a space in it. */
export function mentionAt(text, cursor) {
  const m = /(^|\s)@([\p{L}\p{N}.'-]*(?: [\p{L}\p{N}.'-]*)?)$/u.exec(text.slice(0, cursor));
  return m ? { from: cursor - m[2].length - 1, q: m[2] } : null;
}
/** ARGUS is asked by its name, as in argus-connect (backend/app/argus/ask.py). */
export const asksArgus = (text) => /(?<![\w@./-])@argus(?![\w-]|\.\w)/i.test(text);
const ARGUS = { id: 'argus', name: 'ARGUS' };
export const mentioned = (text, people) => [...new Set(people.filter((p) => text.includes(`@${p.name}`)).map((p) => p.id))];

/** What will be sent, to be looked at before: a picture of a screen may show more than one meant. */
function Chip({ file, onRemove }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) return undefined;
    const made = URL.createObjectURL(file);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [file]);
  return (
    <li className={url ? 'cn-chip-picture' : ''}>
      {url && <a href={url} target="_blank" rel="noopener noreferrer" title="Look at it before sending"><img src={url} alt={`${file.name}, not sent yet`} /></a>}
      <button type="button" onClick={onRemove} aria-label={`Do not send ${file.name}`}>{file.name} <X size={12} aria-hidden="true" /></button>
    </li>
  );
}

/** A picture of this page, or of whatever else is on the screen. */
function Snapshot({ onPicture, onError }) {
  const { apart } = useConnect();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useRef(null);
  useOutside(ref, () => setOpen(false));
  const page = !apart && !window.location.pathname.startsWith('/connect'); // there it would be a picture of Connect
  const screen = canCapture();
  const take = async (what) => {
    setOpen(false); setBusy(true); onError('');
    try { const file = await what(); if (file) onPicture(file); } catch (e) { onError(`No picture was taken. ${e.message}`); } finally { setBusy(false); }
  };
  const ofScreen = () => take(captureScreen);
  const ofPage = () => take(async () => (await takePicture({ name: `page-${minute()}` })).file);
  if (!page && !screen) return null;
  const choice = page && screen;
  return (
    <span className="cn-snapshot" ref={ref} onKeyDown={(e) => { if (open && e.key === 'Escape') { e.stopPropagation(); setOpen(false); } }}>
      <button type="button" className="ui-icon-btn" disabled={busy} aria-label="Take a picture of the screen" title="Take a picture of this page, a window or the screen"
        aria-haspopup={choice ? 'menu' : undefined} aria-expanded={choice ? open : undefined} onClick={choice ? () => setOpen(!open) : page ? ofPage : ofScreen}><Camera size={16} /></button>
      {open && (
        <span className="cn-menu" role="menu" aria-label="Take a picture of">
          <button type="button" role="menuitem" autoFocus onClick={ofPage}>This page</button>
          <button type="button" role="menuitem" onClick={ofScreen}>A window, a tab or the whole screen…</button>
        </span>
      )}
    </span>
  );
}

export default function Composer({ channel, threadId = null, label, onSent }) {
  const { client, draft, setDraft } = useConnect();
  const state = useConnectState();
  const [text, setText] = useState('');
  const [files, setFiles] = useState([]);
  const [error, setError] = useState('');
  const [at, setAt] = useState(null);         // { from, q, found, chosen }
  const named = useRef([]);
  const box = useRef(null);
  const file = useRef(null);
  const limit = state.meta?.attachment_max_bytes || 25e6;
  const longest = state.meta?.message_max_chars || 8000;
  const argus = Boolean(state.meta?.features?.includes('argus'));

  // What was chosen elsewhere to be discussed goes into the conversation that is open.
  useEffect(() => {
    if (!draft || threadId) return;
    setText((t) => [t, draft.text].filter(Boolean).join('\n'));
    setFiles((f) => [...f, ...(draft.files || [])].slice(0, MAX_FILES));
    setDraft(null);
    box.current?.focus();
  }, [draft, setDraft, threadId]);
  // Behind the name that was chosen, before the next key arrives.
  const cursor = useRef(null);
  useLayoutEffect(() => { if (cursor.current !== null) { box.current.focus(); box.current.setSelectionRange(cursor.current, cursor.current); cursor.current = null; } }, [text]);
  useEffect(() => { const el = box.current; if (el) { el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight + 2, 180)}px`; } }, [text]);

  const add = (list) => {
    const all = [...list];
    const big = all.filter((f) => f.size > limit);
    setError(big.length ? `${big.map((f) => f.name).join(', ')}: larger than ${Math.round(limit / 1048576)} MB` : files.length + all.length > MAX_FILES ? `At most ${MAX_FILES} files in a message` : '');
    setFiles((f) => [...f, ...all.filter((x) => x.size <= limit)].slice(0, MAX_FILES));
  };

  const q = at?.q;
  useEffect(() => {
    if (q === undefined) return undefined;
    const stop = new AbortController();
    const it = argus && 'argus'.startsWith(q.toLowerCase()) ? [ARGUS] : [];
    // Until the answer comes, only names that still fit: Enter must not take one that was there before.
    setAt((a) => a && { ...a, found: it.length ? it : a.found.filter((p) => p !== ARGUS && p.name.toLowerCase().includes(q.toLowerCase())), chosen: 0 });
    const t = setTimeout(() => client.api.people({ channel_id: channel.id, q, limit: 6 }, stop.signal)
      .then((found) => setAt((a) => a && { ...a, found: [...it, ...found.filter((p) => p.id !== state.person)], chosen: 0 })).catch(() => {}), 150);
    return () => { clearTimeout(t); stop.abort(); };
  }, [argus, client, channel.id, q, state.person]);

  const look = (el) => {
    const m = mentionAt(el.value, el.selectionStart);
    setAt((a) => (m ? { found: [], chosen: 0, ...a, ...m } : null));
  };
  const pick = (p) => {
    if (p !== ARGUS) named.current.push(p);
    const before = `${text.slice(0, at.from)}@${p.name} `;
    cursor.current = before.length;
    setText(before + text.slice(box.current.selectionStart));
    setAt(null);
  };
  const send = () => {
    if (!text.trim() && !files.length) return;
    if (text.length > longest) { setError(`At most ${longest} characters: send a file instead`); return; }
    const id = client.send(channel.id, { text, files, mentions: mentioned(text, named.current), thread_id: threadId });
    onSent?.(id, text);
    client.typing(channel.id, false);
    setText(''); setFiles([]); setError(''); setAt(null); named.current = [];
  };
  const keys = (e) => {
    if (e.nativeEvent.isComposing) return;
    if (at?.found.length) {
      const n = at.found.length;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setAt({ ...at, chosen: (at.chosen + (e.key === 'ArrowDown' ? 1 : n - 1)) % n }); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(at.found[at.chosen]); return; }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setAt(null); return; }
    }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
  };

  return (
    <form className="cn-composer" onSubmit={(e) => { e.preventDefault(); send(); }}
      onDragOver={(e) => { if ([...e.dataTransfer.types].includes('Files')) e.preventDefault(); }}
      onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); add(e.dataTransfer.files); } }}>
      {at?.found.length > 0 && (
        <ul className="cn-names" role="listbox" id={`cn-names-${threadId || channel.id}`} aria-label="People">
          {at.found.map((p, i) => (
            <li key={p.id} role="option" aria-selected={i === at.chosen}><button type="button" tabIndex={-1} onPointerDown={(e) => { e.preventDefault(); pick(p); }}>{p.name}</button></li>
          ))}
        </ul>
      )}
      {files.length > 0 && (
        <ul className="cn-chips">{files.map((f, i) => (
          <Chip key={`${f.name}${i}`} file={f} onRemove={() => setFiles(files.filter((_, j) => j !== i))} />
        ))}</ul>
      )}
      {error && <p className="cn-error" role="alert">{error}</p>}
      {asksArgus(text) && (
        <p className="cn-asked">{!argus ? 'ARGUS does not answer in Connect yet. Ask it in Controls, Argus.'
          : `ARGUS reads this message${threadId ? ' and this thread' : ''}, and answers to everybody here.`}</p>
      )}
      <div className="cn-write">
        <button type="button" className="ui-icon-btn" aria-label="Attach files" title="Attach files" onClick={() => file.current.click()}><Paperclip size={16} /></button>
        <Snapshot onPicture={(f) => { add([f]); box.current?.focus(); }} onError={setError} />
        <input ref={file} type="file" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
        <textarea ref={box} rows={1} value={text} aria-label={label} placeholder={label} maxLength={longest + 1000}
          onChange={(e) => { setText(e.target.value); look(e.target); if (e.target.value) client.typing(channel.id); }}
          onKeyDown={keys} onBlur={() => setAt(null)} onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); add(e.clipboardData.files); } }} />
        <button type="submit" className="ui-icon-btn" aria-label="Send" title="Send (Enter). Shift+Enter starts a new line" disabled={!text.trim() && !files.length}><SendHorizontal size={16} /></button>
      </div>
    </form>
  );
}
