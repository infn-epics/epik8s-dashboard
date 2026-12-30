/**
 * The settings of this browser that follow a person to their account, as separate entries.
 *
 * What is personal and harmless is listed here. Everything else stays in the browser on purpose: Git and
 * login tokens, access keys, server addresses and what depends on this computer (microphone).
 *
 * An entry is named by a JSON path, ["<storage key>", ...names]. Keys that hold many named things
 * (presets, layouts) give one entry per name, so that two browsers can each add their own.
 */
const PLAIN = ['epik8s-theme', 'epik8s-instr-layout-mode', 'epik8s-files-root', 'epik8s-active-dashboard', 'epik8s-camera-config:current', 'epik8s-custom-glyphs'];
const PLAIN_PREFIX = ['epik8s-layout:', 'epik8s-opi-launcher:'];
/** key -> how many levels of names it has */
const depthOf = (key) => ({ 'epik8s-camera-config:presets': 1, 'epik8s-beamline-last-layout': 1, 'epik8s-ai-model': 1, 'epik8s-beamline-layouts': 2 }[key] ?? (key.startsWith('epik8s-presets:') ? 1 : 0));
const isSetting = (key) => PLAIN.includes(key) || PLAIN_PREFIX.some((p) => key.startsWith(p)) || depthOf(key) > 0;

const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const keysOf = (storage) => Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter(isSetting).sort();

function parseMap(raw) {
  try { const v = JSON.parse(raw); return isMap(v) ? v : null; } catch { return null; }
}

/** All settings of the browser: { path: value }. */
export function readSettings(storage) {
  const out = {};
  for (const key of keysOf(storage)) {
    const raw = storage.getItem(key);
    const depth = depthOf(key);
    if (!depth) { out[JSON.stringify([key])] = raw; continue; }
    (function walk(node, path) {
      for (const [name, value] of Object.entries(node || {})) {
        if (path.length < depth) { if (isMap(value)) walk(value, [...path, name]); } else out[JSON.stringify([...path, name])] = value;
      }
    })(parseMap(raw), [key]);
  }
  return out;
}

/** Whether a missing entry was really deleted: a map that is gone or damaged says nothing about its names. */
export function isDeletion(storage, path) {
  const [key] = JSON.parse(path);
  return !depthOf(key) || parseMap(storage.getItem(key)) !== null;
}

/** Write one setting, or with undefined remove it. Throws when the browser refuses. Ignores names not listed above. */
export function writeSetting(storage, path, value) {
  let names;
  try { names = JSON.parse(path); } catch { return; }
  const [key, ...rest] = Array.isArray(names) ? names : [];
  if (typeof key !== 'string' || !isSetting(key) || rest.length !== depthOf(key) || rest.includes('__proto__')) return;
  if (!rest.length) {
    if (value === undefined) storage.removeItem(key); else if (typeof value === 'string') storage.setItem(key, value);
    return;
  }
  const map = parseMap(storage.getItem(key)) || {};
  let node = map;
  for (const name of rest.slice(0, -1)) node = Object.hasOwn(node, name) && isMap(node[name]) ? node[name] : (node[name] = {});
  if (value === undefined) delete node[rest.at(-1)]; else node[rest.at(-1)] = value;
  storage.setItem(key, JSON.stringify(map));
}

/** A cheap way to see that something changed since the last look. */
export const settingsStamp = (storage) => keysOf(storage).map((k) => `${k}=${storage.getItem(k)}`).join('\n');
