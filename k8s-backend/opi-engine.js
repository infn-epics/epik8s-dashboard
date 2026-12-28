/**
 * Way in to the display engine: Phoebus without windows, which runs the displays and their Python scripts.
 *
 *   GET  /api/v1/opi/engine           { enabled, reason }
 *   POST /api/v1/opi/engine/session   { file, macros } or { key }: one JSON message per line while the display is open
 *   POST /api/v1/opi/engine/act       { session, do: click | write | tab | select | answer, … }
 *
 * The auth middleware has checked the login; the engine learns from here who the user is and keeps the displays
 * of different users in different processes. The engine does not write PVs, so the read role is enough.
 *
 * Environment:
 *   OPI_ENGINE_URL            http://<engine service>:8790          (turns this on)
 *   OPI_ENGINE_KEY            secret shared with the engine (its ENGINE_KEY)
 *   OPI_ENGINE_WITHOUT_LOGIN  "true" to allow it while OIDC_ISSUER is unset; everybody is then one user
 */
import { randomUUID } from 'crypto';
import { Readable } from 'stream';

const OPEN_MS = 60000;
const ACT_MS = 20000;
const ACTIONS = new Set(['click', 'write', 'tab', 'select', 'answer']);

export function engineStatus(env, authEnabled) {
  if (!env.OPI_ENGINE_URL) return { enabled: false, reason: 'No display engine is configured' };
  if (!env.OPI_ENGINE_KEY) return { enabled: false, reason: 'OPI_ENGINE_KEY is not set' };
  if (!authEnabled && env.OPI_ENGINE_WITHOUT_LOGIN !== 'true') return { enabled: false, reason: 'Login is off on this backend' };
  return { enabled: true };
}

export function mountOpiEngine(app, { env, authEnabled, fetchFn = fetch }) {
  const status = engineStatus(env, authEnabled);
  const post = (path, user, body, signal) => fetchFn(`${env.OPI_ENGINE_URL.replace(/\/$/, '')}${path}`, {
    method: 'POST', signal, body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', 'X-Engine-Key': env.OPI_ENGINE_KEY, 'X-Engine-User': user },
  });
  const userOf = (req) => (authEnabled ? req.user?.sub : 'everybody');
  /** Run `fn(user)`, or say why not. The key must not reach a log or an answer, so failures are reported without details. */
  const handle = (fn) => async (req, res) => {
    if (!status.enabled) return res.status(503).json({ error: status.reason });
    const user = userOf(req);
    if (!user) return res.status(403).json({ error: 'The login does not say who you are' });
    try { await fn(req, res, user); } catch (err) {
      console.error(`[engine] ${req.path}: ${err.name} ${err.cause?.code || ''}`);
      if (res.headersSent) res.end(); else res.status(err.name === 'AbortError' ? 504 : 502).json({ error: 'The display engine does not answer' });
    }
  };
  const relayError = async (from, res) => res.status(from.status === 401 ? 502 : from.status)
    .json({ error: from.status === 401 ? 'The display engine refused this backend: check OPI_ENGINE_KEY' : (await from.json().catch(() => null))?.error || 'The display engine failed' });

  app.get('/api/v1/opi/engine', (_req, res) => res.json(status));

  app.post('/api/v1/opi/engine/session', handle(async (req, res, user) => {
    const { file, macros, key } = req.body || {};
    const tag = randomUUID();
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), OPEN_MS);
    let gone = false;
    const close = () => {
      if (gone) return;
      gone = true;
      stop.abort();
      // Without this the engine would notice only when it next has something to say.
      post('/act', user, { do: 'close', tag }, AbortSignal.timeout(ACT_MS)).catch(() => {});
    };
    res.on('close', close);
    let from;
    try { from = await post('/session', user, { file, macros, key, tag }, stop.signal); } catch (err) { if (gone) return; throw err; } finally { clearTimeout(timer); }
    if (!from.ok) { await relayError(from, res); return; }
    res.setHeader('Content-Type', 'application/x-ndjson');
    res.setHeader('Cache-Control', 'no-store');
    // nginx would otherwise hold back messages until its buffer is full.
    res.setHeader('X-Accel-Buffering', 'no');
    const body = Readable.fromWeb(from.body);
    body.on('error', () => res.end());
    body.pipe(res);
  }));

  app.post('/api/v1/opi/engine/act', handle(async (req, res, user) => {
    if (!ACTIONS.has(req.body?.do)) return res.status(400).json({ error: 'Unknown request' });
    const from = await post('/act', user, req.body, AbortSignal.timeout(ACT_MS));
    if (!from.ok) return relayError(from, res);
    return res.json(await from.json());
  }));
}
