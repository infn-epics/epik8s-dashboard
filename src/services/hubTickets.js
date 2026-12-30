/** Tickets in the beamline's workspace of the ARGUS Knowledge Hub (k8s-backend/tickets.js). */
import { call, opiBackend } from './opiApi.js';

const AT = '/api/v1/tickets';

/**
 * { enabled, configured, reason, workspace, link, priorities, kinds }
 * `configured: false` means that this beamline has no hub, and tickets go to its Git repository.
 */
export async function hubStatus() {
  const off = (reason, configured = false) => ({ enabled: false, configured, reason, priorities: [], kinds: [] });
  if (!opiBackend()) return off('Tickets in the knowledge hub need the backend');
  try { return await call(AT); } catch (e) {
    if (e.status === 404) return off('This backend has no knowledge hub yet: update it');
    if (e.status === 401 || e.status === 403) return off(e.status === 401 ? 'Sign in to open a ticket' : e.message, true);
    throw e;
  }
}

export const listHubTickets = (query, signal) => call(`${AT}/list?${new URLSearchParams(Object.entries(query).filter(([, v]) => v))}`, { signal });
/** { title, description, priority, kind, labels, files: [{ name, type, data }] } → { ticket, missing } */
export const createHubTicket = (ticket) => call(AT, { method: 'POST', body: JSON.stringify(ticket) });
