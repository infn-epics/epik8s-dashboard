/** Backend calls behind the Logbook page (k8s-backend/logbook.js), and entries started on other pages. */
import { askModel, call, opiBackend } from './opiApi.js';
import { getAccessToken } from './oidc.js';

const AT = '/api/v1/logbook';

/** { enabled, reason, ai: { enabled, reason, models } } */
export async function logbookStatus() {
  const off = (reason) => ({ enabled: false, reason, ai: { enabled: false, reason, models: [] } });
  if (!opiBackend()) return off('The logbook needs the backend');
  try { return await call(AT); } catch (e) {
    if (e.status === 404) return off('This backend has no logbook yet: update it');
    if (e.status === 401 || e.status === 403) return off(e.status === 401 ? 'Sign in to read the logbook' : e.message);
    throw e;
  }
}

export const logbookChoices = () => call(`${AT}/choices`);
export const searchEntries = (query, signal) => call(`${AT}/entries?${new URLSearchParams(Object.entries(query).filter(([, v]) => v !== '' && v != null))}`, { signal });
export const readConversation = (id, signal) => call(`${AT}/entries/${id}`, { signal });
export const writeEntry = (entry) => call(`${AT}/entries`, { method: 'POST', body: JSON.stringify(entry) });
export const askLogbook = (body, options) => askModel(`${AT}/ai`, body, options);

/** An attachment as a Blob: the login goes in a header, so it cannot be a plain address. */
export async function readFile(id, name, signal) {
  const token = getAccessToken();
  const res = await fetch(`${opiBackend()}${AT}/entries/${id}/files/${encodeURIComponent(name)}`, { signal, headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || `The backend answered ${res.status}`);
  return res.blob();
}

export const MAX_FILES_BYTES = 7e6;

/** File or Blob → { name, type, data } as the backend takes it. */
export const encodeFile = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onerror = () => reject(new Error(`${file.name} cannot be read`));
  reader.onload = () => resolve({ name: file.name, type: file.type, data: String(reader.result).split(',')[1] || '' });
  reader.readAsDataURL(file);
});

/** Olog's own way to write a moment, in UTC (send tz=UTC with it). */
export const stamp = (ms) => new Date(ms).toISOString().slice(0, 23).replace('T', ' ');

// ── An entry started on another page: { title, text, facts, files } ──
let started = null;
/** Keep it until the Logbook page opens; `facts` is what the assistant may use. */
export function startEntry(entry) {
  started = entry;
  const kept = [...new URLSearchParams(window.location.search)].filter(([k]) => k === 'backend' || k === 'values');
  return `/logbook?${new URLSearchParams([...kept, ['write', '1']])}`;
}
export function takeStarted() { const e = started; started = null; return e; }

/** What was typed survives a reload or a new login, in this tab only. Files do not. */
const DRAFT = 'epik8s-logbook-draft';
export const keepDraft = (draft) => { try { if (draft) sessionStorage.setItem(DRAFT, JSON.stringify(draft)); else sessionStorage.removeItem(DRAFT); } catch { /* private window */ } };
export const keptDraft = () => { try { return JSON.parse(sessionStorage.getItem(DRAFT)); } catch { return null; } };
