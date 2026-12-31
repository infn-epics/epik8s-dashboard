/** Where a message is written: text, files, pictures from the clipboard, and @names. */
import { useEffect, useRef, useState } from 'react';
import { Paperclip, SendHorizontal, X } from 'lucide-react';
import { useConnect, useConnectState } from '../../context/ConnectContext.jsx';

const MAX_FILES = 10;
/** The word being written after an @, up to the cursor: a name may have a space in it. */
export function mentionAt(text, cursor) {
  const m = /(^|\s)@([\p{L}\p{N}.'-]*(?: [\p{L}\p{N}.'-]*)?)$/u.exec(text.slice(0, cursor));
  return m ? { from: cursor - m[2].length - 1, q: m[2] } : null;
}
export const mentioned = (text, people) => [...new Set(people.filter((p) => text.includes(`@${p.name}`)).map((p) => p.id))];

export default function Composer({ channel, threadId = null, label }) {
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

  // What was chosen elsewhere to be discussed goes into the conversation that is open.
  useEffect(() => {
    if (!draft || threadId) return;
    setText((t) => [t, draft.text].filter(Boolean).join('\n'));
    setFiles((f) => [...f, ...(draft.files || [])].slice(0, MAX_FILES));
    setDraft(null);
    box.current?.focus();
  }, [draft, setDraft, threadId]);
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
    const t = setTimeout(() => client.api.people({ channel_id: channel.id, q, limit: 6 }, stop.signal)
      .then((found) => setAt((a) => a && { ...a, found: found.filter((p) => p.id !== state.person), chosen: 0 })).catch(() => {}), 150);
    return () => { clearTimeout(t); stop.abort(); };
  }, [client, channel.id, q, state.person]);

  const look = (el) => {
    const m = mentionAt(el.value, el.selectionStart);
    setAt((a) => (m ? { found: [], chosen: 0, ...a, ...m } : null));
  };
  const pick = (p) => {
    named.current.push(p);
    const cursor = box.current.selectionStart;
    const before = `${text.slice(0, at.from)}@${p.name} `;
    setText(before + text.slice(cursor));
    setAt(null);
    requestAnimationFrame(() => { box.current?.focus(); box.current?.setSelectionRange(before.length, before.length); });
  };
  const send = () => {
    if (!text.trim() && !files.length) return;
    if (text.length > longest) { setError(`At most ${longest} characters: send a file instead`); return; }
    client.send(channel.id, { text, files, mentions: mentioned(text, named.current), thread_id: threadId });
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
          <li key={`${f.name}${i}`}><button type="button" onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label={`Do not send ${f.name}`}>{f.name} <X size={12} aria-hidden="true" /></button></li>
        ))}</ul>
      )}
      {error && <p className="cn-error" role="alert">{error}</p>}
      <div className="cn-write">
        <button type="button" className="ui-icon-btn" aria-label="Attach files" title="Attach files" onClick={() => file.current.click()}><Paperclip size={16} /></button>
        <input ref={file} type="file" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
        <textarea ref={box} rows={1} value={text} aria-label={label} placeholder={label} maxLength={longest + 1000}
          onChange={(e) => { setText(e.target.value); look(e.target); if (e.target.value) client.typing(channel.id); }}
          onKeyDown={keys} onBlur={() => setAt(null)} onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); add(e.clipboardData.files); } }} />
        <button type="submit" className="ui-icon-btn" aria-label="Send" title="Send (Enter). Shift+Enter starts a new line" disabled={!text.trim() && !files.length}><SendHorizontal size={16} /></button>
      </div>
    </form>
  );
}
