/**
 * Tickets of the beamline in its workspace of the ARGUS Knowledge Hub.
 *
 *   GET  /api/v1/tickets                     { enabled, reason, workspace, link, priorities, kinds }
 *   GET  /api/v1/tickets/list?state&query    { total, tickets }, the newest first
 *   POST /api/v1/tickets                     { title, description, priority, kind, labels, files } → { ticket, missing }
 *
 * The hub's robot token acts for one workspace. This backend checks that it is the workspace configured
 * here, so that a token put in the wrong Secret cannot file the tickets of one beamline under another.
 * The hub sees the robot, so each ticket carries the name of the person who opened it.
 *
 * Environment:
 *   HUB_URL            https://argus-hub-api.…   (turns this on)
 *   HUB_WORKSPACE      the beamline's workspace there, e.g. sparc
 *   HUB_TOKEN          a robot token of that workspace that may read, create and modify tickets
 *   HUB_WEB_URL        https://argus-hub.…       where people open a ticket (optional: no links without it)
 *   HUB_WITHOUT_LOGIN  "true" to allow it while OIDC_ISSUER is unset
 */
import { createActionLog, fail, handler, serviceClient, whyOff } from './service-account.js';

const LABEL = 'The knowledge hub';
const LIMITS = { title: 250, description: 50000, files: 10, bytes: 7e6, listed: 200 };
/** The hub's own words for a priority (packages/core-facility/enumerations.yaml there). */
export const PRIORITIES = ['low', 'medium', 'high', 'critical'];
/** Of the hub's ticket types, those that need no more than a title and a text. */
const KINDS = ['Bug', 'Task'];
const FRESH = 30e3;

/** Why a ticket cannot be made, else null. */
export function checkTicket({ title, description = '', priority = '', kind = '', labels = [], files = [] } = {}) {
  if (typeof title !== 'string' || !title.trim()) return 'Give the ticket a title';
  if (title.length > LIMITS.title) return `The title is longer than ${LIMITS.title} characters`;
  if (typeof description !== 'string' || description.length > LIMITS.description) return 'The text is too long';
  if (priority !== '' && !PRIORITIES.includes(priority)) return 'The priority is not valid';
  if (kind !== '' && !KINDS.includes(kind)) return 'The kind of ticket is not valid';
  if (!Array.isArray(labels) || labels.length > 10 || labels.some((l) => typeof l !== 'string' || !/^[^\u0000-\u001f]{1,60}$/.test(l))) return 'The labels are not valid';
  if (!Array.isArray(files) || files.length > LIMITS.files) return `At most ${LIMITS.files} files`;
  if (files.some((f) => typeof f?.name !== 'string' || !/^[^/\\\u0000-\u001f"]{1,150}$/.test(f.name) || typeof f.data !== 'string')) return 'A file has no valid name or content';
  if (files.reduce((n, f) => n + f.data.length * 0.75, 0) > LIMITS.bytes) return `The files are larger than ${LIMITS.bytes / 1e6} MB together`;
  return null;
}

const UID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The hub names its own people by an id that says nothing here. */
const named = (who) => (who && !UID.test(who) ? who : '');

export function readTicket(t, link) {
  return {
    id: t.uid, key: t.key || '', title: t.title || '', state: t.state || '', open: !t.closed_at, priority: t.priority || '', labels: t.labels || [],
    author: named(t.created_by) || named(t.attributes?.argus_reporter), created: Date.parse(t.created_at) || null, updated: Date.parse(t.updated_at) || null,
    link: link(t.uid),
  };
}

export function mountTickets(app, { env, authEnabled, fetchFn, actions = createActionLog(), now = Date.now }) {
  const workspace = env.HUB_WORKSPACE || '';
  const off = whyOff({ label: LABEL, prefix: 'HUB', env, authEnabled, token: true }) || (workspace ? null : `${LABEL} has no workspace for this beamline (HUB_WORKSPACE)`);
  const client = serviceClient({ label: LABEL, prefix: 'HUB', env, fetchFn });
  const handle = (fn) => handler(off, LABEL, fn);
  const web = (env.HUB_WEB_URL || '').replace(/\/+$/, '');
  const link = (uid) => (web ? `${web}/tickets/${encodeURIComponent(uid)}?ws=${encodeURIComponent(workspace)}` : null);

  // The workspace the token belongs to, and its ticket types. Asked once, and again after a failure.
  let known = null;
  const place = () => {
    known ||= (async () => {
      const me = await client.json('/v1/me');
      if (me?.workspace_id !== workspace) throw fail(502, `${LABEL}: this backend's token is for the workspace "${me?.workspace_id || 'of a person'}", not for "${workspace}"`);
      // A token for tickets only may not read the types: the ticket then has none, which the hub accepts.
      const schemas = await client.json('/v1/schemas').catch(() => []);
      const own = (name) => (schemas || []).filter((s) => s.name === name).sort((a, b) => (b.workspace_id === workspace) - (a.workspace_id === workspace))[0];
      return { kinds: Object.fromEntries(KINDS.map((k) => [k, own(k)?.uid]).filter(([, uid]) => uid)) };
    })();
    known.catch(() => { known = null; });
    return known;
  };

  app.get('/api/v1/tickets', async (_req, res) => {
    let [reason, kinds] = [off, {}];
    if (!off) { try { ({ kinds } = await place()); } catch (e) { reason = e.status ? e.message : `${LABEL}: the backend failed`; } }
    res.json({ enabled: !reason, configured: Boolean(env.HUB_URL), reason, workspace, link: web ? `${web}/tickets?ws=${encodeURIComponent(workspace)}` : null, priorities: PRIORITIES, kinds: Object.keys(kinds) });
  });

  // The hub hands over every ticket of the workspace at once: keep them for a moment.
  let list = null;
  const all = async () => {
    if (!list || now() - list.at > FRESH) {
      const reading = { at: now(), tickets: client.json('/v1/issues', { timeout: 30000 }).then((found) => (found || []).filter((t) => !t.deleted_at).map((t) => readTicket(t, link)).sort((a, b) => b.created - a.created)) };
      list = reading;
      reading.tickets.catch(() => { if (list === reading) list = null; });
    }
    return list.tickets;
  };
  app.get('/api/v1/tickets/list', handle(async (req, res) => {
    await place();
    const state = ['open', 'closed'].includes(req.query.state) ? req.query.state : 'all';
    const words = String(req.query.query || '').slice(0, 200).toLowerCase().split(/\s+/).filter(Boolean);
    const found = (await all()).filter((t) => (state === 'all' || t.open === (state === 'open'))
      && words.every((w) => `${t.key} ${t.title} ${t.author} ${t.labels.join(' ')}`.toLowerCase().includes(w)));
    res.json({ total: found.length, tickets: found.slice(0, LIMITS.listed) });
  }));

  app.post('/api/v1/tickets', handle(async (req, res, person) => {
    const wrong = checkTicket(req.body);
    if (wrong) throw fail(400, wrong);
    const { title, description = '', priority = '', kind = '', labels = [], files = [] } = req.body;
    const { kinds } = await place();
    const made = await client.json('/v1/issues', { method: 'POST', body: {
      uid: crypto.randomUUID(), title: title.trim(), labels: [...new Set(labels.map((l) => l.trim()).filter(Boolean))],
      description: `${description.trimEnd()}\n\n*Opened in the dashboard by ${person.name}${person.name === person.id ? '' : ` (${person.id})`}*`.trimStart(),
      ...(priority ? { priority } : {}), ...(kinds[kind] ? { schema_uid: kinds[kind] } : {}), created_by: person.name,
    } });
    list = null;
    actions.add('ticket', person, `opened ticket ${made.key || made.uid} "${title.trim()}"`);
    // The ticket exists from here on: a file that does not get there is said, not a reason to make a second one.
    const missing = [];
    for (const f of files) {
      const form = new FormData();
      form.append('file', new Blob([Buffer.from(f.data, 'base64')], { type: /^[\w.+-]+\/[\w.+-]+$/.test(f.type) ? f.type : 'application/octet-stream' }), f.name);
      try { await client.json(`/v1/issues/${encodeURIComponent(made.uid)}/attachments`, { method: 'POST', body: form, timeout: 60000 }); } catch (e) { missing.push({ name: f.name, reason: e.message }); }
    }
    res.status(201).json({ ticket: readTicket(made, link), missing });
  }));
}
