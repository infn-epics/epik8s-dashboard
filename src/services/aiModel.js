/**
 * The AI model a person chose, one for ARGUS and all assistants. Kept per person, since a control-room browser is
 * shared, and saved in the account with the other settings (browserSettings.js) where the backend has accounts.
 *
 * What is remembered is a wish: whoever answers uses it when it is on offer, and their default otherwise.
 */
import { decodeJwt, getAccessToken, userFromClaims } from './oidc.js';

export const AI_MODEL_KEY = 'epik8s-ai-model';
export const MODEL_EVENT = 'epik8s:ai-model';
export const NOBODY = 'anyone'; // without login

function choices() {
  try { const v = JSON.parse(localStorage.getItem(AI_MODEL_KEY)); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
}
/** Who is logged in now. */
export function currentPerson() {
  const token = getAccessToken();
  const claims = token && decodeJwt(token);
  return (claims && userFromClaims(claims)?.login) || NOBODY;
}

export function chosenModel(person = currentPerson()) {
  const all = choices();
  return Object.hasOwn(all, person) && typeof all[person] === 'string' ? all[person] : '';
}

export function chooseModel(model, person = currentPerson()) {
  if (person === '__proto__') return;
  try { localStorage.setItem(AI_MODEL_KEY, JSON.stringify({ ...choices(), [person]: model })); } catch { /* no room: it holds for this page only */ }
  window.dispatchEvent(new Event(MODEL_EVENT));
}

/** The model that answers: the chosen one while it is on offer, else the first. */
export const modelInUse = (models, chosen) => (models?.includes(chosen) ? chosen : models?.[0] || '');
