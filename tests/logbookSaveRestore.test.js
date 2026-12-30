import { describe, it, expect, vi } from 'vitest';
import express from 'express';
import { requiredCapability } from '../k8s-backend/auth.js';
import { compareRows, isRelayed, isTaken, mountSaveRestore, sign } from '../k8s-backend/saverestore.js';
import { checkEntry, mountLogbook, readEntry, signEntry } from '../k8s-backend/logbook.js';
import { personOf } from '../k8s-backend/service-account.js';

const ADA = { id: 'ada', name: 'Ada Rossi' };
const v = (value) => ({ value });
const item = (pvName, value, more) => ({ configPv: { pvName, ...more }, value: value === null ? null : v(value) });

/** One request to an app whose service is `service(method, path, body)` → [status, answer]. */
async function backend(mount, env, service, user = { preferred_username: 'ada', name: 'Ada Rossi' }) {
  const calls = [];
  const fetchFn = async (url, { method, body, headers }) => {
    const u = new URL(url);
    const sent = typeof body === 'string' ? JSON.parse(body) : body;
    calls.push({ method, path: u.pathname, query: Object.fromEntries(u.searchParams), body: sent, headers });
    const [status, answer] = await service(method, u.pathname, sent, u);
    return new Response(answer === undefined ? null : JSON.stringify(answer), { status });
  };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = user; next(); });
  mount(app, { env, authEnabled: true, fetchFn, settle: [0, 0] });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const ask = async (method, path, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/v1${path}`, { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: await res.json() };
  };
  return { ask, calls, close: () => server.close() };
}
const SAR = { SAVERESTORE_URL: 'http://sar/save-restore', SAVERESTORE_USERNAME: 'dash', SAVERESTORE_PASSWORD: 'secret-word' };
const OLOG = { OLOG_URL: 'http://olog/Olog', OLOG_USERNAME: 'dash', OLOG_PASSWORD: 'secret-word' };

describe('rights', () => {
  it('reading, editing and restoring need different roles', () => {
    expect(requiredCapability('GET', '/api/v1/saverestore/compare/x')).toBe('pv.read');
    expect(requiredCapability('PUT', '/api/v1/saverestore/service/config')).toBe('config.edit');
    expect(requiredCapability('POST', '/api/v1/saverestore/restore')).toBe('pv.write');
    expect(requiredCapability('POST', '/api/v1/saverestore/other')).toBeNull();
    expect(requiredCapability('GET', '/api/v1/logbook/entries')).toBe('logbook.read');
    expect(requiredCapability('POST', '/api/v1/logbook/entries')).toBe('logbook.write');
    expect(requiredCapability('DELETE', '/api/v1/logbook/entries/1')).toBeNull();
  });
  it('the old way cannot restore with the editing role', () => {
    const at = (path) => requiredCapability('POST', '/api/v1/saveandrestore-proxy', { url: `http://x-saveandrestore.y/save-restore${path}` });
    expect(at('/node')).toBe('config.edit');
    expect(at('/restore/items')).toBe('pv.write');
    expect(at('/%72estore/node?nodeId=1')).toBe('pv.write');
  });
  it('relays only listed calls', () => {
    expect(isRelayed('GET', '/node/ab-1/children')).toBe(true);
    for (const p of ['/restore/items', '/restore/node', '/node/a/../../x', '/login']) expect(isRelayed('POST', p)).toBe(false);
  });
});

describe('names on what is stored', () => {
  it('keeps who created it and replaces who changed it', () => {
    const made = sign('Good beam', 'created', ADA);
    expect(made).toBe('Good beam\n(created by Ada Rossi, ada)');
    const changed = sign(sign(made, 'changed', { id: 'bo', name: 'Bo' }), 'changed', ADA);
    expect(changed).toBe('Good beam\n(created by Ada Rossi, ada)\n(changed by Ada Rossi, ada)');
  });
  it('a name cannot carry markup or lines', () => expect(personOf({ user: { preferred_username: 'x', name: 'A*\n[b](c)' } }).name).toBe('A b (c)'));
  it('reads the author only from entries of this account, and only the last signature', () => {
    const source = signEntry('Text\n\n*Written in the dashboard by Somebody Else*', ADA);
    expect(readEntry({ id: 1, owner: 'dash', source }, 'dash')).toMatchObject({ author: 'Ada Rossi (ada)', text: 'Text\n\n*Written in the dashboard by Somebody Else*' });
    expect(readEntry({ id: 1, owner: 'mallory', source }, 'dash').author).toBe('mallory');
  });
});

describe('save & restore', () => {
  const NODE = { uniqueId: 's1', name: 'Good beam', nodeType: 'SNAPSHOT' };
  const items = [item('A', 1), item('B', 2), item('C', null), item('RO', 5, { readOnly: true })];
  const service = (method, path) => {
    if (path.endsWith('/node/s1')) return [200, NODE];
    if (path.endsWith('/snapshot/s1')) return [200, { snapshotItems: items }];
    if (path.endsWith('/node/s1/parent')) return [200, { uniqueId: 'c1' }];
    if (path.includes('/take-snapshot/')) return [200, { snapshotNode: { uniqueId: 's2' } }];
    if (path.endsWith('/compare/s1')) return [200, [{ pvName: 'A', equal: true }, { pvName: 'B', equal: false, liveValue: v(9) }]];
    if (path.endsWith('/restore/items')) return [200, [{ snapshotItem: { configPv: { pvName: 'B' } }, errorMsg: 'no answer' }]];
    return [404, {}];
  };

  it('tells a silent PV from an equal one', () => {
    const rows = compareRows([item('A', 1), item('B', 2), item('C', null), item('D', 4)], [
      { pvName: 'A', equal: true }, { pvName: 'B', equal: false, liveValue: v(3) }, { pvName: 'C', equal: true }, { pvName: 'D', equal: false, liveValue: null }]);
    expect(rows.map((r) => r.state)).toEqual(['same', 'differs', 'nothing', 'silent']);
    expect(rows[0].live).toEqual(v(1));
  });
  it('takes the name of a state for its number', () => {
    const live = { value: 1, enum: { labels: ['OFF', 'ON'] } };
    const at = (name) => compareRows([item('S', name)], [{ pvName: 'S', equal: false, liveValue: live }])[0].state;
    expect([at('ON'), at('OFF')]).toEqual(['same', 'differs']);
  });
  it('writes the stored values of the chosen PVs, whatever the request says', async () => {
    const b = await backend(mountSaveRestore, SAR, service);
    const res = await b.ask('POST', '/saverestore/restore', { snapshot: 's1', pvs: ['A', 'B'], keep: true, values: { A: 999 } });
    expect(res.body).toMatchObject({ written: ['A'], failed: [{ pv: 'B', why: 'no answer' }], kept: { id: 's2' } });
    const at = b.calls.map((c) => c.path.split('/save-restore')[1]);
    expect(at.indexOf('/take-snapshot/c1')).toBeLessThan(at.indexOf('/restore/items'));
    expect(b.calls.find((c) => c.path.endsWith('/restore/items')).body).toEqual([items[0], items[1]]);
    b.close();
  });
  it('says which values the machine did not take, although the service reports success, and does not repeat them', async () => {
    const b = await backend(mountSaveRestore, SAR, (m, p) => (p.endsWith('/restore/items') ? [200, []] : service(m, p)));
    const { body } = await b.ask('POST', '/saverestore/restore', { snapshot: 's1', pvs: ['A', 'B'] });
    expect(body).toMatchObject({ written: ['A'], missing: [{ pv: 'B', now: { value: 9 } }], failed: [], unread: null });
    expect(b.calls.filter((c) => c.path.endsWith('/restore/items'))).toHaveLength(1);
    b.close();
  });
  it('claims nothing when the values cannot be read back', async () => {
    const b = await backend(mountSaveRestore, SAR, (m, p) => (p.endsWith('/restore/items') ? [200, []] : p.includes('/compare/') ? [500, {}] : service(m, p)));
    expect((await b.ask('POST', '/saverestore/restore', { snapshot: 's1', pvs: ['A'] })).body).toMatchObject({ written: [], sent: ['A'], unread: expect.any(String) });
    b.close();
  });
  it('accepts lost digits, not another value', () => {
    expect(isTaken({ state: 'differs', stored: v(12.3456789), live: v(12.345679) })).toBe(true);
    expect(isTaken({ state: 'differs', stored: v(-3.2), live: v(4) })).toBe(false);
    expect(isTaken({ state: 'silent', stored: v(0), live: null })).toBe(false);
  });
  it('writes nothing if one of the PVs cannot be restored', async () => {
    const b = await backend(mountSaveRestore, { ...SAR, PV_WRITE_PREFIXES: 'A' }, service);
    for (const pvs of [['A', 'C'], ['A', 'RO'], ['A', 'B'], ['A', 'nope'], []]) expect((await b.ask('POST', '/saverestore/restore', { snapshot: 's1', pvs })).status).toBeGreaterThanOrEqual(400);
    expect(b.calls.some((c) => c.path.includes('/restore'  + '/items'))).toBe(false);
    b.close();
  });
  it('writes nothing if the present values could not be kept', async () => {
    const b = await backend(mountSaveRestore, SAR, (m, p) => (p.includes('/take-snapshot/') ? [500, {}] : service(m, p)));
    expect((await b.ask('POST', '/saverestore/restore', { snapshot: 's1', pvs: ['A'], keep: true })).status).toBe(502);
    expect(b.calls.some((c) => c.path.endsWith('/restore/items'))).toBe(false);
    b.close();
  });
  it('is off without an account, and never shows it', async () => {
    const off = await backend(mountSaveRestore, { SAVERESTORE_URL: 'http://sar' }, service);
    expect((await off.ask('GET', '/saverestore')).body.enabled).toBe(false);
    expect((await off.ask('GET', '/saverestore/compare/s1')).status).toBe(503);
    off.close();
    const refused = await backend(mountSaveRestore, SAR, () => [401, { message: 'secret-word' }]);
    const res = await refused.ask('GET', '/saverestore/compare/s1');
    expect(res.status).toBe(502);
    expect(JSON.stringify(res.body)).not.toContain('secret-word');
    refused.close();
  });
});

describe('logbook', () => {
  it('checks an entry before sending it', () => {
    const good = { title: 'T', logbooks: ['operations'] };
    expect(checkEntry(good)).toBeNull();
    for (const bad of [{ title: ' ' }, { logbooks: [] }, { replyTo: '1/2' }, { files: [{ name: '../a', data: '' }] }, { files: [{ name: 'a', data: '' }, { name: 'a', data: '' }] }]) expect(checkEntry({ ...good, ...bad })).toBeTruthy();
  });
  it('signs an entry with the person of the token', async () => {
    const b = await backend(mountLogbook, OLOG, (_m, _p, body) => [200, { ...body, id: 7, owner: 'dash', source: body.description }]);
    const res = await b.ask('POST', '/logbook/entries', { title: 'Trip', description: 'QUA01', logbooks: ['operations'], replyTo: 3, owner: 'boss' });
    expect(res.status).toBe(201);
    expect(res.body.entry).toMatchObject({ id: 7, author: 'Ada Rossi (ada)', text: 'QUA01' });
    expect(b.calls[0]).toMatchObject({ method: 'PUT', path: '/Olog/logs', query: { inReplyTo: '3', markup: 'commonmark' } });
    expect(b.calls[0].body.owner).toBeUndefined();
    b.close();
  });
  it('the assistant sees only what it needs, and invented entries are dropped', async () => {
    const asked = [];
    const desk = { off: null, status: async () => ({}), answer: vi.fn(async (_req, res, { messages, read }) => { asked.push(messages[1].content); res.json(read({ reply: 'r', entries: [{ id: 5, why: 'same' }, { id: 99, why: 'made up' }], ticket: null })); }) };
    const b = await backend((app, o) => mountLogbook(app, { ...o, desk }), OLOG, () => [200, { hitCount: 1, logs: [{ id: 5, owner: 'x', title: 'QUA01 trip', source: 'reset', createdDate: 1 }] }]);
    const res = await b.ask('POST', '/logbook/ai', { task: 'similar', request: 'QUA01 tripped again' });
    expect(res.body.entries.map((e) => e.entry.id)).toEqual([5]);
    expect(asked[0]).toContain('#5');
    b.close();
  });
});
