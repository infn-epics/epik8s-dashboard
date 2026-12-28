/**
 * Read-only access to the beamline's operator displays (Phoebus .bob files).
 *
 * Displays live in the beamline repository and in Git submodules of it, often on
 * another host. The store presents all of them as one tree of paths relative to
 * the beamline repository root, so relative links between displays keep working.
 *
 * What can be read is fixed by the repository, not by the caller: a request names
 * a path, never a URL. A submodule is followed only when its own URL is on the
 * allowlist, and the beamline's Git token is sent only to the beamline repository.
 *
 * With OPI_DIR set, the same paths are read from a mounted checkout instead.
 *
 * Environment:
 *   OPI_DIR              checkout of the beamline repository, submodules included
 *   OPI_PATH             folder holding the displays (default: opi)
 *   GIT_REPO_URL, GIT_REVISION (default: main), GIT_TOKEN
 *   OPI_SUBMODULE_ALLOW  comma-separated host/group prefixes
 *                        (default: github.com/infn-epics, baltig.infn.it)
 *   OPI_SUBMODULE_TOKEN  "host=token" pairs, comma-separated, for private submodules
 */
import { readdir, readFile, realpath } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { posix } from 'node:path';
import { parseGitRepo, gitAuthHeaders } from './git-relay.js';

/** File types a display can refer to. Everything else is refused. */
const TYPES = {
  '.bob': 'application/xml', '.opi': 'application/xml', '.plt': 'application/xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml',
  '.yaml': 'text/yaml', '.yml': 'text/yaml', '.csv': 'text/csv', '.def': 'text/plain',
};
export const contentTypeOf = (path) => TYPES[posix.extname(path).toLowerCase()] || null;

const MAX_BYTES = 20 * 1024 * 1024;
const MAX_CACHE = 48 * 1024 * 1024;
const MAX_DEPTH = 4;

export class OpiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

/** Displays made in the dashboard live in the beamline repository itself: opi/ is often a submodule. */
const NEW_DISPLAYS = 'dashboard/displays';

/** Normalise a repository path; refuses anything leaving the root or of an unknown type. */
export function safePath(path) {
  const p = posix.normalize(String(path || '').replace(/\\/g, '/')).replace(/^\/+/, '');
  if (!p || p === '.' || p === '..' || p.startsWith('../') || p.includes('\0') || p.split('/').some((s) => s === '.git')) {
    throw new OpiError(400, 'Path is outside the display folder');
  }
  if (!contentTypeOf(p)) throw new OpiError(415, 'File type is not served');
  return p;
}

/** [{ path, url }] from a .gitmodules file. */
export function parseGitmodules(text) {
  const out = [];
  let cur = null;
  for (const line of String(text).split('\n')) {
    if (/^\s*\[submodule/.test(line)) { cur = {}; out.push(cur); continue; }
    const m = /^\s*(path|url)\s*=\s*(.+?)\s*$/.exec(line);
    if (m && cur) cur[m[1]] = m[2];
  }
  return out.filter((s) => s.path && s.url);
}

/** A submodule URL may be relative to the repository that contains it. */
export function submoduleRepo(url, parent) {
  if (/^\.\.?\//.test(url)) {
    const path = posix.normalize(posix.join(parent.projectPath, url)).replace(/\.git$/, '').replace(/\/+$/, '');
    if (path.startsWith('..')) return null;
    return { platform: parent.platform, host: parent.host, projectPath: path };
  }
  return parseGitRepo(url);
}

/** Prefix match on whole path segments: "github.com/a" does not admit "github.com/ab/x". */
export function isAllowedRepo(repo, allow) {
  const id = `${repo.host}/${repo.projectPath}/`.toLowerCase();
  return allow.some((a) => id.startsWith(`${a.toLowerCase().replace(/\/+$/, '')}/`));
}

const list = (s) => (s || '').split(',').map((x) => x.trim()).filter(Boolean);

// ─── Git hosts ────────────────────────────────────────────────────────────

const enc = (p) => p.split('/').map(encodeURIComponent).join('/');

function gitHost(fetchFn, repo, token) {
  const headers = { 'User-Agent': 'epik8s-backend/1.0', ...gitAuthHeaders(repo, token) };
  const get = async (url) => {
    const res = await fetchFn(url, { headers, signal: AbortSignal.timeout(30000) });
    if (res.status === 404) throw new OpiError(404, 'Not found');
    if (!res.ok) throw new OpiError(502, `Git host answered ${res.status} for ${repo.host}/${repo.projectPath}`);
    return res;
  };
  if (repo.platform === 'github') {
    const api = `https://api.github.com/repos/${repo.projectPath}`;
    return {
      head: async (ref) => (await (await get(`${api}/commits/${encodeURIComponent(ref)}`)).json()).sha,
      tree: async (sha) => (await (await get(`${api}/git/trees/${sha}?recursive=1`)).json()).tree
        .map((e) => ({ path: e.path, type: e.type, sha: e.sha })),
      raw: async (sha, path) => get(`https://raw.githubusercontent.com/${repo.projectPath}/${sha}/${enc(path)}`),
    };
  }
  const api = `https://${repo.host}/api/v4/projects/${encodeURIComponent(repo.projectPath)}/repository`;
  return {
    head: async (ref) => (await (await get(`${api}/commits/${encodeURIComponent(ref)}`)).json()).id,
    tree: async (sha) => {
      const out = [];
      for (let page = 1; page && page < 200;) {
        const res = await get(`${api}/tree?ref=${sha}&recursive=true&per_page=100&page=${page}`);
        for (const e of await res.json()) out.push({ path: e.path, type: e.type, sha: e.id });
        page = Number(res.headers.get('x-next-page')) || 0;
      }
      return out;
    },
    raw: async (sha, path) => get(`${api}/files/${encodeURIComponent(path)}/raw?ref=${sha}`),
  };
}

export function createGitStore({ repo, revision = 'main', token = '', opiPath = 'opi', allow, submoduleTokens = {}, fetchFn, now = Date.now }) {
  const cache = new Map(); // immutable: keyed by commit
  let cached = 0;
  let mounted = null;
  let pending = null;

  /** Repositories in one tree: where each is mounted, and at which commit. */
  async function mount(at, r, sha, depth, out) {
    const own = r.host === repo.host && r.projectPath === repo.projectPath;
    const host = gitHost(fetchFn, r, own ? token : (submoduleTokens[r.host] || ''));
    const tree = await host.tree(sha);
    out.mounts.push({ at, sha, host, id: `${r.host}/${r.projectPath}` });
    const inOpi = (p) => p === opiPath || p.startsWith(`${opiPath}/`) || (own && p.startsWith(`${NEW_DISPLAYS}/`));
    for (const e of tree) {
      const p = at ? `${at}/${e.path}` : e.path;
      if (e.type === 'blob' && inOpi(p) && contentTypeOf(p)) out.files.push(p);
    }
    const links = tree.filter((e) => e.type === 'commit' && (inOpi(at ? `${at}/${e.path}` : e.path) || opiPath.startsWith(`${e.path}/`)));
    if (!links.length) return;
    const modules = parseGitmodules(await (await host.raw(sha, '.gitmodules')).text().catch(() => ''));
    for (const link of links) {
      const p = at ? `${at}/${link.path}` : link.path;
      const url = modules.find((m) => m.path === link.path)?.url;
      const sub = url && submoduleRepo(url, r);
      if (!sub) { out.missing.push({ path: p, reason: 'no address in .gitmodules' }); continue; }
      const name = `${sub.host}/${sub.projectPath}`;
      if (!isAllowedRepo(sub, allow)) { out.missing.push({ path: p, repo: name, reason: 'repository is not on the allowlist' }); continue; }
      if (depth >= MAX_DEPTH) { out.missing.push({ path: p, repo: name, reason: 'nested too deeply' }); continue; }
      try {
        await mount(p, sub, link.sha, depth + 1, out);
      } catch (err) {
        out.missing.push({ path: p, repo: name, reason: err.status === 404 ? 'repository or commit not found (private?)' : err.message });
      }
    }
  }

  async function load() {
    if (mounted && now() - mounted.at < 60000) return mounted;
    pending ||= (async () => {
      const root = gitHost(fetchFn, repo, token);
      const sha = await root.head(revision);
      if (mounted?.sha !== sha) {
        const out = { sha, files: [], missing: [], mounts: [] };
        await mount('', repo, sha, 0, out);
        out.files.sort();
        // Longest mount first: the most specific repository owns a path.
        out.mounts.sort((a, b) => b.at.length - a.at.length);
        mounted = out;
      }
      mounted.at = now();
      return mounted;
    })().finally(() => { pending = null; });
    return pending;
  }

  return {
    async tree() {
      const m = await load();
      return { root: opiPath, created: NEW_DISPLAYS, revision: m.sha, files: m.files, missing: m.missing };
    },
    async read(path) {
      const p = safePath(path);
      const m = await load();
      const owner = m.mounts.find((x) => !x.at || p.startsWith(`${x.at}/`));
      const inner = owner.at ? p.slice(owner.at.length + 1) : p;
      const key = `${owner.id}@${owner.sha}:${inner}`;
      if (!cache.has(key)) {
        const body = Buffer.from(await (await owner.host.raw(owner.sha, inner)).arrayBuffer());
        if (body.length > MAX_BYTES) throw new OpiError(413, 'File is too large');
        cache.set(key, body);
        cached += body.length;
        for (const [k, v] of cache) { if (cached <= MAX_CACHE) break; cache.delete(k); cached -= v.length; }
      }
      return { body: cache.get(key), type: contentTypeOf(p), etag: `"${owner.sha.slice(0, 16)}"` };
    },
  };
}

export function createDirStore({ dir, opiPath = 'opi' }) {
  async function walk(rel, out) {
    for (const e of await readdir(join(dir, rel), { withFileTypes: true })) {
      if (e.name.startsWith('.')) continue;
      const p = posix.join(rel, e.name);
      if (e.isDirectory()) await walk(p, out);
      else if (e.isFile() && contentTypeOf(p)) out.push(p);
    }
    return out;
  }
  return {
    async tree() {
      const created = await walk(NEW_DISPLAYS, []).catch(() => []);
      return { root: opiPath, created: NEW_DISPLAYS, revision: null, files: (await walk(opiPath, created)).sort(), missing: [] };
    },
    async read(path) {
      const p = safePath(path);
      try {
        const root = await realpath(dir);
        const full = await realpath(join(root, p));
        // realpath, so that a symbolic link cannot lead out of the checkout
        if (!full.startsWith(root + sep)) throw new OpiError(400, 'Path is outside the display folder');
        const body = await readFile(full);
        if (body.length > MAX_BYTES) throw new OpiError(413, 'File is too large');
        return { body, type: contentTypeOf(p), etag: null };
      } catch (err) {
        if (err.code === 'ENOENT' || err.code === 'EISDIR' || err.code === 'ENOTDIR') throw new OpiError(404, 'Not found');
        throw err;
      }
    },
  };
}

/** Store described by the environment, or null when neither a folder nor a repository is set. */
export function opiStoreFromEnv(env, fetchFn) {
  const opiPath = (env.OPI_PATH || 'opi').replace(/^\/+|\/+$/g, '');
  if (env.OPI_DIR) return createDirStore({ dir: env.OPI_DIR, opiPath });
  const repo = parseGitRepo(env.GIT_REPO_URL || '');
  if (!repo) return null;
  return createGitStore({
    repo,
    opiPath,
    revision: env.GIT_REVISION || 'main',
    token: env.GIT_TOKEN || '',
    allow: list(env.OPI_SUBMODULE_ALLOW || 'github.com/infn-epics,baltig.infn.it'),
    submoduleTokens: Object.fromEntries(list(env.OPI_SUBMODULE_TOKEN).map((x) => { const i = x.indexOf('='); return [x.slice(0, i), x.slice(i + 1)]; })),
    fetchFn,
  });
}

/** GET /api/v1/opi/tree and GET /api/v1/opi/file?path= */
export function mountOpiRoutes(app, store) {
  const handle = (fn) => async (req, res) => {
    if (!store) return res.status(503).json({ error: 'Displays are not configured: set GIT_REPO_URL or OPI_DIR' });
    try { await fn(req, res); } catch (err) {
      const status = err.status || (err.name === 'TimeoutError' ? 504 : 502);
      if (!err.status) console.error(`[opi] ${req.query.path || 'tree'}: ${err.message}`);
      res.status(status).json({ error: err.status ? err.message : 'Could not read from the Git host' });
    }
  };
  app.get('/api/v1/opi/tree', handle(async (_req, res) => res.json(await store.tree())));
  app.get('/api/v1/opi/file', handle(async (req, res) => {
    const f = await store.read(req.query.path);
    if (f.etag) res.setHeader('ETag', f.etag);
    res.setHeader('Content-Type', f.type);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // An SVG opened directly must not run script on the backend's origin.
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    res.send(f.body);
  }));
}
