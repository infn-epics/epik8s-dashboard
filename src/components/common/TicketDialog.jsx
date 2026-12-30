/** A new ticket: in the beamline's workspace of the knowledge hub, or as an issue in its Git repository where there is no hub. */
import { useEffect, useRef, useState } from 'react';
import { ExternalLink, Paperclip } from 'lucide-react';
import { Modal, useDialogs } from '../ui/Dialogs.jsx';
import { createHubTicket, hubStatus } from '../../services/hubTickets.js';
import { encodeFile, MAX_FILES_BYTES } from '../../services/logbookApi.js';
import CreateTicketModal from './CreateTicketModal.jsx';
import FilePictures from './FilePictures.jsx';
import '../../styles/opi.css';
import '../../styles/tools.css';

const KIND = { Bug: 'Something is wrong', Task: 'Something to do' };
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

function HubTicket({ status, start, onClose, onStored }) {
  const dialogs = useDialogs();
  const first = { title: start?.draft?.title || '', text: start?.draft?.text || '', kind: status.kinds[0] || '', priority: '' };
  const [draft, setDraft] = useState(first);
  const [files, setFiles] = useState(start?.files || []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [made, setMade] = useState(null);
  const picker = useRef(null);
  const set = (part) => setDraft((d) => ({ ...d, ...part }));

  const add = (list) => {
    const all = [...files];
    for (const f of list) {
      let { name } = f;
      for (let n = 2; all.some((x) => x.name === name); n += 1) name = f.name.replace(/(\.[^.]*)?$/, `-${n}$1`);
      all.push(name === f.name ? f : new File([f], name, { type: f.type }));
    }
    if (all.length > 10) { setError('At most 10 files'); return; }
    if (all.reduce((n, f) => n + f.size, 0) > MAX_FILES_BYTES) { setError(`The files are larger than ${MAX_FILES_BYTES / 1e6} MB together`); return; }
    setError(''); setFiles(all);
  };
  const store = async (e) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const answer = await createHubTicket({ title: draft.title, description: draft.text.trim(), kind: draft.kind, priority: draft.priority, labels: ['dashboard'], files: await Promise.all(files.map(encodeFile)) });
      setMade(answer);
      onStored?.(answer.ticket);
    } catch (err) { setError(`Not opened: ${err.message}`); setBusy(false); }
  };
  const close = async () => {
    const changed = !made && (draft.title.trim() !== first.title.trim() || draft.text.trim() !== first.text.trim() || files.length > (start?.files?.length || 0));
    if (busy && !made) return;
    if (changed && !await dialogs.confirm({ title: 'Throw away this ticket?', message: 'What you wrote is not stored.', action: 'Throw away', danger: true })) return;
    onClose();
  };

  if (made) {
    return (
      <Modal title="Ticket opened" onClose={onClose} footer={<button type="button" className="bl-btn bl-btn--primary" data-autofocus onClick={onClose}>Close</button>}>
        <p>{made.ticket.key && <b>{made.ticket.key} </b>}{made.ticket.title}</p>
        {made.ticket.link && <p><a className="lb-link" href={made.ticket.link} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} aria-hidden="true" /> Look at it in the knowledge hub</a></p>}
        {made.missing.length > 0 && <div className="snp-remark snp-remark--bad" role="alert">The ticket is there, but not {made.missing.length === 1 ? 'this file' : 'these files'}:<ul>{made.missing.map((m) => <li key={m.name}>{m.name}: {m.reason}</li>)}</ul></div>}
      </Modal>
    );
  }
  return (
    <Modal title={`New ticket in ${status.workspace}`} wide onClose={close}>
      <form className="lb-write lb-write--dialog" onSubmit={store}
        onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); add(e.clipboardData.files); } }}
        onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (e.dataTransfer.files.length) add(e.dataTransfer.files); }}>
        <label className="lb-field">Title<input className="search-input" data-autofocus value={draft.title} maxLength={250} onChange={(e) => set({ title: e.target.value })} placeholder="What is wrong, or what has to be done" /></label>
        <label className="lb-field">Text<textarea className="search-input" rows={8} value={draft.text} onChange={(e) => set({ text: e.target.value })} /></label>
        <div className="lb-row">
          {status.kinds.length > 0 && <label className="lb-field">Kind<select className="search-input" value={draft.kind} onChange={(e) => set({ kind: e.target.value })}>{status.kinds.map((k) => <option key={k} value={k}>{KIND[k] || k}</option>)}</select></label>}
          <label className="lb-field">Priority<select className="search-input" value={draft.priority} onChange={(e) => set({ priority: e.target.value })}><option value="">Not set</option>{status.priorities.map((p) => <option key={p} value={p}>{capital(p)}</option>)}</select></label>
        </div>
        <FilePictures files={files} onRemove={(f) => setFiles(files.filter((x) => x !== f))} />
        {error && <p className="opib-bad" role="alert">{error}</p>}
        <div className="snp-actions">
          <button type="submit" className="bl-btn bl-btn--primary" disabled={busy || !draft.title.trim()} title={draft.title.trim() ? undefined : 'Give it a title'}>{busy ? 'Opening…' : 'Open the ticket'}</button>
          <button type="button" className="bl-btn" disabled={busy} onClick={() => picker.current.click()}><Paperclip size={14} aria-hidden="true" /> Add files</button>
          <button type="button" className="bl-btn" disabled={busy} onClick={close}>Cancel</button>
          <input ref={picker} type="file" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
        </div>
      </form>
    </Modal>
  );
}

/** `start` = { draft: { title, text }, files, about }; `status` when the caller has it already (hubStatus). */
export default function TicketDialog({ status: known, start, onClose, onStored }) {
  const [status, setStatus] = useState(known || null);
  useEffect(() => { if (!known) hubStatus().then(setStatus, (e) => setStatus({ configured: true, enabled: false, reason: e.message })); }, [known]);
  if (!status) return null;
  if (!status.configured) return <CreateTicketModal onClose={onClose} initial={{ title: start?.draft?.title, description: start?.draft?.text?.trim() }} initialFiles={start?.files} />;
  if (!status.enabled) return <Modal title="Tickets are not available" onClose={onClose}><p>{status.reason}</p></Modal>;
  return <HubTicket status={status} start={start} onClose={onClose} onStored={onStored} />;
}
