/**
 * The beamline's electronic logbook: search, read, write and reply (k8s-backend/logbook.js).
 * The assistant drafts, sums up and looks for similar problems; a person stores every entry and ticket.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ClipboardList, Download, History, NotebookPen, Paperclip, RefreshCw, Reply, Sparkles, TicketPlus } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import Composer from '../logbook/Composer.jsx';
import TicketDialog from '../common/TicketDialog.jsx';
import Markdown from '../common/Markdown.jsx';
import { Modal, useDialogs } from '../ui/Dialogs.jsx';
import { askLogbook, keptDraft, logbookChoices, logbookStatus, readConversation, readFile, searchEntries, stamp, takeStarted } from '../../services/logbookApi.js';
import { may } from '../../services/oidc.js';
import '../../styles/opi.css';
import '../../styles/softioc.css';
import '../../styles/tools.css';

const PAGE = 30;
const PERIODS = [['', 'Any time'], ['1', 'Last 24 hours'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['365', 'Last year']];
const when = (ms) => new Date(ms).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const isPicture = (f) => /^image\/(png|jpeg|gif|webp)$/.test(f.type) || /\.(png|jpe?g|gif|webp)$/i.test(f.name);

/** Fetched with the login, then shown from memory. */
function Attachment({ id, file }) {
  const dialogs = useDialogs();
  const [src, setSrc] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!isPicture(file)) return undefined;
    const stop = new AbortController();
    let url;
    readFile(id, file.name, stop.signal).then((b) => { url = URL.createObjectURL(b); setSrc(url); }, () => { if (!stop.signal.aborted) setFailed(true); });
    return () => { stop.abort(); if (url) URL.revokeObjectURL(url); };
  }, [id, file]);
  const save = async () => {
    try {
      const url = URL.createObjectURL(await readFile(id, file.name));
      const a = Object.assign(document.createElement('a'), { href: url, download: file.name });
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (e) { dialogs.toast(e.message, 'error'); }
  };
  return (
    <figure className="lb-file">
      {src && <img src={src} alt={file.name} />}
      <figcaption><button type="button" className="lb-link" onClick={save}><Download size={13} aria-hidden="true" /> {file.name}</button>{failed && <small> cannot be shown</small>}</figcaption>
    </figure>
  );
}

function Entry({ entry, open }) {
  return (
    <section className={`lb-entry${open ? ' lb-entry--open' : ''}`} aria-label={`Entry ${entry.id}`}>
      <h3>{entry.title}</h3>
      <p className="snp-note">#{entry.id}, {entry.author}, {when(entry.created)}{entry.modified ? `, changed ${when(entry.modified)}` : ''}</p>
      <p className="lb-tags">{entry.level && <span className={`sio-tag lb-level--${entry.level.toLowerCase().replace(/\W+/g, '-')}`}>{entry.level}</span>}{entry.logbooks.map((l) => <span key={l} className="sio-tag">{l}</span>)}{entry.tags.map((t) => <span key={t} className="sio-tag">#{t}</span>)}</p>
      <Markdown text={entry.text} />
      {entry.files.length > 0 && <div className="lb-attached">{entry.files.map((f) => <Attachment key={f.name} id={entry.id} file={f} />)}</div>}
    </section>
  );
}

function SummaryDialog({ onClose, onReady }) {
  const [hours, setHours] = useState(8);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const stop = useRef(null);
  useEffect(() => () => { stop.current?.abort(); stop.current = null; }, []);
  const run = async () => {
    const me = new AbortController();
    stop.current = me;
    setBusy(true); setError('');
    const to = Date.now();
    try { onReady(await askLogbook({ task: 'summary', from: to - hours * 3600e3, to }, { signal: me.signal })); } catch (e) { if (stop.current === me) { setError(e.message); setBusy(false); } }
  };
  return (
    <Modal title="Summary of a shift" onClose={onClose} footer={<><button type="button" className="bl-btn" onClick={onClose}>Cancel</button><button type="button" className="bl-btn bl-btn--primary" disabled={busy} onClick={run}>{busy ? 'Reading the entries…' : 'Write the summary'}</button></>}>
      <p>The assistant reads the entries of this time, and what was restored or changed through the dashboard. You can correct the summary before you store it.</p>
      <label className="lb-field lb-field--short">Time<select className="search-input" value={hours} disabled={busy} onChange={(e) => setHours(Number(e.target.value))}><option value={8}>Last 8 hours</option><option value={12}>Last 12 hours</option><option value={24}>Last 24 hours</option><option value={168}>Last 7 days</option></select></label>
      {error && <p className="opib-bad" role="alert">{error}</p>}
    </Modal>
  );
}

export default function LogbookView() {
  const { user, isAuthenticated } = useAuth();
  const dialogs = useDialogs();
  const [params, setParams] = useSearchParams();
  const [status, setStatus] = useState(null);
  const [choices, setChoices] = useState(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState({ query: '', days: '', logbooks: '', level: '', tags: '' });
  const [list, setList] = useState(null);      // { total, entries }
  const [loading, setLoading] = useState(false);
  const [talk, setTalk] = useState(null);      // { conversation, entry }
  const [writing, setWriting] = useState(null); // { start, replyTo }
  const [summing, setSumming] = useState(false);
  const [similar, setSimilar] = useState(null);
  const [ticket, setTicket] = useState(null);
  const search = useRef(null);
  const id = /^\d+$/.test(params.get('entry') || '') ? params.get('entry') : null;
  const ai = status?.ai;
  const mayWrite = may(user, 'logbook.write');

  const go = useCallback((entry) => setParams((p) => { p.delete('write'); if (entry == null) p.delete('entry'); else p.set('entry', entry); return p; }), [setParams]);

  useEffect(() => {
    let current = true;
    logbookStatus().then(async (s) => {
      const c = s.enabled ? await logbookChoices() : null;
      if (current) { setStatus(s); setChoices(c); }
    }).catch((e) => { if (current) { setStatus({ enabled: true }); setError(e.message); } });
    return () => { current = false; };
  }, [isAuthenticated]);

  const load = useCallback(async (from = 0) => {
    search.current?.abort();
    const me = new AbortController();
    search.current = me;
    setLoading(true); setError('');
    const { days, ...rest } = filter;
    try {
      const found = await searchEntries({ ...rest, query: rest.query.trim(), from: from || '', size: PAGE, ...(days ? { start: stamp(Date.now() - days * 86400e3), end: stamp(Date.now() + 60e3), tz: 'UTC' } : {}) }, me.signal);
      if (search.current === me) setList((l) => (from && l ? { total: found.total, entries: [...l.entries, ...found.entries.filter((e) => !l.entries.some((x) => x.id === e.id))] } : found));
    } catch (e) { if (search.current === me) setError(e.message); } finally { if (search.current === me) setLoading(false); }
  }, [filter]);
  useEffect(() => {
    if (!choices) return undefined;
    const t = setTimeout(() => load(), 250);
    return () => clearTimeout(t);
  }, [choices, load]);

  const [version, setVersion] = useState(0);
  useEffect(() => {
    setSimilar(null);
    if (!id || !choices) { setTalk(null); return undefined; }
    const stop = new AbortController();
    readConversation(id, stop.signal).then(setTalk, (e) => { if (!stop.signal.aborted) { setTalk(null); setError(e.message); } });
    return () => stop.abort();
  }, [id, choices, version]);

  // An entry begun on another page, or left behind by a reload or a new login.
  const picked = useRef(false);
  useEffect(() => {
    if (!choices || picked.current || !mayWrite) return;
    picked.current = true;
    const begun = takeStarted();
    if (begun) { setWriting({ start: { draft: { title: begun.title || '', text: begun.text || '' }, facts: begun.facts, files: begun.files } }); return; }
    const kept = keptDraft();
    if (!kept?.draft) { if (params.get('write')) setWriting({}); return; }
    const again = (replyTo) => { setWriting({ start: kept, replyTo }); dialogs.toast('This is the entry you had not stored. Add its files again', 'info'); };
    if (kept.replyTo == null) again(null); else readConversation(kept.replyTo).then((t) => again(t.entry), () => again(null));
  }, [choices, mayWrite]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (part) => setFilter((f) => ({ ...f, ...part }));
  const findSimilar = async () => {
    setSimilar({ busy: true });
    try { setSimilar(await askLogbook({ task: 'similar', entry: talk.entry.id, request: `${talk.entry.title}\n${talk.entry.text}`.slice(0, 4000) })); } catch (e) { setSimilar({ error: e.message }); }
  };
  const ticketFor = (entry, text) => setTicket({ title: entry.title, description: `${text ?? entry.text}\n\nLogbook entry #${entry.id}: ${window.location.origin}/logbook?entry=${entry.id}` });

  if (status && !status.enabled) return <div className="opi-page"><div className="opi-blank"><NotebookPen size={28} aria-hidden="true" /><h2>The logbook is not available here</h2><p>{status.reason}</p></div></div>;

  return (
    <div className="opi-page">
      <div className="opi-bar-top">
        <h1 className="opib-title">Logbook</h1>
        {list && <span className="opib-count">{list.total} {list.total === 1 ? 'entry' : 'entries'}</span>}
        <button type="button" className="ui-icon-btn" aria-label="Read again" title="Read again" onClick={() => load()}><RefreshCw size={16} className={loading ? 'ui-spin' : ''} /></button>
        {ai?.enabled && mayWrite && <button type="button" className="bl-btn" disabled={Boolean(writing)} onClick={() => setSumming(true)}><ClipboardList size={14} aria-hidden="true" /> Shift summary</button>}
        <button type="button" className="bl-btn bl-btn--primary" disabled={!choices || !mayWrite || Boolean(writing)} title={mayWrite ? undefined : 'Needs the role logbook.write'} onClick={() => setWriting({})}><NotebookPen size={14} aria-hidden="true" /> New entry</button>
      </div>
      <div className="opi-main sio-main">
        <nav className="opib-side lb-side" aria-label="Entries">
          <div className="sio-filter">
            <input type="search" className="search-input" placeholder="Words in the title or text" aria-label="Find entries" value={filter.query} onChange={(e) => set({ query: e.target.value })} />
            <div className="lb-filters">
              <select className="search-input" aria-label="Time" value={filter.days} onChange={(e) => set({ days: e.target.value })}>{PERIODS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
              <select className="search-input" aria-label="Logbook" value={filter.logbooks} onChange={(e) => set({ logbooks: e.target.value })}><option value="">All logbooks</option>{choices?.logbooks.map((n) => <option key={n}>{n}</option>)}</select>
              <select className="search-input" aria-label="Level" value={filter.level} onChange={(e) => set({ level: e.target.value })}><option value="">All levels</option>{choices?.levels.map((n) => <option key={n}>{n}</option>)}</select>
              <select className="search-input" aria-label="Tag" value={filter.tags} onChange={(e) => set({ tags: e.target.value })}><option value="">All tags</option>{choices?.tags.map((n) => <option key={n}>{n}</option>)}</select>
            </div>
          </div>
          <div className="sio-list">
            {error && <p className="snp-remark snp-remark--bad" role="alert">{error}</p>}
            <ul>
              {list?.entries.map((e) => (
                <li key={e.id}>
                  <button type="button" className="sio-row" aria-current={String(e.id) === id || undefined} onClick={() => go(e.id)}>
                    <span className="sio-row-name">{e.title || 'Without title'}</span>
                    <span className="sio-row-state">{e.files.length > 0 && <Paperclip size={12} aria-label="with files" />}{e.level && e.level !== choices.defaultLevel ? e.level : ''}</span>
                    <small>{when(e.created)}, {e.author}</small>
                  </button>
                </li>
              ))}
            </ul>
            {list && !list.entries.length && <p className="opi-empty">No entry matches. The search looks for whole words.</p>}
            {!list && !error && <p className="opi-empty">Reading the logbook…</p>}
            {list && list.entries.length < list.total && <p className="opi-empty"><button type="button" className="bl-btn" disabled={loading} onClick={() => load(list.entries.length)}>Older entries</button></p>}
          </div>
        </nav>
        <div className="opi-work lb-work">
          {writing ? (
            <Composer key={writing.replyTo?.id ?? 'new'} choices={choices} ai={ai} start={writing.start} replyTo={writing.replyTo} onCancel={() => { setWriting(null); go(id); }}
              onStored={(entry) => { setWriting(null); go(entry.id); setVersion((v) => v + 1); setTimeout(() => load(), 1200); }} />
          ) : talk ? (
            <article className="lb-talk">
              <div className="snp-actions">
                <button type="button" className="bl-btn" disabled={!mayWrite} onClick={() => setWriting({ replyTo: talk.entry })}><Reply size={14} aria-hidden="true" /> Reply</button>
                {ai?.enabled && mayWrite && <button type="button" className="bl-btn" disabled={similar?.busy} onClick={findSimilar}><History size={14} aria-hidden="true" /> {similar?.busy ? 'Reading earlier entries…' : 'Did this happen before?'}</button>}
                <button type="button" className="bl-btn" onClick={() => ticketFor(talk.entry)}><TicketPlus size={14} aria-hidden="true" /> Open a ticket</button>
              </div>
              {similar && !similar.busy && (
                <section className="snp-talk" aria-label="Assistant" aria-live="polite">
                  {similar.error ? <p className="opib-bad">{similar.error}</p> : (
                    <>
                      <p><Sparkles size={13} aria-hidden="true" /> {similar.reply}</p>
                      {similar.entries.length > 0 && <ul>{similar.entries.map(({ entry, why }) => <li key={entry.id}><button type="button" className="lb-link" onClick={() => go(entry.id)}>#{entry.id} {entry.title}</button>, {when(entry.created)}: {why}</li>)}</ul>}
                      {similar.ticket && <p>Suggested ticket: “{similar.ticket.title}” <button type="button" className="bl-btn" onClick={() => ticketFor({ ...talk.entry, title: similar.ticket.title }, similar.ticket.text)}>Look at it</button></p>}
                    </>
                  )}
                </section>
              )}
              {talk.conversation.map((e) => <Entry key={e.id} entry={e} open={talk.conversation.length > 1 && String(e.id) === id} />)}
            </article>
          ) : <div className="opi-blank"><NotebookPen size={28} aria-hidden="true" /><h2>Choose an entry</h2><p>You see it with its replies and pictures.</p></div>}
        </div>
      </div>
      {summing && <SummaryDialog onClose={() => setSumming(false)} onReady={(a) => {
        setSumming(false);
        setWriting({ start: { draft: { title: a.title, text: a.text } } });
        dialogs.toast(`Summary of ${a.read} of ${a.of} entries. ${a.reply}`, 'info');
      }} />}
      {ticket && <TicketDialog start={{ draft: { title: ticket.title, text: ticket.description } }} onClose={() => setTicket(null)} />}
    </div>
  );
}
