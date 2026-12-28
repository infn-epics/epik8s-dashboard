/** Browser storage of the layout editor: named layouts per beamline and custom glyphs. */
import { SETTINGS_EVENT } from '../../../services/accountSync.js';

// ─── Layout persistence (multi-layout) ──────────────────────────────────
const LS_LAYOUTS_KEY = 'epik8s-beamline-layouts';

function getAllLayouts(beamline) {
  try {
    const all = JSON.parse(localStorage.getItem(LS_LAYOUTS_KEY) || '{}');
    return all[beamline] || {};
  } catch { return {}; }
}

export function listLayouts(beamline) {
  const layouts = getAllLayouts(beamline);
  return Object.entries(layouts).map(([name, data]) => ({
    name,
    createdAt: data.createdAt,
    updatedAt: data.updatedAt,
    nodeCount: (data.nodes || []).length,
  })).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export function loadNamedLayout(beamline, name) {
  const layouts = getAllLayouts(beamline);
  return layouts[name] || null;
}

/** Save a layout, with the beam model it came from if any. Returns false when the browser refuses (storage full or blocked). */
export function saveNamedLayout(beamline, name, { nodes, edges, model = null, gitRef = null, gitDirty = true }) {
  try {
    const all = JSON.parse(localStorage.getItem(LS_LAYOUTS_KEY) || '{}');
    if (!all[beamline]) all[beamline] = {};
    const existing = all[beamline][name];
    all[beamline][name] = {
      nodes, edges, ...(model ? { model } : {}), gitRef, gitDirty,
      createdAt: existing?.createdAt || Date.now(),
      updatedAt: Date.now(),
    };
    localStorage.setItem(LS_LAYOUTS_KEY, JSON.stringify(all));
    return true;
  } catch {
    return false;
  }
}

/** `name`, or `name 2`, `name 3`… when a layout already has it. */
export function freeLayoutName(beamline, name) {
  const taken = getAllLayouts(beamline);
  let free = name;
  for (let n = 2; Object.hasOwn(taken, free); n++) free = `${name} ${n}`;
  return free;
}

const LS_LAST_KEY = 'epik8s-beamline-last-layout';

export function lastLayoutName(beamline) {
  try {
    const name = JSON.parse(localStorage.getItem(LS_LAST_KEY) || '{}')[beamline];
    return name && Object.hasOwn(getAllLayouts(beamline), name) ? name : null;
  } catch { return null; }
}

export function rememberLayoutName(beamline, name) {
  try {
    const all = JSON.parse(localStorage.getItem(LS_LAST_KEY) || '{}');
    localStorage.setItem(LS_LAST_KEY, JSON.stringify({ ...all, [beamline]: name }));
  } catch { /* only a convenience */ }
}

export function deleteNamedLayout(beamline, name) {
  try {
    const all = JSON.parse(localStorage.getItem(LS_LAYOUTS_KEY) || '{}');
    if (all[beamline]) {
      delete all[beamline][name];
      localStorage.setItem(LS_LAYOUTS_KEY, JSON.stringify(all));
    }
  } catch { /* ignore */ }
}

export function renameNamedLayout(beamline, oldName, newName) {
  try {
    const all = JSON.parse(localStorage.getItem(LS_LAYOUTS_KEY) || '{}');
    if (all[beamline]?.[oldName]) {
      all[beamline][newName] = { ...all[beamline][oldName], updatedAt: Date.now() };
      delete all[beamline][oldName];
      localStorage.setItem(LS_LAYOUTS_KEY, JSON.stringify(all));
    }
  } catch { /* ignore */ }
}

// ─── Custom glyph persistence ───────────────────────────────────────────
const LS_CUSTOM_GLYPHS_KEY = 'epik8s-custom-glyphs';

export let customGlyphs = [];
const readGlyphs = () => { try { customGlyphs = JSON.parse(localStorage.getItem(LS_CUSTOM_GLYPHS_KEY) || '[]'); } catch { /* ignore */ } };
readGlyphs();
if (typeof window !== 'undefined') window.addEventListener(SETTINGS_EVENT, readGlyphs);

export function saveCustomGlyphs(glyphs) {
  customGlyphs = glyphs;
  localStorage.setItem(LS_CUSTOM_GLYPHS_KEY, JSON.stringify(glyphs));
}
