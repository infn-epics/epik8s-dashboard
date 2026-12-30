import { describe, it, expect, vi, afterEach } from 'vitest';
import express from 'express';
import { requiredCapability } from '../k8s-backend/auth.js';
import { checkTicket, mountTickets } from '../k8s-backend/tickets.js';
import { mountLogbook } from '../k8s-backend/logbook.js';
import { describe as describeWindow, offered, offerMenu } from '../src/services/pageMenu.js';
import { connectionPv, mainPv, stateOf } from '../src/models/deviceState.js';
import { deviceToWidgetType, getWidgetType } from '../src/widgets/registry.js';
import PvwsClient from '../src/services/pvws.js';

const ENV = { HUB_URL: 'https://hub.test', HUB_WORKSPACE: 'sparc', HUB_TOKEN: 'secret-token', HUB_WEB_URL: 'https://web.test/' };
const SCHEMAS = [{ uid: 's-other', name: 'Bug', workspace_id: 'core' }, { uid: 's-bug', name: 'Bug', workspace_id: 'sparc' }];
let close = () => {};
afterEach(() => close());

async function backend({ env = ENV, me = { workspace_id: 'sparc' }, answer = () => null, authEnabled = true, mount = mountTickets } = {}) {
  const calls = [];
  const fetchFn = async (url, init) => {
    const { pathname } = new URL(url);
    calls.push({ method: init.method, path: pathname, body: init.body, headers: init.headers });
    const said = answer(init.method, pathname, init.body);
    if (said) return new Response(JSON.stringify(said[1]), { status: said[0] });
    if (pathname === '/v1/me') return Response.json(me);
    if (pathname === '/v1/schemas') return Response.json(SCHEMAS);
    if (init.method === 'POST' && pathname === '/v1/issues') return Response.json({ ...JSON.parse(init.body), key: 'SPARC-TCK-0007', state: 'new', created_at: '2026-12-30T10:00:00Z' }, { status: 201 });
    return Response.json([], { status: 200 });
  };
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use((req, _res, next) => { req.user = { preferred_username: 'ada', name: 'Ada Rossi' }; next(); });
  mount(app, { env, authEnabled, fetchFn });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  close = () => server.close();
  const ask = async (method, path, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/v1${path}`, { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: await res.json() };
  };
  return { ask, calls };
}

describe('tickets in the knowledge hub', () => {
  it('reading and opening need the logbook roles', () => {
    expect(requiredCapability('GET', '/api/v1/tickets')).toBe('logbook.read');
    expect(requiredCapability('GET', '/api/v1/tickets/list')).toBe('logbook.read');
    expect(requiredCapability('POST', '/api/v1/tickets')).toBe('logbook.write');
    expect(requiredCapability('DELETE', '/api/v1/tickets')).toBeNull();
    expect(requiredCapability('POST', '/api/v1/tickets/list')).toBeNull();
  });
  it('opens one in the workspace, signed, with its picture', async () => {
    const { ask, calls } = await backend();
    const { status, body } = await ask('POST', '/tickets', { title: ' Leak ', description: 'Text', kind: 'Bug', priority: 'high', labels: ['dashboard'], files: [{ name: 'a b.png', type: 'image/png', data: Buffer.from('picture').toString('base64') }] });
    expect(status).toBe(201);
    expect(body).toMatchObject({ missing: [], ticket: { key: 'SPARC-TCK-0007', title: 'Leak', author: 'Ada Rossi' } });
    expect(body.ticket.link).toMatch(/^https:\/\/web\.test\/tickets\/[0-9a-f-]{36}\?ws=sparc$/);
    const made = JSON.parse(calls.find((c) => c.path === '/v1/issues').body);
    expect(made).toMatchObject({ title: 'Leak', schema_uid: 's-bug', priority: 'high', created_by: 'Ada Rossi', description: 'Text\n\n*Opened in the dashboard by Ada Rossi (ada)*' });
    const sent = calls.at(-1);
    expect(sent.path).toBe(`/v1/issues/${made.uid}/attachments`);
    expect(sent.headers).toMatchObject({ Authorization: 'Bearer secret-token' });
    expect(sent.headers['Content-Type']).toMatch(/^multipart\/form-data; boundary=/);
    expect(sent.body.toString()).toContain('filename="a b.png"');
    expect(sent.body.toString()).toContain('picture');
  });
  it('says which file is missing instead of failing after the ticket exists', async () => {
    const { ask } = await backend({ answer: (m, p) => (p.endsWith('/attachments') ? [413, { detail: { error: 'too large' } }] : null) });
    const { status, body } = await ask('POST', '/tickets', { title: 'x', files: [{ name: 'a.png', type: 'image/png', data: 'AAAA' }] });
    expect(status).toBe(201);
    expect(body.missing).toEqual([{ name: 'a.png', reason: 'The knowledge hub: too large' }]);
  });
  it('refuses a token of another workspace, before it writes anything', async () => {
    const { ask, calls } = await backend({ me: { workspace_id: 'btf' } });
    expect((await ask('GET', '/tickets')).body).toMatchObject({ enabled: false, configured: true, reason: expect.stringContaining('"btf"') });
    expect((await ask('POST', '/tickets', { title: 'x' })).status).toBe(502);
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });
  it('is off without its settings or without login, and never shows the token', async () => {
    const { ask } = await backend({ env: {} });
    expect((await ask('GET', '/tickets')).body).toMatchObject({ enabled: false, configured: false });
    close();
    const open = await backend({ authEnabled: false });
    expect((await open.ask('POST', '/tickets', { title: 'x' })).status).toBe(503);
    expect(JSON.stringify((await open.ask('GET', '/tickets')).body)).not.toContain('secret-token');
  });
  it('lists by state and words, the newest first', async () => {
    const t = (uid, title, at, closed) => ({ uid, title, created_at: at, closed_at: closed, labels: [], state: 'new', created_by: '0b1d6a51-3c43-4c43-9f0e-0f4b0f1f2a3b' });
    const { ask } = await backend({ answer: (m, p) => (p === '/v1/issues' ? [200, [t('1', 'Old leak', '2026-01-01T00:00:00Z'), t('2', 'New leak', '2026-02-01T00:00:00Z'), t('3', 'Leak done', '2026-03-01T00:00:00Z', '2026-03-02T00:00:00Z')]] : null) });
    const { body } = await ask('GET', '/tickets/list?state=open&query=LEAK');
    expect(body.tickets.map((x) => x.id)).toEqual(['2', '1']);
    expect(body.tickets[0].author).toBe('');
  });
  it('checks what is sent', () => {
    expect(checkTicket({ title: 'x' })).toBeNull();
    for (const bad of [{}, { title: 'x', priority: 'huge' }, { title: 'x', kind: 'Incident' }, { title: 'x', files: [{ name: '../a', data: '' }] }, { title: 'x', labels: 'a' }]) expect(checkTicket(bad)).toBeTruthy();
  });
});

it('a logbook entry with a file is still sent as a form', async () => {
  const { ask, calls } = await backend({ mount: mountLogbook, env: { OLOG_URL: 'http://olog/Olog', OLOG_USERNAME: 'dash', OLOG_PASSWORD: 'p' }, answer: () => [200, { id: 4, owner: 'dash', source: 'x' }] });
  expect((await ask('POST', '/logbook/entries', { title: 'T', logbooks: ['Ops'], files: [{ name: 'a.png', type: 'image/png', data: Buffer.from('picture').toString('base64') }] })).status).toBe(201);
  expect(calls[0].headers['Content-Type']).toMatch(/^multipart\/form-data; boundary=/);
  expect(calls[0].body.toString()).toContain('name="logEntry"; filename="logEntry.json"');
});

describe('the right-click menu', () => {
  it('collects from the inside out, and what was clicked counts most', () => {
    const nativeEvent = {};
    offerMenu({ nativeEvent }, { items: [{ label: 'Copy PV name' }], about: { pv: 'A:B' } });
    offerMenu({ nativeEvent }, { items: [{ label: 'Detail view' }], about: { name: 'QUAD01', pv: 'other' } });
    expect(offered({ nativeEvent }).groups.map((g) => g[0].label)).toEqual(['Copy PV name', 'Detail view']);
    expect(offered(nativeEvent)).toMatchObject({ field: true, about: { pv: 'A:B', name: 'QUAD01' } });
    expect(offered({ nativeEvent: {} })).toBeNull();
  });
  it('writes what the entry is about', () => {
    const text = describeWindow({ page: 'Beamline', address: 'http://x/beamline', about: { name: 'QUAD01', family: 'mag', iocName: 'mags', zone: 'GUN', pvPrefix: 'S:Q1', state: 'invalid' } });
    expect(text).toMatch(/^- Window: \[Beamline\]\(http:\/\/x\/beamline\), /);
    expect(text).toContain('- Device: QUAD01 (mag, IOC mags, zone GUN)\n- State: invalid\n- PVs: S:Q1');
  });
});

describe('state of a device', () => {
  const pvOf = (family, type) => { const d = { name: 'D', pvPrefix: 'P:D', family, type }; return mainPv(d, getWidgetType(deviceToWidgetType(d))); };
  it('comes from the main value of its kind', () => {
    expect(pvOf('mag', 'easydriver')).toBe('P:D:CURRENT_RB');
    expect(pvOf('vac', 'ipcmini')).toBe('P:D:PRES_RB');
    expect(pvOf('mot', 'pollux')).toBe('P:D.RBV');
    expect(pvOf('io', 'rtd')).toBe('P:D:TEMP_RB');
    expect(pvOf('rf', 'softioc')).toBeNull();
    expect(pvOf('net', 'moxaNport')).toBeNull();
  });
  it('a chosen PV of a widget stays as it is', () => {
    expect(connectionPv({ pv_name: 'X:Y', pvPrefix: 'P' }, { connectionSuffix: ':A' })).toBe('X:Y');
    expect(connectionPv({ pv_name: 'P', pvPrefix: 'P' }, { connectionSuffix: ':A' })).toBe('P:A');
    expect(connectionPv({}, null)).toBeNull();
  });
  it('without a value it is not connected', () => {
    expect(stateOf(undefined)).toBe('undefined');
    expect(stateOf({ severity: 'NONE' })).toBe('undefined');
    expect(stateOf({ value: 0, severity: 'NONE' })).toBe('ok');
    expect(stateOf({ value: 1, severity: 'MAJOR' })).toBe('major');
  });
});

it('a second view of a steady value gets it at once', async () => {
  const client = new PvwsClient('ws://none');
  client._send = () => {};
  vi.stubGlobal('WebSocket', class {});
  client._open();
  client._ws.onopen();
  const [first, second] = [vi.fn(), vi.fn()];
  const stop = client.subscribe('A', first);
  const say = (m) => client._ws.onmessage({ data: JSON.stringify({ type: 'update', pv: 'A', ...m }) });
  say({ value: 1, units: 'A' }); say({ value: 2 });
  const stopSecond = client.subscribe('A', second);
  await Promise.resolve();
  expect(second).toHaveBeenCalledWith(expect.objectContaining({ value: 2, units: 'A' }));
  expect(first).toHaveBeenCalledTimes(2);
  stop(); stopSecond();
  const third = vi.fn();
  client.subscribe('A', third);
  await Promise.resolve();
  expect(third).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});
