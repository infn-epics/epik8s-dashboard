/** The REST side of ARGUS Connect. Every call carries the access token as it is at that moment. */
export class ConnectError extends Error {
  constructor(message, { status = 0, code = '', field = null } = {}) {
    super(message);
    Object.assign(this, { name: 'ConnectError', status, code, field });
  }

  /** Whether the same request can be sent again with hope: nobody answered, or the server had trouble. */
  get passing() { return !this.status || this.status === 401 || this.status === 429 || this.status >= 500; }
}

const query = (q) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q || {})) for (const one of [v].flat()) if (one !== undefined && one !== null && one !== '' && one !== false) p.append(k, one);
  const s = p.toString();
  return s ? `?${s}` : '';
};

export function createApi({ base, getToken, fetchFn = (...a) => fetch(...a) }) {
  async function call(method, path, { body, form, q, raw = false, signal, timeout = 20000 } = {}) {
    const token = getToken();
    if (!token) throw new ConnectError('Sign in to use Connect', { status: 401, code: 'signed_out' });
    const headers = { Authorization: `Bearer ${token}` };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let r;
    try {
      r = await fetchFn(`${base}${path}${query(q)}`, {
        method, headers, body: form || (body === undefined ? undefined : JSON.stringify(body)), cache: 'no-store', signal: signal || AbortSignal.timeout(timeout),
      });
    } catch (e) {
      if (signal?.aborted) throw e;
      throw new ConnectError('Connect does not answer', { code: 'unreachable' });
    }
    if (!r.ok) {
      const answer = await r.json().catch(() => null);
      const p = answer?.problem || {};
      throw new ConnectError(p.error || `Connect answered ${r.status}`, { status: r.status, code: p.code, field: p.field });
    }
    return raw ? r : r.status === 204 ? null : r.json();
  }
  const id = encodeURIComponent;
  const at = (c) => `/v1/channels/${id(c)}`;
  return {
    meta: () => call('GET', '/v1/meta'),
    me: () => call('GET', '/v1/me'),
    linkCode: () => call('POST', '/v1/me/link-code'),
    sync: (cursors) => call('POST', '/v1/sync', { body: { cursors } }),
    people: (q, signal) => call('GET', '/v1/people', { q, signal }),

    channel: (c) => call('GET', at(c)),
    createChannel: (body) => call('POST', '/v1/channels', { body }),
    changeChannel: (c, body) => call('PATCH', at(c), { body }),
    converse: (people, name = '') => call('POST', '/v1/conversations', { body: { people, name } }),
    mine: (c, body) => call('PUT', `${at(c)}/me`, { body }),
    read: (c, seq) => call('PUT', `${at(c)}/read`, { body: { seq } }),
    receipts: (c) => call('GET', `${at(c)}/receipts`),
    members: (c) => call('GET', `${at(c)}/members`),
    setMember: (c, person, role = 'member') => call('PUT', `${at(c)}/members/${id(person)}`, { body: { role } }),
    removeMember: (c, person) => call('DELETE', `${at(c)}/members/${id(person)}`),

    messages: (c, q) => call('GET', `${at(c)}/messages`, { q }),
    message: (m) => call('GET', `/v1/messages/${id(m)}`),
    send: (c, body) => call('POST', `${at(c)}/messages`, { body }),
    edit: (m, text, revision) => call('PATCH', `/v1/messages/${id(m)}`, { body: { text, revision } }),
    remove: (m) => call('DELETE', `/v1/messages/${id(m)}`),
    react: (m, emoji, on) => call(on ? 'PUT' : 'DELETE', `/v1/messages/${id(m)}/reactions/${id(emoji)}`),
    timeline: (q, signal) => call('GET', '/v1/timeline', { q, signal }),
    upload: (c, file) => {
      const form = new FormData();
      form.append('file', file, file.name);
      return call('POST', `${at(c)}/attachments`, { form, timeout: 120000 });
    },
    file: async (a) => (await call('GET', `/v1/attachments/${id(a)}`, { raw: true, timeout: 120000 })).blob(),

    notifications: (q) => call('GET', '/v1/notifications', { q }),
    readNotification: (n) => call('POST', `/v1/notifications/${id(n)}/read`),
    readNotifications: () => call('POST', '/v1/notifications/read'),

    subscriptions: () => call('GET', '/v1/me/subscriptions'),
    subscribe: (body) => call('POST', '/v1/me/subscriptions', { body }),
    unsubscribe: (s) => call('DELETE', `/v1/me/subscriptions/${id(s)}`),
    wrote: (scope, pvs) => call('POST', '/v1/me/pv-writes', { body: { scope, pvs } }),

    announce: (body) => call('POST', '/v1/broadcasts', { body }),
    broadcast: (b) => call('GET', `/v1/broadcasts/${id(b)}`),
    seen: (b) => call('POST', `/v1/broadcasts/${id(b)}/seen`),
    acknowledge: (b) => call('POST', `/v1/broadcasts/${id(b)}/acknowledge`),
    withdraw: (b) => call('POST', `/v1/broadcasts/${id(b)}/cancel`),
    tracking: (b) => call('GET', `/v1/broadcasts/${id(b)}/receipts`),
  };
}
