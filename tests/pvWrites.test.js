/** PV writes from the page to the machine: who may, in which order, and what is said when one does not arrive. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocketServer } from 'ws';
import { mountPvWrite, writeAllThroughPvws } from '../k8s-backend/pv-write.js';
import { createPvWriter, sendWrites, writeProblemText } from '../src/services/pvWriter.js';
import { loginNeeded, pvWrites, writeAccess } from '../src/context/writeAccess.js';
import { pvWriter } from '../src/services/pvWriter.js';
import PvwsClient, { mergeUpdate } from '../src/services/pvws.js';
import { conditionPv, statePvs, stateOf, worstState } from '../src/models/deviceState.js';
import { canWrite } from '../src/opi/render/runtime.jsx';
import { deviceToWidgetType, getWidgetType } from '../src/widgets/registry.js';

/** As PVWS: a bare time stamp at once, then the value of a PV that exists, after its own delay. */
let server;
async function pvws(pvs) {
  const written = [];
  server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  server.on('connection', (ws) => ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    const say = (o) => ws.readyState === 1 && ws.send(JSON.stringify(o));
    if (m.type === 'subscribe') for (const pv of m.pvs) {
      say({ type: 'update', pv, readonly: true, seconds: 1, nanos: 0 });
      const has = pvs[pv];
      if (has) setTimeout(() => say({ type: 'update', pv, value: 0, severity: 'NONE', readonly: Boolean(has.readonly) }), has.ms || 0);
    }
    if (m.type === 'write') { if (pvs[m.pv].refuse) say({ type: 'error', message: `Cannot write ${m.pv}: no` }); else written.push([m.pv, m.value]); }
  }));
  await new Promise((r) => { server.once('listening', r); });
  return { url: `ws://127.0.0.1:${server.address().port}`, written };
}
afterEach(() => { server?.clients.forEach((c) => c.terminate()); server?.close(); server = null; });
const quick = { connectMs: 300, settleMs: 40 };

describe('writing through the PV server', () => {
  it('keeps the order of one device, also when an earlier PV is slower', async () => {
    const { url, written } = await pvws({ 'CAM:TIFF1:FilePath': { ms: 80 }, 'CAM:TIFF1:Capture': {} });
    expect(await writeAllThroughPvws(url, [{ pv: 'CAM:TIFF1:FilePath', value: '/a' }, { pv: 'CAM:TIFF1:Capture', value: 1 }], quick)).toEqual([null, null]);
    expect(written).toEqual([['CAM:TIFF1:FilePath', '/a'], ['CAM:TIFF1:Capture', 1]]);
  });
  it('a device that does not answer holds up only itself', async () => {
    const { url, written } = await pvws({ 'M:Q2:STATE_SP': {}, 'M:Q1:CURRENT_SP': {} });
    const done = writeAllThroughPvws(url, [{ pv: 'M:Q1:STATE_SP', value: 'OFF' }, { pv: 'M:Q1:CURRENT_SP', value: 0 }, { pv: 'M:Q2:STATE_SP', value: 'OFF' }], quick);
    await vi.waitFor(() => expect(written).toEqual([['M:Q2:STATE_SP', 'OFF']]), { timeout: 200 });
    expect(await done).toEqual(['M:Q1:STATE_SP did not connect', null, null]);
  });
  it('says what the server refused, and what is read-only', async () => {
    const { url, written } = await pvws({ 'A:1': { refuse: true }, 'B:1': { readonly: true }, 'C:1': {} });
    expect(await writeAllThroughPvws(url, [{ pv: 'A:1', value: 1 }, { pv: 'B:1', value: 1 }, { pv: 'C:1', value: 1 }], quick)).toEqual(['Cannot write A:1: no', 'B:1 is read-only', null]);
    expect(written).toEqual([['C:1', 1]]);
  });
  it('a server that is not there is said for every write', async () => {
    const all = await writeAllThroughPvws('ws://127.0.0.1:9', [{ pv: 'A:1', value: 1 }, { pv: 'B:1', value: 1 }], quick);
    expect(all.every((e) => /not reachable/.test(e))).toBe(true);
  });
});

describe('the route for several writes', () => {
  const setup = (answer) => {
    let post; const log = vi.fn(); const writeAll = vi.fn(async (_u, list) => answer || list.map(() => null));
    mountPvWrite({ get: () => {}, post: (_p, h) => { post = h; } }, { env: { PVWS_URL: 'ws://x', PV_WRITE_PREFIXES: 'A:' }, authEnabled: true, writeAll, log });
    return { log, writeAll, post: async (body) => { const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; await post({ body, user: { preferred_username: 'op1' } }, res); return res; } };
  };
  it('logs each one, and names those that failed', async () => {
    const s = setup([null, 'A:2 is read-only']);
    expect((await s.post({ writes: [{ pv: 'A:1', value: 1 }, { pv: 'A:2', value: 2 }] })).body).toEqual({ ok: false, failed: [{ pv: 'A:2', error: 'A:2 is read-only' }] });
    expect(s.log.mock.calls.map((c) => c[0])).toEqual(['[pv-write] op1 A:1 = 1', '[pv-write] op1 A:2 = 2 FAILED: A:2 is read-only']);
  });
  it('writes nothing when one of them is not allowed', async () => {
    const s = setup();
    for (const writes of [[{ pv: 'A:1', value: 1 }, { pv: 'B:1', value: 1 }], [], 'A:1', [null], Array(501).fill({ pv: 'A:1', value: 1 })]) expect((await s.post({ writes })).code).toBe(400);
    expect(s.writeAll).not.toHaveBeenCalled();
  });
});

describe('the queue of the page', () => {
  const tick = () => new Promise((r) => { setTimeout(r, 0); });
  const held = () => { const sent = []; const open = []; return { sent, open, send: (list) => { sent.push(list.map((w) => [w.pv, w.value])); return new Promise((r) => { open.push((failed = []) => r(failed)); }); } }; };
  it('sends together what is asked together, in order', async () => {
    const h = held(); const put = createPvWriter({ send: h.send, signedIn: () => true });
    put('C:T:Path', '/a'); put('C:T:Num', 3); put('C:T:Go', 1);
    await tick();
    expect(h.sent).toEqual([[['C:T:Path', '/a'], ['C:T:Num', 3], ['C:T:Go', 1]]]);
  });
  it('the same device waits for its turn, another one does not', async () => {
    const h = held(); const put = createPvWriter({ send: h.send, signedIn: () => true });
    put('M1.VAL', 5); await tick();
    put('M1.STOP', 1); put('M2.STOP', 1); await tick();
    expect(h.sent).toEqual([[['M1.VAL', 5]], [['M2.STOP', 1]]]);
    h.open[0](); await tick();
    expect(h.sent[2]).toEqual([['M1.STOP', 1]]);
  });
  it('of a slider only the last place counts, of a button every press', async () => {
    const h = held(); const put = createPvWriter({ send: h.send, signedIn: () => true });
    put('S:SP', 1); put('S:SP', 2); put('S:SP', 3); put('M1.TWF', 1); put('M1.TWF', 1);
    await tick();
    expect(h.sent).toEqual([[['S:SP', 3], ['M1.TWF', 1], ['M1.TWF', 1]]]);
  });
  it('sends nothing without login, and says so', async () => {
    const h = held(); const tell = vi.fn(); createPvWriter({ send: h.send, signedIn: () => false, tell })('A:1', 1);
    await tick();
    expect(h.sent).toEqual([]);
    expect(writeProblemText(tell.mock.calls[0][0])).toBe('Sign in to control devices');
  });
  it('tells what failed and goes on', async () => {
    const h = held(); const tell = vi.fn(); const done = vi.fn(); const put = createPvWriter({ send: h.send, signedIn: () => true, tell, done });
    put('A:1', 1); put('B:1', 1); await tick(); put('A:1', 2);
    h.open[0]([{ pv: 'A:1', error: 'A:1 is read-only' }]); await tick();
    expect(done.mock.calls).toEqual([[['B:1']]]); // only what arrived
    expect(tell).toHaveBeenCalledWith([{ pv: 'A:1', error: 'A:1 is read-only' }]);
    expect(h.sent[1]).toEqual([['A:1', 2]]);
    expect(writeProblemText([{ pv: 'A:1', error: 'A:1 is read-only' }])).toBe('Not written: A:1 is read-only');
    expect(writeProblemText(['A', 'B', 'C', 'D'].map((pv) => ({ pv, error: 'No' })))).toBe('Not written: A, B, C and 1 more. No');
  });
  it('a backend older than the page gets them one by one', async () => {
    const asked = [];
    const old = async (body) => { asked.push(body); if (body.writes) throw Object.assign(new Error('Not a writable PV name'), { status: 400 }); if (body.pv === 'B:1') throw Object.assign(new Error('no'), { status: 502 }); return { ok: true }; };
    expect(await sendWrites([{ pv: 'A:1', value: 1 }, { pv: 'B:1', value: 1 }], old)).toEqual([{ pv: 'B:1', error: 'no', status: 502 }]);
    expect(asked.slice(1)).toEqual([{ pv: 'A:1', value: 1 }, { pv: 'B:1', value: 1 }]);
    // Any other refusal is not a reason to write them one by one.
    expect(await sendWrites([{ pv: 'A:1', value: 1 }, { pv: 'B:1', value: 1 }], async () => { throw Object.assign(new Error('Forbidden'), { status: 403 }); })).toHaveLength(2);
  });
});

describe('who may control', () => {
  const env = {};
  it('needs login where the address has one, also with ?oidc=off', () => {
    expect(loginNeeded({ hostname: 'btf-dashboard.x.it', search: '', env })).toBe(true);
    expect(loginNeeded({ hostname: 'btf-dashboard.x.it', search: '?oidc=off', env })).toBe(true);
    expect(loginNeeded({ hostname: 'localhost', search: '', env })).toBe(false);
  });
  it('with login nothing is written over the connection of the page', () => {
    const client = new PvwsClient('ws://x', pvWrites({ hostname: 'btf-dashboard.x.it', search: '', env }));
    expect(client._writer).toBe(pvWriter);
    client._send = vi.fn(); client._writer = vi.fn();
    client.put('A:1', 1);
    expect(client._writer).toHaveBeenCalledWith('A:1', 1);
    expect(client._send).not.toHaveBeenCalled();
    expect(pvWrites({ hostname: 'localhost', search: '', env }).writer).toBeNull();
  });
  it('follows the role', () => {
    expect(writeAccess({ needed: false }).allowed).toBe(true);
    expect(writeAccess({ needed: true, isAuthenticated: false })).toEqual({ allowed: false, reason: 'Sign in to control devices' });
    expect(writeAccess({ needed: true, isAuthenticated: true, user: { roles: ['pv.read'] } }).allowed).toBe(false);
    expect(writeAccess({ needed: true, isAuthenticated: true, user: { roles: ['pv.read', 'pv.write'] } }).allowed).toBe(true);
  });
});

describe('what a value says about a device', () => {
  const stamp = { type: 'update', pv: 'A', readonly: true, seconds: 1, nanos: 0 };
  it('a bare time stamp is no connection, and a dropped one leaves no old value', () => {
    expect(mergeUpdate(null, stamp)).toBeNull();
    const live = mergeUpdate(null, { ...stamp, value: 5, severity: 'NONE', units: 'A' });
    expect(mergeUpdate(live, { ...stamp, seconds: 2 })).toMatchObject({ value: 5, seconds: 2 });
    expect(mergeUpdate(live, { value: 6 })).toMatchObject({ value: 6, units: 'A' });
    expect(mergeUpdate(live, { ...stamp, value: null })).toBeNull();
    expect(mergeUpdate(null, { b64srt: 'AAA=' })).toBeTruthy();
    expect(stateOf({ value: null, severity: 'NONE' })).toBe('undefined');
    expect(stateOf({ b64srt: 'AAA=', severity: 'NONE' })).toBe('ok');
  });
  it('a supply in fault is in alarm although its current is not', () => {
    const q = { name: 'Q', pvPrefix: 'B:Q', family: 'mag', type: 'ocem' };
    const pvs = statePvs(q, getWidgetType(deviceToWidgetType(q)));
    expect(pvs).toEqual(['B:Q:CURRENT_RB', 'B:Q:STATE_RB']);
    const current = { value: 0, severity: 'NONE' };
    expect(worstState([current, { value: 5, text: 'CONN_FAULT', severity: 'MAJOR' }])).toBe('major');
    expect(worstState([current, undefined])).toBe('ok');
    expect(worstState([undefined, undefined])).toBe('undefined');
    expect(worstState([])).toBe('none');
    expect(conditionPv({ pv_name: 'X:Y', pvPrefix: 'B:Q' }, { stateSuffix: ':STATE_RB' })).toBeNull();
  });
});

describe('a control of a display', () => {
  const pv = { connected: true, value: 1, readonly: true };
  it('follows "Enable control", also when the PV server of the page marks every PV as read-only', () => {
    expect(canWrite({ pv_name: 'A:SP' }, pv, true)).toBe(true);
    expect(canWrite({ pv_name: 'A:SP' }, pv, false)).toBe(false);
    expect(canWrite({ pv_name: 'loc://x' }, pv, false)).toBe(true);
    expect(canWrite({ pv_name: 'A:SP' }, { connected: false }, true)).toBe(false);
    expect(canWrite({ pv_name: 'A:SP', enabled: false }, pv, true)).toBe(false);
    expect(canWrite({}, pv, true)).toBe(false);
  });
});

describe('the connection of the page', () => {
  const stub = () => {
    const made = [];
    vi.stubGlobal('WebSocket', class { static OPEN = 1; constructor() { this.readyState = 1; this.sent = []; made.push(this); } send(s) { this.sent.push(JSON.parse(s).type); } close() { this.readyState = 3; this.onclose({ code: 1000 }); } });
    return made;
  };
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  it('keeps itself alive, before the web gateway cuts it at 60 s', () => {
    vi.useFakeTimers(); const made = stub();
    const client = new PvwsClient('ws://x'); client.connect(); made[0].onopen();
    vi.advanceTimersByTime(59000);
    expect(made[0].sent).toEqual(['ping', 'ping']);
    client.disconnect(); vi.advanceTimersByTime(120000);
    expect(made[0].sent).toHaveLength(2);
  });
  it('one timer for each connection, also after a cut', () => {
    vi.useFakeTimers(); const made = stub();
    const client = new PvwsClient('ws://x'); client.connect(); made[0].onopen();
    made[0].onclose({ code: 1006 }); vi.advanceTimersByTime(3000); made[1].onopen();
    vi.advanceTimersByTime(26000);
    expect([made[0].sent, made[1].sent]).toEqual([[], ['ping']]);
    client.disconnect();
  });
});
