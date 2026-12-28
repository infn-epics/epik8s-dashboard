/** Display files, read through the backend. Paths are relative to the beamline repository root. */
import { deployedFiles, parseValues } from '../config/beamlineFiles.js';
import { loadConfiguration } from './devices.js';
import { parseDisplay } from './display.js';

const dirname = (p) => p.slice(0, p.lastIndexOf('/') + 1);

/** Path of `file` as written in the display `from`. Null when it leaves the repository; URLs come back unchanged. */
export function resolvePath(file, from = '') {
  const f = String(file || '').trim().replace(/\\/g, '/');
  if (!f) return null;
  if (/^[a-z]+:\/\//i.test(f)) return f;
  const out = [];
  for (const s of (f.startsWith('/') ? f : dirname(from) + f).split('/')) {
    if (s === '..') { if (!out.length) return null; out.pop(); } else if (s && s !== '.') out.push(s);
  }
  return out.join('/');
}

/**
 * @param {string} base        backend URL
 * @param {function} getToken  current access token, or null
 */
export function createOpiFiles(base, getToken = () => null, fetchFn = (...a) => fetch(...a)) {
  const texts = new Map();
  const displays = new Map();
  const images = new Map();
  let tree = null;

  async function get(path) {
    const token = getToken();
    const res = await fetchFn(`${base}/api/v1/opi/${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (res.ok) return res;
    const body = await res.json().catch(() => null);
    const err = new Error(res.status === 401 ? 'Log in to open displays' : res.status === 404 && !body ? 'This backend does not serve displays yet: update it' : body?.error || `The backend answered ${res.status}`);
    err.status = res.status;
    throw err;
  }
  /** Keep the promise, so that a file embedded a hundred times is fetched once; forget failures. */
  const once = (map, key, load) => {
    if (!map.has(key)) { const p = load(); map.set(key, p); p.catch(() => map.delete(key)); }
    return map.get(key);
  };

  const readYaml = async (path) => parseValues(await files.text(path));
  /** The value files the Argo CD Application merges; without one, every values-*.yaml, as epik8sutil.py does. */
  const siblings = async (dir) => {
    const found = await deployedFiles({ dir, read: files.text });
    if (found) {
      const names = found.paths.filter((p) => p.startsWith(dir)).map((p) => p.slice(dir.length));
      const there = await Promise.all(names.map((n) => files.text(dir + n).then(() => true, (e) => { if (e.status === 404) return false; throw e; })));
      return names.filter((_, i) => there[i]);
    }
    return (await files.tree()).files.filter((f) => f.startsWith(dir)).map((f) => f.slice(dir.length))
      .filter((n) => /^values-[^/]*\.yaml$/.test(n)).sort();
  };

  const files = {
    resolve: resolvePath,
    tree() {
      tree ||= get('tree').then((r) => r.json()).catch((e) => { tree = null; throw e; });
      return tree;
    },
    text: (path) => once(texts, path, async () => (await get(`file?path=${encodeURIComponent(path)}`)).text()),
    display: (path) => once(displays, path, async () => parseDisplay(await files.text(path))),
    image: (path) => (/^https?:\/\//i.test(path) ? Promise.resolve(path)
      : once(images, path, async () => URL.createObjectURL(await (await get(`file?path=${encodeURIComponent(path)}`)).blob()))),
    /**
     * YAML configuration named by a display. Displays embedded deeper than the one the
     * path was written for look for it in the folders above, as epik8sutil.py does.
     */
    async config(file, from) {
      let dir = dirname(from);
      let error;
      for (let n = 0; n < 6; n += 1) {
        const path = resolvePath(file, dir);
        if (path) {
          try { return await once(displays, `yaml:${path}`, () => loadConfiguration(path, readYaml, siblings)); } catch (e) { error = e; if (e.status && e.status !== 404) break; }
        }
        if (!dir) break;
        dir = dirname(dir.slice(0, -1));
      }
      throw new Error(`Cannot read ${file}: ${error?.message || 'not found'}`);
    },
    /** Show `text` as the contents of `path`: a display that is not saved yet. */
    put(path, text) { texts.set(path, Promise.resolve(text)); displays.delete(path); },
    reload() {
      texts.clear(); displays.clear(); tree = null;
      for (const p of images.values()) p.then((u) => { if (u.startsWith('blob:')) URL.revokeObjectURL(u); }, () => {});
      images.clear();
    },
  };
  return files;
}
