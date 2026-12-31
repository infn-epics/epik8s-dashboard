/**
 * ARGUS Connect in the dashboard: one connection for the whole page, and where the panel is.
 *
 * It is there when the beamline's configuration names a server (services.argusConnect.url) and is on with a Keycloak
 * login, whose token Connect checks itself. Without the configuration the dashboard keeps its own chat.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useApp } from './AppContext.jsx';
import { useAuth } from './AuthContext.jsx';
import { createConnect } from '../services/connect/client.js';
import { getAccessToken } from '../services/oidc.js';
import { beep } from '../services/beep.js';
import { version } from '../../package.json';

/** The address in the configuration. There is no way to give one in the page's own address: it gets the person's token. */
export function connectUrl(config, env = {}) {
  const entry = config?.epicsConfiguration?.services?.argusConnect;
  const url = env.VITE_CONNECT_URL || (entry && entry.enabled !== false && entry.disable !== true ? entry.url : '');
  return /^https?:\/\//.test(url || '') ? url.replace(/\/+$/, '') : null;
}

const DESKTOP = 'epik8s-connect-desktop';
const NOWHERE = { subscribe: () => () => {}, getState: () => null };
const ConnectContext = createContext({ configured: false, client: null });

export const useConnect = () => useContext(ConnectContext);
/** The state of the connection; null where there is none. */
export function useConnectState() {
  const { client } = useConnect();
  const store = client || NOWHERE;
  return useSyncExternalStore(store.subscribe, store.getState);
}

export function ConnectProvider({ children }) {
  const { config } = useApp();
  const { user, token, provider } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const url = useMemo(() => connectUrl(config, import.meta.env || {}), [config]);
  const [panel, setPanel] = useState(false);
  // What is open: { view: 'list' | 'chat' | 'news' | 'search', channel, thread, message }
  const [place, setPlace] = useState({ view: 'list' });
  const [draft, setDraft] = useState(null); // { text, files }, for whichever conversation is opened next
  const [desktop, setDesktopState] = useState(() => localStorage.getItem(DESKTOP) === '1');
  const told = useRef(() => {});

  const client = useMemo(() => (url ? createConnect({ base: url, getToken: getAccessToken, name: `web/${version}`, onEvent: (e) => told.current(e) }) : null), [url]);
  const person = provider === 'keycloak' ? user?.id : null;
  useEffect(() => {
    if (!client || !person) return undefined;
    client.start();
    return () => client.stop();
  }, [client, person]);
  useEffect(() => { client?.renewed(); }, [client, token]);
  useEffect(() => {
    if (!client) return undefined;
    const wake = () => { if (document.visibilityState === 'visible') client.wake(); };
    window.addEventListener('online', wake); document.addEventListener('visibilitychange', wake);
    return () => { window.removeEventListener('online', wake); document.removeEventListener('visibilitychange', wake); };
  }, [client]);

  const go = useCallback((to) => {
    setPlace((p) => (typeof to === 'function' ? to(p) : to));
    if (pathname !== '/connect') setPanel(true);
  }, [pathname]);
  const show = useCallback((channel, { thread = null, message = null } = {}) => go({ view: 'chat', channel, thread, message }), [go]);
  const discuss = useCallback((what) => { setDraft(what); go((p) => (p.view === 'chat' && p.channel ? { ...p, thread: null } : { view: 'list' })); }, [go]);
  const setDesktop = useCallback(async (on) => {
    const yes = on && (await window.Notification?.requestPermission?.()) === 'granted';
    localStorage.setItem(DESKTOP, yes ? '1' : '0');
    setDesktopState(yes);
    return yes === on;
  }, []);

  told.current = (e) => {
    const urgent = e.type === 'broadcast' && ['critical', 'emergency'].includes(e.broadcast.priority);
    if (urgent) beep();
    if (!desktop || document.hasFocus() || window.Notification?.permission !== 'granted') return;
    // An announcement comes as both: it is told once.
    if (e.type === 'notification' && e.notification.kind === 'broadcast') return;
    const [title, body, tag, open] = e.type === 'broadcast'
      ? [`${e.broadcast.priority.toUpperCase()}: ${e.broadcast.title}`, e.broadcast.text, e.broadcast.id, () => {}]
      : [`${e.notification.author?.name || 'Connect'} in ${e.notification.channel_name}`, e.notification.excerpt, e.notification.id, () => show(e.notification.channel_id, { message: e.notification.message_id })];
    try {
      const n = new Notification(title, { body, tag, requireInteraction: urgent });
      n.onclick = () => { window.focus(); open(); n.close(); };
    } catch { /* some browsers allow it only from a service worker */ }
  };

  const value = useMemo(() => ({
    configured: Boolean(client), client, signedIn: Boolean(person), panel, setPanel, place, go, show, draft, setDraft, discuss, desktop, setDesktop,
    openPage: () => { setPanel(false); navigate('/connect'); },
  }), [client, person, panel, place, go, show, draft, discuss, desktop, setDesktop, navigate]);
  return <ConnectContext.Provider value={value}>{children}</ConnectContext.Provider>;
}
