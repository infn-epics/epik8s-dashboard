/**
 * Keeps the dashboards and settings of this browser equal to those saved in the person's account.
 *
 * The browser copy is what the app works with, so everything works offline and is saved later.
 * Rules, in the order of what they protect:
 *  - A dashboard changed here and elsewhere is kept twice, under two names.
 *  - A dashboard leaves the account only when the user deletes it, not when a browser lost it.
 *  - What one person did in a browser does not get into the account of the next one.
 *  - Of two values of one setting, the later one stays.
 */
import {
  announceDashboards, browserDashboards, cachedDashboards, deletedDashboards, forgetCachedDashboards, putCachedDashboard, setDeletedDashboards,
} from './dashboardStorage.js';
import { isDeletion, readSettings, writeSetting } from './browserSettings.js';
import { generateId } from '../models/dashboard.js';

const stateKey = (account) => `epik8s-account:${account}`;
const OWNER_KEY = 'epik8s-account-owner'; // whose settings the browser holds
export const SETTINGS_EVENT = 'epik8s:settings';

/** Short fingerprint of a value (cyrb53). */
export function print(value) {
  const s = JSON.stringify(value) ?? '';
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${s.length}-${(4294967296 * (2097151 & b) + (a >>> 0)).toString(36)}`;
}
/** Opening a dashboard saves it again with a new date only: that is no change. */
const printDashboard = ({ updatedAt: _date, ...d }) => print(d);

const EMPTY = { dashboards: {}, settings: { rev: null, known: {} }, offered: [] };
export function readState(account) {
  try { return { ...structuredClone(EMPTY), ...JSON.parse(localStorage.getItem(stateKey(account)) || '{}') }; } catch { return structuredClone(EMPTY); }
}
export const hasState = (account) => localStorage.getItem(stateKey(account)) !== null;
/** When this fails the next round compares everything with the account again. */
function writeState(account, state) {
  try { localStorage.setItem(stateKey(account), JSON.stringify(state)); } catch { console.warn('[Account] Storage full'); }
}

const isConflict = (e) => e.status === 409;
/** The backend cannot be reached or refuses everybody: no use in trying the next item. */
const isDown = (e) => !e.status || e.status === 401 || e.status === 403 || e.status === 503;

// ─── Dashboards ───────────────────────────────────────────────────────────

async function syncDashboards({ account, api, items, say }) {
  const problems = [];
  const remote = new Map(items.filter((i) => i.kind === 'dashboards').map((i) => [i.id, i]));
  const state = readState(account);
  const recs = state.dashboards;
  let shown = false;
  const save = () => { const now = readState(account); writeState(account, { ...now, dashboards: recs }); };

  const pull = async (id, seen) => {
    const item = await api.read('dashboards', id).catch((e) => { if (e.status === 404) return null; throw e; }); // just deleted
    if (!item) return;
    const { rev, data } = item;
    const here = cachedDashboards()[id];
    if ((here ? printDashboard(here) : null) !== seen) return; // edited while it was loading: next time
    if (!Array.isArray(data?.widgets)) { problems.push('One dashboard in your account is damaged and was not loaded'); return; }
    const mine = { ...data, id };
    if (!putCachedDashboard(id, mine)) { problems.push(`This browser has no room for “${data.name}”`); return; }
    recs[id] = { rev, print: printDashboard(mine) };
    shown = true; save();
  };

  // Deleted here
  for (const id of deletedDashboards()) {
    try {
      if (remote.has(id) && recs[id] && !cachedDashboards()[id]) await api.remove('dashboards', id, recs[id].rev);
      remote.delete(id); delete recs[id];
    } catch (e) {
      if (!isConflict(e)) throw e;
      delete recs[id]; // changed elsewhere since: it comes back
    }
    setDeletedDashboards(deletedDashboards().filter((x) => x !== id));
    save();
  }

  for (const id of new Set([...remote.keys(), ...Object.keys(cachedDashboards())])) {
    const here = cachedDashboards()[id];
    const [rec, there] = [recs[id], remote.get(id)];
    const now = here ? printDashboard(here) : null;
    const changedHere = !!here && now !== rec?.print;
    try {
      if (!here) await pull(id, null);
      else if (!changedHere && there && there.rev !== rec.rev) await pull(id, now);
      else if (!changedHere && !there) { // deleted elsewhere
        putCachedDashboard(id, null); delete recs[id]; shown = true; save();
      } else if (changedHere) {
        try {
          const { rev } = await api.write('dashboards', id, here, there ? rec?.rev ?? null : null);
          recs[id] = { rev, print: now }; save();
        } catch (e) {
          if (!isConflict(e) || !e.body?.current) throw e;
          const { rev, data } = e.body.current;
          if (printDashboard({ ...data, id }) === now) { recs[id] = { rev, print: now }; save(); continue; }
          // Changed in both places: the account's version keeps its place, this one becomes a copy.
          const latest = cachedDashboards()[id] || here;
          const copy = { ...latest, id: generateId(), name: `${latest.name} (from this browser)` };
          if (!putCachedDashboard(copy.id, copy)) throw new Error('This browser has no room to keep both versions', { cause: e });
          const mine = { ...data, id };
          if (putCachedDashboard(id, mine)) recs[id] = { rev, print: printDashboard(mine) };
          shown = true; save();
          say(`“${latest.name}” was also changed elsewhere. Both versions are in the list.`);
          const saved = await api.write('dashboards', copy.id, copy, null);
          recs[copy.id] = { rev: saved.rev, print: printDashboard(copy) }; save();
        }
      }
    } catch (e) {
      if (isDown(e)) { if (shown) announceDashboards(); throw e; }
      problems.push(`“${here?.name || there?.name || id}” is not saved: ${e.message}`);
    }
  }
  if (shown) announceDashboards();
  return problems;
}

// ─── Settings ─────────────────────────────────────────────────────────────

/*
 * Saved as one item: { entries: { path: { t, v } | { t, gone: true } } }, t = when it was changed.
 * known[path] = { t, p, dirty?, v? }: p is the fingerprint of the value here. t = -1 marks a value that
 * belongs to somebody else who used this browser: it is not saved until it changes.
 */
async function syncSettings({ account, api, items, now }) {
  const state = readState(account).settings;
  const { known } = state;
  const there = items.find((i) => i.kind === 'settings' && i.id === 'browser');
  const owner = localStorage.getItem(OWNER_KEY);
  const mine = owner === account;
  const here = readSettings(localStorage);
  const later = (k) => Math.max(now(), (k?.t ?? 0) + 1); // also when another computer's clock is ahead

  if (state.rev && !there) { // the account was emptied: start again from what changes next
    state.rev = null;
    for (const p of Object.keys(known)) delete known[p];
    for (const [p, v] of Object.entries(here)) known[p] = { t: -1, p: print(v) };
  } else if (mine || !owner) {
    for (const [p, v] of Object.entries(here)) {
      const k = known[p];
      // What was here before the first login counts as old: the account's own value wins.
      if (k?.p !== print(v)) known[p] = { t: k || state.rev ? later(k) : 0, p: print(v), dirty: true, v };
    }
    if (mine) for (const [p, k] of Object.entries(known)) if (k.p && !(p in here) && isDeletion(localStorage, p)) known[p] = { t: later(k), p: null, dirty: true };
  } else {
    for (const [p, k] of Object.entries(known)) if (!k.dirty) delete known[p];
    for (const [p, v] of Object.entries(here)) if (!known[p]) known[p] = { t: -1, p: print(v) };
  }

  const dirty = () => Object.entries(known).filter(([, k]) => k.dirty);
  let applied = false;
  let remote = null;
  if (there && (there.rev !== state.rev || !mine || dirty().length)) remote = await api.read('settings', 'browser');

  const problems = [];
  for (let attempt = 0; ; attempt++) {
    const entries = remote?.data?.entries || {};
    const fresh = readSettings(localStorage);
    const taken = [];
    for (const [p, r] of Object.entries(entries)) {
      const k = known[p];
      if (k?.dirty && k.t > r.t) continue;
      if (!mine || k?.p !== (r.gone ? null : print(r.v))) {
        // Changed in the page while we were waiting: that is the latest, and the next round saves it.
        if (print(fresh[p]) !== print(here[p])) continue;
        try { writeSetting(localStorage, p, r.gone ? undefined : r.v); applied = true; } catch { problems.push('This browser has no room for all your settings'); }
      }
      taken.push([p, r.t]);
    }
    const after = readSettings(localStorage);
    for (const [p, t] of taken) { known[p] = { t, p: p in after ? print(after[p]) : null }; here[p] = after[p]; }
    if (!mine) for (const [p, k] of dirty()) { try { writeSetting(localStorage, p, k.v); applied = true; } catch { /* no room */ } }
    if (remote) state.rev = remote.rev;
    if (!dirty().length) break;
    const next = { ...entries };
    for (const [p, k] of dirty()) next[p] = k.p === null ? { t: k.t, gone: true } : { t: k.t, v: k.v };
    try {
      const { rev } = await api.write('settings', 'browser', { entries: next }, remote?.rev ?? null);
      state.rev = rev;
      for (const [p, k] of dirty()) known[p] = { t: k.t, p: k.p };
      break;
    } catch (e) {
      if (isConflict(e) && e.body?.current && attempt < 3) { remote = e.body.current; continue; }
      localStorage.setItem(OWNER_KEY, account);
      writeState(account, { ...readState(account), settings: state });
      if (applied) window.dispatchEvent(new Event(SETTINGS_EVENT));
      if (isDown(e)) throw e;
      return [...problems, `Settings are not saved: ${e.message}`];
    }
  }
  localStorage.setItem(OWNER_KEY, account);
  writeState(account, { ...readState(account), settings: state });
  if (applied) window.dispatchEvent(new Event(SETTINGS_EVENT));
  return [...new Set(problems)];
}

// ─── Together ─────────────────────────────────────────────────────────────

/** One round. Resolves with what could not be saved; throws when the backend is out of reach. */
export async function syncAccount({ account, api, say = () => {}, now = Date.now }) {
  const status = await api.status();
  if (!status.enabled) throw Object.assign(new Error(status.reason), { status: 503 });
  // Settings first: they name the dashboard to open.
  const settings = await syncSettings({ account, api, items: status.items, now });
  const dashboards = await syncDashboards({ account, api, items: status.items, say });
  return { problems: [...settings, ...dashboards], items: status.items };
}

/** Dashboards made in this browser without login that the person has not been asked about. */
export function dashboardsToOffer(account) {
  const { offered } = readState(account);
  const own = cachedDashboards();
  return browserDashboards().filter((d) => d?.id && !own[d.id] && !offered.includes(d.id));
}
export function answerOffer(account, dashboards, add) {
  if (add) for (const d of dashboards) if (!putCachedDashboard(d.id, d)) throw new Error('This browser has no room for them');
  const state = readState(account);
  writeState(account, { ...state, offered: [...new Set([...state.offered, ...dashboards.map((d) => d.id)])] });
  if (add) announceDashboards();
}

/** After logout: leave nothing of the person in the browser, unless it is not saved in the account yet. */
export function forgetAccount(account) {
  const { dashboards, settings } = readState(account);
  let all;
  try { all = JSON.parse(localStorage.getItem(`epik8s-dashboards@${account}`) || '{}'); } catch { return false; }
  if (Object.entries(all).some(([id, d]) => dashboards[id]?.print !== printDashboard(d))) return false;
  if (localStorage.getItem(`epik8s-dashboards-deleted@${account}`) || Object.values(settings.known).some((k) => k.dirty)) return false;
  forgetCachedDashboards(account);
  localStorage.removeItem(stateKey(account));
  return true;
}

/** After "delete everything": the account is empty, and so is its copy here. */
export function dropAccountCopy(account) {
  forgetCachedDashboards(account);
  const known = Object.fromEntries(Object.entries(readSettings(localStorage)).map(([p, v]) => [p, { t: -1, p: print(v) }]));
  writeState(account, { ...structuredClone(EMPTY), offered: browserDashboards().map((d) => d.id), settings: { rev: null, known } });
  announceDashboards();
}
