import { FormEvent, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
} from 'firebase/auth';
import { Eye, EyeOff, Lock, Mail, User } from 'lucide-react';
import { auth, googleProvider } from '../firebase';
import GarageViewport from './GarageViewport';

interface LoginScreenProps {
  onPreferredNameOnSignup: (driverName: string) => void;
  onPlayAsGuest: () => void;
}

function mapAuthErrorMessage(err: unknown): { message: string; consoleHint: boolean } {
  const code = (err as { code?: string })?.code ?? '';
  switch (code) {
    case 'auth/operation-not-allowed':
      return {
        message:
          'Email/Password sign-in is not yet enabled in Firebase Authentication for this project.',
        consoleHint: true,
      };
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return { message: 'Incorrect email address or password.', consoleHint: false };
    case 'auth/email-already-in-use':
      return {
        message: 'An account with this email already exists. Switch to Sign In to continue.',
        consoleHint: false,
      };
    case 'auth/weak-password':
      return { message: 'Password must be at least 6 characters long.', consoleHint: false };
    case 'auth/invalid-email':
      return { message: 'Please enter a valid email address.', consoleHint: false };
    case 'auth/popup-closed-by-user':
      return { message: 'Google sign-in popup was closed before completing.', consoleHint: false };
    case 'auth/too-many-requests':
      return {
        message: 'Too many sign-in attempts. Please wait a moment and try again.',
        consoleHint: false,
      };
    default:
      return {
        message:
          err instanceof Error ? err.message : 'Authentication failed. Please try again.',
        consoleHint: false,
      };
  }
}

export default function LoginScreen({ onPreferredNameOnSignup, onPlayAsGuest }: LoginScreenProps) {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [driverName, setDriverName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showConsoleHint, setShowConsoleHint] = useState(false);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const handleEmailAuth = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);
    setShowConsoleHint(false);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setErrorMsg('Enter both your email address and password.');
      return;
    }

    if (mode === 'signup') {
      const cleanName = driverName.trim();
      if (cleanName.length < 2) {
        setErrorMsg('Enter a driver name (at least 2 characters).');
        return;
      }
      if (password.length < 6) {
        setErrorMsg('Password must be at least 6 characters long.');
        return;
      }
    }

    setSubmitting(true);
    try {
      if (mode === 'signup') {
        const cleanName = driverName.trim();
        onPreferredNameOnSignup(cleanName);
        const cred = await createUserWithEmailAndPassword(auth, trimmedEmail, password);
        await updateProfile(cred.user, { displayName: cleanName });
      } else {
        await signInWithEmailAndPassword(auth, trimmedEmail, password);
      }
    } catch (err) {
      const mapped = mapAuthErrorMessage(err);
      setErrorMsg(mapped.message);
      setShowConsoleHint(mapped.consoleHint);
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    setShowConsoleHint(false);
    setSubmitting(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const mapped = mapAuthErrorMessage(err);
      setErrorMsg(mapped.message);
      setShowConsoleHint(mapped.consoleHint);
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetPassword = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    setShowConsoleHint(false);
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setErrorMsg('Enter your email address first to receive a password reset link.');
      return;
    }
    setSubmitting(true);
    try {
      await sendPasswordResetEmail(auth, trimmedEmail);
      setInfoMsg(`Password reset link sent to ${trimmedEmail}.`);
    } catch (err) {
      const mapped = mapAuthErrorMessage(err);
      setErrorMsg(mapped.message);
      setShowConsoleHint(mapped.consoleHint);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#0B0D11] text-slate-100 select-none">
      {/* Live 3D Showroom Backdrop */}
      <div className="absolute inset-0 z-0">
        <GarageViewport teamId="cobalt_bull" compound="soft" driverNumber={1} />
      </div>

      {/* Measured Contrast Scrim */}
      <div className="pointer-events-none absolute inset-0 z-[1] bg-gradient-to-t from-[#0B0D11] via-[#0B0D11]/82 to-[#0B0D11]/58" />

      {/* Centered Split Auth Console (top-anchored scroll on mobile) */}
      <div className="relative z-10 w-full h-full flex items-start lg:items-center justify-center p-3 sm:p-6 overflow-y-auto">
        <div className="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 items-stretch bg-[#131720]/95 border border-white/10 rounded-xl overflow-hidden shadow-2xl my-auto">
          {/* Left Identity & Feature Context */}
          <div className="lg:col-span-5 bg-[#0F131B] p-5 sm:p-8 flex flex-col justify-between border-b lg:border-b-0 lg:border-r border-white/10">
            <div className="space-y-4">
              <div className="font-display text-2xl font-bold tracking-wider uppercase text-white">
                Apex Grid GP
              </div>
              <h1
                className="font-display text-2xl lg:text-3xl font-bold text-white leading-tight"
                style={{ textWrap: 'balance' }}
              >
                Your Seat on the Grid, Saved Anywhere
              </h1>
              <p className="text-sm text-slate-300 leading-relaxed">
                Sign in with your driver account to save Championship standings, R&amp;D
                upgrades, and lap records across sessions, with a unique Friend ID ready for
                online multiplayer.
              </p>
            </div>

            <div className="mt-8 pt-5 border-t border-white/10 space-y-2.5 text-xs text-slate-300">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Calendar</span>
                <span className="font-mono tabular-nums text-white">8 Grand Prix Circuits</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Career Storage</span>
                <span className="text-white">Per-User Cloud Save</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Multiplayer Readiness</span>
                <span className="font-mono text-cyan-300">Friend ID License</span>
              </div>
            </div>
          </div>

          {/* Right Authentication Form */}
          <div className="lg:col-span-7 p-5 sm:p-8 flex flex-col justify-center">
            <div className="flex items-center justify-between mb-6">
              <div className="inline-flex p-1 bg-[#0B0D11] border border-white/10 rounded-lg">
                <button
                  type="button"
                  onClick={() => {
                    setMode('signin');
                    setErrorMsg(null);
                    setInfoMsg(null);
                    setShowConsoleHint(false);
                  }}
                  className={`px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    mode === 'signin'
                      ? 'bg-[#1B202C] text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('signup');
                    setErrorMsg(null);
                    setInfoMsg(null);
                    setShowConsoleHint(false);
                  }}
                  className={`px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    mode === 'signup'
                      ? 'bg-[#1B202C] text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Create Account
                </button>
              </div>
            </div>

            <form onSubmit={handleEmailAuth} className="space-y-4">
              {mode === 'signup' && (
                <div>
                  <label
                    htmlFor="driver-name-input"
                    className="block text-xs font-medium text-slate-300 mb-1.5"
                  >
                    Driver Name
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="driver-name-input"
                      type="text"
                      maxLength={32}
                      value={driverName}
                      onChange={(e) => setDriverName(e.target.value)}
                      placeholder="Alex Mercer"
                      className="w-full h-11 bg-[#0B0D11] border border-white/15 rounded-md pl-9 pr-3 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-[#E10600]"
                    />
                  </div>
                </div>
              )}

              <div>
                <label
                  htmlFor="auth-email-input"
                  className="block text-xs font-medium text-slate-300 mb-1.5"
                >
                  Email Address
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="auth-email-input"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="driver@example.com"
                    className="w-full h-11 bg-[#0B0D11] border border-white/15 rounded-md pl-9 pr-3 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-[#E10600]"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="auth-password-input"
                    className="block text-xs font-medium text-slate-300"
                  >
                    Password
                  </label>
                  {mode === 'signin' && (
                    <button
                      type="button"
                      onClick={handleResetPassword}
                      disabled={submitting}
                      className="text-xs text-slate-400 hover:text-white transition-colors cursor-pointer whitespace-nowrap"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="auth-password-input"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    className="w-full h-11 bg-[#0B0D11] border border-white/15 rounded-md pl-9 pr-10 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-[#E10600]"
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-white cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {errorMsg && (
                <div className="bg-red-500/12 border border-red-500/35 rounded-md px-3.5 py-2.5 text-xs text-red-200 space-y-1.5">
                  <div>{errorMsg}</div>
                  {showConsoleHint && (
                    <div className="text-slate-300 leading-relaxed">
                      Enable it in Firebase Console → Authentication → Sign-in method → Email/Password, or click Continue with Google below.
                    </div>
                  )}
                </div>
              )}

              {infoMsg && (
                <div className="bg-emerald-500/12 border border-emerald-500/35 rounded-md px-3.5 py-2.5 text-xs text-emerald-200">
                  {infoMsg}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full h-11 bg-[#E10600] hover:bg-[#c50500] disabled:opacity-60 text-white text-sm font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap"
              >
                {submitting
                  ? 'Connecting...'
                  : mode === 'signup'
                    ? 'Create Driver Account'
                    : 'Sign In to Paddock'}
              </button>
            </form>

            <div className="my-5 flex items-center gap-3 text-xs text-slate-500">
              <div className="h-px flex-1 bg-white/10" />
              <span>or</span>
              <div className="h-px flex-1 bg-white/10" />
            </div>

            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={submitting}
              className="w-full h-11 bg-[#1B202C] hover:bg-[#232938] border border-white/15 text-white text-sm font-medium rounded-md transition-colors flex items-center justify-center gap-2.5 cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0" aria-hidden="true">
                <path
                  fill="#EA4335"
                  d="M12 10.2v3.9h5.5c-.24 1.25-.96 2.31-2.04 3.02l3.3 2.56c1.92-1.77 3.04-4.38 3.04-7.48 0-.72-.06-1.41-.19-2.08H12z"
                />
                <path
                  fill="#34A853"
                  d="M12 22c2.75 0 5.06-.91 6.75-2.47l-3.3-2.56c-.91.61-2.08.97-3.45.97-2.65 0-4.9-1.79-5.7-4.2H2.89v2.64C4.57 19.72 8.01 22 12 22z"
                />
                <path
                  fill="#FBBC05"
                  d="M6.3 13.74A5.99 5.99 0 0 1 5.98 12c0-.61.11-1.2.32-1.74V7.62H2.89A9.97 9.97 0 0 0 2 12c0 1.61.39 3.13 1.07 4.38l3.23-2.64z"
                />
                <path
                  fill="#4285F4"
                  d="M12 6.06c1.5 0 2.84.52 3.9 1.53l2.92-2.92C17.05 3.03 14.74 2 12 2 8.01 2 4.57 4.28 2.89 7.62l3.41 2.64c.8-2.41 3.05-4.2 5.7-4.2z"
                />
              </svg>
              <span>Continue with Google</span>
            </button>

            <div className="mt-4 pt-3.5 border-t border-white/10 space-y-2">
              <button
                type="button"
                onClick={onPlayAsGuest}
                disabled={submitting}
                className="w-full h-10 bg-[#1B202C] hover:bg-[#252c3b] border border-white/15 text-slate-100 text-xs font-semibold uppercase tracking-wide rounded-md transition-colors cursor-pointer disabled:opacity-50"
              >
                Play as Guest (Quick GP &amp; Career)
              </button>
              <p className="text-[11px] text-slate-400 text-center leading-relaxed">
                Guest progress saves locally on this device. Sign in anytime for Online Multiplayer &amp; Friends.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
