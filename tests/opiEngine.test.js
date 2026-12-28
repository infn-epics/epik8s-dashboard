import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer } from 'http';
import { requiredCapability } from '../k8s-backend/auth.js';
import { engineStatus, mountOpiEngine } from '../k8s-backend/opi-engine.js';
import { LiveDisplay, LiveHub, answerTo } from '../src/opi/engine.js';
import { parseDisplay } from '../src/opi/display.js';
import PvHub from '../src/opi/pvs.js';

/** The little of Express the route uses, on a real server: streams and broken connections behave as they do in use. */
function serve(user) {
  const routes = {};
  const app = { get: (p, h) => { routes[`GET ${p}`] = h; }, post: (p, h) => { routes[`POST ${p}`] = h; } };
  const server = createServer(async (req, res) => {
    let text = '';
    for await (const c of req) text += c;
    res.status = (s) => { res.statusCode = s; return res; };
    res.json = (j) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(j)); };
    routes[`${req.method} ${req.url}`]({ body: text ? JSON.parse(text) : {}, path: req.url, user }, res);
  });
  return { app, server };
}
const env = { OPI_ENGINE_URL: 'http://engine:8790', OPI_ENGINE_KEY: 'k'.repeat(20) };
const until = async (f) => { for (let i = 0; i < 100; i += 1) { if (f()) return; await new Promise((r) => { setTimeout(r, 10); }); } throw new Error('did not happen'); };

describe('the way in to the display engine', () => {
  let server;
  afterEach(() => { server?.closeAllConnections(); server?.close(); server = null; });
  const start = async (fetchFn, { user = { sub: 'anna' }, authEnabled = true, e = env } = {}) => {
    const made = serve(user);
    server = made.server;
    mountOpiEngine(made.app, { env: e, authEnabled, fetchFn });
    await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
    const base = `http://127.0.0.1:${server.address().port}/api/v1/opi/engine`;
    return (path, body, signal) => fetch(base + path, body ? { method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  };

  it('needs the read role, and only for the two requests it knows', () => {
    expect(requiredCapability('GET', '/api/v1/opi/engine')).toBe('pv.read');
    expect(requiredCapability('POST', '/api/v1/opi/engine/session')).toBe('pv.read');
    expect(requiredCapability('POST', '/api/v1/opi/engine/act')).toBe('pv.read');
    expect(requiredCapability('POST', '/api/v1/opi/engine/status')).toBeNull();
    expect(requiredCapability('DELETE', '/api/v1/opi/engine/session')).toBeNull();
  });

  it('is off until it is configured, and without login unless asked for', () => {
    expect(engineStatus({}, true).enabled).toBe(false);
    expect(engineStatus({ OPI_ENGINE_URL: 'x' }, true).enabled).toBe(false);
    expect(engineStatus(env, true).enabled).toBe(true);
    expect(engineStatus(env, false).enabled).toBe(false);
    expect(engineStatus({ ...env, OPI_ENGINE_WITHOUT_LOGIN: 'true' }, false).enabled).toBe(true);
  });

  it('names the user itself, passes lines on as they come, and closes the display when the browser leaves', async () => {
    const seen = [];
    let push;
    const call = await start(async (url, init) => {
      seen.push({ url, user: init.headers['X-Engine-User'], key: init.headers['X-Engine-Key'], body: JSON.parse(init.body) });
      if (url.endsWith('/act')) return Response.json({ ok: true });
      return new Response(new ReadableStream({ start(c) { push = (t) => c.enqueue(new TextEncoder().encode(t)); push('{"t":"session"}\n'); } }), { status: 200 });
    });
    const gone = new AbortController();
    const res = await call('/session', { file: 'opi/a.bob', macros: { A: '1' }, user: 'bruno', tag: 'mine' }, gone.signal);
    const reader = res.body.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('{"t":"session"}\n');
    push('{"t":"alive"}\n');
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('{"t":"alive"}\n');
    expect(res.headers.get('x-accel-buffering')).toBe('no');
    expect(seen[0]).toMatchObject({ url: 'http://engine:8790/session', user: 'anna', key: env.OPI_ENGINE_KEY, body: { file: 'opi/a.bob', macros: { A: '1' } } });
    expect(seen[0].body.user).toBeUndefined();
    expect(seen[0].body.tag).not.toBe('mine');
    gone.abort();
    await until(() => seen.length === 2);
    expect(seen[1].body).toEqual({ do: 'close', tag: seen[0].body.tag });
  });

  it('refuses unknown requests and people without a name, and does not leak the key', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failing = vi.fn(async () => { throw new Error(`secret ${env.OPI_ENGINE_KEY}`); });
    let call = await start(failing);
    expect((await call('/act', { do: 'close', tag: 'x' })).status).toBe(400);
    expect(failing).not.toHaveBeenCalled();
    const res = await call('/act', { do: 'click', session: 's', widget: 1 });
    expect(res.status).toBe(502);
    expect(await res.text() + JSON.stringify(log.mock.calls)).not.toContain(env.OPI_ENGINE_KEY);
    server.close();
    call = await start(failing, { user: {} });
    expect((await call('/session', { file: 'opi/a.bob' })).status).toBe(403);
    log.mockRestore();
  });

  it('passes on what the engine objects to', async () => {
    const call = await start(async () => Response.json({ error: 'Not a display of this beamline' }, { status: 400 }));
    const res = await call('/session', { file: '../x' });
    expect([res.status, (await res.json()).error]).toEqual([400, 'Not a display of this beamline']);
  });
});

const XML = `<display version="2.0.0"><name>D</name><width>300</width><height>200</height>
  <widget type="textupdate" version="2.0.0" id="4"><name>T</name><pv_name>loc://x</pv_name></widget>
  <widget type="embedded" version="2.0.0" id="5"><name>E</name><live_path>opi/lib/e.bob</live_path><live_width>50</live_width><live_height>20</live_height>
    <widget type="label" version="2.0.0" id="6"><name>L</name><text>one</text></widget></widget>
  <widget type="tabs" version="2.0.0" id="7"><name>Tabs</name><tabs><tab><name>A</name><children><widget type="label" version="2.0.0" id="8"><name>In</name><text>in</text></widget></children></tab></tabs></widget>
  <widget type="table" version="2.0.0" id="9"><name>Tab</name><live_rows>[["a &amp; b","1"]]</live_rows></widget></display>`;

describe('a display that runs on the server', () => {
  const open = (extra = {}) => {
    const got = []; const acts = [];
    let send; let finish; let fail;
    const transport = {
      openStream: (_path, body, on, signal) => new Promise((resolve, reject) => { got.body = body; got.signal = signal; send = on; finish = resolve; fail = reject; }),
      call: async (_path, o) => { acts.push(JSON.parse(o.body)); return { ok: true }; },
    };
    const live = new LiveDisplay({ file: 'opi/d.bob', macros: {}, pvs: new PvHub(null), on: (m) => got.push(m), transport, ...extra });
    send({ t: 'session', id: 's1', file: 'opi/d.bob' });
    send({ t: 'display', title: 'D', xml: XML });
    return { live, got, acts, send, finish: () => finish(), fail: (e) => fail(e) };
  };

  it('indexes the widgets, inside tabs and embedded displays too', () => {
    const { live } = open();
    expect(live.state.status).toBe('open');
    expect([4, 5, 6, 7, 8, 9].map((id) => live.widget(id)?.props.name)).toEqual(['T', 'E', 'L', 'Tabs', 'In', 'Tab']);
    expect(JSON.parse(live.widget(9).props.live_rows)).toEqual([['a & b', '1']]);
  });

  it('changes one widget, tells only those who watch it, and keeps what is inside', () => {
    const { live, send } = open();
    const five = vi.fn(); const six = vi.fn();
    live.watch(5, five); live.watch(6, six);
    send({ t: 'widgets', list: [{ id: 5, xml: '<widget type="embedded" version="2.0.0" id="5"><name>E2</name></widget>' }, { id: 7, xml: '<widget type="tabs" version="2.0.0" id="7"><name>Tabs</name><active_tab>0</active_tab></widget>' }, { id: 99, xml: '<widget type="label" id="99"/>' }] });
    expect(five).toHaveBeenCalledOnce();
    expect(six).not.toHaveBeenCalled();
    expect(live.widget(5).props.name).toBe('E2');
    expect(live.widget(5).children[0].id).toBe(6);
    expect(live.widget(7).props.tabs[0].children[0].id).toBe(8);
  });

  it('sends clicks with its session, and says when the display ended', async () => {
    const { live, acts, finish } = open();
    expect(await live.act({ do: 'click', widget: 4 })).toBe(true);
    expect(acts).toEqual([{ session: 's1', do: 'click', widget: 4 }]);
    finish();
    await until(() => live.state.status === 'ended');
    expect(await live.act({ do: 'click', widget: 4 })).toBe(false);
    expect(live.state.display).toBeTruthy();
  });

  it('shows what the server objects to, but not the words of a network error', async () => {
    const a = open(); a.fail(Object.assign(new Error('No more than 12 displays'), { status: 429 }));
    await until(() => a.live.state.status === 'ended');
    expect(a.live.state).toMatchObject({ error: 'No more than 12 displays', code: 429 });
    const b = open(); b.fail(new TypeError('network'));
    await until(() => b.live.state.status === 'ended');
    expect(b.live.state.error).toBe('The connection to the display was lost');
  });

  it('is quiet after closing', () => {
    const { live, got, send } = open();
    live.close();
    expect(got.signal.aborted).toBe(true);
    send({ t: 'toast', text: 'late' });
    expect(got).toHaveLength(0);
  });
});

describe('PVs of a display on the server', () => {
  it('takes local values from the server, whenever they come', async () => {
    const hub = new LiveHub(new PvHub(null));
    hub.give('loc://early', { connected: true, vtype: 'VString', text: 'hello', severity: 'NONE' });
    hub.subscribe('loc://early<VString>("other")', () => {});
    expect(hub.peek('loc://early').text).toBe('hello');
    const cb = vi.fn();
    hub.subscribe('loc://late(5)', cb);
    expect(hub.peek('loc://late').connected).toBe(false);
    hub.give('loc://late', { connected: true, value: null, nan: true, severity: 'NONE' });
    expect(hub.peek('loc://late').value).toBeNaN();
    await until(() => cb.mock.calls.length > 0);
  });

  it('shows a control-system PV that another open display reads already', async () => {
    // PVWS sends the whole value to the first subscriber only.
    const client = { subs: 0, subscribe(_pv, cb) { this.subs += 1; if (this.subs === 1) cb({ type: 'update', value: 7, severity: 'NONE' }); return () => {}; } };
    const page = new PvHub(client);
    const first = new LiveHub(page); const second = new LiveHub(page);
    first.subscribe('BEAM:I', () => {}); second.subscribe('BEAM:I', () => {});
    await until(() => first.peek('BEAM:I').connected && second.peek('BEAM:I').connected);
    expect([first.peek('BEAM:I').value, second.peek('BEAM:I').value, client.subs]).toEqual([7, 7, 1]);
    second.subscribe('=`BEAM:I`*2', () => {});
    await until(() => second.peek('=`BEAM:I`*2').connected);
    expect(second.peek('=`BEAM:I`*2').value).toBe(14);
  });
});

describe('questions from scripts', () => {
  const dialogs = (answer) => ({ confirm: vi.fn(async () => answer), prompt: vi.fn(async () => answer), choose: vi.fn(async () => answer) });
  it('turns every answer, and Cancel, into what the script expects', async () => {
    expect(await answerTo({ kind: 'confirm', text: 'Go?' }, 'D', dialogs(true))).toBe('true');
    expect(await answerTo({ kind: 'confirm', text: 'Go?' }, 'D', dialogs(false))).toBe('false');
    expect(await answerTo({ kind: 'select', text: 'Which', options: ['a', ''] }, 'D', dialogs(null))).toBeNull();
    expect(await answerTo({ kind: 'password', text: 'Password' }, 'D', dialogs('x'))).toBe('x');
    expect(await answerTo({ kind: 'message', text: 'Done' }, 'D', dialogs(false))).toBe('true');
  });
  it('keeps a long text out of the heading', async () => {
    const d = dialogs(true);
    await answerTo({ kind: 'message', text: 'First\nSecond' }, 'Magnets', d);
    expect(d.confirm.mock.calls[0][0]).toMatchObject({ title: 'Magnets', message: 'First\nSecond' });
  });
});

it('ordinary display files keep widgets without numbers', () => {
  expect(parseDisplay('<display version="2.0.0"><widget type="label"><name>a</name></widget></display>').widget.children[0].id).toBeUndefined();
});
