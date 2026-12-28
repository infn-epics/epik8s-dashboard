/**
 * Dashboard persistence — localStorage + JSON export/import.
 *
 * Stores dashboards under "epik8s-dashboards", or "epik8s-dashboards@<account>" while somebody is
 * logged in and the backend saves dashboards: accountSync.js keeps that copy equal to the account.
 * Each dashboard is a full JSON object with widgets and layout.
 */

const STORAGE_KEY = 'epik8s-dashboards';
const ACTIVE_KEY = 'epik8s-active-dashboard';

let account = null;
const listeners = new Set();
const dashboardsKey = (a = account) => (a ? `${STORAGE_KEY}@${a}` : STORAGE_KEY);
const deletedKey = () => `${STORAGE_KEY}-deleted@${account}`;

/** Hear about changes: `fn('local')` for the user's own, `fn('account')` for those that come from the account. */
export function subscribeDashboards(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const tell = (origin) => listeners.forEach((fn) => fn(origin));

if (typeof window !== 'undefined') window.addEventListener('storage', (e) => { if (e.key === dashboardsKey()) tell('account'); }); // another tab

/** Use the dashboards of an account, or with null those of this browser. */
export function setDashboardAccount(id) {
  if (account === id) return;
  account = id;
  tell('account');
}

function readAll(key = dashboardsKey()) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeAll(dashboards) {
  try {
    localStorage.setItem(dashboardsKey(), JSON.stringify(dashboards));
    return true;
  } catch {
    console.warn('[DashboardStorage] Storage full');
    return false;
  }
}

// ─── For accountSync.js: the copy in this browser, without marking it as changed by the user ───

export const cachedDashboards = () => readAll();
/** Dashboards made in this browser without an account. */
export const browserDashboards = () => Object.values(readAll(STORAGE_KEY));

/** Put (or with null remove) a dashboard as it is. False when the browser refuses to store it. */
export function putCachedDashboard(id, dashboard) {
  const all = readAll();
  if (dashboard) all[id] = dashboard; else delete all[id];
  return writeAll(all);
}
export const announceDashboards = () => tell('account');

/** Ids the user deleted here and the account does not know about yet. */
export function deletedDashboards() {
  try { return JSON.parse(localStorage.getItem(deletedKey()) || '[]'); } catch { return []; }
}
export function setDeletedDashboards(ids) {
  try {
    if (ids.length) localStorage.setItem(deletedKey(), JSON.stringify(ids)); else localStorage.removeItem(deletedKey());
  } catch { /* storage full: the dashboard comes back from the account */ }
}
export function forgetCachedDashboards(id) {
  localStorage.removeItem(dashboardsKey(id));
  localStorage.removeItem(`${STORAGE_KEY}-deleted@${id}`);
}

/** Get all dashboards as an array, sorted by updatedAt desc. */
export function listDashboards() {
  const all = readAll();
  return Object.values(all).sort(
    (a, b) => new Date(b.updatedAt) - new Date(a.updatedAt),
  );
}

/** Get a single dashboard by id. */
export function getDashboard(id) {
  return readAll()[id] || null;
}

/** Save (create or update) a dashboard. */
export function saveDashboard(dashboard) {
  const all = readAll();
  all[dashboard.id] = { ...dashboard, updatedAt: new Date().toISOString() };
  writeAll(all);
  tell('local');
}

/** Delete a dashboard. */
export function deleteDashboard(id) {
  const all = readAll();
  delete all[id];
  writeAll(all);
  if (account) setDeletedDashboards([...new Set([...deletedDashboards(), id])]);
  // Clear active if deleted
  if (getActiveDashboardId() === id) {
    setActiveDashboardId(null);
  }
  tell('local');
}

/** Get the active (last-viewed) dashboard id. */
export function getActiveDashboardId() {
  try {
    return localStorage.getItem(ACTIVE_KEY) || null;
  } catch {
    return null;
  }
}

/** Set the active dashboard id. */
export function setActiveDashboardId(id) {
  try {
    if (id) localStorage.setItem(ACTIVE_KEY, id);
    else localStorage.removeItem(ACTIVE_KEY);
  } catch { /* ignore */ }
}

/**
 * Export a dashboard as a downloadable JSON file.
 */
export function exportDashboard(dashboard) {
  const json = JSON.stringify(dashboard, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${dashboard.name.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Import a dashboard from a JSON file.
 * Returns the parsed dashboard object (caller should save it).
 * @param {File} file
 * @returns {Promise<Object>}
 */
export function importDashboard(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(reader.result);
        if (!data.id || !data.name || !Array.isArray(data.widgets)) {
          reject(new Error('Invalid dashboard JSON: missing id, name, or widgets'));
          return;
        }
        resolve(data);
      } catch (e) {
        reject(new Error(`Failed to parse JSON: ${e.message}`));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsText(file);
  });
}

/**
 * Export all dashboards as a single JSON file.
 */
export function exportAllDashboards() {
  const all = listDashboards();
  const json = JSON.stringify(all, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'epik8s-dashboards.json';
  a.click();
  URL.revokeObjectURL(url);
}
