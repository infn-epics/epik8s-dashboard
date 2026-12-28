/** Keeps the conversation with Argus in the person's account: what was said before is there again on opening. */
import { useCallback, useEffect, useRef } from 'react';
import { useAccount } from '../context/AccountContext.jsx';
import { mergeTranscripts, readChat, saveChat } from '../services/savedChats.js';

const ID = 'argus';
const AFTER = 3000;
const opened = new Set(); // the console and the Argus page can show the conversation at the same time
const spoken = (history) => history.filter((e) => !e.error).map(({ role, text, ts }) => ({ role, text, ts }));

/** Returns `forget()`, or null when nothing is saved. */
export function useSavedTranscript(history, setHistory) {
  const { mode, account } = useAccount();
  const on = mode === 'account' && !!account;
  const saved = useRef(null); // { rev, count, entries } once the old conversation is loaded

  useEffect(() => {
    if (!on) return undefined;
    let here = true;
    saved.current = null;
    readChat(ID).then((item) => {
      if (!here) return;
      const entries = item?.data?.entries || [];
      saved.current = { rev: item?.rev ?? null, entries };
      setHistory((now) => mergeTranscripts(entries, now));
    }).catch((e) => console.warn('[Argus] conversation not loaded:', e.message));
    return () => { here = false; };
  }, [on, account, setHistory]);

  useEffect(() => {
    if (!on || !saved.current) return undefined;
    const lines = spoken(history);
    if (JSON.stringify(lines) === JSON.stringify(saved.current.entries)) return undefined;
    const timer = setTimeout(() => {
      saveChat(ID, { name: 'Argus', entries: lines.slice(-300) }, saved.current.rev, (theirs, ours) => ({ ...ours, entries: mergeTranscripts(theirs.entries || [], ours.entries) }))
        .then(({ rev, data }) => {
          saved.current = { rev, entries: data.entries };
          if (data.entries.length > lines.length) setHistory((now) => mergeTranscripts(data.entries, now)); // said in another window
        })
        .catch((e) => console.warn('[Argus] conversation not saved:', e.message));
    }, AFTER);
    return () => clearTimeout(timer);
  }, [on, history, setHistory]);

  const forget = useCallback(async () => {
    const { rev } = await saveChat(ID, { name: 'Argus', entries: [] }, saved.current?.rev ?? null);
    opened.forEach((empty) => empty(rev));
  }, []);
  useEffect(() => {
    const empty = (rev) => { saved.current = { rev, entries: [] }; setHistory([]); };
    opened.add(empty);
    return () => opened.delete(empty);
  }, [setHistory]);
  return on ? forget : null;
}
