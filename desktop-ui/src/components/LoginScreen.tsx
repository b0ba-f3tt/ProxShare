import { FormEvent, useEffect, useState } from 'react';
import { ArrowRight, Loader2, Lock, Mail, MailCheck } from 'lucide-react';
import AppLogo from './AppLogo';
import { APP_NAME, APP_TAGLINE } from '../config/constants';
import {
  completeOAuthCallback,
  focusDesktopWindow,
  isEmailNotConfirmedError,
  OAuthCallbackPayload,
  resendConfirmationEmail,
  signInWithEmail,
  signInWithOAuthProvider,
  signUpWithEmail,
} from '../lib/supabase';
import { AuthUser } from '../types';

interface LoginScreenProps {
  onAuthenticated: (user: AuthUser) => void;
}

function GoogleIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
      <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z" />
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
    </svg>
  );
}

function GitHubIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="shrink-0 text-slate-900">
      <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.57.11.78-.25.78-.55v-2.16c-3.2.7-3.87-1.36-3.87-1.36-.52-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.76 2.7 1.25 3.36.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.68 0-1.25.45-2.28 1.18-3.08-.12-.29-.51-1.46.11-3.04 0 0 .97-.31 3.17 1.18a10.96 10.96 0 0 1 5.78 0c2.2-1.49 3.17-1.18 3.17-1.18.62 1.58.23 2.75.11 3.04.74.8 1.18 1.83 1.18 3.08 0 4.41-2.69 5.38-5.25 5.67.41.36.78 1.06.78 2.13v3.16c0 .31.21.67.79.55A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
    </svg>
  );
}

function MicrosoftIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
      <rect x="2" y="2" width="9.5" height="9.5" fill="#F25022" />
      <rect x="12.5" y="2" width="9.5" height="9.5" fill="#7FBA00" />
      <rect x="2" y="12.5" width="9.5" height="9.5" fill="#00A4EF" />
      <rect x="12.5" y="12.5" width="9.5" height="9.5" fill="#FFB900" />
    </svg>
  );
}

export default function LoginScreen({ onAuthenticated }: LoginScreenProps) {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [oauthWaitingProvider, setOauthWaitingProvider] = useState<'google' | 'github' | 'azure' | null>(null);
  const [confirmationEmail, setConfirmationEmail] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);
  const [resendBusy, setResendBusy] = useState(false);
  const [resendStatus, setResendStatus] = useState('');

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  useEffect(() => {
    if (!oauthWaitingProvider && !confirmationEmail) return;
    let active = true;
    let handling = false;
    let timer = 0;

    const poll = async () => {
      if (!active || handling) return;
      try {
        const res = await fetch('/api/auth/oauth-pending');
        if (!res.ok || !active || handling) return;
        const body = (await res.json()) as { pending?: OAuthCallbackPayload | null };
        if (!active || handling || !body.pending) return;

        handling = true;
        window.clearInterval(timer);
        setOauthWaitingProvider(null);
        setBusy(true);
        const user = await completeOAuthCallback(body.pending);
        if (!active) return;
        setConfirmationEmail('');
        onAuthenticated(user);
        await focusDesktopWindow();
      } catch (err) {
        if (!active) return;
        window.clearInterval(timer);
        setOauthWaitingProvider(null);
        setError(err instanceof Error ? err.message : 'Unable to complete sign-in');
      } finally {
        if (active) setBusy(false);
      }
    };

    timer = window.setInterval(() => {
      void poll();
    }, 450);

    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [oauthWaitingProvider, confirmationEmail, onAuthenticated]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setResendStatus('');
    const targetEmail = email.trim();
    if (!targetEmail || !password) {
      setError('Enter your email and password.');
      return;
    }
    setBusy(true);
    try {
      if (mode === 'signin') {
        const user = await signInWithEmail(targetEmail, password);
        setConfirmationEmail('');
        onAuthenticated(user);
      } else {
        const result = await signUpWithEmail(targetEmail, password, displayName);
        if (result.user) {
          setConfirmationEmail('');
          onAuthenticated(result.user);
        } else if (result.needsConfirmation) {
          setConfirmationEmail(targetEmail);
          setResendCooldown(0);
          setMode('signin');
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Authentication failed';
      if (isEmailNotConfirmedError(message)) {
        setConfirmationEmail(targetEmail);
        setResendCooldown(0);
        setError('');
      } else {
        setError(message);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleResendConfirmation = async () => {
    if (!confirmationEmail || resendCooldown > 0 || resendBusy) return;
    setError('');
    setResendStatus('');
    setResendBusy(true);
    try {
      await resendConfirmationEmail(confirmationEmail);
      setResendStatus('Confirmation email sent. Check your inbox and spam folder.');
      setResendCooldown(60);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to resend confirmation email');
    } finally {
      setResendBusy(false);
    }
  };

  const handleOAuth = async (provider: 'google' | 'github' | 'azure') => {
    setError('');
    setResendStatus('');
    setConfirmationEmail('');
    setBusy(true);
    try {
      const result = await signInWithOAuthProvider(provider);
      if (result.openedExternally) {
        setOauthWaitingProvider(provider);
        setBusy(false);
      }
    } catch (err) {
      setOauthWaitingProvider(null);
      setError(err instanceof Error ? err.message : 'OAuth sign-in failed');
      setBusy(false);
    }
  };

  const providerLabel =
    oauthWaitingProvider === 'google'
      ? 'Google'
      : oauthWaitingProvider === 'github'
        ? 'GitHub'
        : 'Microsoft';

  return (
    <main
      data-testid="login-screen"
      className="flex-1 flex items-center justify-center p-6 overflow-y-auto"
    >
      <div className="w-full max-w-[392px] bg-white/[0.80] backdrop-blur-xl border border-slate-900/10 rounded-xl shadow-[0_14px_40px_rgba(15,23,42,0.08),inset_0_1px_0_rgba(255,255,255,0.9)] p-7 space-y-5">
        <div className="flex flex-col items-center text-center">
          <div className="w-16 h-16 rounded-2xl bg-slate-900/[0.03] border border-slate-900/10 shadow-[inset_0_1px_0_rgba(255,255,255,0.85)] flex items-center justify-center mb-3.5">
            <AppLogo size="lg" />
          </div>
          <h2 className="text-[19px] font-semibold tracking-tight text-slate-900">
            Sign in to {APP_NAME}
          </h2>
          <p className="text-xs text-slate-600 mt-1">{APP_TAGLINE}</p>
        </div>

        <div
          role="tablist"
          aria-label="Authentication mode"
          className="relative grid grid-cols-2 bg-slate-900/[0.06] border border-slate-900/10 rounded-lg p-0.5"
        >
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute top-0.5 bottom-0.5 left-0.5 w-[calc(50%-2px)] rounded-md bg-white shadow-sm ring-1 ring-slate-900/5 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              mode === 'signup' ? 'translate-x-full' : 'translate-x-0'
            }`}
          />
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'signin'}
            onClick={() => {
              setMode('signin');
              setError('');
            }}
            className={`relative z-10 h-7 text-xs font-medium rounded-md transition-colors duration-150 cursor-pointer ${
              mode === 'signin' ? 'text-slate-900' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'signup'}
            onClick={() => {
              setMode('signup');
              setError('');
            }}
            className={`relative z-10 h-7 text-xs font-medium rounded-md transition-colors duration-150 cursor-pointer ${
              mode === 'signup' ? 'text-slate-900' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Create Account
          </button>
        </div>

        {error && (
          <div
            data-testid="login-error"
            className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700"
          >
            {error}
          </div>
        )}

        {oauthWaitingProvider && (
          <div
            data-testid="oauth-waiting-banner"
            className="rounded-lg bg-blue-50/90 border border-blue-200 px-3 py-2.5 flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Loader2
                className="w-3.5 h-3.5 text-[#1D4ED8] animate-spin shrink-0"
                strokeWidth={2}
                aria-hidden="true"
              />
              <div className="min-w-0">
                <p className="text-xs font-medium text-slate-900">
                  Complete sign-in in your browser…
                </p>
                <p className="text-[11px] text-slate-600 truncate">
                  Waiting for {providerLabel} confirmation
                </p>
              </div>
            </div>
            <button
              type="button"
              data-testid="oauth-cancel-button"
              onClick={() => {
                setOauthWaitingProvider(null);
                setBusy(false);
              }}
              className="h-7 px-2.5 rounded-md bg-white border border-slate-900/[0.12] hover:bg-slate-50 text-[11px] font-medium text-slate-700 shrink-0 transition-[transform,background-color] duration-150 active:scale-[0.97] cursor-pointer"
            >
              Cancel
            </button>
          </div>
        )}

        {confirmationEmail && (
          <div
            data-testid="email-confirmation-banner"
            className="rounded-lg bg-emerald-50/90 border border-emerald-200 p-3 space-y-2"
          >
            <div className="flex items-start gap-2.5">
              <MailCheck
                className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <div className="min-w-0 space-y-0.5">
                <p className="text-xs font-semibold text-emerald-900">Check your inbox</p>
                <p className="text-[11.5px] leading-relaxed text-emerald-800">
                  We sent an activation link to{' '}
                  <span className="font-semibold break-all">{confirmationEmail}</span>. Click it to
                  activate your account and return straight to {APP_NAME}.
                </p>
              </div>
            </div>
            {resendStatus && (
              <p className="text-[11px] font-medium text-emerald-900 pl-6">{resendStatus}</p>
            )}
            <div className="flex items-center justify-between gap-2 pl-6 pt-0.5">
              <button
                type="button"
                data-testid="resend-confirmation-button"
                disabled={resendCooldown > 0 || resendBusy}
                onClick={handleResendConfirmation}
                className="h-7 px-2.5 rounded-md bg-white hover:bg-emerald-50 border border-emerald-300 text-[11px] font-medium text-emerald-900 transition-[transform,background-color] duration-150 active:scale-[0.97] disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer tabular-nums"
              >
                {resendBusy
                  ? 'Sending…'
                  : resendCooldown > 0
                    ? `Resend in ${resendCooldown}s`
                    : 'Resend confirmation email'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmationEmail('');
                  setResendStatus('');
                }}
                className="text-[11px] font-medium text-emerald-800 hover:text-emerald-950 cursor-pointer"
              >
                Back to sign in
              </button>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {mode === 'signup' && (
            <div className="space-y-1.5">
              <label htmlFor="auth-name" className="block text-xs font-medium text-slate-700">
                Display name
              </label>
              <input
                id="auth-name"
                type="text"
                autoComplete="name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Alex Rivera"
                className="w-full h-9 rounded-md bg-white/90 border border-slate-900/[0.12] px-3 text-xs text-slate-900 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600/30"
              />
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="auth-email" className="block text-xs font-medium text-slate-700">
              Email address
            </label>
            <div className="relative">
              <Mail
                className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <input
                id="auth-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full h-9 rounded-md bg-white/90 border border-slate-900/[0.12] pl-9 pr-3 text-xs text-slate-900 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600/30"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="auth-password" className="block text-xs font-medium text-slate-700">
              Password
            </label>
            <div className="relative">
              <Lock
                className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <input
                id="auth-password"
                type="password"
                autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 6 characters"
                className="w-full h-9 rounded-md bg-white/90 border border-slate-900/[0.12] pl-9 pr-3 text-xs text-slate-900 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600/30"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={busy || Boolean(oauthWaitingProvider)}
            className="push-btn-enabled w-full h-9 rounded-md bg-[#1D4ED8] hover:bg-blue-800 text-white text-xs font-medium flex items-center justify-center gap-1.5 shadow-sm transition-[transform,background-color] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.97] active:duration-100 disabled:opacity-50 cursor-pointer"
          >
            <span>{mode === 'signin' ? 'Sign In with Email' : 'Create Account'}</span>
            <ArrowRight className="w-3.5 h-3.5 icon-motion push-arrow" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </form>

        <div className="flex items-center gap-3">
          <div className="flex-1 h-px bg-slate-900/10" />
          <span className="text-[11px] text-slate-600">Or continue with</span>
          <div className="flex-1 h-px bg-slate-900/10" />
        </div>

        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            data-testid="oauth-google"
            disabled={busy || Boolean(oauthWaitingProvider)}
            onClick={() => handleOAuth('google')}
            className="h-9 rounded-md bg-white/90 hover:bg-white border border-slate-900/[0.12] text-xs font-medium text-slate-800 flex items-center justify-center gap-1.5 transition-[transform,background-color] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.97] active:duration-100 disabled:opacity-50 cursor-pointer"
          >
            <GoogleIcon />
            <span>Google</span>
          </button>

          <button
            type="button"
            data-testid="oauth-github"
            disabled={busy || Boolean(oauthWaitingProvider)}
            onClick={() => handleOAuth('github')}
            className="h-9 rounded-md bg-white/90 hover:bg-white border border-slate-900/[0.12] text-xs font-medium text-slate-800 flex items-center justify-center gap-1.5 transition-[transform,background-color] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.97] active:duration-100 disabled:opacity-50 cursor-pointer"
          >
            <GitHubIcon />
            <span>GitHub</span>
          </button>

          <button
            type="button"
            data-testid="oauth-microsoft"
            disabled={busy || Boolean(oauthWaitingProvider)}
            onClick={() => handleOAuth('azure')}
            className="h-9 rounded-md bg-white/90 hover:bg-white border border-slate-900/[0.12] text-xs font-medium text-slate-800 flex items-center justify-center gap-1.5 transition-[transform,background-color] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.97] active:duration-100 disabled:opacity-50 cursor-pointer"
          >
            <MicrosoftIcon />
            <span>Microsoft</span>
          </button>
        </div>
      </div>
    </main>
  );
}
