/**
 * What each person saves: dashboards, settings and their own conversations with the assistants.
 *
 *   GET    /api/v1/me               { enabled, reason, user, items: [{ kind, id, name, rev, updatedAt, size }] }
 *   GET    /api/v1/me/:kind/:id     { rev, updatedAt, data }
 *   PUT    /api/v1/me/:kind/:id     { data, rev }: `rev` is the version the change starts from, null for a new item.
 *                                   409 with the saved item when somebody saved another version in between
 *   DELETE /api/v1/me/:kind/:id?rev=   the same check
 *   DELETE /api/v1/me               everything of this person
 *
 * The person is the `sub` of the verified token, never something the browser sends, so nobody
 * can reach the data of somebody else. One JSON file per item: see data-dir.js for the place.
 */
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { createQueue, writeWhole } from './data-dir.js';

const MB = 1024 * 1024;
export const KINDS = {
  dashboards: { max: 200, bytes: 2 * MB },
  settings: { max: 5, bytes: 5 * MB },
  chats: { max: 100, bytes: 3 * MB },
};
const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;

const fail = (status, message, extra) => Object.assign(new Error(message), { status, extra });
const hash = (text) => createHash('sha256').update(text).digest('hex');

/** Folder of a person. Keycloak's `sub` is a UUID; anything else is hashed ("_" keeps the two apart). */
export const folderOf = (sub) => (/^[A-Za-z0-9-]{1,64}$/.test(sub) ? sub.toLowerCase() : `_${hash(sub)}`);

export function createUserData({ dir, kinds = KINDS, now = () => new Date() }) {
  const inTurn = createQueue();
  const seen = new Map(); // file -> { stamp, meta }: a list does not read files that did not change

  const place = (sub, kind, id) => {
    if (!Object.hasOwn(kinds, kind)) throw fail(404, 'Unknown kind of item');
    if (!ID.test(id)) throw fail(400, 'Not a valid item id');
    return join(dir, 'users', folderOf(sub), kind, `${id}.json`);
  };
  async function load(file) {
    try { return JSON.parse(await readFile(file, 'utf8')); } catch (e) {
      if (e.code === 'ENOENT') return null;
      throw e instanceof SyntaxError ? fail(500, 'The saved item is damaged') : e;
    }
  }
  const names = async (folder) => {
    try { return (await readdir(folder)).filter((f) => f.endsWith('.json')); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  };
  const metaOf = ({ id, kind, name, rev, updatedAt }, size) => ({ kind, id, name, rev, updatedAt, size });

  async function list(sub) {
    const items = [];
    for (const kind of Object.keys(kinds)) {
      const folder = join(dir, 'users', folderOf(sub), kind);
      for (const f of await names(folder)) {
        const file = join(folder, f);
        try {
          const s = await stat(file);
          const stamp = `${s.mtimeMs} ${s.size} ${s.ino}`;
          if (seen.get(file)?.stamp !== stamp) seen.set(file, { stamp, meta: metaOf(await load(file), s.size) });
          items.push(seen.get(file).meta);
        } catch (e) { if (e.code !== 'ENOENT') console.error(`[account] ${file}: ${e.message}`); } // one bad file does not hide the others
      }
    }
    return items;
  }

  async function read(sub, kind, id) {
    const item = await load(place(sub, kind, id));
    if (!item) throw fail(404, 'Nothing is saved under this name');
    return { rev: item.rev, updatedAt: item.updatedAt, data: item.data };
  }

  function write(sub, kind, id, { data, rev = null }) {
    const file = place(sub, kind, id);
    if (!data || typeof data !== 'object') throw fail(400, 'There is nothing to save');
    const body = JSON.stringify(data);
    if (Buffer.byteLength(body) > kinds[kind].bytes) throw fail(413, `Too large to save: the limit is ${kinds[kind].bytes / MB} MB`);
    return inTurn(folderOf(sub), async () => {
      const old = await load(file);
      const next = hash(body).slice(0, 20);
      if (old?.rev === next) return { rev: old.rev, updatedAt: old.updatedAt }; // the same save again, after a lost answer
      if ((old?.rev ?? null) !== rev) throw fail(409, 'Another version was saved in the meantime', { current: old && { rev: old.rev, updatedAt: old.updatedAt, data: old.data } });
      const folder = join(file, '..');
      if (!old && (await names(folder)).length >= kinds[kind].max) throw fail(413, `Your account is full: the limit is ${kinds[kind].max} ${kind}`);
      await mkdir(folder, { recursive: true, mode: 0o700 });
      const updatedAt = now().toISOString();
      await writeWhole(file, JSON.stringify({ id, kind, name: String(data.name || data.title || '').slice(0, 200), rev: next, updatedAt, data }));
      return { rev: next, updatedAt };
    });
  }

  function remove(sub, kind, id, rev) {
    const file = place(sub, kind, id);
    return inTurn(folderOf(sub), async () => {
      const old = await load(file);
      if (!old) return;
      if (old.rev !== rev) throw fail(409, 'Another version was saved in the meantime', { current: { rev: old.rev, updatedAt: old.updatedAt, data: old.data } });
      await rm(file, { force: true });
      seen.delete(file);
    });
  }

  function clear(sub) {
    const folder = join(dir, 'users', folderOf(sub));
    return inTurn(folderOf(sub), async () => {
      await rm(folder, { recursive: true, force: true });
      for (const file of seen.keys()) if (file.startsWith(`${folder}/`)) seen.delete(file);
    });
  }

  return { list, read, write, remove, clear };
}

export function mountUserData(app, { data, authEnabled, store = data.dir && createUserData({ dir: data.dir }) }) {
  const noSub = 'Your login does not say who you are (the token has no "sub"): the Keycloak client needs the scope "basic"';
  /** Whose data: with login the person, without it one account for everybody. */
  const whose = (req) => (authEnabled ? req.user?.sub : 'shared');

  const route = (run) => async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      if (data.off) throw fail(503, data.off);
      const sub = whose(req);
      if (!sub) throw fail(403, noSub);
      res.json(await run(sub, req));
    } catch (e) {
      if (e.status) return res.status(e.status).json({ error: e.message, ...e.extra });
      console.error(`[account] ${req.method} ${req.path}: ${e.message}`);
      res.status(500).json({ error: `The backend could not use its data folder (${e.code || 'error'})` });
    }
  };

  app.get('/api/v1/me', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const sub = whose(req);
    const reason = await data.check() || (sub ? null : noSub);
    if (reason) return res.json({ enabled: false, reason });
    try {
      res.json({ enabled: true, reason: null, user: authEnabled ? sub : null, items: await store.list(sub) });
    } catch (e) {
      console.error(`[account] list: ${e.message}`);
      res.status(500).json({ error: `The backend could not read its data folder (${e.code || 'error'})` });
    }
  });
  app.delete('/api/v1/me', route(async (sub) => { await store.clear(sub); return { ok: true }; }));
  app.get('/api/v1/me/:kind/:id', route((sub, { params: p }) => store.read(sub, p.kind, p.id)));
  app.put('/api/v1/me/:kind/:id', route((sub, { params: p, body }) => store.write(sub, p.kind, p.id, body || {})));
  app.delete('/api/v1/me/:kind/:id', route(async (sub, { params: p, query }) => { await store.remove(sub, p.kind, p.id, String(query.rev || '')); return { ok: true }; }));
}
