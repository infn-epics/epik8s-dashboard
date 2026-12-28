/** Backend calls behind the displays page. */
import { getBackendUrl } from './k8sApi.js';
import { deriveBackendUrl } from './devProxy.js';
import { getAccessToken } from './oidc.js';

export const opiBackend = () => getBackendUrl() || deriveBackendUrl();

async function call(path, options = {}) {
  const token = getAccessToken();
  const res = await fetch(`${opiBackend()}${path}`, {
    ...options,
    headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(body?.error || `The backend answered ${res.status}`), { status: res.status });
  return body;
}

/** { enabled, reason } — whether this backend accepts PV writes from displays. */
export const pvWriteStatus = () => call('/api/v1/pv/write');
export const writePv = (pv, value) => call('/api/v1/pv/write', { method: 'POST', body: JSON.stringify({ pv, value }) });

/** Address of the beamline's DBWR (Display Builder Web Runtime), if it runs one. */
export function dbwrUrl(config) {
  const svc = config?.epicsConfiguration?.services?.dbwr;
  if (!svc) return null;
  if (svc.url) return svc.url;
  return config.namespace && config.epik8namespace ? `https://${config.namespace}-dbwr.${config.epik8namespace}/dbwr` : null;
}
