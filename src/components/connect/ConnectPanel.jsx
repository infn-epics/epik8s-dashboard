/** Connect beside the page: one thing at a time. The same parts, side by side, make the page /connect. */
import { useState } from 'react';
import { AppWindow, Bell, List, Maximize2, Megaphone, MessagesSquare, Search, Smartphone, X } from 'lucide-react';
import { useConnect, useConnectState } from '../../context/ConnectContext.jsx';
import { Modal } from '../ui/Dialogs.jsx';
import { Tracking } from './Announcements.jsx';
import ChannelList from './ChannelList.jsx';
import Conversation from './Conversation.jsx';
import { Notifications, Timeline } from './News.jsx';
import { Status } from './parts.jsx';

/** Joins the account of ARGUS Field, which signs in elsewhere, to this one. */
function LinkPhone({ onClose }) {
  const { client } = useConnect();
  const { me } = useConnectState();
  const [code, setCode] = useState(null);
  const [error, setError] = useState('');
  return (
    <Modal title="Use the same account in ARGUS Field" onClose={onClose} footer={<button type="button" className="bl-btn" onClick={onClose}>Close</button>}>
      <p>ARGUS Field signs in with INFN AAI. When both accounts have the same confirmed INFN address they are joined by themselves. Otherwise ask for a code here and type it in the app, under Connect, Account.</p>
      <ul className="cn-members">{(me?.accounts || []).map((a) => <li key={a.issuer + a.login}><span>{a.label}</span> <small>{a.login}</small></li>)}</ul>
      {code ? <p className="cn-code" role="status"><strong>{code.code}</strong> <small>valid for {Math.round(code.expires_in / 60)} minutes, once</small></p>
        : <button type="button" className="bl-btn" onClick={() => client.api.linkCode().then(setCode).catch((e) => setError(e.message))}>Ask for a code</button>}
      <p className="cn-hint">Whoever types the code becomes you in Connect: give it to nobody.</p>
      {error && <p className="cn-error" role="alert">{error}</p>}
    </Modal>
  );
}

export function Tabs() {
  const { place, go } = useConnect();
  const state = useConnectState();
  const [dialog, setDialog] = useState(null);
  const tab = (view, Shape, label, count) => (
    <button type="button" className="ui-icon-btn" aria-pressed={place.view === view} aria-label={count ? `${label}, ${count} new` : label} title={label} onClick={() => go({ view })}>
      <Shape size={16} />{count > 0 && <span className="cn-dot">{count > 99 ? '99+' : count}</span>}
    </button>
  );
  return (
    <>
      {tab('list', List, 'Channels', 0)}
      {tab('news', Bell, 'Notifications', state.unread)}
      {tab('search', Search, 'Search', 0)}
      <button type="button" className="ui-icon-btn" aria-label="Announcements" title="Announcements" onClick={() => setDialog('tracking')}><Megaphone size={16} /></button>
      <button type="button" className="ui-icon-btn" aria-label="Use the same account in ARGUS Field" title="Use the same account in ARGUS Field" onClick={() => setDialog('phone')}><Smartphone size={16} /></button>
      {dialog === 'tracking' && <Tracking onClose={() => setDialog(null)} />}
      {dialog === 'phone' && <LinkPhone onClose={() => setDialog(null)} />}
    </>
  );
}

/** Opens Connect in a window of its own. Nothing in that window. */
export function WindowButton() {
  const { apart, toWindow } = useConnect();
  return apart ? null : <button type="button" className="ui-icon-btn" aria-label="Open in its own window" title="Open in its own window" onClick={toWindow}><AppWindow size={15} /></button>;
}

/** `apart`: it is the whole window, and not beside a page. */
export default function ConnectPanel({ apart = false }) {
  const { place, go, setPanel, openPage, signedIn } = useConnect();
  const state = useConnectState();
  const channel = place.view === 'chat' ? state.channels[place.channel] : null;
  const usable = signedIn && state.status !== 'refused' && (state.person || state.status !== 'signin');
  return (
    // Not in the pictures for the logbook, a ticket or a channel: what is open here may be private.
    <aside className="cn-panel" aria-label="ARGUS Connect" data-picture-ignore="" onKeyDown={(e) => { if (!apart && e.key === 'Escape' && !e.defaultPrevented && !e.target.closest('dialog')) setPanel(false); }}>
      <header className="cn-bar cn-panel-bar">
        <MessagesSquare size={16} aria-hidden="true" /><strong>Connect</strong>
        <span className="cn-tabs">{usable && state.person && <Tabs />}</span>
        <WindowButton />
        {!apart && <button type="button" className="ui-icon-btn" aria-label="Open as a page" title="Open as a page" onClick={openPage}><Maximize2 size={15} /></button>}
        {!apart && <button type="button" className="ui-icon-btn" aria-label="Close Connect" title="Close" onClick={() => setPanel(false)}><X size={16} /></button>}
      </header>
      <Status />
      {usable && state.person && (
        place.view === 'news' ? <Notifications /> : place.view === 'search' ? <Timeline />
          : channel ? <Conversation key={channel.id} channel={channel} place={place} onBack={() => go({ view: 'list' })} />
            : <ChannelList />
      )}
    </aside>
  );
}
