/**
 * Saves dashboards and settings to the account of the logged-in person (services/accountSync.js)
 * and says how that goes.
 *
 *   mode   'browser': everything stays in this browser, `reason` says why; 'account': saved in the backend
 *   phase  'saving' | 'saved' | 'offline' | 'problem'   (mode 'account' only)
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from './AuthContext.jsx';
import { useDialogs } from '../components/ui/Dialogs.jsx';
import { accountApi } from '../services/accountApi.js';
import { answerOffer, dashboardsToOffer, dropAccountCopy, hasState, syncAccount } from '../services/accountSync.js';
import { setDashboardAccount, subscribeDashboards } from '../services/dashboardStorage.js';
import { settingsStamp } from '../services/browserSettings.js';
import { opiBackend } from '../services/opiApi.js';

const AccountContext = createContext(null);
const AFTER_EDIT = 1500;
const LOOK = 5000; // settings are written in many places: look for changes
const REFRESH = 5 * 60000;
const RETRY = 30000;

const START = { mode: 'browser', phase: null, reason: 'Looking for your account…', problems: [], items: [], offer: [], savedAt: null };

/** One round at a time: in this tab, and where the browser can (https), among all tabs. */
let queue = Promise.resolve();
function alone(task) {
  const run = queue.then(() => (navigator.locks ? navigator.locks.request('epik8s-account', task) : task()));
  queue = run.catch(() => {});
  return run;
}

export function AccountProvider({ children }) {
  const { user, provider, oidc, authLoading, isAuthenticated } = useAuth();
  const { toast } = useDialogs();
  const [status, setStatus] = useState(START);
  const [account, setAccount] = useState(null);
  const round = useRef(null);
  const sub = provider === 'keycloak' ? user?.id : null;
  const waits = oidc && !isAuthenticated;

  useEffect(() => {
    if (authLoading) return undefined;
    const local = (reason) => { setDashboardAccount(null); setAccount(null); setStatus({ ...START, reason }); };
    if (waits) { local('Log in to keep your dashboards and settings in your account.'); return undefined; }
    if (!opiBackend()) { local('This dashboard has no backend to save in.'); return undefined; }

    let on = true;
    let timer = null;
    let id = null;
    let lastRound = 0;
    let stamp = '';
    let edited = false;
    const open = (who) => { id = who; setAccount(who); setDashboardAccount(who); };
    if (sub && hasState(sub)) open(sub); // the copy in this browser works before the backend answers

    const later = (ms) => { clearTimeout(timer); timer = setTimeout(go, ms); };
    const go = () => (round.current = (async () => {
      clearTimeout(timer);
      lastRound = Date.now();
      try {
        if (!id) {
          const s = await accountApi.status();
          if (!on) return;
          if (!s?.enabled) { local(s?.reason || 'This backend does not save dashboards yet.'); return; }
          open(s.user || 'shared');
        }
        edited = false;
        stamp = settingsStamp(localStorage);
        setStatus((s) => ({ ...s, mode: 'account', phase: s.phase === 'saved' ? 'saved' : 'saving', reason: null }));
        const { problems, items } = await alone(() => (on ? syncAccount({ account: id, api: accountApi, say: (m) => toast(m, 'warning') }) : { problems: [], items: [] }));
        if (!on) return;
        setStatus({ mode: 'account', phase: problems.length ? 'problem' : 'saved', reason: null, problems, items, offer: dashboardsToOffer(id), savedAt: Date.now() });
        later(edited ? AFTER_EDIT : REFRESH);
      } catch (e) {
        if (!on) return;
        if (!id) { // an older backend has no such route
          local(e.status === 404 || e.status === 403 ? 'This backend does not save dashboards yet.' : `The backend does not answer: ${e.message}`);
          if (e.status !== 404 && e.status !== 403) later(RETRY);
          return;
        }
        setStatus((s) => ({ ...s, mode: 'account', phase: 'offline', reason: e.message, offer: dashboardsToOffer(id) }));
        later(RETRY);
      }
    })());

    const unsubscribe = subscribeDashboards((origin) => {
      if (origin !== 'local' || !id) return;
      edited = true;
      setStatus((s) => (s.phase === 'saved' ? { ...s, phase: 'saving' } : s));
      later(AFTER_EDIT);
    });
    const look = setInterval(() => {
      if (!id || document.hidden || !stamp) return;
      const now = settingsStamp(localStorage);
      if (now !== stamp) { stamp = now; later(0); }
    }, LOOK);
    const back = () => { if (id && !document.hidden && Date.now() - lastRound > 30000) later(0); };
    document.addEventListener('visibilitychange', back);
    window.addEventListener('online', back);
    go();
    return () => {
      on = false;
      clearTimeout(timer); clearInterval(look); unsubscribe();
      document.removeEventListener('visibilitychange', back);
      window.removeEventListener('online', back);
      round.current = null;
    };
  }, [sub, waits, authLoading, toast]);

  const refresh = useCallback(async () => {
    if (!account) return;
    await round.current;
    const { problems, items } = await alone(() => syncAccount({ account, api: accountApi, say: (m) => toast(m, 'warning') }));
    setStatus({ mode: 'account', phase: problems.length ? 'problem' : 'saved', reason: null, problems, items, offer: dashboardsToOffer(account), savedAt: Date.now() });
  }, [account, toast]);

  const answer = useCallback(async (add) => {
    try {
      answerOffer(account, status.offer, add);
      setStatus((s) => ({ ...s, offer: [] }));
      if (add) await refresh();
    } catch (e) { toast(e.message, 'error'); }
  }, [account, status.offer, refresh, toast]);

  const clear = useCallback(async () => {
    await alone(async () => { await accountApi.clear(); dropAccountCopy(account); });
    await refresh();
  }, [account, refresh]);

  const value = useMemo(() => ({ ...status, account, refresh, answer, clear }), [status, account, refresh, answer, clear]);
  return <AccountContext.Provider value={value}>{children}</AccountContext.Provider>;
}

/** Outside the provider (a widget or view rendered alone) nothing is saved. */
export const useAccount = () => useContext(AccountContext) || { ...START, account: null };
