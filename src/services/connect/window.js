/**
 * Connect in a window of its own, for a second screen. It is a page of the dashboard and not a part of the one that opened
 * it: it has its own connection, and stays when that page is reloaded or closed.
 */
export const WINDOW_PATH = '/connect/window';
const NAME = 'epik8s-connect';
const LOCK = 'epik8s-connect-window';

/** What is open, as the address says it. */
export const placeParams = (p) => Object.fromEntries(Object.entries(p?.view === 'chat' ? { c: p.channel, t: p.thread, m: p.message } : {}).filter(([, v]) => v));

/** Opens the window, or brings forward the one that is there. Null when the browser does not allow it. */
export function openWindow(place) {
  const win = window.open('', NAME, 'width=1000,height=720,popup=1'); // no address: it would load again a window that is there
  if (!win) return null;
  const asked = new URLSearchParams(placeParams(place)).toString();
  try {
    if (win.location.pathname !== WINDOW_PATH) win.location.replace(`${window.location.origin}${WINDOW_PATH}${asked ? `?${asked}` : ''}`);
    else if (asked) win.postMessage({ connect: place }, window.location.origin);
  } catch { /* it is at the login, which is another site */ }
  win.focus();
  return win;
}

/** The place asked for by a page of this dashboard, if that is what the message is. */
export const askedPlace = (event, origin = window.location.origin) => (event.origin === origin && event.data?.connect?.channel ? event.data.connect : null);

/**
 * While it is connected the window alone rings and notifies, or a person would be told twice. Ends with the function it
 * returns; the browser ends it too when the window closes.
 */
export function standIn() {
  const end = new AbortController();
  navigator.locks?.request(LOCK, { signal: end.signal }, () => new Promise((done) => { end.signal.addEventListener('abort', done); })).catch(() => {});
  return () => end.abort();
}
export const windowTells = async () => Boolean((await navigator.locks?.query())?.held.some((l) => l.name === LOCK));
