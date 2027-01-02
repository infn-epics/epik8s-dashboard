/**
 * The right-click menu of every window of the dashboard, in place of the browser's: what the clicked place offers
 * (services/pageMenu.js), then a logbook entry or a ticket with a picture of the window as it is.
 *
 * The browser keeps its own menu in text fields, for pasting, and with Shift. The menu key works as well.
 */
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { BellPlus, MessagesSquare, NotebookPen, TicketPlus } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { useConnect, useConnectState } from '../../context/ConnectContext.jsx';
import { useDialogs } from '../ui/Dialogs.jsx';
import { may } from '../../services/oidc.js';
import { logbookStatus } from '../../services/logbookApi.js';
import { hubStatus } from '../../services/hubTickets.js';
import { copyText, describe, listenHere, offered } from '../../services/pageMenu.js';
import { minute, takePicture } from '../../services/picture.js';

const LogbookDialog = lazy(() => import('../logbook/LogbookDialog.jsx'));
const TicketDialog = lazy(() => import('./TicketDialog.jsx'));
const Subscriptions = lazy(() => import('../connect/Subscriptions.jsx'));

const TYPED = 'textarea, [contenteditable=""], [contenteditable="true"], input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=range]):not([type=file]):not([type=color])';
const nextFrame = (view) => new Promise((resolve) => { view.requestAnimationFrame(() => view.requestAnimationFrame(resolve)); });

function Menu({ at, groups, onClose }) {
  const ref = useRef(null);
  const [place, setPlace] = useState({ left: at.x, top: at.y });
  useLayoutEffect(() => {
    const { offsetWidth: w, offsetHeight: h } = ref.current;
    const view = at.root.ownerDocument.defaultView;
    setPlace({ left: Math.max(4, Math.min(at.x, view.innerWidth - w - 4)), top: Math.max(4, Math.min(at.y, view.innerHeight - h - 4)) });
  }, [at]);
  useEffect(() => {
    const doc = at.root.ownerDocument;
    const before = doc.activeElement;
    ref.current?.querySelector('button:not([aria-disabled="true"])')?.focus();
    const away = (e) => { if (!ref.current?.contains(e.target)) onClose(); };
    const key = (e) => {
      const all = [...(ref.current?.querySelectorAll('button') || [])];
      const i = all.indexOf(doc.activeElement);
      const go = { ArrowDown: (i + 1) % all.length, ArrowUp: (i - 1 + all.length) % all.length, Home: 0, End: all.length - 1 }[e.key];
      if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); onClose(); before?.focus?.(); } else if (go !== undefined) { e.preventDefault(); e.stopPropagation(); all[go]?.focus(); }
    };
    // First in line, so that Escape closes this menu and not the dialog behind it.
    doc.addEventListener('pointerdown', away, true); doc.addEventListener('keydown', key, true);
    doc.defaultView.addEventListener('blur', onClose); doc.defaultView.addEventListener('resize', onClose);
    return () => {
      doc.removeEventListener('pointerdown', away, true); doc.removeEventListener('keydown', key, true);
      doc.defaultView?.removeEventListener('blur', onClose); doc.defaultView?.removeEventListener('resize', onClose);
    };
  }, [at, onClose]);
  return (
    <div ref={ref} className="ui-menu" role="menu" aria-label="Menu of this window" style={place} data-picture-ignore="" onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}>
      {groups.map((items, g) => (
        <div key={g} role="group">
          {items.map((it) => (
            <button key={it.label} type="button" role="menuitem" aria-disabled={it.disabled || undefined} className={it.danger ? 'ui-menu-danger' : undefined}
              onClick={() => { if (it.disabled) return; onClose(); it.run(); }}>
              {it.icon && <it.icon size={15} aria-hidden="true" />}
              <span>{it.label}{it.detail && <small>{it.detail}</small>}</span>
              {it.shortcut && <kbd>{it.shortcut}</kbd>}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

export default function PageMenu({ pages }) {
  const { user, isAuthenticated, repoInfo } = useAuth();
  const dialogs = useDialogs();
  const connect = useConnect();
  const connected = useConnectState();
  const online = Boolean(connected?.person);
  const events = online && connected.meta?.features?.includes('events');
  const { pathname } = useLocation();
  const [at, setAt] = useState(null);         // { x, y, root, offer, copied, link }
  const [writing, setWriting] = useState(null); // { what, start, root }
  const [busy, setBusy] = useState(null);     // where the picture is being taken
  const [services, setServices] = useState(null); // { logbook, hub }
  const close = useCallback(() => setAt(null), []);

  // What this beamline offers. Asked again when the menu opens and the last answer was a failure.
  const ask = useCallback(async () => {
    const failed = (e) => ({ enabled: false, configured: true, failed: true, reason: e.message });
    const [logbook, hub] = await Promise.all([logbookStatus().catch(failed), hubStatus().catch(failed)]);
    setServices({ logbook, hub });
  }, []);
  useEffect(() => { ask(); }, [ask, isAuthenticated, user?.id]);

  const open = useCallback((e) => {
    if (e.defaultPrevented || (e.shiftKey && e.button === 2)) return;
    const { target } = e;
    const offer = offered(e) || { groups: [], about: {} };
    if (!offer.field && target.closest?.(TYPED)) return;
    e.preventDefault();
    const doc = target.ownerDocument;
    const box = target.getBoundingClientRect?.();
    const byKey = !e.clientX && !e.clientY && box;
    const link = target.closest?.('a[href]');
    setAt({
      x: byKey ? box.left + Math.min(20, box.width / 2) : e.clientX, y: byKey ? box.top + Math.min(20, box.height / 2) : e.clientY,
      // Beside an open dialog nothing can be clicked, so the menu goes inside it.
      root: target.closest?.('dialog[open]') || doc.body, offer,
      copied: doc.defaultView.getSelection()?.toString().trim() || '', link: link && /^https?:/.test(link.href) ? link.href : '',
    });
    if (services?.logbook.failed || services?.hub.failed) ask();
  }, [services, ask]);
  useEffect(() => {
    document.addEventListener('contextmenu', open);
    const stop = listenHere(open);
    return () => { document.removeEventListener('contextmenu', open); stop(); };
  }, [open]);
  useEffect(() => { setAt(null); }, [pathname]);

  const page = pages.find((p) => p.to === pathname)?.label || 'Dashboard';
  const start = async (what, { root, offer }) => {
    const doc = root.ownerDocument;
    const begun = new Date();
    const files = [];
    setBusy(doc);
    try {
      await nextFrame(doc.defaultView); // the menu is gone and the notice is there
      const { file, left } = await takePicture({ doc, name: `${page.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${minute(begun)}` });
      files.push(file);
      if (left) dialogs.toast(`${left === 1 ? 'One image is' : `${left} images are`} not in the picture: the server it comes from does not allow copying`, 'warning');
    } catch (e) { dialogs.toast(`The picture could not be taken: ${e.message}`, 'warning'); }
    setBusy(null);
    const facts = describe({ page, address: window.location.href, about: offer.about, at: begun });
    const subject = offer.about.name || offer.about.pv;
    if (what === 'connect') { connect.discuss({ text: `${subject ? `${subject}: ` : ''}\n\n${describe({ page, address: window.location.href, about: offer.about, at: begun, plain: true })}`, files }); return; }
    setWriting({ what, root: doc.body, start: { draft: { title: subject ? `${subject}: ` : '', text: `\n\n${facts}` }, facts, files, about: offer.about } });
  };

  const note = !services ? 'One moment…' : !services.logbook.enabled ? services.logbook.reason : !may(user, 'logbook.write') ? 'Needs the role logbook.write' : '';
  const git = services && !services.hub.configured;
  const ticket = !services ? 'One moment…' : git ? (!repoInfo ? 'Neither a knowledge hub nor a repository is configured' : !isAuthenticated ? 'Sign in to open a ticket' : '')
    : !services.hub.enabled ? services.hub.reason : !may(user, 'logbook.write') ? 'Needs the role logbook.write' : '';
  const copy = (text, done) => async () => { if (await copyText(text, at.root.ownerDocument.defaultView)) dialogs.toast(done); else dialogs.toast('The browser did not allow copying', 'error'); };
  const groups = at && [
    ...at.offer.groups,
    ...(events && at.offer.about.pv ? [[{ label: 'Tell me when it changes…', icon: BellPlus, detail: at.offer.about.pv, run: () => setWriting({ what: 'follow', root: at.root.ownerDocument.body, pv: at.offer.about.pv }) }]] : []),
    [
      ...(at.copied ? [{ label: 'Copy the selected text', run: copy(at.copied, 'Text copied') }] : []),
      ...(at.link ? [{ label: 'Open the link in a new tab', run: () => window.open(at.link, '_blank', 'noopener') }, { label: 'Copy the link', run: copy(at.link, 'Link copied') }] : []),
    ],
    [
      { label: 'Logbook entry', icon: NotebookPen, detail: note || 'With a picture of this window', disabled: Boolean(note), run: () => start('logbook', at) },
      ...(connect.configured ? [{ label: 'Discuss in Connect', icon: MessagesSquare, detail: online ? 'With a picture of this window' : 'Sign in to use Connect', disabled: !online, run: () => start('connect', at) }] : []),
      { label: 'Ticket', icon: TicketPlus, detail: ticket || `With a picture of this window${git ? '' : `, in ${services.hub.workspace} of the knowledge hub`}`, disabled: Boolean(ticket), run: () => start('ticket', at) },
    ],
  ].filter((g) => g.length);

  return (
    <>
      {at && createPortal(<Menu at={at} groups={groups} onClose={close} />, at.root)}
      {busy && createPortal(<div className="ui-busy" role="status" data-picture-ignore="">Taking a picture of this window…</div>, busy.body)}
      {writing && createPortal(
        <Suspense fallback={null}>
          {writing.what === 'follow' ? <Subscriptions pv={writing.pv} onClose={() => setWriting(null)} /> : writing.what === 'logbook' ? <LogbookDialog start={writing.start} onClose={() => setWriting(null)} />
            : <TicketDialog status={services?.hub} start={writing.start} onClose={() => setWriting(null)} />}
        </Suspense>, writing.root,
      )}
    </>
  );
}
