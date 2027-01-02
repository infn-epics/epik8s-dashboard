/** Who may control devices from this page. The backend decides again at every write (k8s-backend/pv-write.js). */
import { useContext, useMemo } from 'react';
import { AuthContext } from './AuthContext.jsx';
import { may, resolveOidcConfig } from '../services/oidc.js';
import { pvWriter } from '../services/pvWriter.js';

/** Login as the address of the page tells it. "?oidc=off" switches the login off, not the need for it. */
const here = () => (typeof window === 'undefined' ? { search: '', hostname: '' } : window.location);
export const loginNeeded = ({ search = here().search, hostname = here().hostname, env = import.meta.env || {} } = {}) =>
  Boolean(resolveOidcConfig({ search, hostname, env }) || resolveOidcConfig({ hostname, env }));

/** Options of the PV connection: with login, writes go through the backend. */
export const pvWrites = (where) => ({ writer: loginNeeded(where) ? pvWriter : null });

const YES = { allowed: true, reason: '' };
export function writeAccess({ needed, isAuthenticated, user }) {
  if (!needed) return YES;
  if (!isAuthenticated) return { allowed: false, reason: 'Sign in to control devices' };
  return may(user, 'pv.write') ? YES : { allowed: false, reason: 'Your account may look at devices but not control them' };
}

/** { allowed, reason } for buttons and fields that write PVs. */
export function useWriteAccess() {
  const auth = useContext(AuthContext);
  const needed = useMemo(() => loginNeeded(), []);
  return useMemo(() => writeAccess({ needed, isAuthenticated: auth?.isAuthenticated, user: auth?.user }), [needed, auth?.isAuthenticated, auth?.user]);
}
