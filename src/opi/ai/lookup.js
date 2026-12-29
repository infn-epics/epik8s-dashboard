/** Whether a PV exists, for checking what a model writes. */
import { getChannel, getChannelFinderUrl } from '../../services/channelFinderApi.js';

const LIVE_MS = 2500;

/** Does a PV connect? Resolves true, or false when it has not within a few seconds. */
const connects = (hub, pv) => new Promise((resolve) => {
  let timer; let off = () => {};
  const done = (v) => { clearTimeout(timer); off(); resolve(v); };
  timer = setTimeout(() => done(false), LIVE_MS);
  off = hub.subscribe(pv, () => { if (hub.peek(pv).connected) done(true); });
  if (hub.peek(pv).connected) done(true);
});

/** Is there a PV of this name? ChannelFinder decides when it answers; a live connection always proves it. */
export function createLookup(hub) {
  let down = !getChannelFinderUrl();
  return async (pv) => {
    const live = connects(hub, pv);
    let found = null;
    if (!down) {
      try { await getChannel(pv.replace(/\.[A-Z0-9]+$/, '')); found = true; } catch (e) { if (/\(404\)/.test(e.message)) found = false; else down = true; }
    }
    return found === true || await live ? true : found;
  };
}
