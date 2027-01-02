import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDirStore, createGitStore, isAllowedRepo, opiStoreFromEnv, parseGitmodules, safePath, submoduleRepo } from '../k8s-backend/opi-files.js';
import { checkWrite, mountPvWrite } from '../k8s-backend/pv-write.js';
import { requiredCapability } from '../k8s-backend/auth.js';

const repo = { platform: 'gitlab', host: 'git.x', projectPath: 'lab/beam' };

describe('paths and repositories', () => {
  it('refuses to leave the repository or read other file types', () => {
    expect(safePath('/opi/./a.bob')).toBe('opi/a.bob');
    for (const p of ['../a.bob', 'opi/../../a.bob', '.git/a.yaml', '', 'a\0.bob', '..\\a.bob']) expect(() => safePath(p)).toThrow(/outside/);
    expect(() => safePath('deploy/id_rsa')).toThrow(/not served/);
  });
  it('reads .gitmodules and relative addresses', () => {
    const [m] = parseGitmodules('[submodule "opi"]\n\tpath = opi\n\turl = ../beam-opi.git\n');
    expect(m).toEqual({ path: 'opi', url: '../beam-opi.git' });
    expect(submoduleRepo(m.url, repo).projectPath).toBe('lab/beam-opi');
    expect(submoduleRepo('../../../x.git', repo)).toBeNull();
  });
  it('matches the allowlist on whole path segments', () => {
    expect(isAllowedRepo({ host: 'github.com', projectPath: 'infn-epics/x' }, ['github.com/infn-epics'])).toBe(true);
    expect(isAllowedRepo({ host: 'github.com', projectPath: 'infn-epics-evil/x' }, ['github.com/infn-epics'])).toBe(false);
  });
});

/** A GitLab beamline whose opi folder is a submodule on GitHub, with another one not on the allowlist. */
function git() {
  const calls = [];
  const json = (v, headers = {}) => ({ ok: true, status: 200, json: async () => v, headers: new Headers(headers) });
  const raw = (s) => ({ ok: true, status: 200, text: async () => s, arrayBuffer: async () => new TextEncoder().encode(s).buffer });
  const fetchFn = async (url, { headers }) => {
    calls.push({ url, headers });
    if (url.startsWith('https://git.x/')) {
      if (url.includes('/commits/')) return json({ id: 'c0' });
      if (url.includes('/tree?')) return json([{ path: 'opi', type: 'commit', id: 's1' }, { path: 'deploy/values.yaml', type: 'blob', id: 'b' }]);
      if (url.includes('.gitmodules')) return raw('[submodule "o"]\npath = opi\nurl = https://github.com/infn-epics/o.git');
      if (url.includes('values.yaml')) return raw('a: 1');
    }
    if (url === 'https://api.github.com/repos/infn-epics/o/git/trees/s1?recursive=1') return json({ tree: [{ path: 'L.bob', type: 'blob' }, { path: 'run.py', type: 'blob' }, { path: 'evil', type: 'commit', sha: 'e1' }] });
    if (url === 'https://raw.githubusercontent.com/infn-epics/o/s1/.gitmodules') return raw('[submodule "e"]\npath = evil\nurl = https://evil.example/a/b.git');
    if (url === 'https://raw.githubusercontent.com/infn-epics/o/s1/L.bob') return raw('<display/>');
    return { ok: false, status: 404 };
  };
  return { calls, store: createGitStore({ repo, token: 'SECRET', allow: ['github.com/infn-epics'], fetchFn }) };
}

describe('displays from Git', () => {
  it('shows submodules as folders and reports those it may not follow', async () => {
    const { store, calls } = git();
    expect(await store.tree()).toEqual({ root: 'opi', created: 'dashboard/displays', revision: 'c0', files: ['opi/L.bob'], missing: [{ path: 'opi/evil', repo: 'evil.example/a/b', reason: 'repository is not on the allowlist' }] });
    expect((await store.read('opi/L.bob')).body.toString()).toBe('<display/>');
    expect((await store.read('deploy/values.yaml')).body.toString()).toBe('a: 1');
    expect(calls.some((c) => c.url.includes('evil.example'))).toBe(false);
  });
  it('sends the beamline token to the beamline repository only', async () => {
    const { store, calls } = git();
    await store.read('opi/L.bob');
    const has = (c) => JSON.stringify(c.headers).includes('SECRET');
    expect(calls.filter(has).every((c) => c.url.startsWith('https://git.x/'))).toBe(true);
    expect(calls.some(has)).toBe(true);
  });
  it('reads a file once per commit', async () => {
    const { store, calls } = git();
    await store.read('opi/L.bob'); const n = calls.length; await store.read('opi/L.bob');
    expect(calls).toHaveLength(n);
  });
  it('is off without a repository or folder', () => expect(opiStoreFromEnv({})).toBeNull());
});

describe('displays from a checkout', () => {
  let dir;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'opi-'));
    mkdirSync(join(dir, 'repo/opi'), { recursive: true });
    writeFileSync(join(dir, 'repo/opi/a.bob'), '<display/>');
    writeFileSync(join(dir, 'secret.yaml'), 'x');
    symlinkSync(join(dir, 'secret.yaml'), join(dir, 'repo/opi/link.yaml'));
  });
  afterAll(() => rmSync(dir, { recursive: true }));
  it('serves files, not links that lead outside', async () => {
    const store = createDirStore({ dir: join(dir, 'repo') });
    expect((await store.read('opi/a.bob')).body.toString()).toBe('<display/>');
    await expect(store.read('opi/link.yaml')).rejects.toMatchObject({ status: 400 });
    await expect(store.read('opi/none.bob')).rejects.toMatchObject({ status: 404 });
  });
});

describe('PV writes', () => {
  /** The routes of mountPvWrite, called without a server. */
  const setup = (env, authEnabled = true, write = vi.fn(async (_url, list) => list.map(() => null))) => {
    const r = {}; const log = vi.fn();
    mountPvWrite({ get: (_p, h) => { r.get = h; }, post: (_p, h) => { r.post = h; } }, { env, authEnabled, writeAll: write, log });
    const call = async (h, req = {}) => { const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; await h(req, res); return res; };
    return { write, log, get: () => call(r.get), post: (body, user) => call(r.post, { body, user }) };
  };
  it('checks names, values and prefixes', () => {
    expect(checkWrite({ pv: 'A:B', value: 1 })).toBeNull();
    expect(checkWrite({ pv: 'A:B', value: ['x', 2] })).toBeNull();
    expect(checkWrite({ pv: 'A B', value: 1 })).toMatch(/PV name/);
    expect(checkWrite({ pv: 'A:B', value: { a: 1 } })).toMatch(/value/);
    expect(checkWrite({ pv: 'X:B', value: 1 }, ['A:'])).toMatch(/does not write/);
    expect(checkWrite(undefined)).toMatch(/PV name/);
  });
  it('is off without a PV server, and without login', async () => {
    expect((await setup({}).post({ pv: 'A', value: 1 })).code).toBe(503);
    const s = setup({ PVWS_URL: 'ws://x' }, false);
    expect((await s.get()).body.enabled).toBe(false);
    expect((await s.post({ pv: 'A', value: 1 })).code).toBe(503);
    expect(s.write).not.toHaveBeenCalled();
  });
  it('writes and records who did it', async () => {
    const s = setup({ PVWS_URL: 'ws://x' });
    expect((await s.post({ pv: 'A:SP', value: 4 }, { preferred_username: 'op1' })).body).toEqual({ ok: true });
    expect(s.write).toHaveBeenCalledWith('ws://x', [{ pv: 'A:SP', value: 4 }]);
    expect(s.log.mock.calls[0][0]).toBe('[pv-write] op1 A:SP = 4');
  });
  it('reports a failed write', async () => {
    const s = setup({ PVWS_URL: 'ws://x' }, true, async () => ['A is read-only']);
    expect(await s.post({ pv: 'A', value: 4 })).toMatchObject({ code: 502, body: { error: 'A is read-only' } });
  });
});

describe('access rules', () => {
  it('needs pv.write to write and pv.read to look', () => {
    expect(requiredCapability('POST', '/api/v1/pv/write')).toBe('pv.write');
    expect(requiredCapability('GET', '/api/v1/pv/write')).toBe('pv.read');
    expect(requiredCapability('GET', '/api/v1/opi/file')).toBe('pv.read');
    expect(requiredCapability('POST', '/api/v1/opi/file')).toBeNull();
  });
  it('matches routes case-sensitively, so /API/… cannot go around the login check', () => {
    const src = readFileSync(new URL('../k8s-backend/server.js', import.meta.url), 'utf8');
    expect(src.indexOf("app.enable('case sensitive routing')")).toBeGreaterThan(0);
    expect(src.indexOf("app.enable('case sensitive routing')")).toBeLessThan(src.indexOf('app.use('));
  });
});
