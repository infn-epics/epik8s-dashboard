/**
 * Calls to a beamline service (Olog, Save & Restore) with this backend's own account.
 *
 * The person signs in to the dashboard only. The middleware has checked their role and beamline; the
 * service then sees one account, so whatever it stores is signed here with the person's name, and every
 * change is logged with it.
 */

/** Who the request comes from: { id, name } from the token, never from the request itself. */
export function personOf(req) {
  const clean = (s) => String(s || '').replace(/[\u0000-\u001f\u007f*_`<>[\]\\|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
  const id = clean(req.user?.preferred_username || req.user?.sub) || 'anonymous';
  return { id, name: clean(req.user?.name) || id };
}

/** What was done lately through this backend, for the shift summary. Kept in memory: a restart empties it. */
export function createActionLog({ log = console.log, keep = 500, now = Date.now } = {}) {
  const actions = [];
  return {
    add(kind, person, text) {
      log(`[${kind}] ${person.id} ${text}`);
      actions.push({ at: now(), kind, by: person.name, text });
      if (actions.length > keep) actions.shift();
    },
    between: (from, to) => actions.filter((a) => a.at >= from && a.at <= to),
  };
}

/** Why the service cannot be used through this backend, else null. `token`: it takes a token, not a name and password. */
export function whyOff({ label, prefix, env, authEnabled, token = false }) {
  if (!env[`${prefix}_URL`]) return `${label} is not configured on this backend (${prefix}_URL)`;
  if (token ? !env[`${prefix}_TOKEN`] : !env[`${prefix}_USERNAME`] || !env[`${prefix}_PASSWORD`]) return `${label} has no account on this backend (${token ? `${prefix}_TOKEN` : `${prefix}_USERNAME, ${prefix}_PASSWORD`})`;
  if (!authEnabled && env[`${prefix}_WITHOUT_LOGIN`] !== 'true') return `${label} needs Keycloak login, which is off on this backend`;
  return null;
}

const fail = (status, message) => Object.assign(new Error(message), { status });

/** ask(path, { method, query, body, timeout }) → Response; failures carry a `status` and words for the person. */
export function serviceClient({ label, prefix, env, fetchFn = fetch }) {
  const base = (env[`${prefix}_URL`] || '').replace(/\/+$/, '');
  const authorization = env[`${prefix}_TOKEN`] ? `Bearer ${env[`${prefix}_TOKEN`]}`
    : `Basic ${Buffer.from(`${env[`${prefix}_USERNAME`]}:${env[`${prefix}_PASSWORD`]}`).toString('base64')}`;
  async function ask(path, { method = 'GET', query, body, timeout = 20000 } = {}) {
    const q = query ? new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== '' && v !== null)).toString() : '';
    // Written out here, because the proxy's fetch does not know this FormData.
    const form = body instanceof FormData ? new Response(body) : null;
    let res;
    try {
      const sent = form ? Buffer.from(await form.arrayBuffer()) : body === undefined ? undefined : JSON.stringify(body);
      res = await fetchFn(`${base}${path}${q ? `?${q}` : ''}`, {
        method, redirect: 'manual', signal: AbortSignal.timeout(timeout),
        headers: { Accept: 'application/json, */*', Authorization: authorization, ...(sent === undefined ? {} : { 'Content-Type': form ? form.headers.get('content-type') : 'application/json' }) },
        ...(sent === undefined ? {} : { body: sent }),
      });
    } catch (e) {
      throw e.name === 'TimeoutError' ? fail(504, `${label} did not answer in time`) : fail(502, `${label} cannot be reached`);
    }
    if (res.ok) return res;
    if (res.status === 401) throw fail(502, `${label} refused this backend's account`);
    if (res.status === 403) throw fail(403, `${label} does not allow this`);
    if (res.status === 404) throw fail(404, `${label} does not have it (any more)`);
    const said = (await res.text().catch(() => '')).slice(0, 2000);
    let message = said;
    try { const j = JSON.parse(said); message = [j.message, j.detail?.error, j.detail?.[0]?.msg, j.detail, j.error].find((m) => m && typeof m === 'string') || ''; } catch { /* plain text */ }
    if (/^\s*</.test(message)) message = '';
    throw fail(res.status < 500 ? 400 : 502, `${label}: ${message.slice(0, 300) || `error ${res.status}`}`);
  }
  const json = async (path, options) => {
    const text = await (await ask(path, options)).text();
    if (!text) return null;
    try { return JSON.parse(text); } catch { throw fail(502, `${label} gave an answer that cannot be read`); }
  };
  return { ask, json };
}

/** Run `fn(req, res, person)`, or say why not. */
export const handler = (off, label, fn) => async (req, res) => {
  if (off) return res.status(503).json({ error: off });
  try { return await fn(req, res, personOf(req)); } catch (e) {
    if (res.headersSent) return res.end();
    if (!e.status) console.error(`[${label}] ${req.method} ${req.path}: ${e.stack}`);
    return res.status(e.status || 500).json({ error: e.status ? e.message : `${label}: the backend failed` });
  }
};
export { fail };
