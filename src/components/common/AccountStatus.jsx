/** Where dashboards and settings are kept, and the dashboards of this browser that could join the account. */
import { Link } from 'react-router-dom';
import { CloudCheck, CloudOff, HardDrive, RefreshCw, TriangleAlert } from 'lucide-react';
import { useAccount } from '../../context/AccountContext.jsx';

const LOOKS = {
  browser: [HardDrive, 'Saved in this browser only'],
  saving: [RefreshCw, 'Saving…'],
  saved: [CloudCheck, 'Saved in your account'],
  offline: [CloudOff, 'Not saved in your account yet'],
  problem: [TriangleAlert, 'Not everything is saved'],
};

export const useAccountLook = () => {
  const { mode, phase, account } = useAccount();
  const key = mode === 'browser' ? 'browser' : phase;
  const [Mark, text] = LOOKS[key] || LOOKS.saving;
  return { key, Mark, text: account === 'shared' && key === 'saved' ? 'Saved in the shared account' : text };
};

/** One line, a link to the details in Settings. */
export default function AccountStatus() {
  const { reason, problems } = useAccount();
  const { key, Mark, text } = useAccountLook();
  return (
    <Link to={{ pathname: '/settings', search: window.location.search, hash: '#account' }} className={`account-status account-status--${key}`} title={[reason, ...problems].filter(Boolean).join('\n') || undefined}>
      <Mark size={13} aria-hidden="true" /> <span role="status">{text}</span>
    </Link>
  );
}

export function AccountOffer() {
  const { offer, answer } = useAccount();
  if (!offer.length) return null;
  const n = offer.length;
  return (
    <div className="account-offer" role="region" aria-label="Dashboards in this browser">
      <p>{n === 1 ? <>“{offer[0].name}” was made in this browser without login.</> : <>{n} dashboards were made in this browser without login.</>} Copy {n === 1 ? 'it' : 'them'} to your account?</p>
      <div>
        <button type="button" className="bl-btn bl-btn--primary" onClick={() => answer(true)}>Copy {n > 1 ? `all ${n}` : ''}</button>
        <button type="button" className="bl-btn" onClick={() => answer(false)}>No</button>
      </div>
    </div>
  );
}
