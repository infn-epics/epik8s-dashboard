import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { appendFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { createUserData, folderOf, mountUserData } from '../k8s-backend/user-data.js';
import { createChatHistory } from '../k8s-backend/chat-history.js';
import { dataDirFromEnv, isPrivatePath } from '../k8s-backend/data-dir.js';
import { createAuth, requiredCapability } from '../k8s-backend/auth.js';
import { generateKeyPair, SignJWT, exportJWK, createLocalJWKSet } from 'jose';

const express = createRequire(new URL('../k8s-backend/server.js', import.meta.url))('express');
let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'data-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('saved items', () => {
  it('saves, lists, reads and deletes', async () => {
    const s = createUserData({ dir });
    const { rev } = await s.write('ann', 'dashboards', 'd1', { data: { name: 'Vacuum', widgets: [] } });
    expect(await s.list('ann')).toMatchObject([{ kind: 'dashboards', id: 'd1', name: 'Vacuum', rev }]);
    expect((await s.read('ann', 'dashboards', 'd1')).data).toEqual({ name: 'Vacuum', widgets: [] });
    expect(await s.list('bob')).toEqual([]);
    await expect(s.read('bob', 'dashboards', 'd1')).rejects.toMatchObject({ status: 404 });
    await s.remove('ann', 'dashboards', 'd1', rev);
    expect(await s.list('ann')).toEqual([]);
  });
  it('refuses to overwrite or delete a version the browser has not seen', async () => {
    const s = createUserData({ dir });
    const a = await s.write('ann', 'dashboards', 'd', { data: { n: 1 } });
    await s.write('ann', 'dashboards', 'd', { data: { n: 2 }, rev: a.rev });
    await expect(s.write('ann', 'dashboards', 'd', { data: { n: 3 }, rev: a.rev })).rejects.toMatchObject({ status: 409, extra: { current: { data: { n: 2 } } } });
    await expect(s.write('ann', 'dashboards', 'd', { data: { n: 3 } })).rejects.toMatchObject({ status: 409 });
    await expect(s.remove('ann', 'dashboards', 'd', a.rev)).rejects.toMatchObject({ status: 409 });
    // The answer to a save was lost and the browser sends it again.
    await expect(s.write('ann', 'dashboards', 'd', { data: { n: 2 }, rev: a.rev })).resolves.toBeTruthy();
  });
  it('lets one of two saves from the same version win', async () => {
    const s = createUserData({ dir });
    const done = await Promise.allSettled([1, 2, 3, 4].map((n) => s.write('ann', 'settings', 'browser', { data: { n } })));
    expect(done.filter((d) => d.status === 'fulfilled')).toHaveLength(1);
  });
  it('keeps to its folder and its limits', async () => {
    const s = createUserData({ dir, kinds: { chats: { max: 1, bytes: 50 } } });
    for (const id of ['../x', 'a/b', '.x', '', 'a'.repeat(101), 'a.json']) expect(() => s.write('ann', 'chats', id, { data: {} })).toThrow();
    for (const kind of ['..', 'users', 'constructor']) expect(() => s.write('ann', kind, 'x', { data: {} })).toThrow(/Unknown/);
    expect(() => s.write('ann', 'chats', 'x', { data: { t: 'x'.repeat(60) } })).toThrow(/Too large/);
    await s.write('ann', 'chats', 'x', { data: { a: 1 } });
    await expect(s.write('ann', 'chats', 'y', { data: { a: 1 } })).rejects.toMatchObject({ status: 413 });
    expect(folderOf('../../etc')).toMatch(/^_[0-9a-f]{64}$/);
    expect(folderOf(`_${'a'.repeat(63)}`)).toMatch(/^_[0-9a-f]{64}$/);
  });
  it('deletes everything of one person only, and survives a damaged file', async () => {
    const s = createUserData({ dir });
    await s.write('ann', 'dashboards', 'a', { data: { n: 1 } });
    await s.write('ann', 'dashboards', 'b', { data: { n: 1 } });
    await s.write('bob', 'dashboards', 'a', { data: { n: 1 } });
    writeFileSync(join(dir, 'users/ann/dashboards/a.json'), '{"id":');
    expect((await s.list('ann')).map((i) => i.id)).toEqual(['b']);
    await s.clear('ann');
    expect(await s.list('ann')).toEqual([]);
    expect(await s.list('bob')).toHaveLength(1);
  });
});

describe('the routes', () => {
  const ISS = 'https://kc.example/realms/x';
  let server;
  afterEach(() => new Promise((r) => (server ? server.close(r) : r())));
  async function start(env, withLogin = true) {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const auth = withLogin && createAuth({ issuer: ISS, beamline: 'btf', keyResolver: createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), alg: 'RS256', kid: 'k' }] }) });
    const app = express();
    app.use(express.json());
    if (auth) app.use((q, r, n) => auth.middleware(q, r, n));
    mountUserData(app, { data: dataDirFromEnv(env, withLogin), authEnabled: withLogin });
    await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
    const token = (sub) => new SignJWT({ ...(sub ? { sub } : {}), roles: ['pv.read'], beamlines: ['btf'] }).setProtectedHeader({ alg: 'RS256', kid: 'k' }).setIssuer(ISS).setAudience('epik8s-services').setExpirationTime('5m').sign(privateKey);
    return async (method, path, { as, body } = {}) => {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/me${path}`, { method, body: body && JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...(as !== undefined ? { Authorization: `Bearer ${await token(as)}` } : {}) } });
      return { status: res.status, body: await res.json() };
    };
  }
  it('takes the person from the token', async () => {
    const call = await start({ DATA_DIR: dir });
    expect((await call('GET', '')).status).toBe(401);
    expect((await call('PUT', '/dashboards/d', { as: 'ann', body: { data: { name: 'A', sub: 'bob' }, sub: 'bob' } })).status).toBe(200);
    expect((await call('GET', '', { as: 'ann' })).body).toMatchObject({ enabled: true, user: 'ann', items: [{ id: 'd' }] });
    expect((await call('GET', '', { as: 'bob' })).body.items).toEqual([]);
    expect((await call('GET', '/dashboards/d', { as: 'bob' })).status).toBe(404);
    const clash = await call('PUT', '/dashboards/d', { as: 'ann', body: { data: { name: 'B' } } });
    expect(clash.status).toBe(409);
    expect(clash.body.current.data.name).toBe('A');
    expect((await call('GET', '', { as: null })).body.reason).toMatch(/scope "basic"/);
    expect((await call('PUT', '/dashboards/e', { as: null, body: { data: {} } })).status).toBe(403);
  });
  it('is off without a folder, and without login unless asked for', async () => {
    expect((await (await start({}))('GET', '', { as: 'ann' })).body).toMatchObject({ enabled: false, reason: expect.stringMatching(/DATA_DIR/) });
    await new Promise((r) => server.close(r));
    const open = await start({ DATA_DIR: dir }, false);
    expect((await open('GET', '')).body).toMatchObject({ enabled: false, reason: expect.stringMatching(/login/) });
    expect((await open('PUT', '/dashboards/d', { body: { data: {} } })).status).toBe(503);
    await new Promise((r) => server.close(r));
    expect((await (await start({ DATA_DIR: dir, DATA_WITHOUT_LOGIN: 'true' }, false))('GET', '')).body).toMatchObject({ enabled: true, user: null });
  });
  it('says so when the folder cannot be written', async () => {
    writeFileSync(join(dir, 'file'), '');
    expect((await (await start({ DATA_DIR: join(dir, 'file') }))('GET', '', { as: 'ann' })).body.reason).toMatch(/cannot write/);
  });
  it('needs no more than the role to read', () => {
    for (const m of ['GET', 'PUT', 'DELETE']) expect(requiredCapability(m, '/api/v1/me/dashboards/x')).toBe('pv.read');
    expect(requiredCapability('PUT', '/api/v1/meter')).toBe('ioc.control');
  });
});

describe('private folder', () => {
  it('is recognised anywhere in a path', () => {
    expect(isPrivatePath('/nfs/config/.epik8s-dashboard/users/a')).toBe(true);
    expect(isPrivatePath('/nfs/config/.EPIK8S-dashboard')).toBe(true);
    expect(isPrivatePath('/nfs/config/epik8s-dashboard')).toBe(false);
  });
});

describe('chat history', () => {
  const png = `data:image/png;base64,${Buffer.from('pixels').toString('base64')}`;
  const msg = (text, ts = Date.now(), attachments = []) => ({ type: 'chat', id: text, user: 'Ann', text, attachments, ts: new Date(ts).toISOString() });
  const settle = () => new Promise((r) => setTimeout(r, 60));
  it('is there after a restart, with its attachments', async () => {
    const a = createChatHistory({ dir }); await a.ready;
    a.add(msg('one')); a.add(msg('two', Date.now(), [{ name: 'a.png', dataUrl: png }, { name: 'x.svg', dataUrl: 'data:image/svg+xml;base64,PHN2Zy8+' }]));
    await settle(); a.close();
    const b = createChatHistory({ dir }); await b.ready;
    expect(b.recent().map((m) => m.text)).toEqual(['one', 'two']);
    const [p, svg] = b.recent()[1].attachments;
    expect(JSON.stringify(b.recent())).not.toContain('base64');
    expect(await b.file(p.id)).toMatchObject({ type: 'image/png', bytes: Buffer.from('pixels') });
    expect((await b.file(svg.id)).type).toBe('application/octet-stream');
    expect(await b.file('../messages.jsonl')).toBeNull();
    b.close();
  });
  it('forgets old messages and their files on disk too', async () => {
    let t = Date.now();
    const a = createChatHistory({ dir, keepDays: 2, now: () => t }); await a.ready;
    a.add(msg('old', t, [{ name: 'a.png', dataUrl: png }]));
    await vi.waitFor(() => expect(readdirSync(join(dir, 'chat/files'))).toHaveLength(1), 3000);
    t += 3 * 86400000;
    a.add(msg('new', t));
    await vi.waitFor(() => {
      expect(readFileSync(join(dir, 'chat/messages.jsonl'), 'utf8').trim().split('\n')).toHaveLength(1);
      expect(readdirSync(join(dir, 'chat/files'))).toHaveLength(0);
    }, 3000);
    a.close();
  });
  it('keeps to its size and reads past a line cut by a crash', async () => {
    const a = createChatHistory({ dir, keepMessages: 2, keepBytes: 8 }); await a.ready;
    for (const n of ['1', '2', '3']) a.add(msg(n, Date.now(), [{ name: 'a.png', dataUrl: png }]));
    await settle(); a.close();
    expect(a.recent().map((m) => m.text)).toEqual(['2', '3']);
    expect(a.recent().map((m) => !!m.attachments[0].id)).toEqual([false, true]);
    appendFileSync(join(dir, 'chat/messages.jsonl'), '{"type":"ch');
    const b = createChatHistory({ dir }); await b.ready; b.add(msg('4')); await settle(); b.close();
    const c = createChatHistory({ dir }); await c.ready; c.close();
    expect(c.recent().map((m) => m.text)).toEqual(['2', '3', '4']);
  });
});
