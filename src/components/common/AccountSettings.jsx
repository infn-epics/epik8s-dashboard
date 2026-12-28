/** Settings: what is saved in the account, and the way to delete it. */
import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useAccount } from '../../context/AccountContext.jsx';
import { useDialogs } from '../ui/Dialogs.jsx';
import { AccountOffer, useAccountLook } from './AccountStatus.jsx';

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export default function AccountSettings() {
  const { mode, account, reason, problems, items, savedAt, refresh, clear } = useAccount();
  const { Mark, text, key } = useAccountLook();
  const { confirm, toast } = useDialogs();
  const [busy, setBusy] = useState(false);
  const section = useRef(null);
  const { hash } = useLocation();
  useEffect(() => { if (hash === '#account') section.current?.scrollIntoView(); }, [hash]);

  const run = async (task, done) => {
    setBusy(true);
    try { await task(); if (done) toast(done); } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  const remove = async () => {
    const shared = account === 'shared';
    if (await confirm({
      title: shared ? 'Delete everything in the shared account?' : 'Delete everything in your account?',
      message: `The dashboards, settings and assistant conversations saved in the backend are deleted for ${shared ? 'everybody' : 'you, in every browser'}. The control-room chat is not. This cannot be undone.`,
      action: 'Delete everything', danger: true,
    })) run(clear, 'Your account is empty');
  };
  const number = (kind) => items.filter((i) => i.kind === kind).length;

  return (
    <section className="settings-section" id="account" ref={section}>
      <h3 className="settings-section-title">Your account</h3>
      <p className="settings-section-desc">
        Your dashboards, your settings (theme, layouts, camera and layout presets) and your conversations with the
        assistants are saved in the dashboard backend, so you find them in every browser after login. Tokens, server addresses and
        SoftIOC drafts stay in this browser.
      </p>
      <p className={`account-state account-status--${key}`}><Mark size={16} aria-hidden="true" /> <strong>{text}</strong>
        {mode === 'account' && savedAt && <span>, {new Date(savedAt).toLocaleTimeString()}</span>}
      </p>
      {reason && <p className="settings-hint">{reason}</p>}
      {problems.length > 0 && <ul className="account-problems">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
      {mode === 'account' && (
        <>
          {savedAt && <p className="settings-hint">{count(number('dashboards'), 'dashboard')}, {count(number('chats'), 'conversation')}.</p>}
          <AccountOffer />
          <div className="settings-actions">
            <button type="button" className="settings-btn" disabled={busy} onClick={() => run(refresh)}>Save now</button>
            <button type="button" className="settings-btn account-delete" disabled={busy} onClick={remove}>Delete everything…</button>
          </div>
        </>
      )}
    </section>
  );
}
