import { useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { Moon, Sun } from 'lucide-react';
import { auth, googleProvider } from '../firebase';

interface SignInScreenProps {
  isDark: boolean;
  onToggleDark: () => void;
}

export function SignInScreen({ isDark, onToggleDark }: SignInScreenProps) {
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleGoogleSignIn() {
    setSigningIn(true);
    setError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/unauthorized-domain') {
        setError(
          `This domain (${window.location.hostname}) needs to be added under Firebase Console → Authentication → Settings → Authorized domains.`
        );
      } else if (code !== 'auth/popup-closed-by-user') {
        setError(err instanceof Error ? err.message : 'Unable to sign in with Google.');
      }
    } finally {
      setSigningIn(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] dark:bg-[#0B1120] text-slate-900 dark:text-slate-100">
      <header className="h-14 px-6 lg:px-10 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-8">
        <div className="inline-flex items-center gap-2.5 font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0">
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
            className="text-blue-700 dark:text-blue-500 shrink-0"
          >
            <rect x="2" y="4" width="20" height="16" rx="3" stroke="currentColor" strokeWidth="2" />
            <path d="M3.5 6.5L12 13L20.5 6.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          BeaconMail
        </div>

        <button
          type="button"
          onClick={onToggleDark}
          aria-label="Toggle color theme"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {isDark ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5 text-slate-600" />}
          {isDark ? 'Light mode' : 'Dark mode'}
        </button>
      </header>

      <main className="flex-1 flex items-center justify-center px-6 py-12">
        <div className="max-w-4xl w-full grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-7 space-y-5">
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
              Private email view &amp; click tracking for your Muse AI workflow
            </h1>
            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
              Every team member gets an isolated tracking dashboard, personal Muse AI API keys, and real-time open notifications saved permanently to the cloud.
            </p>
            <div className="pt-2 grid grid-cols-1 sm:grid-cols-3 gap-5 border-t border-slate-200 dark:border-slate-800">
              <div>
                <p className="text-xs font-semibold text-slate-900 dark:text-white">Private workspaces</p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Your tracked recipients, views, and keys stay separate from teammates.
                </p>
              </div>
              <div>
                <p className="text-xs font-semibold text-slate-900 dark:text-white">Muse AI connector</p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Plug your personal API key straight into Muse AI custom connectors.
                </p>
              </div>
              <div>
                <p className="text-xs font-semibold text-slate-900 dark:text-white">Instant view chimes</p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Live Firestore sync alerts you the moment an email is opened.
                </p>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6 sm:p-8 space-y-5">
            <div>
              <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Sign in to your workspace</h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Use your Google account to create or access your private BeaconMail dashboard.
              </p>
            </div>

            {error && (
              <div
                role="alert"
                className="bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/70 rounded-md p-3 text-xs text-red-800 dark:text-red-300 leading-relaxed"
              >
                {error}
              </div>
            )}

            <button
              type="button"
              disabled={signingIn}
              onClick={handleGoogleSignIn}
              className="w-full inline-flex items-center justify-center gap-2.5 px-4 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap cursor-pointer"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="currentColor"
                  d="M21.35 11.1H12v2.92h5.35c-.23 1.48-1.7 4.35-5.35 4.35-3.22 0-5.85-2.67-5.85-5.97s2.63-5.97 5.85-5.97c1.84 0 3.07.78 3.77 1.45l2.57-2.48C16.7 3.87 14.56 3 12 3 7.03 3 3 7.03 3 12s4.03 9 9 9c5.2 0 8.65-3.65 8.65-8.8 0-.59-.07-1.05-.3-1.1z"
                />
              </svg>
              {signingIn ? 'Signing in...' : 'Continue with Google'}
            </button>

            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              Your tracking pixels and redirect links continue recording opens 24/7 even when you are signed out.
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
