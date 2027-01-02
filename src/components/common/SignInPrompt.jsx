/** What a page shows to who has not signed in: one sentence and the button. */
import { useNavigate } from 'react-router-dom';
import { LogIn } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';

/** Starts the login: at once with Keycloak, in Settings where a token has to be typed. */
export function useSignIn() {
  const { oidc, login } = useAuth();
  const navigate = useNavigate();
  return () => (oidc ? login() : navigate({ pathname: '/settings', search: window.location.search }));
}

export function SignInButton({ className = 'bl-btn bl-btn--primary' }) {
  const signIn = useSignIn();
  return <button type="button" className={className} onClick={signIn}><LogIn size={15} aria-hidden="true" /> Sign in</button>;
}

/** `to` completes "Sign in to …". */
export default function SignInPrompt({ to, icon: Mark = LogIn }) {
  return (
    <div className="sign-in-prompt">
      <Mark size={36} aria-hidden="true" />
      <h2>Sign in to {to}</h2>
      <SignInButton />
    </div>
  );
}
