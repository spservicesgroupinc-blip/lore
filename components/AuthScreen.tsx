import React, { useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, BookOpen, ChevronDown, Cloud, Eye, EyeOff, Feather, Link, Loader2, Lock } from 'lucide-react';
import { User } from '../types';
import { BACKEND_URL, CloudService } from '../services/cloud';
import { PWAInstallButton } from './PWAInstallButton';
import './auth.css';

interface AuthScreenProps {
  onLogin: (user: User, options?: { isNewAccount?: boolean }) => void;
}

type AuthMode = 'login' | 'signup';

function PasswordField({
  autoComplete,
  id,
  label,
  onChange,
  value,
}: {
  autoComplete: 'current-password' | 'new-password';
  id: string;
  label: string;
  onChange: (value: string) => void;
  value: string;
}) {
  const [visible, setVisible] = useState(false);
  const toggleLabel = label.toLowerCase();

  return (
    <div className="lore-auth-field">
      <label htmlFor={id}>{label}</label>
      <div className="lore-auth-password">
        <input
          id={id}
          name={id}
          type={visible ? 'text' : 'password'}
          autoComplete={autoComplete}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          required
        />
        <button
          type="button"
          aria-label={visible ? 'Hide ' + toggleLabel : 'Show ' + toggleLabel}
          aria-controls={id}
          onClick={() => setVisible((current) => !current)}
        >
          {visible ? <EyeOff size={19} aria-hidden="true" /> : <Eye size={19} aria-hidden="true" />}
        </button>
      </div>
    </div>
  );
}

export const AuthScreen: React.FC<AuthScreenProps> = ({ onLogin }) => {
  const [mode, setMode] = useState<AuthMode>('login');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const configuredBackendUrl = BACKEND_URL.trim();
  const [backendUrl, setBackendUrl] = useState(
    () => configuredBackendUrl || localStorage.getItem('lore_backend_url') || ''
  );
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [penName, setPenName] = useState('');
  const [email, setEmail] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const titleRef = useRef<HTMLHeadingElement>(null);
  const setupRef = useRef<HTMLDetailsElement>(null);
  const backendUrlRef = useRef<HTMLInputElement>(null);
  const focusTitle = useRef(false);

  const isLogin = mode === 'login';
  const previewAuthorByline = penName.trim() || fullName.trim() || 'Your author name';

  useLayoutEffect(() => {
    if (focusTitle.current) {
      titleRef.current?.focus();
      focusTitle.current = false;
    }
  }, [mode]);

  const switchMode = () => {
    focusTitle.current = true;
    setMode(isLogin ? 'signup' : 'login');
    setError(null);
  };

  const revealSetup = () => {
    if (setupRef.current) setupRef.current.open = true;
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isLoading) return;

    const endpoint = backendUrl.trim();
    if (!endpoint) {
      revealSetup();
      setError('Enter the Google Apps Script web app URL in Cloud setup.');
      backendUrlRef.current?.focus();
      return;
    }

    const trimmedUsername = username.trim();
    if (!trimmedUsername) {
      setError('Please enter your username.');
      return;
    }

    const trimmedFullName = fullName.trim();
    const trimmedEmail = email.trim();
    if (!isLogin) {
      if (!trimmedFullName) {
        setError('Please enter your full name so Lore can fill in your author credit.');
        return;
      }
      if (trimmedUsername.length < 3 || trimmedUsername.length > 40) {
        setError('Username must be between 3 and 40 characters.');
        return;
      }
      if (!/^[a-zA-Z0-9._-]+$/.test(trimmedUsername)) {
        setError('Username may only use letters, numbers, dots, hyphens, and underscores.');
        return;
      }
      if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
        setError('Please enter a valid email address.');
        return;
      }
      if (password.length < 6) {
        setError('Password must be at least 6 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    }

    setError(null);
    setIsLoading(true);

    try {
      if (!configuredBackendUrl) localStorage.setItem('lore_backend_url', endpoint);

      const user = isLogin
        ? await CloudService.login(endpoint, trimmedUsername, password)
        : await CloudService.signup(endpoint, trimmedUsername, password, {
            fullName: trimmedFullName,
            penName: penName.trim() || undefined,
            email: trimmedEmail || undefined,
          });

      onLogin(user, { isNewAccount: !isLogin });
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Authentication failed.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <main className="lore-auth">
      <div className="lore-auth-brand">
        <div className="lore-auth-wordmark">
          <span className="lore-auth-mark"><Feather size={19} aria-hidden="true" /></span>
          <span>Lore</span>
        </div>
        <figure className="lore-auth-brand-note">
          <BookOpen size={18} aria-hidden="true" />
          <figcaption>A studio for manuscripts and picture books.</figcaption>
        </figure>
      </div>

      <section className="lore-auth-panel" aria-labelledby="lore-auth-title">
        <div className="lore-auth-content">
          <header className="lore-auth-heading">
            <h1 id="lore-auth-title" tabIndex={-1} ref={titleRef}>
              {isLogin ? 'Sign in to Lore' : 'Create an author account'}
            </h1>
            <p>{isLogin ? 'Open your library and pick up where you left off.' : 'Your author profile sets the default byline for new books.'}</p>
          </header>

          <form onSubmit={handleSubmit} className="lore-auth-form">
            {error && <p className="lore-auth-error" role="alert">{error}</p>}

            {!isLogin && (
              <div className="lore-auth-field">
                <label htmlFor="signup-fullname">Full name</label>
                <input
                  id="signup-fullname"
                  name="name"
                  autoComplete="name"
                  value={fullName}
                  onChange={(event) => setFullName(event.target.value)}
                  required
                />
              </div>
            )}

            <div className="lore-auth-field">
              <label htmlFor="auth-username">Username</label>
              <input
                id="auth-username"
                name="username"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                required
              />
            </div>

            <div className="lore-auth-credentials">
              <PasswordField
                autoComplete={isLogin ? 'current-password' : 'new-password'}
                id="auth-password"
                label="Password"
                onChange={setPassword}
                value={password}
              />
              {!isLogin && (
                <PasswordField
                  autoComplete="new-password"
                  id="auth-confirm-password"
                  label="Confirm password"
                  onChange={setConfirmPassword}
                  value={confirmPassword}
                />
              )}
            </div>

            {!isLogin && (
              <>
                <details className="lore-auth-disclosure">
                  <summary>
                    <span>Pen name and email <span className="lore-auth-optional">(optional)</span></span>
                    <ChevronDown size={17} aria-hidden="true" />
                  </summary>
                  <div className="lore-auth-disclosure-fields">
                    <div className="lore-auth-field">
                      <label htmlFor="signup-penname">Pen name</label>
                      <input id="signup-penname" name="nickname" autoComplete="nickname" value={penName} onChange={(event) => setPenName(event.target.value)} />
                    </div>
                    <div className="lore-auth-field">
                      <label htmlFor="signup-email">Email</label>
                      <input
                        id="signup-email"
                        name="email"
                        type="email"
                        autoComplete="email"
                        value={email}
                        onChange={(event) => setEmail(event.target.value)}
                        onInvalid={(event) => {
                          const disclosure = event.currentTarget.closest('details');
                          if (disclosure) disclosure.open = true;
                        }}
                      />
                    </div>
                  </div>
                </details>
                <p className="lore-auth-byline"><span>Book credit</span><strong>By {previewAuthorByline}</strong></p>
              </>
            )}

            {!configuredBackendUrl && (
              <details className="lore-auth-disclosure" ref={setupRef}>
                <summary>
                  <span><Link size={16} aria-hidden="true" />Cloud setup</span>
                  <ChevronDown size={17} aria-hidden="true" />
                </summary>
                <div className="lore-auth-disclosure-fields">
                  <div className="lore-auth-field">
                    <label htmlFor="auth-backend">Apps Script web app URL</label>
                    <input
                      id="auth-backend"
                      name="backend-url"
                      type="url"
                      autoCapitalize="none"
                      spellCheck={false}
                      ref={backendUrlRef}
                      value={backendUrl}
                      onChange={(event) => setBackendUrl(event.target.value)}
                      onInvalid={revealSetup}
                      aria-describedby="auth-backend-hint"
                      placeholder="https://script.google.com/…"
                    />
                    <p id="auth-backend-hint">Deploy the provided Google Apps Script, then paste its web app URL.</p>
                  </div>
                </div>
              </details>
            )}

            <button type="submit" className="lore-auth-submit" disabled={isLoading}>
              {isLoading ? (isLogin ? 'Signing in…' : 'Creating account…') : (isLogin ? 'Sign in' : 'Create account')}
              {isLoading ? <Loader2 size={18} className="animate-spin" aria-hidden="true" /> : <ArrowRight size={18} aria-hidden="true" />}
            </button>
          </form>

          <p className="lore-auth-switch">
            {isLogin ? 'New to Lore?' : 'Already have an account?'}
            <button type="button" onClick={switchMode} disabled={isLoading}>
              {isLogin ? 'Create an account' : 'Sign in'}
            </button>
          </p>

          <footer className="lore-auth-footer">
            <span>{isLogin ? <Lock size={14} aria-hidden="true" /> : <Cloud size={15} aria-hidden="true" />} Private Google Drive library</span>
            <PWAInstallButton variant="light" />
          </footer>
        </div>
      </section>
    </main>
  );
};
