/**
 * PVWS (PV Web Socket) client for EPICS PV access.
 *
 * Protocol messages:
 *   Subscribe:   { "type": "subscribe", "pvs": ["PV:NAME"] }
 *   Unsubscribe: { "type": "clear", "pvs": ["PV:NAME"] }
 *   Write:       { "type": "write", "pv": "PV:NAME", "value": <val> }
 *   Keep-alive:  { "type": "ping" }
 *   Update msg:  { "type": "update", "pv": "PV:NAME", "value": <val>, "severity": "...", ... }
 */

const RECONNECT_DELAY_MS = 3000;
/** The web gateway cuts a connection on which nothing came for 60 s, as when all the values on a page are steady. */
const PING_MS = 25000;

/**
 * The state of a PV after an update: null while it does not answer. PVWS answers the first time with a bare time
 * stamp, also for a PV that does not exist, and sends the value null for one that dropped its connection; the
 * labels, units and limits come only once, so that updates are merged.
 */
export function mergeUpdate(before, msg) {
  if (msg.value === null) return null;
  if (!before && !('value' in msg) && !('text' in msg) && !Object.keys(msg).some((k) => k.startsWith('b64'))) return null;
  return before ? { ...before, ...msg } : msg;
}

export default class PvwsClient {
  /** @param writer  (pv, value) => void, in place of writing over this connection (pvWriter.js) */
  constructor(url, { writer = null } = {}) {
    this.url = url;
    this._writer = writer;
    this._ws = null;
    this._listeners = new Map();       // pv -> Set<callback>
    this._statusListeners = new Set();
    this._connected = false;
    this._shouldReconnect = true;
    this._pendingSubscriptions = new Set();
    this._writeOnlyPvs = new Set();   // pvs auto-subscribed by put() (no callbacks)
    this._knownPvs = new Set();       // pvs PVWS has acknowledged (received >=1 update)
    this._latest = new Map();         // the whole last state of each monitored pv, for who subscribes later
    this._reconnectTimer = null;
    this._pingTimer = null;
  }

  /* ---- connection status ---- */

  get connected() {
    return this._connected;
  }

  onStatusChange(cb) {
    this._statusListeners.add(cb);
    return () => this._statusListeners.delete(cb);
  }

  _emitStatus() {
    for (const cb of this._statusListeners) cb(this._connected);
  }

  /* ---- connect / disconnect ---- */

  connect() {
    if (this._ws) return;
    this._shouldReconnect = true;
    this._open();
  }

  disconnect() {
    this._shouldReconnect = false;
    clearTimeout(this._reconnectTimer);
    if (this._ws) {
      this._ws.close();
      this._ws = null;
    }
  }

  _open() {
    try {
      this._ws = new WebSocket(this.url);
    } catch {
      this._scheduleReconnect();
      return;
    }

    this._ws.onopen = () => {
      console.log(`[PVWS] Connected to ${this.url}`);
      this._connected = true;
      clearInterval(this._pingTimer);
      this._pingTimer = setInterval(() => this._send({ type: 'ping' }), PING_MS);
      this._emitStatus();
      // re-subscribe any PVs that were registered while disconnected
      for (const pv of this._pendingSubscriptions) {
        this._sendSubscribe(pv);
      }
      this._pendingSubscriptions.clear();
      // also resubscribe all currently monitored PVs
      for (const pv of this._listeners.keys()) {
        this._sendSubscribe(pv);
      }
      // and re-subscribe PVs we only ever write to (so PVWS allows writes)
      for (const pv of this._writeOnlyPvs) {
        this._sendSubscribe(pv);
      }
    };

    this._ws.onclose = (e) => {
      console.log(`[PVWS] Disconnected (code=${e.code})`);
      clearInterval(this._pingTimer);
      this._connected = false;
      this._ws = null;
      this._knownPvs.clear();
      this._latest.clear();
      this._emitStatus();
      this._scheduleReconnect();
    };

    this._ws.onerror = (e) => {
      console.warn('[PVWS] WebSocket error', e);
    };

    this._ws.onmessage = (evt) => {
      let msg;
      try {
        msg = JSON.parse(evt.data);
      } catch {
        return;
      }
      if (msg.type === 'error') {
        console.warn(`[PVWS] Server error: ${msg.message}`);
        return;
      }
      if (msg.type === 'update' && msg.pv) {
        this._knownPvs.add(msg.pv);
        const cbs = this._listeners.get(msg.pv);
        if (cbs) {
          this._latest.set(msg.pv, { ...this._latest.get(msg.pv), ...msg });
          for (const cb of cbs) cb(msg);
        }
      }
    };
  }

  _scheduleReconnect() {
    if (!this._shouldReconnect) return;
    this._reconnectTimer = setTimeout(() => this._open(), RECONNECT_DELAY_MS);
  }

  /* ---- subscribe / unsubscribe ---- */

  subscribe(pv, callback) {
    if (!this._listeners.has(pv)) {
      this._listeners.set(pv, new Set());
    }
    this._listeners.get(pv).add(callback);
    // PVWS answers the first subscription only: a second view of a steady value would stay empty.
    if (this._latest.has(pv)) {
      queueMicrotask(() => { if (this._latest.has(pv) && this._listeners.get(pv)?.has(callback)) callback(this._latest.get(pv)); });
    }

    if (this._connected) {
      this._sendSubscribe(pv);
    } else {
      this._pendingSubscriptions.add(pv);
    }

    // return unsubscribe function
    return () => {
      const cbs = this._listeners.get(pv);
      if (cbs) {
        cbs.delete(callback);
        if (cbs.size === 0) {
          this._listeners.delete(pv);
          this._latest.delete(pv);
          this._sendClear(pv);
        }
      }
    };
  }

  /* ---- write ---- */

  /**
   * Write a value to a PV.
   *
   * PVWS rejects writes to PVs it isn't currently monitoring ("Cannot write
   * unknown PV"). For pure write-only triggers (e.g. motor record `.TWR`,
   * `.TWF`, `.STOP`, `.HOMF`, custom `:POI_GO`) the dashboard never calls
   * subscribe(), so we transparently subscribe here before sending the write.
   *
   * Sending subscribe + write back-to-back races the CA channel connection on
   * the server side, so for newly-subscribed PVs we wait for the first update
   * (= channel is open) before issuing the write. We retry briefly to cover
   * slow CA connections, then give up.
   */
  put(pv, value) {
    if (this._writer) { this._writer(pv, value); return; }
    console.log(`[PVWS] Sending write: ${pv} = ${JSON.stringify(value)}`);

    const isKnown = this._knownPvs.has(pv);
    const alreadySubscribed = this._listeners.has(pv) || this._writeOnlyPvs.has(pv);

    if (!alreadySubscribed) {
      this._writeOnlyPvs.add(pv);
      if (this._connected) {
        this._sendSubscribe(pv);
      } else {
        this._pendingSubscriptions.add(pv);
      }
    }

    if (isKnown) {
      this._send({ type: 'write', pv, value });
      return;
    }

    // Wait for the channel to be acknowledged by PVWS before writing.
    // Poll up to ~3s; matches PVWS' typical CA connection time.
    const deadline = Date.now() + 3000;
    const trySend = () => {
      if (this._knownPvs.has(pv)) {
        this._send({ type: 'write', pv, value });
      } else if (Date.now() < deadline && this._connected) {
        setTimeout(trySend, 100);
      } else {
        console.warn(`[PVWS] Write to ${pv} dropped: channel never connected`);
      }
    };
    setTimeout(trySend, 100);
  }

  /* ---- internal send helpers ---- */

  _sendSubscribe(pv) {
    this._send({ type: 'subscribe', pvs: [pv] });
  }

  _sendClear(pv) {
    this._send({ type: 'clear', pvs: [pv] });
  }

  _send(msg) {
    if (!this._ws || this._ws.readyState !== WebSocket.OPEN) {
      // Socket not ready: queue subscribe requests so they're re-sent on reconnect.
      if (msg.type === 'subscribe' && Array.isArray(msg.pvs)) {
        for (const pv of msg.pvs) this._pendingSubscriptions.add(pv);
      }
      return;
    }
    try {
      this._ws.send(JSON.stringify(msg));
    } catch (err) {
      // Socket may have transitioned OPEN → CLOSING between the readyState
      // check and send(). Re-queue subscriptions so the next reconnect restores them.
      console.warn('[PVWS] send failed:', err);
      if (msg.type === 'subscribe' && Array.isArray(msg.pvs)) {
        for (const pv of msg.pvs) this._pendingSubscriptions.add(pv);
      }
    }
  }
}
