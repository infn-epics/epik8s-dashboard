/** What the backend saves for the logged-in person: k8s-backend/user-data.js and chat-history.js. */
import { call, opiBackend } from './opiApi.js';
import { getAccessToken } from './oidc.js';

const at = (kind, id) => `/api/v1/me/${kind}/${encodeURIComponent(id)}`;

export const accountApi = {
  /** { enabled, reason, user, items: [{ kind, id, name, rev, updatedAt, size }] } */
  status: () => call('/api/v1/me'),
  read: (kind, id) => call(at(kind, id)),
  write: (kind, id, data, rev) => call(at(kind, id), { method: 'PUT', body: JSON.stringify({ data, rev }) }),
  remove: (kind, id, rev) => call(`${at(kind, id)}?rev=${encodeURIComponent(rev)}`, { method: 'DELETE' }),
  clear: () => call('/api/v1/me', { method: 'DELETE' }),
};

/** An attachment of an older chat message. */
export async function chatFile(id) {
  const token = getAccessToken();
  const res = await fetch(`${opiBackend()}/api/v1/chat/files/${encodeURIComponent(id)}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || `The backend answered ${res.status}`);
  return res.blob();
}
