/**
 * ARGUS Connect in the browser, without anything of React: the live connection, what was missed while it was down,
 * what waits to be sent, and the state the components show.
 *
 * Rules it follows:
 *  - Everything written goes over REST with a `client_id` that stays the same when it is sent again.
 *  - A message is replaced only by one with the same or a higher `change_seq`.
 *  - The cursor of a channel is how far the client surely has it. It moves with the `cursor` of a frame and with a
 *    finished synchronization, never with a message that came another way, and it stands still from the moment
 *    something may have been missed until the synchronization has answered.
 */
import { createApi, ConnectError } from './api.js';

const PAGE = 50;
const TYPING_MS = 6000;
const CLOSED = ['private', 'direct', 'group', 'argus'];

export function newId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const START = {
  // off, connecting, online, offline (trying again), signin (the login has ended), refused (no role here)
  status: 'off', synced: false,
  person: null,          // my id, as the server said it
  me: null, meta: null,
  channels: {},          // id -> channel
  messages: {},          // channel id -> { items: { id: message }, more, loading, error }
  outbox: [],            // { client_id, channel_id, thread_id, text, files, state: 'sending' | 'waiting' | 'failed', error, created_at }
  typing: {},            // channel id -> { person id: { name, until } }
  online: {},            // person id -> true, as far as was told
  receipts: {},          // channel id -> { person id: { delivered_seq, read_seq } }
  broadcasts: [],
  unread: 0,             // notifications
  notified: 0,           // grows with each new notification, for a list that is open
};

export const inOrder = (items) => Object.values(items || {}).sort((a, b) => a.seq - b.seq);
/** What a conversation shows: the messages that are not replies in a thread. */
export const rootsOf = (state, channelId) => inOrder(state.messages[channelId]?.items).filter((m) => !m.thread_id);
export const threadOf = (state, channelId, root) => inOrder(state.messages[channelId]?.items).filter((m) => m.thread_id === root);
/** Sent and not yet there: what the server already gave back is not shown twice. */
export function waitingIn(state, channelId, threadId = null) {
  const there = new Set(Object.values(state.messages[channelId]?.items || {}).map((m) => m.client_id).filter(Boolean));
  return state.outbox.filter((o) => o.channel_id === channelId && (o.thread_id || null) === threadId && !there.has(o.client_id));
}
/** The channels of my list, and how much of it is unread. Muted ones do not count. */
export const isMuted = (c) => Boolean(c.me.muted_until && Date.parse(c.me.muted_until) > Date.now());
export const unreadIn = (state) => Object.values(state.channels).reduce((n, c) => n + (c.me.subscribed && !isMuted(c) && c.me.notify !== 'none' ? (c.unread ? 1 : 0) : 0), 0);

export function createConnect({
  base, getToken, name = 'web', getScope = () => '', fetchFn, WebSocketClass = globalThis.WebSocket, random = Math.random, onEvent = () => {},
}) {
  const api = createApi({ base, getToken, fetchFn });
  let state = START;
  const listeners = new Set();
  const cursors = {};       // of the channels whose messages are kept
  let ahead = {};           // cursors of frames that came while something may be missing
  let ws = null;
  let generation = 0;       // a connection that was given up may still speak
  let attempt = 0;
  let retry = null;
  let heart = null;
  let heard = 0;
  let usedToken = null;
  let stopped = true;
  let syncing = null;
  let sending = false;
  const reads = {};         // channel id -> the highest number said to be read
  const delivered = {};
  let deliverTimer = null;
  const justSet = new Set(); // the PVs the person set, to be said
  let wroteTimer = null;
  const typed = {};

  const set = (change) => { state = { ...state, ...(typeof change === 'function' ? change(state) : change) }; for (const l of listeners) l(); };
  const setChannel = (id, change) => set((s) => (s.channels[id] ? { channels: { ...s.channels, [id]: { ...s.channels[id], ...change } } } : {}));

  // ---- messages

  /** Puts messages where they belong. Only a channel whose messages are kept takes them. */
  function keep(list, { opening = null, ...rest } = {}) {
    set((s) => {
      const messages = { ...s.messages };
      if (opening) messages[opening] = { items: {}, more: false, error: '', ...messages[opening], ...rest };
      for (const m of list) {
        const box = messages[m.channel_id];
        if (!box) continue;
        const old = box.items[m.id];
        if (old && old.change_seq > m.change_seq) continue;
        messages[m.channel_id] = { ...box, items: { ...box.items, [m.id]: m } };
      }
      return { messages };
    });
  }

  function forget(channelId) {
    delete cursors[channelId]; delete ahead[channelId];
    set((s) => {
      const { [channelId]: _gone, ...messages } = s.messages;
      return { messages };
    });
  }

  /** The last page of a channel, once. What happens from now on comes by itself. */
  async function open(channelId, { again = false } = {}) {
    const box = state.messages[channelId];
    if (box && !again && (box.loading || !box.error)) return;
    const channel = state.channels[channelId];
    if (!channel) return;
    // Before the page is asked for: anything newer comes with a frame or with the next synchronization.
    if (cursors[channelId] === undefined) cursors[channelId] = channel.last_seq;
    keep([], { opening: channelId, loading: true, error: '' });
    try {
      const page = await api.messages(channelId, { limit: PAGE });
      keep(page.messages, { opening: channelId, loading: false, more: page.more, error: '' });
      if (CLOSED.includes(channel.kind)) {
        const list = await api.receipts(channelId);
        set((s) => ({ receipts: { ...s.receipts, [channelId]: Object.fromEntries(list.map((r) => [r.person_id, r])) } }));
      }
    } catch (e) {
      keep([], { opening: channelId, loading: false, error: e.message });
    }
  }

  async function older(channelId) {
    const box = state.messages[channelId];
    const first = rootsOf(state, channelId)[0];
    if (!box?.more || box.loading || !first) return;
    keep([], { opening: channelId, loading: true });
    try {
      const page = await api.messages(channelId, { limit: PAGE, before: first.seq });
      keep(page.messages, { opening: channelId, loading: false, more: page.more });
    } catch (e) { keep([], { opening: channelId, loading: false, error: e.message }); }
  }

  async function openThread(channelId, rootId) {
    const page = await api.messages(channelId, { thread: rootId, limit: 200 });
    keep(page.messages);
  }

  /** The page around a message found somewhere else: the conversation then goes on from there. */
  async function goTo(channelId, messageId) {
    await open(channelId);
    let m = state.messages[channelId]?.items[messageId];
    if (!m) {
      m = await api.message(messageId);
      const wanted = m.thread_id || m.id;
      if (!state.messages[channelId]?.items[wanted]) {
        // Everything from there to what is already loaded, so that the conversation has no hole.
        while (state.messages[channelId]?.more && !state.messages[channelId].items[wanted]) {
          const before = rootsOf(state, channelId)[0]?.seq;
          await older(channelId);
          if (state.messages[channelId]?.error || rootsOf(state, channelId)[0]?.seq === before) break;
        }
      }
    }
    return m;
  }

  // ---- what was missed

  function sync() {
    if (syncing) { syncing.again = true; return syncing.done; }
    const run = { again: false };
    set({ synced: false });
    run.done = (async () => {
      do {
        run.again = false;
        const mine = generation;
        ahead = {};
        const asked = { ...cursors };
        const got = await api.sync(asked);
        // Asked over a connection that is gone: the next one asks for itself.
        if (mine !== generation) { if (run.again) continue; return; }
        const channels = Object.fromEntries(got.channels.map((c) => [c.id, c]));
        set({ channels, broadcasts: got.broadcasts, unread: got.unread_notifications, synced: true });
        for (const id of got.removed) forget(id);
        for (const id of Object.keys(asked)) if (!channels[id]?.can.read) forget(id);
        const lost = [];
        for (const c of got.changes) { if (c.complete) keep(c.messages); else lost.push(c.channel_id); }
        for (const id of Object.keys(asked)) if (cursors[id] !== undefined) cursors[id] = Math.max(cursors[id], channels[id].last_seq, ahead[id] || 0);
        // Too much to be told one by one: the conversation begins again from its last page.
        for (const id of lost) { forget(id); open(id); }
      } while (run.again);
    })().finally(() => { syncing = null; });
    syncing = run;
    return run.done;
  }

  async function catchUp() {
    const mine = generation;
    try {
      await sync();
      flush();
    } catch (e) {
      if (mine !== generation || stopped) return;
      if (e.status === 403) return end('refused', e.message);
      // Without it nobody knows what is missing: begin again from the connection.
      drop();
    }
  }

  // ---- frames

  function received(f) {
    if (f.type === 'welcome') {
      attempt = 0;
      set({ status: 'online', reason: '', person: f.person_id, online: { ...state.online, [f.person_id]: true } });
      beat(f.heartbeat_seconds);
      catchUp();
      if (!state.me) load();
    } else if (f.type === 'resync') {
      set({ synced: false });
      catchUp();
    } else if (f.type === 'message') onMessage(f);
    else if (f.type === 'channel') set((s) => ({ channels: { ...s.channels, [f.channel.id]: f.channel } }));
    else if (f.type === 'channel.removed') {
      forget(f.channel_id);
      set((s) => { const { [f.channel_id]: _c, ...channels } = s.channels; return { channels }; });
    } else if (f.type === 'receipt') onReceipt(f);
    else if (f.type === 'typing') {
      set((s) => {
        const { [f.person_id]: _p, ...others } = s.typing[f.channel_id] || {};
        return { typing: { ...s.typing, [f.channel_id]: f.on ? { ...others, [f.person_id]: { name: f.name, until: Date.now() + TYPING_MS } } : others } };
      });
      if (f.on) setTimeout(tidyTyping, TYPING_MS + 50);
    } else if (f.type === 'presence') set((s) => { const { [f.person_id]: _p, ...online } = s.online; return { online: f.online ? { ...online, [f.person_id]: true } : online }; });
    else if (f.type === 'notification') {
      const n = f.notification;
      set((s) => ({ unread: s.unread + 1, notified: s.notified + 1 }));
      if (['mention', 'thread', 'direct'].includes(n.kind)) setChannel(n.channel_id, { unread_mentions: (state.channels[n.channel_id]?.unread_mentions || 0) + 1 });
      onEvent({ type: 'notification', notification: n });
    } else if (f.type === 'notifications.read') set((s) => ({ unread: f.unread, notified: s.notified + 1 }));
    else if (f.type === 'broadcast') {
      const b = f.broadcast;
      const isNew = !state.broadcasts.some((x) => x.id === b.id);
      set((s) => ({ broadcasts: b.cancelled_at ? s.broadcasts.filter((x) => x.id !== b.id) : isNew ? [b, ...s.broadcasts] : s.broadcasts.map((x) => (x.id === b.id ? b : x)) }));
      if (isNew && !b.cancelled_at) onEvent({ type: 'broadcast', broadcast: b });
    }
  }

  function onMessage({ message: m, cursor }) {
    const c = state.channels[m.channel_id];
    // Before the number moves: is it one nobody here has counted?
    const isNew = c && cursor > c.last_seq && m.seq === cursor;
    if (cursors[m.channel_id] !== undefined) {
      if (state.synced) cursors[m.channel_id] = Math.max(cursors[m.channel_id], cursor); else ahead[m.channel_id] = Math.max(ahead[m.channel_id] || 0, cursor);
    }
    keep([m]);
    if (c) {
      const mine = m.author.id === state.person;
      setChannel(c.id, {
        last_seq: Math.max(c.last_seq, cursor),
        ...(isNew ? { last_message_at: m.created_at, unread: mine || m.thread_id || m.deleted_at ? c.unread : c.unread + 1 } : {}),
      });
      if (isNew && !mine && CLOSED.includes(c.kind)) deliver(c.id, m.seq);
    }
    if (isNew) set((s) => { const { [m.author.id]: _p, ...typing } = s.typing[m.channel_id] || {}; return { typing: { ...s.typing, [m.channel_id]: typing } }; });
  }

  function onReceipt(r) {
    set((s) => ({ receipts: { ...s.receipts, [r.channel_id]: { ...s.receipts[r.channel_id], [r.person_id]: r } } }));
    const c = state.channels[r.channel_id];
    if (!c || r.person_id !== state.person || r.read_seq <= c.me.last_read_seq) return;
    if (r.read_seq >= c.last_seq) setChannel(c.id, { unread: 0, unread_mentions: 0, me: { ...c.me, last_read_seq: r.read_seq } });
    // Read in part, on another device: how many are left is for the server to say.
    else api.channel(c.id).then((now) => set((s) => (s.channels[c.id] ? { channels: { ...s.channels, [c.id]: now } } : {}))).catch(() => {});
  }

  function tidyTyping() {
    const at = Date.now();
    set((s) => ({ typing: Object.fromEntries(Object.entries(s.typing).map(([c, who]) => [c, Object.fromEntries(Object.entries(who).filter(([, t]) => t.until > at))])) }));
  }

  function deliver(channelId, seq) {
    delivered[channelId] = Math.max(delivered[channelId] || 0, seq);
    deliverTimer ||= setTimeout(() => {
      deliverTimer = null;
      for (const [id, n] of Object.entries(delivered)) { say({ type: 'delivered', channel_id: id, seq: n }); delete delivered[id]; }
    }, 400);
  }

  // ---- the connection

  const say = (frame) => { if (ws?.readyState === 1) ws.send(JSON.stringify(frame)); };

  function connect() {
    clearTimeout(retry); retry = null;
    if (stopped || ws) return;
    const token = getToken();
    if (!token) { set({ status: 'signin' }); return; }
    generation += 1;
    const mine = generation;
    usedToken = token;
    set({ status: state.status === 'offline' ? 'offline' : 'connecting' });
    const socket = new WebSocketClass(`${base.replace(/^http/, 'ws')}/v1/ws`);
    ws = socket;
    socket.onopen = () => { heard = Date.now(); socket.send(JSON.stringify({ type: 'hello', token, client: name, ...(getScope() ? { scope: getScope() } : {}) })); };
    socket.onmessage = (e) => {
      if (mine !== generation) return;
      heard = Date.now();
      let f;
      try { f = JSON.parse(e.data); } catch { return; }
      received(f);
    };
    socket.onclose = (e) => { if (mine === generation) closed(e.code); };
    socket.onerror = () => {};
  }

  function closed(code) {
    generation += 1;
    ws = null;
    clearInterval(heart);
    set({ synced: false });
    if (stopped) return;
    if (code === 4403) return end('refused', 'Your account has no role in Connect');
    // The token ended. A newer one may be here already; otherwise setToken brings it.
    if (code === 4401 && getToken() === usedToken) { set({ status: 'signin' }); return; }
    set({ status: 'offline' });
    attempt += 1;
    const wait = Math.min(30000, 500 * 2 ** Math.min(attempt, 6)) * (0.5 + random() / 2);
    retry = setTimeout(connect, wait);
  }

  /** Gives this connection up and begins another. */
  function drop() {
    const old = ws;
    closed(0);
    try { old?.close(); } catch { /* it was closed already */ }
  }

  function end(status, reason) {
    const old = ws;
    generation += 1; ws = null;
    clearInterval(heart); clearTimeout(retry);
    set({ status, reason, synced: false });
    try { old?.close(); } catch { /* closed */ }
  }

  function beat(seconds) {
    clearInterval(heart);
    heart = setInterval(() => {
      if (Date.now() - heard > seconds * 2500) drop(); else say({ type: 'ping' });
    }, seconds * 1000);
  }

  /** The network is back, or the window is looked at again: do not wait for the next attempt. */
  function wake() {
    if (stopped) return;
    if (!ws && ['offline', 'signin'].includes(state.status)) { attempt = 0; connect(); } else say({ type: 'ping' });
  }

  async function load() {
    try {
      const [me, meta] = await Promise.all([api.me(), api.meta()]);
      set({ me, meta });
    } catch { /* asked again at the next connection */ }
  }

  // ---- writing

  /** Returns at once: what is sent is shown as waiting until the server has it. */
  function send(channelId, { text = '', files = [], mentions = [], thread_id = null, reply_to = null }) {
    const item = {
      client_id: newId(), channel_id: channelId, thread_id, reply_to, text: text.trim(), mentions, created_at: new Date().toISOString(),
      files: files.map((file) => ({ file, name: file.name, id: null })), state: 'waiting', error: '',
    };
    set((s) => ({ outbox: [...s.outbox, item] }));
    flush();
    return item.client_id;
  }
  const outboxSet = (clientId, change) => set((s) => ({ outbox: s.outbox.map((o) => (o.client_id === clientId ? { ...o, ...change } : o)) }));

  /** One after the other, in the order they were written. One that waits holds back those after it; one refused does not. */
  async function flush() {
    if (sending || stopped) return;
    sending = true;
    try {
      for (;;) {
        const o = state.outbox.find((x) => x.state === 'waiting');
        if (!o) return;
        outboxSet(o.client_id, { state: 'sending', error: '' });
        try {
          const ids = [];
          for (const f of o.files) { f.id ||= (await api.upload(o.channel_id, f.file)).id; ids.push(f.id); }
          const m = await api.send(o.channel_id, {
            client_id: o.client_id, type: ids.length ? 'chat.attachment' : 'chat.text', text: o.text, attachments: ids, mentions: o.mentions,
            ...(o.thread_id ? { thread_id: o.thread_id } : {}), ...(o.reply_to ? { reply_to: o.reply_to } : {}),
          });
          keep([m]);
          set((s) => ({ outbox: s.outbox.filter((x) => x.client_id !== o.client_id) }));
        } catch (e) {
          const later = !(e instanceof ConnectError) || e.passing;
          outboxSet(o.client_id, { state: later ? 'waiting' : 'failed', error: e.message });
          if (later) { setTimeout(flush, 4000); return; }
        }
      }
    } finally { sending = false; }
  }

  // ---- what the components call

  async function changed(promise) { const m = await promise; keep([m]); return m; }
  async function channelChanged(promise) {
    const c = await promise;
    set((s) => ({ channels: { ...s.channels, [c.id]: c } }));
    return c;
  }

  return {
    api,
    getState: () => state,
    subscribe: (l) => { listeners.add(l); return () => listeners.delete(l); },
    start() { if (!stopped) return; stopped = false; connect(); },
    stop() {
      stopped = true;
      end('off', '');
      clearTimeout(deliverTimer); deliverTimer = null;
      for (const k of Object.keys(cursors)) delete cursors[k];
      set({ ...START });
    },
    /** The login was renewed. */
    renewed() {
      if (stopped) return;
      const token = getToken();
      if (!token || token === usedToken) return;
      if (ws?.readyState === 1) { usedToken = token; say({ type: 'auth', token }); } else if (!ws) { attempt = 0; connect(); }
    },
    wake, open, older, openThread, goTo, send, flush,
    retry(clientId) { outboxSet(clientId, { state: 'waiting', error: '' }); flush(); },
    discard(clientId) { set((s) => ({ outbox: s.outbox.filter((o) => o.client_id !== clientId || o.state === 'sending') })); },
    edit: (m, text) => changed(api.edit(m.id, text, m.revision)),
    remove: (m) => changed(api.remove(m.id)),
    react: (m, emoji, on) => changed(api.react(m.id, emoji, on)),
    typing(channelId, on = true) {
      const at = Date.now();
      if (on && at - (typed[channelId] || 0) < 3000) return;
      if (!on && !typed[channelId]) return;
      typed[channelId] = on ? at : 0;
      say({ type: 'typing', channel_id: channelId, on });
    },
    /** Everything there is was looked at. Called often: says it once. */
    async read(channelId) {
      const c = state.channels[channelId];
      const box = state.messages[channelId];
      if (!c || !box || !c.me.member) return;
      const seq = Math.max(c.last_seq, 0);
      if (!c.unread && !c.unread_mentions && c.me.last_read_seq >= seq) return;
      if (reads[channelId] >= seq) return;
      reads[channelId] = seq;
      try {
        const r = await api.read(channelId, seq);
        onReceipt({ ...r, channel_id: channelId });
      } catch { delete reads[channelId]; }
    },
    /** A thread was looked at: what was told about its messages is read. The channel's own messages are not. */
    async readThread(channelId, rootId) {
      if (!state.unread) return;
      try {
        const { notifications } = await api.notifications({ unread: true, limit: 100 });
        const items = state.messages[channelId]?.items || {};
        const seen = notifications.filter((n) => n.channel_id === channelId && items[n.message_id]?.thread_id === rootId);
        if (!seen.length) return;
        await Promise.all(seen.map((n) => api.readNotification(n.id)));
        setChannel(channelId, { unread_mentions: Math.max(0, (state.channels[channelId]?.unread_mentions || 0) - seen.length) });
      } catch { /* they stay unread, and are asked for again with the next one */ }
    },
    /** Events that were on the screen: what was told about them is read. `seen(id)`: whether that message was. */
    async readEvents(channelId, seen) {
      if (!state.unread) return;
      try {
        const { notifications } = await api.notifications({ unread: true, limit: 100 });
        await Promise.all(notifications.filter((n) => n.kind === 'event' && n.channel_id === channelId && seen(n.message_id)).map((n) => api.readNotification(n.id)));
      } catch { /* they stay unread */ }
    },
    /** The person set these PVs from this page: whoever follows one of them reads who it was. A slider says it once a second. */
    wrote(pvs) {
      if (!getScope() || !state.person || !state.meta?.features?.includes('events')) return;
      for (const pv of pvs) justSet.add(pv);
      if (wroteTimer) return;
      const tellIt = () => {
        const now = [...justSet].slice(0, 500);
        justSet.clear();
        wroteTimer = now.length ? setTimeout(tellIt, 1000) : null;
        if (now.length) api.wrote(getScope(), now).catch(() => {}); // then the event has no name in it
      };
      wroteTimer = setTimeout(tellIt, 100);
    },
    mine: (c, body) => channelChanged(api.mine(c, body)),
    changeChannel: (c, body) => channelChanged(api.changeChannel(c, body)),
    createChannel: (body) => channelChanged(api.createChannel(body)),
    converse: (people, title) => channelChanged(api.converse(people, title)),
    async acknowledge(id) { const b = await api.acknowledge(id); set((s) => ({ broadcasts: s.broadcasts.map((x) => (x.id === b.id ? b : x)) })); return b; },
    async seen(id) { const b = await api.seen(id); set((s) => ({ broadcasts: s.broadcasts.map((x) => (x.id === b.id ? { ...x, seen_at: b.seen_at } : x)) })); },
    async withdraw(id) { await api.withdraw(id); set((s) => ({ broadcasts: s.broadcasts.filter((x) => x.id !== id) })); },
    setOnline(people) { set((s) => ({ online: { ...s.online, ...Object.fromEntries(people.filter((p) => p.online).map((p) => [p.id, true])) } })); },
  };
}
