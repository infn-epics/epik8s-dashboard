import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { card, line } from '../src/services/connect/card.js';
import { createConnect, rootsOf, threadOf, unreadIn, waitingIn } from '../src/services/connect/client.js';

const examples = (name) => JSON.parse(readFileSync(new URL(`./fixtures/connect/${name}.json`, import.meta.url)));

describe('how a message is shown (contracts/rendering.md)', () => {
  it.each([...examples('messages'), ...examples('unknown')].map((e) => [e.case, e]))('%s', (_, e) => {
    expect(card(e.message)).toEqual(e.card);
  });
  it('says something in one line for every type', () => {
    for (const e of examples('messages')) expect(line(e.message)).toBeTruthy();
  });
});

const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const settle = async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); };

const channel = (id, over = {}) => ({
  id, kind: 'public', name: id, people: [], last_seq: 0, unread: 0, unread_mentions: 0, last_message_at: null,
  me: { member: true, subscribed: true, notify: 'mentions', muted_until: null, last_read_seq: 0 }, can: { read: true, post: true }, ...over,
});
const message = (seq, over = {}) => ({
  id: `m${seq}`, channel_id: 'c', seq, change_seq: seq, type: 'chat.text', schema_version: 1, author: { id: OTHER, name: 'Bruno' }, text: `t${seq}`, payload: {},
  refs: [], attachments: [], reactions: [], thread_id: null, client_id: null, created_at: '2026-12-31T10:00:00Z', deleted_at: null, ...over,
});

/** A server in a few lines: `answers` by path, and the sockets the client opened. */
function setup(answers = {}, scope = '') {
  const sockets = [];
  class Socket {
    constructor(url) { this.url = url; this.readyState = 0; this.sent = []; sockets.push(this); }

    send(t) { this.sent.push(JSON.parse(t)); }

    close() { this.readyState = 3; }

    open() { this.readyState = 1; this.onopen(); }

    say(f) { this.onmessage({ data: JSON.stringify(f) }); }

    lose(code = 1006) { this.readyState = 3; this.onclose({ code }); }

    welcome() { this.open(); this.say({ type: 'welcome', person_id: ME, heartbeat_seconds: 25 }); }
  }
  const calls = [];
  const all = {
    'GET /v1/me': () => ({ id: ME, name: 'Anna' }),
    'GET /v1/meta': () => ({ features: [] }),
    'POST /v1/sync': () => ({ channels: [channel('c')], changes: [], removed: [], broadcasts: [], unread_notifications: 0 }),
    'GET /v1/channels/c/messages': () => ({ messages: [], more: false }),
    ...answers,
  };
  let token = 'T1';
  const fetchFn = async (url, { method, body, headers }) => {
    const u = new URL(url);
    const key = `${method} ${u.pathname}`;
    const sent = typeof body === 'string' ? JSON.parse(body) : body;
    calls.push({ key, body: sent, q: Object.fromEntries(u.searchParams), auth: headers.Authorization });
    const out = await all[key]?.(sent, u);
    if (out === undefined) return { ok: false, status: 404, json: async () => ({ problem: { error: 'no', code: 'x' } }) };
    if (out?.status) return { ok: false, status: out.status, json: async () => ({ problem: { error: out.error, code: out.code } }) };
    return { ok: true, status: 200, json: async () => out };
  };
  const events = [];
  const connect = createConnect({ base: 'https://connect.test', getToken: () => token, getScope: () => scope, fetchFn, WebSocketClass: Socket, random: () => 0, onEvent: (e) => events.push(e) });
  connect.start();
  return { connect, sockets, calls, events, answers: all, setToken: (t) => { token = t; }, of: (key) => calls.filter((c) => c.key === key), last: () => sockets.at(-1) };
}
const texts = (s, c = 'c') => rootsOf(s.connect.getState(), c).map((m) => m.text);

describe('the client of ARGUS Connect', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('signs in with the first frame, never with the address', async () => {
    const s = setup();
    s.last().welcome();
    await settle();
    expect(s.last().url).toBe('wss://connect.test/v1/ws');
    expect(s.last().sent[0]).toEqual({ type: 'hello', token: 'T1', client: 'web' });
    expect(s.connect.getState()).toMatchObject({ status: 'online', synced: true, person: ME });
  });

  it('says whose dashboard it is, and which PVs the person set from it', async () => {
    const s = setup({ 'GET /v1/meta': () => ({ features: ['events'] }), 'POST /v1/me/pv-writes': () => ({}) }, 'btf');
    s.connect.wrote(['EARLY']); // before the sign-in there is nobody to name
    s.last().welcome(); await settle();
    expect(s.last().sent[0]).toMatchObject({ type: 'hello', scope: 'btf' });
    s.connect.wrote(['A', 'B']); s.connect.wrote(['A', 'C']);
    await vi.advanceTimersByTimeAsync(300);
    for (let i = 0; i < 50; i += 1) { s.connect.wrote(['A']); await vi.advanceTimersByTimeAsync(40); } // a slider, for two seconds
    await vi.advanceTimersByTimeAsync(5000);
    const said = s.of('POST /v1/me/pv-writes').map((c) => c.body);
    expect(said[0]).toEqual({ scope: 'btf', pvs: ['A', 'B', 'C'] });
    expect(said.slice(1).every((b) => b.pvs.join() === 'A')).toBe(true);
    expect(said.length).toBeGreaterThan(2); expect(said.length).toBeLessThan(6);
    const without = setup({}, 'btf');
    without.last().welcome(); await settle();
    without.connect.wrote(['A']); await vi.advanceTimersByTimeAsync(300);
    expect(without.of('POST /v1/me/pv-writes')).toEqual([]);
  });

  it('reads what was told of an event when the event was on the screen', async () => {
    const told = [{ id: 'n1', kind: 'event', channel_id: 'c', message_id: 'm1' }, { id: 'n2', kind: 'event', channel_id: 'c', message_id: 'm2' }, { id: 'n3', kind: 'mention', channel_id: 'c', message_id: 'm1' }];
    const s = setup({
      'POST /v1/sync': () => ({ channels: [channel('c', { kind: 'feed' })], changes: [], removed: [], broadcasts: [], unread_notifications: 3 }),
      'GET /v1/notifications': () => ({ notifications: told }), 'POST /v1/notifications/n1/read': () => ({}),
    });
    s.last().welcome(); await settle();
    await s.connect.readEvents('c', (id) => id === 'm1');
    expect(s.calls.filter((c) => c.key.endsWith('/read')).map((c) => c.key)).toEqual(['POST /v1/notifications/n1/read']);
  });

  it('keeps the newest version of a message, whatever comes last', async () => {
    const s = setup();
    s.last().welcome(); await settle();
    await s.connect.open('c');
    s.last().say({ type: 'message', message: message(1, { change_seq: 3, text: 'changed' }), cursor: 3 });
    s.last().say({ type: 'message', message: message(1), cursor: 1 });
    expect(texts(s)).toEqual(['changed']);
  });

  it('asks from where it surely has everything, not from the newest message it saw', async () => {
    const s = setup();
    s.last().welcome(); await settle();
    await s.connect.open('c');
    // The first message arrives as it was changed later (3); the second one (2) is still on its way when the line drops.
    s.last().say({ type: 'message', message: message(1, { change_seq: 3 }), cursor: 1 });
    s.last().lose();
    s.answers['POST /v1/sync'] = () => ({ channels: [channel('c', { last_seq: 3 })], changes: [{ channel_id: 'c', complete: true, messages: [message(2), message(1, { change_seq: 3 })] }], removed: [], broadcasts: [], unread_notifications: 0 });
    vi.advanceTimersByTime(40000);
    s.last().welcome(); await settle();
    expect(s.of('POST /v1/sync').at(-1).body).toEqual({ cursors: { c: 1 } });
    expect(texts(s)).toEqual(['t1', 't2']);
    s.last().lose(); vi.advanceTimersByTime(40000); s.last().welcome(); await settle();
    expect(s.of('POST /v1/sync').at(-1).body).toEqual({ cursors: { c: 3 } });
  });

  it('does not move on while a synchronization is under way or has failed', async () => {
    const s = setup();
    s.last().welcome(); await settle();
    await s.connect.open('c');
    s.answers['POST /v1/sync'] = () => ({ status: 503, error: 'busy' });
    s.last().say({ type: 'resync' });
    s.last().say({ type: 'message', message: message(9), cursor: 9 });
    await settle();
    expect(s.connect.getState().status).toBe('offline');
    vi.advanceTimersByTime(40000);
    s.last().welcome(); await settle();
    expect(s.of('POST /v1/sync').at(-1).body).toEqual({ cursors: { c: 0 } });
    expect(texts(s)).toEqual(['t9']);
  });

  it('loads a conversation again when too much was missed, and forgets what can no longer be read', async () => {
    const s = setup({ 'GET /v1/channels/d/messages': () => ({ messages: [message(1, { channel_id: 'd' })], more: false }) });
    s.answers['POST /v1/sync'] = () => ({ channels: [channel('c'), channel('d')], changes: [], removed: [], broadcasts: [], unread_notifications: 0 });
    s.last().welcome(); await settle();
    await s.connect.open('c'); await s.connect.open('d');
    s.answers['POST /v1/sync'] = () => ({ channels: [channel('c', { last_seq: 900 })], changes: [{ channel_id: 'c', complete: false, messages: [] }], removed: ['d'], broadcasts: [], unread_notifications: 0 });
    s.answers['GET /v1/channels/c/messages'] = () => ({ messages: [message(900)], more: true });
    s.last().say({ type: 'resync' }); await settle();
    expect(texts(s)).toEqual(['t900']);
    expect(s.connect.getState().messages.d).toBeUndefined();
    s.last().say({ type: 'channel.removed', channel_id: 'c' });
    expect(s.connect.getState().messages.c).toBeUndefined();
    expect(s.connect.getState().channels.c).toBeUndefined();
  });

  it('sends the same message again until it is there, and shows it once', async () => {
    const s = setup();
    s.last().welcome(); await settle();
    await s.connect.open('c');
    let up = false;
    s.answers['POST /v1/channels/c/messages'] = (b) => (up ? message(1, { text: b.text, client_id: b.client_id, author: { id: ME } }) : { status: 503, error: 'busy' });
    s.connect.send('c', { text: ' hello ' });
    await settle();
    expect(waitingIn(s.connect.getState(), 'c')).toMatchObject([{ text: 'hello', state: 'waiting', error: 'busy' }]);
    up = true;
    vi.advanceTimersByTime(5000); await settle();
    const [a, b] = s.of('POST /v1/channels/c/messages');
    expect(a.body.client_id).toBe(b.body.client_id);
    expect(s.connect.getState().outbox).toEqual([]);
    expect(texts(s)).toEqual(['hello']);
  });

  it('hides what is waiting as soon as the message arrives the other way', async () => {
    const s = setup();
    s.last().welcome(); await settle();
    await s.connect.open('c');
    s.answers['POST /v1/channels/c/messages'] = () => new Promise(() => {});
    const id = s.connect.send('c', { text: 'x' });
    await settle();
    s.last().say({ type: 'message', message: message(1, { client_id: id }), cursor: 1 });
    expect(waitingIn(s.connect.getState(), 'c')).toEqual([]);
  });

  it('stops at a refusal and goes on with the next', async () => {
    const s = setup();
    s.last().welcome(); await settle();
    await s.connect.open('c');
    s.answers['POST /v1/channels/c/messages'] = (b) => (b.text === 'bad' ? { status: 403, error: 'You cannot write here' } : message(1, { text: b.text, client_id: b.client_id }));
    s.connect.send('c', { text: 'bad' });
    s.connect.send('c', { text: 'good' });
    await settle(); await settle();
    expect(s.connect.getState().outbox).toMatchObject([{ text: 'bad', state: 'failed', error: 'You cannot write here' }]);
    expect(texts(s)).toEqual(['good']);
  });

  it('counts what is unread once, and not my own words, replies or changes', async () => {
    const s = setup();
    s.last().welcome(); await settle();
    const unread = () => s.connect.getState().channels.c.unread;
    s.last().say({ type: 'message', message: message(1), cursor: 1 });
    s.last().say({ type: 'message', message: message(1), cursor: 1 });
    s.last().say({ type: 'message', message: message(1, { change_seq: 2 }), cursor: 2 });
    s.last().say({ type: 'message', message: message(3, { author: { id: ME } }), cursor: 3 });
    s.last().say({ type: 'message', message: message(4, { thread_id: 'm1' }), cursor: 4 });
    expect(unread()).toBe(1);
    expect(unreadIn(s.connect.getState())).toBe(1);
    s.last().say({ type: 'receipt', channel_id: 'c', person_id: ME, delivered_seq: 4, read_seq: 4 });
    expect(unread()).toBe(0);
  });

  it('says once how far it has read', async () => {
    const s = setup({ 'PUT /v1/channels/c/read': (b) => ({ person_id: ME, delivered_seq: b.seq, read_seq: b.seq }) });
    s.last().welcome(); await settle();
    await s.connect.open('c');
    s.last().say({ type: 'message', message: message(1), cursor: 1 });
    s.connect.read('c'); s.connect.read('c'); await settle(); s.connect.read('c'); await settle();
    expect(s.of('PUT /v1/channels/c/read').map((c) => c.body)).toEqual([{ seq: 1 }]);
  });

  it('keeps the replies of a thread apart', async () => {
    const s = setup();
    s.last().welcome(); await settle();
    await s.connect.open('c');
    s.last().say({ type: 'message', message: message(1), cursor: 1 });
    s.last().say({ type: 'message', message: message(2, { thread_id: 'm1' }), cursor: 2 });
    expect(texts(s)).toEqual(['t1']);
    expect(threadOf(s.connect.getState(), 'c', 'm1').map((m) => m.text)).toEqual(['t2']);
  });

  it('reads what was told of a thread, and only that, when the thread was looked at', async () => {
    const told = (id, over) => ({ id, kind: 'thread', channel_id: 'c', message_id: 'm2', ...over });
    const t = setup({
      'GET /v1/notifications': () => ({ unread: 3, notifications: [told('n1'), told('n2', { message_id: 'm3' }), told('n3', { channel_id: 'other' })] }),
      'POST /v1/notifications/n1/read': () => ({}),
    });
    t.last().welcome(); await settle();
    await t.connect.open('c');
    await t.connect.readThread('c', 'm1');
    expect(t.of('GET /v1/notifications')).toHaveLength(0); // nothing is unread
    t.last().say({ type: 'message', cursor: 1, message: message(1) });
    t.last().say({ type: 'message', cursor: 2, message: message(2, { thread_id: 'm1' }) });
    t.last().say({ type: 'message', cursor: 3, message: message(3) });
    for (const n of [told('n1'), told('n2', { message_id: 'm3' })]) t.last().say({ type: 'notification', notification: n });
    await t.connect.readThread('c', 'm1');
    expect(t.calls.filter((c) => c.key.endsWith('/read')).map((c) => c.key)).toEqual(['POST /v1/notifications/n1/read']);
    expect(t.connect.getState().channels.c.unread_mentions).toBe(1);
  });
  it('waits for a new login when the old one has ended, and gives a renewed one to the open connection', async () => {
    const s = setup();
    s.last().welcome(); await settle();
    s.setToken('T2'); s.connect.renewed(); s.connect.renewed();
    expect(s.last().sent.filter((f) => f.type === 'auth')).toEqual([{ type: 'auth', token: 'T2' }]);
    s.last().lose(4401);
    vi.advanceTimersByTime(60000);
    expect(s.connect.getState().status).toBe('signin');
    expect(s.sockets).toHaveLength(1);
    s.setToken('T3'); s.connect.renewed();
    s.last().welcome(); await settle();
    expect(s.sockets).toHaveLength(2);
    expect(s.last().sent[0].token).toBe('T3');
    s.last().lose(4403);
    vi.advanceTimersByTime(60000);
    expect(s.connect.getState().status).toBe('refused');
    expect(s.sockets).toHaveLength(2);
  });

  it('gives up a connection that went silent', async () => {
    const s = setup();
    s.last().welcome(); await settle();
    vi.advanceTimersByTime(50000);
    expect(s.sockets).toHaveLength(1);
    vi.advanceTimersByTime(60000);
    expect(s.sockets).toHaveLength(2);
  });

  it('asks once more when the line dropped during a synchronization', async () => {
    const s = setup();
    let answer;
    const good = s.answers['POST /v1/sync'];
    s.answers['POST /v1/sync'] = () => new Promise((ok) => { answer = () => ok(good()); });
    s.last().welcome(); await settle();
    s.last().lose(); vi.advanceTimersByTime(40000); s.last().welcome(); await settle();
    s.answers['POST /v1/sync'] = good;
    answer(); await settle(); await settle();
    expect(s.of('POST /v1/sync')).toHaveLength(2);
    expect(s.connect.getState()).toMatchObject({ status: 'online', synced: true });
  });

  it('shows an announcement until it is withdrawn, and tells of it once', async () => {
    const s = setup();
    s.last().welcome(); await settle();
    const b = { id: 'b', title: 'Access', priority: 'warning', ack_required: true, cancelled_at: null };
    s.last().say({ type: 'broadcast', broadcast: b });
    s.last().say({ type: 'broadcast', broadcast: { ...b, acknowledged_at: '2026-12-31T10:00:00Z' } });
    expect(s.events).toHaveLength(1);
    expect(s.connect.getState().broadcasts).toMatchObject([{ id: 'b', acknowledged_at: '2026-12-31T10:00:00Z' }]);
    s.last().say({ type: 'broadcast', broadcast: { ...b, cancelled_at: '2026-12-31T10:01:00Z' } });
    expect(s.connect.getState().broadcasts).toEqual([]);
  });

  it('forgets everything at sign-out', async () => {
    const s = setup();
    s.last().welcome(); await settle();
    await s.connect.open('c');
    s.connect.stop();
    expect(s.connect.getState()).toMatchObject({ status: 'off', person: null, channels: {}, messages: {}, outbox: [] });
  });
});
