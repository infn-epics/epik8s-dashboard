/**
 * Displays that run on the server: Phoebus itself, without windows, runs the display with its rules and Python
 * scripts (k8s-backend/opi-engine.js). It sends the finished widgets, which are drawn here as any others.
 *
 * PVs of the control system are read by this browser as always; local ones (loc://) live on the server and arrive with
 * the display. Clicks and writes to local PVs go back. The server does not write to the control system.
 */
import { parseDisplay, parseWidget } from './display.js';
import PvHub, { parseLocal } from './pvs.js';
import { call, openStream } from '../services/opiApi.js';

/**
 * PVs for one display that runs on the server. Those of the control system come through `page`, the PvHub shared by all
 * open displays: PVWS sends the whole value only to the first who asks for it.
 */
export class LiveHub extends PvHub {
  constructor(page) { super(null); this.page = page; this.given = new Map(); }

  // eslint-disable-next-line class-methods-use-this
  _local() { /* The type and first value are the server's business. */ }

  _start(e, name) {
    if (/^(sim:\/\/|=)/.test(name)) { super._start(e, name); return; }
    if (!name.startsWith('loc://')) {
      const now = this.page.peek(name);
      if (now.connected) this._set(e, now, true);
      e.stop = this.page.subscribe(name, (state) => this._set(e, state, true));
      return;
    }
    e.local = true;
    const state = this.given.get(e.key);
    if (state) this._set(e, state, true);
  }

  give(name, { nan, ...v }) {
    const key = parseLocal(name).core;
    const state = nan ? { ...v, value: NaN } : v;
    this.given.set(key, state);
    const e = this.pvs.get(key);
    if (e) this._set(e, state, true);
  }
}

/** Contents that a change of the widget itself does not carry. */
const keepContents = (now, old) => ({
  ...now, children: old.children, props: now.type === 'tabs' ? { ...now.props, tabs: old.props.tabs } : now.props,
});

/**
 * One open display. `state` is replaced on every change of structure or connection:
 *   { status: 'opening' | 'open' | 'ended', display, title, path, error, code }
 * `on(message)` gets what is for the page: ask, asked, open, close, web, toast, problem.
 */
export class LiveDisplay {
  constructor({ file, macros, key, pvs, on, transport = { openStream, call } }) {
    this.hub = new LiveHub(pvs);
    this.on = on;
    this.transport = transport;
    this.state = { status: 'opening', path: file };
    this.listeners = new Set();
    this.widgets = new Map();
    this.watchers = new Map();
    this.stop = new AbortController();
    this._run({ file, macros, key });
  }

  async _run(body) {
    try {
      await this.transport.openStream('/api/v1/opi/engine/session', body, (m) => { if (!this.stop.signal.aborted) this._message(m); }, this.stop.signal);
      if (this.state.status !== 'ended') this._end('The connection to the display closed');
    } catch (e) { this._end(e.status ? e.message : 'The connection to the display was lost', e.status); }
  }

  _end(error, code) { if (!this.stop.signal.aborted) this._set({ status: 'ended', error, code }); }

  close() { this.stop.abort(); this.hub.close(); this.listeners.clear(); this.watchers.clear(); }

  _set(patch) { this.state = { ...this.state, ...patch }; for (const cb of [...this.listeners]) cb(); }

  subscribe = (cb) => { this.listeners.add(cb); return () => this.listeners.delete(cb); };

  _message(m) {
    switch (m.t) {
      case 'session': this.id = m.id; this._set({ path: m.file }); return;
      case 'display': {
        const display = parseDisplay(m.xml);
        this.widgets = new Map();
        this._index(display.widget);
        this._set({ status: 'open', display, title: m.title });
        for (const set of this.watchers.values()) for (const cb of [...set]) cb();
        return;
      }
      case 'widgets':
        for (const { id, xml } of m.list) {
          const old = this.widgets.get(id);
          if (!old) continue;   // gone meanwhile
          this.widgets.set(id, keepContents(parseWidget(xml), old));
          for (const cb of [...(this.watchers.get(id) || [])]) cb();
        }
        return;
      case 'pv': this.hub.give(m.name, m.v); return;
      case 'alive': return;
      case 'end': this._end('The display was closed on the server'); return;
      default: this.on(m, this);
    }
  }

  _index(w) {
    if (w.id !== undefined) this.widgets.set(w.id, w);
    for (const c of w.children) this._index(c);
    if (w.type === 'tabs') for (const t of w.props.tabs) for (const c of t.children) this._index(c);
  }

  widget(id) { return this.widgets.get(id); }

  watch(id, cb) {
    if (!this.watchers.has(id)) this.watchers.set(id, new Set());
    const set = this.watchers.get(id);
    set.add(cb);
    return () => { set.delete(cb); if (!set.size) this.watchers.delete(id); };
  }

  /** Resolves to whether the server took it. What comes of it arrives as messages. */
  async act(what) {
    if (this.state.status !== 'open') return false;
    try { await this.transport.call('/api/v1/opi/engine/act', { method: 'POST', body: JSON.stringify({ session: this.id, ...what }) }); return true; } catch (e) {
      if (!this.stop.signal.aborted) this.on({ t: 'toast', text: `Not done: ${e.message}`, failed: true }, this);
      return false;
    }
  }
}

/** Ask what a script or button asks. The answer is text, or null for Cancel. */
export async function answerTo(m, title, dialogs) {
  const lines = String(m.text || '').trim().split('\n');
  const [head, ...rest] = lines.length > 1 || lines[0].length > 80 ? [title, ...lines] : lines;
  const message = rest.join('\n') || undefined;
  switch (m.kind) {
    case 'confirm': return (await dialogs.confirm({ title: head || title, message, action: 'OK' })) ? 'true' : 'false';
    case 'select': return dialogs.choose({ title: head || title, message, options: (m.options || []).map((o) => ({ value: o, label: o || '(empty)' })) });
    case 'password': return dialogs.prompt({ title: head || title, message, label: 'Password', type: 'password', action: 'Continue' });
    case 'save': return dialogs.prompt({ title: head || title, message, label: 'File on the server', value: m.initial || '', action: 'Save' });
    default: await dialogs.confirm({ title: head || title, message, action: 'OK' }); return 'true';
  }
}
