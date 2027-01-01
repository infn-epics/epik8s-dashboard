/** /connect/window: Connect without the dashboard around it. Wide, it is the page /connect; narrow, one thing at a time as in the panel. */
import { useEffect, useSyncExternalStore } from 'react';
import { useApp } from '../../context/AppContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useConnect, useConnectState } from '../../context/ConnectContext.jsx';
import { askedPlace, standIn } from '../../services/connect/window.js';
import { Banners } from '../connect/Announcements.jsx';
import ConnectPanel from '../connect/ConnectPanel.jsx';
import ConnectView, { useAddress } from './ConnectView.jsx';

const WIDE = window.matchMedia('(min-width: 901px)'); // as in connect.css
const useWide = () => useSyncExternalStore((f) => { WIDE.addEventListener('change', f); return () => WIDE.removeEventListener('change', f); }, () => WIDE.matches);

function Narrow() {
  useAddress();
  return <ConnectPanel apart />;
}

export default function ConnectWindow() {
  const { config } = useApp();
  const { login, authLoading } = useAuth();
  const { configured, signedIn, go } = useConnect();
  const state = useConnectState();
  const wide = useWide();
  const online = state?.status === 'online';
  const title = `${state?.unread ? `(${state.unread}) ` : ''}Connect${config?.beamline ? ` — ${config.beamline.toUpperCase()}` : ''}`;
  useEffect(() => { document.title = title; }, [title]);
  useEffect(() => (online ? standIn() : undefined), [online]);
  useEffect(() => {
    const asked = (e) => { const place = askedPlace(e); if (place) go(place); };
    window.addEventListener('message', asked);
    return () => window.removeEventListener('message', asked);
  }, [go]);
  return (
    <main className="cn-window">
      {configured && <Banners />}
      {configured && !signedIn && !authLoading && <p className="cn-hint"><button type="button" className="bl-btn bl-btn--primary" onClick={() => login()}>Sign in</button></p>}
      {wide || !configured ? <ConnectView /> : <Narrow />}
    </main>
  );
}
