/**
 * Role-checked PV writes: POST /api/v1/pv/write  { pv, value }
 *
 * The browser's own PVWS socket writes without asking who the user is. Displays
 * opened in the dashboard write through here instead: the auth middleware has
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

/** Write one value through PVWS. Resolves when PVWS accepted it, rejects with a readable reason. */
export function writeThroughPvws(url, pv, value, { connectMs = CONNECT_MS, settleMs = SETTLE_MS } = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { handshakeTimeout: connectMs });
    let sent = false;
    let timer = setTimeout(() => done(new Error(`${pv} did not connect`)), connectMs);
    const done = (err) => {
      clearTimeout(timer);
      ws.removeAllListeners();
      ws.on('error', () => {});
      ws.close();
      if (err) reject(err); else resolve();
    };
    ws.on('error', (e) => done(new Error(`PV server not reachable: ${e.message}`)));
    ws.on('close', () => done(new Error('PV server closed the connection')));
    ws.on('open', () => ws.send(JSON.stringify({ type: 'subscribe', pvs: [pv] })));
    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw); } catch { return; }
      if (msg.type === 'error') { done(new Error(msg.message || 'PV server refused the write')); return; }
      // PVWS writes only PVs that are connected, i.e. after the first update.
      if (sent || msg.type !== 'update' || msg.pv !== pv) return;
      if (msg.readonly) { done(new Error(`${pv} is read-only`)); return; }
      sent = true;
      ws.send(JSON.stringify({ type: 'write', pv, value }));
      clearTimeout(timer);
      // PVWS answers a write only when it fails.
      timer = setTimeout(() => done(null), settleMs);
    });
  });
}

export function mountPvWrite(app, { env, authEnabled, write = writeThroughPvws, log = console.log }) {
  const url = env.PVWS_URL;
  const prefixes = (env.PV_WRITE_PREFIXES || '').split(',').map((s) => s.trim()).filter(Boolean);
  const off = !url ? 'Writing is not configured (PVWS_URL)'
    : !authEnabled && env.PV_WRITE_WITHOUT_LOGIN !== 'true' ? 'Writing needs Keycloak login, which is off on this backend' : null;

  app.get('/api/v1/pv/write', (_req, res) => res.json({ enabled: !off, reason: off }));
  app.post('/api/v1/pv/write', async (req, res) => {
    if (off) return res.status(503).json({ error: off });
    const wrong = checkWrite(req.body, prefixes);
    if (wrong) return res.status(400).json({ error: wrong });
    const { pv, value } = req.body;
    const who = req.user?.preferred_username || req.user?.sub || 'anonymous';
    const shown = JSON.stringify(value).slice(0, 200);
    try {
      await write(url, pv, value);
      log(`[pv-write] ${who} ${pv} = ${shown}`);
      res.json({ ok: true });
    } catch (err) {
      log(`[pv-write] ${who} ${pv} = ${shown} FAILED: ${err.message}`);
      res.status(502).json({ error: err.message });
    }
  });
}
