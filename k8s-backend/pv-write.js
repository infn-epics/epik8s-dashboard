/**
 * Role-checked PV writes: POST /api/v1/pv/write  { pv, value } or { writes: [...] }
 *
 * The browser's own PVWS socket writes without asking who the user is. Where login
 * is configured, everything in the dashboard writes through here instead: the auth middleware has
 * already required the `pv.write` role on this beamline, and every write is logged
 * with the user's name. The route is off unless PVWS_URL is set, and refuses
 * writes while login is off unless PV_WRITE_WITHOUT_LOGIN=true.
 *
 * Environment:
 *   PVWS_URL                ws(s)://<beamline>-pvws.<domain>/pvws/pv
 *   PV_WRITE_PREFIXES       comma-separated PV prefixes that may be written (default: any)
 *   PV_WRITE_WITHOUT_LOGIN  "true" to accept writes when OIDC_ISSUER is unset
 */
import WebSocket from 'ws';

const CONNECT_MS = 5000;
const SETTLE_MS = 400;
const MAX_WRITES = 500;

/** Reason a write request is malformed or out of scope, else null. */
export function checkWrite({ pv, value } = {}, prefixes = []) {
  if (typeof pv !== 'string' || !/^((ca|pva):\/\/)?[A-Za-z0-9_:.\-[\]{}<>;$+/]{1,200}$/.test(pv)) return 'Not a writable PV name';
  const scalar = (v) => (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.length <= 40000);
  if (!scalar(value) && !(Array.isArray(value) && value.length <= 100000 && value.every(scalar))) {
    return 'The value must be a number, a text or a list of them';
  }
  const name = pv.replace(/^(ca|pva):\/\//, '');
  if (prefixes.length && !prefixes.some((p) => name.startsWith(p))) return `This backend does not write ${name}`;
  return null;
}

/** What a PV belongs to: its name without the last part (SR:M1.VAL → SR:M1, CAM1:TIFF1:Capture → CAM1:TIFF1). */
const deviceOf = (pv) => pv.replace(/[:.][^:.]*$/, '');
const hasData = (msg) => msg.value !== null && ['value', 'text', 'vtype'].some((k) => k in msg) || Object.keys(msg).some((k) => k.startsWith('b64'));

/**
 * Write a list of { pv, value } through PVWS, on one connection. Resolves with one entry each: null when PVWS
 * took it, else why not. The writes to one device keep their order; a device that does not answer does not
 * hold up the others, so that switching off a hundred supplies does not wait for the one that is unplugged.
 */
export function writeAllThroughPvws(url, writes, { connectMs = CONNECT_MS, settleMs = SETTLE_MS } = {}) {
  return new Promise((resolve) => {
    const ws = new WebSocket(url, { handshakeTimeout: connectMs });
    const result = writes.map(() => undefined); // undefined: still to send
    const ready = new Map(); // pv -> 'yes' | why not
    let settling = null;
    const finish = (reason) => {
      clearTimeout(limit); clearTimeout(settling);
      ws.removeAllListeners();
      ws.on('error', () => {});
      ws.close();
      resolve(result.map((r, i) => (r === undefined ? reason || `${writes[i].pv} did not connect` : r)));
    };
    const limit = setTimeout(() => {
      // What answers has been written, or waits only for one of its own device that will not.
      for (const w of writes) if (!ready.has(w.pv)) ready.set(w.pv, `${w.pv} did not connect`);
      advance();
    }, connectMs);
    const advance = () => {
      const blocked = new Set();
      writes.forEach((w, i) => {
        if (result[i] !== undefined) return;
        const device = deviceOf(w.pv);
        const state = ready.get(w.pv);
        if (!state || blocked.has(device)) { blocked.add(device); return; }
        if (state !== 'yes') { result[i] = state; return; }
        ws.send(JSON.stringify({ type: 'write', pv: w.pv, value: w.value }));
        result[i] = null;
      });
      // PVWS answers a write only when it fails.
      if (result.every((r) => r !== undefined) && !settling) settling = setTimeout(finish, settleMs);
    };
    ws.on('error', (e) => finish(`PV server not reachable: ${e.message}`));
    ws.on('close', () => finish('PV server closed the connection'));
    ws.on('open', () => ws.send(JSON.stringify({ type: 'subscribe', pvs: [...new Set(writes.map((w) => w.pv))] })));
    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw); } catch { return; }
      if (msg.type === 'error') {
        const why = msg.message || 'PV server refused the write';
        // It names the PV or not: when it does not, none of those sent is known to have arrived.
        const named = writes.map((w, i) => (why.includes(w.pv) ? i : -1)).filter((i) => i >= 0);
        for (const i of named.length ? named : writes.keys()) if (result[i] === null || named.length) result[i] = why;
        advance();
        return;
      }
      // PVWS first answers with a bare time stamp, also for a PV that does not exist: only data is a connection.
      if (msg.type !== 'update' || !hasData(msg) || ready.has(msg.pv)) return;
      ready.set(msg.pv, msg.readonly ? `${msg.pv} is read-only` : 'yes');
      advance();
    });
  });
}

/** Write one value through PVWS. Resolves when PVWS accepted it, rejects with a readable reason. */
export async function writeThroughPvws(url, pv, value, options) {
  const [wrong] = await writeAllThroughPvws(url, [{ pv, value }], options);
  if (wrong) throw new Error(wrong);
}

export function mountPvWrite(app, { env, authEnabled, writeAll = writeAllThroughPvws, log = console.log }) {
  const url = env.PVWS_URL;
  const prefixes = (env.PV_WRITE_PREFIXES || '').split(',').map((s) => s.trim()).filter(Boolean);
  const off = !url ? 'Writing is not configured (PVWS_URL)'
    : !authEnabled && env.PV_WRITE_WITHOUT_LOGIN !== 'true' ? 'Writing needs Keycloak login, which is off on this backend' : null;

  app.get('/api/v1/pv/write', (_req, res) => res.json({ enabled: !off, reason: off }));
  // { pv, value }, or { writes: [{ pv, value }] } → { ok, failed: [{ pv, error }] }
  app.post('/api/v1/pv/write', async (req, res) => {
    if (off) return res.status(503).json({ error: off });
    const list = req.body?.writes;
    const writes = list === undefined ? [req.body || {}] : list;
    if (!Array.isArray(writes) || !writes.length || writes.length > MAX_WRITES) return res.status(400).json({ error: `Between 1 and ${MAX_WRITES} writes at a time` });
    // All or nothing: half a list written because the other half is misspelt would be the worst of both.
    const wrong = writes.map((w) => checkWrite(w || {}, prefixes)).find(Boolean);
    if (wrong) return res.status(400).json({ error: wrong });
    const who = req.user?.preferred_username || req.user?.sub || 'anonymous';
    const errors = await writeAll(url, writes.map(({ pv, value }) => ({ pv, value })));
    writes.forEach(({ pv, value }, i) => log(`[pv-write] ${who} ${pv} = ${JSON.stringify(value).slice(0, 200)}${errors[i] ? ` FAILED: ${errors[i]}` : ''}`));
    const failed = writes.map(({ pv }, i) => ({ pv, error: errors[i] })).filter((w) => w.error);
    if (list === undefined) return failed.length ? res.status(502).json({ error: failed[0].error }) : res.json({ ok: true });
    res.json({ ok: !failed.length, failed });
  });
}
