/**
 * Which display the home button opens. The first of these that exists:
 *   1. the one this person chose ("Use as my launcher"),
 *   2. the one of the beamline: `dashboard.launcher` in the values file,
 *   3. Launcher.bob in the display folder, or any file with a name like that.
 */
const PREFIX = 'epik8s-opi-launcher:';
export const launcherKey = (config) => `${PREFIX}${config?.beamline || config?.namespace || 'default'}`;

/** A path as written by a person, with or without the display folder in front, as it is in the list. */
export function findDisplay(tree, path) {
  if (typeof path !== 'string') return null;
  const p = path.trim().replace(/^(\.?\/)+/, '');
  if (!p) return null;
  return [p, `${tree.root}/${p}`].find((f) => tree.files.includes(f)) || null;
}

/** The choice of this person: { file, macros }, or null. */
export function readMine(storage, key) {
  try {
    const v = JSON.parse(storage.getItem(key));
    if (typeof v?.file !== 'string') return null;
    const macros = Object.fromEntries(Object.entries(v.macros || {}).filter(([, x]) => typeof x === 'string'));
    return { file: v.file, macros };
  } catch { return null; }
}

/** Remember a choice, or with null forget it. Throws when the browser refuses. */
export function writeMine(storage, key, choice) {
  if (choice) storage.setItem(key, JSON.stringify({ file: choice.file, macros: choice.macros || {} }));
  else storage.removeItem(key);
}

/** The values a display was opened with, without those that differ at every opening. */
export const lasting = (macros = {}) => Object.fromEntries(Object.entries(macros).filter(([k]) => k !== 'DID' && k !== 'DNAME'));
const same = (a, b) => JSON.stringify(Object.entries(lasting(a)).sort()) === JSON.stringify(Object.entries(lasting(b)).sort());
export const isMine = (mine, tab) => Boolean(mine && tab && mine.file === tab.file && same(mine.macros, tab.macros));

/** { file, macros, from: 'mine' | 'beamline' | 'name', lost }: `lost` names a wanted display that does not exist. Null when there is none. */
export function chooseLauncher(tree, { mine, beamline } = {}) {
  if (!tree) return null;
  const lost = [];
  const own = mine && findDisplay(tree, mine.file);
  if (own) return { file: own, macros: mine.macros || {}, from: 'mine', lost: null };
  if (mine) lost.push(mine.file);
  const site = findDisplay(tree, beamline);
  if (site) return { file: site, macros: {}, from: 'beamline', lost: lost[0] || null };
  if (beamline) lost.push(String(beamline));
  const file = findDisplay(tree, 'Launcher.bob') || tree.files.find((f) => /launcher\.bob$/i.test(f));
  return file ? { file, macros: {}, from: 'name', lost: lost[0] || null } : null;
}
