/**
 * The one right-click menu of the dashboard (components/common/PageMenu.jsx).
 *
 * An element adds its own entries while the click travels up the page, the innermost first:
 *
 *   onContextMenu={(e) => offerMenu(e, { items: [{ label: 'Rename', run }], about: { name: 'QUAD01', zone: 'GUN' } })}
 *
 * item  = { label, detail, run, disabled, danger, shortcut }
 * about = what was clicked, for the text of a logbook entry or a ticket:
 *         { name, family, iocName, zone, pvPrefix, pv, state, display }
 */
const offers = new WeakMap();
const native = (event) => event.nativeEvent || event;

export function offerMenu(event, { items = [], about = null } = {}) {
  const e = native(event);
  const offer = offers.get(e) || { groups: [], about: {}, field: false };
  if (items.length) offer.groups.push(items);
  // What was clicked counts more than what is around it.
  if (about) offer.about = { ...about, ...offer.about };
  // A field that sets a PV: this menu then replaces the browser's, which other text fields keep for pasting.
  if (about?.pv) offer.field = true;
  offers.set(e, offer);
}
export const offered = (event) => offers.get(native(event)) || null;

export async function copyText(text, view = window) {
  try { await view.navigator.clipboard.writeText(text); return true; } catch { return false; }
}

export const pvMenuItems = (pv, label = 'Copy PV name') => (pv ? [{ label, detail: pv, run: () => copyText(pv) }] : []);

/** Props for an element that shows one PV. */
export const pvMenu = (pv) => (pv ? {
  title: `PV: ${pv} (right-click for its menu)`,
  onContextMenu: (e) => offerMenu(e, { items: pvMenuItems(pv), about: { pv } }),
} : {});

/** The lines that say what an entry or a ticket is about. */
export function describe({ page, address, about = {}, at = new Date(), plain = false }) {
  const device = about.name ? [about.name, [about.family, about.iocName && `IOC ${about.iocName}`, about.zone && `zone ${about.zone}`].filter(Boolean).join(', ')] : null;
  return [
    plain ? `Window: ${page}, ${at.toLocaleString()}: ${address}` : `Window: [${page}](${address}), ${at.toLocaleString()}`,
    about.display && `Display: ${about.display}`,
    device && `Device: ${device[0]}${device[1] ? ` (${device[1]})` : ''}`,
    about.state && `State: ${about.state}`,
    about.pv ? `PV: ${about.pv}` : about.pvPrefix && `PVs: ${about.pvPrefix}`,
  ].filter(Boolean).map((line) => `- ${line}`).join('\n');
}

/** Where a new window's clicks go: PageMenu listens there too (hooks/usePopoutWindow.js). */
let listener = null;
export const listenHere = (fn) => { listener = fn; return () => { if (listener === fn) listener = null; }; };
export const openPageMenu = (event) => listener?.(event);
