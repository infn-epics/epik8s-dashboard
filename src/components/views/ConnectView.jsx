/** /connect: channels, a conversation and its thread, side by side. The address says which one is open and can be sent to others. */
import { useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useConnect, useConnectState } from '../../context/ConnectContext.jsx';
import ChannelList from '../connect/ChannelList.jsx';
import Conversation from '../connect/Conversation.jsx';
import { Tabs } from '../connect/ConnectPanel.jsx';
import { Notifications, Timeline } from '../connect/News.jsx';
import { Status } from '../connect/parts.jsx';

export default function ConnectView() {
  const { configured, signedIn, place, go } = useConnect();
  const state = useConnectState();
  const [params, setParams] = useSearchParams();
  const asked = ['c', 't', 'm'].map((k) => params.get(k) || '').join('|');
  const shown = useRef(null);
  // The address leads when it changes by itself: a link, or the back button.
  useEffect(() => {
    if (asked === shown.current) return;
    shown.current = asked;
    const [channel, thread, message] = asked.split('|');
    if (channel) go({ view: 'chat', channel, thread: thread || null, message: message || null });
  }, [asked, go]);
  useEffect(() => {
    if (shown.current === null) return;
    const now = place.view === 'chat' ? { c: place.channel, t: place.thread, m: place.message } : {};
    const key = ['c', 't', 'm'].map((k) => now[k] || '').join('|');
    if (key === shown.current) return;
    shown.current = key;
    setParams(Object.fromEntries(Object.entries(now).filter(([, v]) => v)));
  }, [place, setParams]);

  if (!configured) return <div className="cn-page"><p className="cn-hint">This beamline has no ARGUS Connect: services.argusConnect is not in its configuration.</p></div>;
  if (!signedIn || !state?.person || state.status === 'refused') return <div className="cn-page"><Status /></div>;
  const channel = place.view === 'chat' ? state.channels[place.channel] : null;
  return (
    <div className="cn-page">
      <div className="cn-side"><header className="cn-bar"><h1>Connect</h1><span className="cn-tabs"><Tabs /></span></header><Status /><ChannelList active={channel?.id} /></div>
      {place.view === 'news' ? <Notifications /> : place.view === 'search' ? <Timeline />
        : channel ? <Conversation key={channel.id} channel={channel} place={place} wide />
          : <p className="cn-hint cn-empty">{place.view === 'chat' && state.synced ? 'This channel is not there, or you cannot read it.' : 'Choose a channel, or start a conversation.'}</p>}
    </div>
  );
}
