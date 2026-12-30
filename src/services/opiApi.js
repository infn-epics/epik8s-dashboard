/** Backend calls behind the displays page. */
import { getBackendUrl } from './k8sApi.js';
import { deriveBackendUrl } from './devProxy.js';
import { getAccessToken } from './oidc.js';
import { chosenModel } from './aiModel.js';

export const opiBackend = () => getBackendUrl() || deriveBackendUrl();

/** One JSON call to the backend. A failure carries `status` and the answer in `body`. */
export async function call(path, options = {}) {
  const token = getAccessToken();
  const res = await fetch(`${opiBackend()}${path}`, {
    ...options,
    headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(body?.error || `The backend answered ${res.status}`), { status: res.status, body });
  return body;
}

/** { enabled, reason } — whether this backend accepts PV writes from displays. */
export const pvWriteStatus = () => call('/api/v1/pv/write');
export const writePv = (pv, value) => call('/api/v1/pv/write', { method: 'POST', body: JSON.stringify({ pv, value }) });

/** { enabled, reason, models } — whether this backend can draft displays with AI. */
export const aiStatus = () => call('/api/v1/opi/ai');

/** { enabled, reason } — whether this backend runs displays with their scripts (opi/engine.js). */
export const engineStatus = () => call('/api/v1/opi/engine', { signal: AbortSignal.timeout(8000) });

/** POST `body` and hand over the answer's JSON lines as they come, until the backend ends it or `signal` fires. */
export async function openStream(path, body, onMessage, signal) {
  const token = getAccessToken();
  const res = await fetch(`${opiBackend()}${path}`, {
    method: 'POST', signal, body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  if (!res.ok) throw Object.assign(new Error((await res.json().catch(() => null))?.error || `The backend answered ${res.status}`), { status: res.status });
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let rest = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    rest += decoder.decode(value, { stream: true });
    const lines = rest.split('\n');
    rest = lines.pop();
    for (const line of lines) if (line) onMessage(JSON.parse(line));
  }
}

/** One question to the assistant behind `path`, for the model the person chose. Resolves with its result; `onProgress(chars)` while it writes. */
export async function askModel(path, body, { signal, onProgress = () => {} } = {}) {
  const token = getAccessToken();
  const model = body.model || chosenModel();
  const res = await fetch(`${opiBackend()}${path}`, {
    method: 'POST', signal, body: JSON.stringify(model ? { ...body, model } : body),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  if (!res.ok) throw Object.assign(new Error((await res.json().catch(() => null))?.error || `The backend answered ${res.status}`), { status: res.status });
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let rest = '';
  for (;;) {
    const { done, value } = await reader.read();
    rest += decoder.decode(value, { stream: !done });
    const lines = rest.split('\n');
    rest = lines.pop();
    for (const line of lines.filter(Boolean)) {
      const m = JSON.parse(line);
      if (m.type === 'progress') onProgress(m.chars);
      if (m.type === 'result') return m;
      if (m.type === 'error') throw new Error(m.error);
    }
    if (done) throw new Error('The connection closed before the answer arrived');
  }
}

/** The same for a display: { spec, reply, model }. */
export const askAi = (body, options) => askModel('/api/v1/opi/ai', body, options);

/** The same for a dashboard of widgets, and whether this backend can. */
export const dashboardAiStatus = () => call('/api/v1/dashboards/ai');
export const askDashboard = (body, options) => askModel('/api/v1/dashboards/ai', body, options);

/** Address of the beamline's DBWR (Display Builder Web Runtime), if it runs one. */
export function dbwrUrl(config) {
  const svc = config?.epicsConfiguration?.services?.dbwr;
  if (!svc) return null;
  if (svc.url) return svc.url;
  return config.namespace && config.epik8namespace ? `https://${config.namespace}-dbwr.${config.epik8namespace}/dbwr` : null;
}
