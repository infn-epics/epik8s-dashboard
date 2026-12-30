/** Write an entry or a reply. What is typed stays in this tab until it is stored, also over a new login. */
import { useEffect, useRef, useState } from 'react';
import { Paperclip, Sparkles } from 'lucide-react';
import FilePictures from '../common/FilePictures.jsx';
import Markdown from '../common/Markdown.jsx';
import { useDialogs } from '../ui/Dialogs.jsx';
import { askLogbook, encodeFile, keepDraft, MAX_FILES_BYTES, writeEntry } from '../../services/logbookApi.js';

const EMPTY = { title: '', text: '', logbooks: [], tags: [], level: '' };

export default function Composer({ choices, ai, start, replyTo, onStored, onCancel, inDialog = false, cancelRef = null }) {
  const dialogs = useDialogs();
  const [draft, setDraft] = useState(() => ({
    ...EMPTY, level: choices.defaultLevel, logbooks: replyTo ? replyTo.logbooks : choices.logbooks.length === 1 ? choices.logbooks : [], title: replyTo ? `Re: ${replyTo.title}`.slice(0, 250) : '', ...start?.draft,
  }));
  const [first] = useState(draft);
  const [files, setFiles] = useState(() => start?.files || []);
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [advice, setAdvice] = useState('');
  const picker = useRef(null);
  const set = (part) => setDraft((d) => ({ ...d, ...part }));
  const dirty = Boolean(draft.text.trim() || files.length);
  useEffect(() => { keepDraft(dirty ? { draft, replyTo: replyTo?.id ?? null, facts: start?.facts || '' } : null); }, [draft, dirty, replyTo, start]);

  const add = (list) => {
    const wanted = [...list];
    // Pasted pictures all have the same name.
    const taken = new Set(files.map((f) => f.name));
    const named = wanted.map((f) => {
      let { name } = f;
      for (let n = 2; taken.has(name); n += 1) name = f.name.replace(/(\.[^.]*)?$/, `-${n}$1`);
      taken.add(name);
      return name === f.name ? f : new File([f], name, { type: f.type });
    });
    const all = [...files, ...named];
    if (all.length > 10) { setError('At most 10 files'); return; }
    if (all.reduce((n, f) => n + f.size, 0) > MAX_FILES_BYTES) { setError(`The files are larger than ${MAX_FILES_BYTES / 1e6} MB together`); return; }
    setError('');
    setFiles(all);
  };
  const store = async (e) => {
    e.preventDefault();
    setBusy('store'); setError('');
    try {
      const { entry } = await writeEntry({ title: draft.title, description: draft.text, logbooks: draft.logbooks, tags: draft.tags, level: draft.level, replyTo: replyTo?.id, files: await Promise.all(files.map(encodeFile)) });
      keepDraft(null);
      dialogs.toast('Entry stored');
      onStored(entry);
    } catch (err) { setError(`Not stored: ${err.message}`); setBusy(''); }
  };
  const write = async () => {
    setBusy('ai'); setError('');
    try {
      const about = replyTo ? `This is a reply to entry #${replyTo.id} "${replyTo.title}":\n${replyTo.text.slice(0, 4000)}\n\n` : '';
      const a = await askLogbook({ task: 'draft', request: [draft.title, draft.text].filter(Boolean).join('\n').slice(0, 4000), facts: `${about}${start?.facts || ''}`.slice(0, 40000) });
      const before = draft;
      set({ title: replyTo ? draft.title : a.title || draft.title, text: a.text || draft.text, level: a.level || draft.level, tags: [...new Set([...draft.tags, ...a.tags])] });
      setAdvice({ text: a.reply || 'Read it before you store it.', before });
    } catch (err) { setError(err.message); } finally { setBusy(''); }
  };
  const cancel = async () => {
    const own = draft.title.trim() !== first.title.trim() || draft.text.trim() !== first.text.trim() || files.length > (start?.files?.length || 0);
    if (own && !await dialogs.confirm({ title: 'Throw away this entry?', message: 'What you wrote is not stored.', action: 'Throw away', danger: true })) return;
    keepDraft(null);
    onCancel();
  };
  useEffect(() => { if (cancelRef) cancelRef.current = cancel; });
  // Loaded after its dialog opened, so it takes the focus itself, behind the subject that is there already.
  const titleField = useRef(null);
  useEffect(() => { if (inDialog) { titleField.current.focus(); titleField.current.setSelectionRange(250, 250); } }, [inDialog]);
  const toggle = (key, name) => set({ [key]: draft[key].includes(name) ? draft[key].filter((n) => n !== name) : [...draft[key], name] });

  return (
    <form className={`lb-write${inDialog ? ' lb-write--dialog' : ''}`} onSubmit={store} aria-label={replyTo ? 'Reply' : 'New entry'}
      onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); add(e.clipboardData.files); } }}
      onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (e.dataTransfer.files.length) add(e.dataTransfer.files); }}>
      {!inDialog && <h2>{replyTo ? `Reply to #${replyTo.id}` : 'New entry'}</h2>}
      <label className="lb-field">Title<input ref={titleField} className="search-input" autoFocus={!replyTo} value={draft.title} maxLength={250} onChange={(e) => set({ title: e.target.value })} /></label>
      <div className="lb-field">
        <div className="lb-field-top">
          <label htmlFor="lb-text">Text</label>
          <div className="snp-switch" role="group" aria-label="Text or preview">
            <button type="button" aria-pressed={!preview} onClick={() => setPreview(false)}>Write</button>
            <button type="button" aria-pressed={preview} onClick={() => setPreview(true)}>Preview</button>
          </div>
        </div>
        {preview ? <div className="lb-preview"><Markdown text={draft.text || '*Nothing written yet*'} /></div>
          : <textarea id="lb-text" className="search-input" rows={11} autoFocus={Boolean(replyTo)} value={draft.text} onChange={(e) => set({ text: e.target.value })} placeholder="What you saw, what you did, what is open. Markdown works, and pictures can be pasted here." />}
      </div>
      {advice && <p className="snp-remark" role="status"><Sparkles size={13} aria-hidden="true" /> Written by the assistant. {advice.text} <button type="button" className="lb-link" onClick={() => { setDraft(advice.before); setAdvice(''); }}>Back to my own text</button></p>}
      <fieldset className="lb-chips"><legend>Logbook</legend>{choices.logbooks.map((n) => <label key={n}><input type="checkbox" checked={draft.logbooks.includes(n)} onChange={() => toggle('logbooks', n)} />{n}</label>)}</fieldset>
      {choices.tags.length > 0 && <fieldset className="lb-chips"><legend>Tags</legend>{choices.tags.map((n) => <label key={n}><input type="checkbox" checked={draft.tags.includes(n)} onChange={() => toggle('tags', n)} />{n}</label>)}</fieldset>}
      {choices.levels.length > 0 && <label className="lb-field lb-field--short">Level<select className="search-input" value={draft.level} onChange={(e) => set({ level: e.target.value })}>{choices.levels.map((l) => <option key={l}>{l}</option>)}</select></label>}
      <FilePictures files={files} onRemove={(f) => setFiles(files.filter((x) => x !== f))} />
      {error && <p className="opib-bad" role="alert">{error}</p>}
      <div className="snp-actions">
        <button type="submit" className="bl-btn bl-btn--primary" disabled={Boolean(busy) || !draft.title.trim() || !draft.logbooks.length} title={!draft.title.trim() ? 'Give it a title' : !draft.logbooks.length ? 'Choose a logbook' : undefined}>{busy === 'store' ? 'Storing…' : 'Store in the logbook'}</button>
        <button type="button" className="bl-btn" disabled={Boolean(busy)} onClick={() => picker.current.click()}><Paperclip size={14} aria-hidden="true" /> Add files</button>
        {ai?.enabled && <button type="button" className="bl-btn" disabled={Boolean(busy) || !(draft.title.trim() || draft.text.trim() || start?.facts)} onClick={write} title="The assistant turns your notes into an entry. You can change it before storing"><Sparkles size={14} aria-hidden="true" /> {busy === 'ai' ? 'Writing…' : 'Write it from my notes'}</button>}
        <button type="button" className="bl-btn" disabled={Boolean(busy)} onClick={cancel}>Cancel</button>
        <input ref={picker} type="file" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
      </div>
    </form>
  );
}
