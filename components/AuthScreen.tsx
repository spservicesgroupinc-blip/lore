import React, { useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, ChevronDown, Cloud, Eye, EyeOff, Feather, Link, Loader2, Lock } from 'lucide-react';
import { User } from '../types';
import { BACKEND_URL, CloudService } from '../services/cloud';
import { AccountHelpDialog } from './AccountHelpDialog';
import { PWAInstallButton } from './PWAInstallButton';
import { usePhoneLayout } from '../hooks/usePhoneLayout';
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
  error,
}: {
  autoComplete: 'current-password' | 'new-password' | 'one-time-code';
  id: string;
  label: string;
  onChange: (value: string) => void;
  value: string;
  error?: string;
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
          aria-invalid={Boolean(error) || undefined}
          aria-describedby={error ? id + '-error' : undefined}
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
      {error && <p id={id + '-error'} className="auth-field-error" role="alert">{error}</p>}
    </div>
  );
}

export const AuthScreen: React.FC<AuthScreenProps> = ({ onLogin }) => {
  const phone = usePhoneLayout();
  const [fieldError, setFieldError] = useState<{ id: string; message: string } | null>(null);
  const [mode, setMode] = useState<AuthMode>('login');
  const [showAccountHelp, setShowAccountHelp] = useState(false);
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
  const [otpCode, setOtpCode] = useState('');
  const [showOtp, setShowOtp] = useState(false);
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
    setFieldError(null);
  };

  const revealSetup = () => {
    if (setupRef.current) setupRef.current.open = true;
  };

  const failField = (id: string, message: string) => {
    if (!phone) {
      setError(message);
      return;
    }
    setFieldError({ id, message });
    const field = document.getElementById(id);
    const details = field?.closest('details');
    if (details) details.open = true;
    field?.focus();
  };
  const getFieldError = (id: string) => fieldError?.id === id ? fieldError.message : undefined;
  const renderFieldError = (id: string) => {
    const message = getFieldError(id);
    return message && <p id={id + '-error'} className="auth-field-error" role="alert">{message}</p>;
  };
  const fieldA11y = (id: string) => getFieldError(id)
    ? { 'aria-invalid': true as const, 'aria-describedby': id + '-error' }
    : {};

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isLoading) return;
    setError(null);
    setFieldError(null);

    const endpoint = backendUrl.trim();
    if (!endpoint) {
      revealSetup();
      failField('auth-backend', 'Enter the Google Apps Script web app URL.');
      backendUrlRef.current?.focus();
      return;
    }

    if (phone && !configuredBackendUrl && backendUrlRef.current?.validity.typeMismatch) {
      failField('auth-backend', 'Enter a valid web app URL.');
      return;
    }

    const trimmedUsername = username.trim();
    if (!trimmedUsername) {
      failField('auth-username', 'Enter your username.');
      return;
    }

    if (phone && isLogin && !password) {
      failField('auth-password', 'Enter your password.');
      return;
    }

    const trimmedFullName = fullName.trim();
    const trimmedEmail = email.trim();
    if (!isLogin) {
      if (!trimmedFullName) {
        failField('signup-fullname', 'Enter the full name for your author profile.');
        return;
      }
      if (trimmedUsername.length < 3 || trimmedUsername.length > 40) {
        failField('auth-username', 'Use 3 to 40 characters.');
        return;
      }
      if (!/^[a-zA-Z0-9._-]+$/.test(trimmedUsername)) {
        failField('auth-username', 'Use letters, numbers, dots, hyphens, or underscores.');
        return;
      }
      if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
        failField('signup-email', 'Enter a valid email address.');
        return;
      }
      if (password.length < 6) {
        failField('auth-password', 'Use at least 6 characters.');
        return;
      }
      if (password !== confirmPassword) {
        failField('auth-confirm-password', 'Passwords do not match.');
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
        <p className="lore-auth-brand-note">Write manuscripts and illustrate picture books in one studio.</p>
        <div className="lore-auth-art" aria-hidden="true" />
      </div>

      <section className="lore-auth-panel" aria-labelledby="lore-auth-title">
        <div className="lore-auth-content">
          <header className="lore-auth-heading">
            <h1 id="lore-auth-title" tabIndex={-1} ref={titleRef}>
              {isLogin ? 'Sign in to Lore' : 'Create an author account'}
            </h1>
            <p>{isLogin ? 'Open your library and pick up where you left off.' : 'Your author profile sets the default byline for new books.'}</p>
          </header>

          <form onSubmit={handleSubmit} noValidate={phone} className="lore-auth-form" onChange={() => { if (fieldError) setFieldError(null); }}>
            {error && <p className="lore-auth-error" role="alert">{error}</p>}

            {!isLogin && (
              <div className="lore-auth-field">
                <label htmlFor="signup-fullname">Full name</label>
                <input
                  id="signup-fullname"
                  {...fieldA11y('signup-fullname')}
                  name="name"
                  autoComplete="name"
                  value={fullName}
                  onChange={(event) => setFullName(event.target.value)}
                  required
                />
                {renderFieldError('signup-fullname')}
              </div>
            )}

            <div className="lore-auth-field">
              <label htmlFor="auth-username">Username</label>
              <input
                id="auth-username"
                {...fieldA11y('auth-username')}
                name="username"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                required
              />
              {renderFieldError('auth-username')}
            </div>

            <div className="lore-auth-credentials">
              <PasswordField
                autoComplete={isLogin ? 'current-password' : 'new-password'}
                id="auth-password"
                label="Password"
                onChange={setPassword}
                value={password}
                error={getFieldError('auth-password')}
              />
              {!isLogin && (
                <PasswordField
                  autoComplete="new-password"
                  id="auth-confirm-password"
                  label="Confirm password"
                  onChange={setConfirmPassword}
                  value={confirmPassword}
                  error={getFieldError('auth-confirm-password')}
                />
              )}
              {showOtp && (
                <div className="lore-auth-field">
                  <label htmlFor="auth-otp">One-time code</label>
                  <input
                    id="auth-otp"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    aria-describedby="auth-otp-hint"
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value)}
                    placeholder="Enter code"
                    className="w-full min-h-[48px] px-3 border border-slate-300 rounded-lg text-base"
                  />
                  <p id="auth-otp-hint" className="text-xs text-slate-500 mt-1">Sent via SMS or email</p>
                </div>
              )}
              {!showOtp && isLogin && (
                <button type="button" className="library-text-button" onClick={() => setShowOtp(true)}>
                  <span style={{display:'inline-flex',alignItems:'center',gap:6}}>Use one-time code instead</span>
                </button>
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
                        {...fieldA11y('signup-email')}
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
                      {renderFieldError('signup-email')}
                    </div>
                  </div>
                  <div className="lore-auth-disclosure-actions" style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--lore-line)' }}>
                    <button type="button" className="library-text-button" onClick={() => { setPenName(''); setEmail(''); }}>
                      Skip optional fields
                    </button>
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
                      aria-invalid={Boolean(getFieldError('auth-backend')) || undefined}
                      aria-describedby={getFieldError('auth-backend') ? 'auth-backend-error auth-backend-hint' : 'auth-backend-hint'}
                      placeholder="https://script.google.com/…"
                    />
                    {renderFieldError('auth-backend')}
                    <p id="auth-backend-hint">Deploy the provided Google Apps Script, then paste its web app URL.</p>
                    <div className="lore-auth-disclosure-actions" style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--lore-line)' }}>
                      <button type="button" className="library-text-button" onClick={() => { setBackendUrl(''); setupRef.current && (setupRef.current.open = false); }}>
                        Skip cloud setup
                      </button>
                    </div>
                  </div>
                </div>
              </details>
            )}

            <div className="phone-auth-action">
            <button type="submit" className="lore-auth-submit" disabled={isLoading}>
              {isLoading ? (isLogin ? 'Signing in…' : 'Creating account…') : (isLogin ? 'Sign in' : 'Create account')}
              {isLoading ? <Loader2 size={18} className="animate-spin" aria-hidden="true" /> : <ArrowRight size={18} aria-hidden="true" />}
            </button>
            </div>
          </form>

          <p className="lore-auth-switch">
            {isLogin ? 'New to Lore?' : 'Already have an account?'}
            <button type="button" onClick={switchMode} disabled={isLoading}>
              {isLogin ? 'Create an account' : 'Sign in'}
            </button>
          </p>

          <button type="button" className="library-text-button" aria-haspopup="dialog" onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true });
            setShowAccountHelp(true);
          }}>
            {isLogin ? 'Sign-in help' : 'Account help'}
          </button>

          <footer className="lore-auth-footer">
            <span>{isLogin ? <Lock size={14} aria-hidden="true" /> : <Cloud size={15} aria-hidden="true" />} Private Google Drive library</span>
            <PWAInstallButton variant="light" />
          </footer>
        </div>
      </section>
      {showAccountHelp && <AccountHelpDialog onClose={() => setShowAccountHelp(false)} />}
    </main>
  );
};
