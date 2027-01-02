/**
 * Where login is configured, every PV write of the page goes through the backend, which checks the role
 * and logs who wrote (k8s-backend/pv-write.js). Without login the page writes by itself, as it always did.
 *
 * put() gives no answer, so what goes wrong is told to whoever listens with onWriteProblem.
 */
import { call } from './opiApi.js';
import { getAccessToken } from './oidc.js';

const MAX_WRITES = 500; // as the backend
/** What a PV belongs to: its name without the last part (as in the backend). */
const deviceOf = (pv) => pv.replace(/[:.][^:.]*$/, '');
const post = (body) => call('/api/v1/pv/write', { method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });

/** The writes of a group, in order. Resolves with [{ pv, error }] of those that failed. */
export async function sendWrites(writes, request = post) {
  const alone = async (w) => { try { await request(w); return []; } catch (e) { return [{ pv: w.pv, error: e.message, status: e.status }]; } };
  if (writes.length === 1) return alone(writes[0]);
  try {
    return (await request({ writes }))?.failed || [];
  } catch (e) {
    // A backend older than this page takes one at a time, and reads a list as a PV without a name.
    if (e.status !== 400 || e.message !== 'Not a writable PV name') return writes.map((w) => ({ pv: w.pv, error: e.message, status: e.status }));
    const failed = [];
    for (const w of writes) failed.push(...await alone(w));
    return failed;
  }
}

/**
 * put(pv, value): what is asked at the same moment leaves together. Writes to one device never overtake each
 * other; those to another device do not wait, so that a stop does not queue behind something slow.
 */
export function createPvWriter({ send = sendWrites, signedIn = () => Boolean(getAccessToken()), tell = () => {}, done = () => {} } = {}) {
  let waiting = [];
  let planned = false;
  const busy = new Map(); // device -> how many requests

  const flush = () => {
    planned = false;
    const blocked = new Set(busy.keys());
    const now = waiting.filter((w) => !blocked.has(deviceOf(w.pv))).slice(0, MAX_WRITES);
    if (!now.length) return;
    waiting = waiting.filter((w) => !now.includes(w));
    const devices = new Set(now.map((w) => deviceOf(w.pv)));
    for (const d of devices) busy.set(d, true);
    send(now).catch((e) => now.map((w) => ({ pv: w.pv, error: e.message }))).then((failed) => {
      for (const d of devices) busy.delete(d);
      if (failed.length) tell(failed);
      const arrived = now.filter((w) => !failed.some((f) => f.pv === w.pv)).map((w) => w.pv);
      if (arrived.length) done(arrived);
      if (waiting.length) plan();
    });
    if (waiting.some((w) => !busy.has(deviceOf(w.pv)))) plan();
  };
  const plan = () => { if (!planned) { planned = true; queueMicrotask(flush); } };

  return (pv, value) => {
    if (!signedIn()) { tell([{ pv, error: 'Sign in to control devices', status: 401 }]); return; }
    // A slider on the way to its place: only where it is now counts. A button pressed twice counts twice.
    const last = waiting.at(-1);
    if (last?.pv === pv && typeof value === 'number' && last.value !== value) last.value = value;
    else waiting.push({ pv, value });
    plan();
  };
}

const listeners = new Set();
/** cb([{ pv, error, status }]) for writes that did not arrive. Returns how to stop. */
export const onWriteProblem = (cb) => { listeners.add(cb); return () => listeners.delete(cb); };
const writtenListeners = new Set();
/** cb([pv]) for writes that arrived. Returns how to stop. */
export const onWritten = (cb) => { writtenListeners.add(cb); return () => writtenListeners.delete(cb); };
export const pvWriter = createPvWriter({ tell: (failed) => listeners.forEach((cb) => cb(failed)), done: (pvs) => writtenListeners.forEach((cb) => cb(pvs)) });

/** One sentence for a toast. */
export function writeProblemText(failed) {
  if (failed[0].status === 401) return 'Sign in to control devices';
  const names = failed.slice(0, 3).map((f) => f.pv).join(', ');
  if (failed.length === 1 && failed[0].error.includes(failed[0].pv)) return `Not written: ${failed[0].error}`;
  return `Not written: ${names}${failed.length > 3 ? ` and ${failed.length - 3} more` : ''}. ${failed[0].error}`;
}
