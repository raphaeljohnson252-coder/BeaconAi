import { useState } from 'react';
import { motion } from 'motion/react';
import { Moon, Sun } from 'lucide-react';
import { signInWithGoogleBasic } from '../firebase';
import { BrandLogo } from './BrandLogo';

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
      await signInWithGoogleBasic();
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
    <div className="min-h-screen flex flex-col bg-[#F7F8FA] dark:bg-[#090E1A] text-slate-900 dark:text-slate-100 transition-colors duration-200">
      <header className="h-14 px-6 lg:px-10 border-b border-slate-200/80 dark:border-slate-800/80 bg-white/90 dark:bg-[#0F1624]/90 backdrop-blur-md flex items-center justify-between gap-8">
        <BrandLogo size="md" />

        <button
          type="button"
          onClick={onToggleDark}
          aria-label="Toggle color theme"
          className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
        >
          {isDark ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5 text-slate-600" />}
          {isDark ? 'Light mode' : 'Dark mode'}
        </button>
      </header>

      <main className="flex-1 flex items-center justify-center px-6 py-12">
        <div className="max-w-4xl w-full grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
            className="lg:col-span-7 space-y-6"
          >
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white text-balance leading-[1.14]">
              Email delivery, open &amp; reply intelligence for your Muse AI outreach
            </h1>
            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
              Verify every message sent, catch 5.7.1 bounces and Gmail sending limits early, and monitor real-time opens and replies from an isolated team workspace.
            </p>
            <div className="pt-5 grid grid-cols-1 sm:grid-cols-3 gap-5 border-t border-slate-200 dark:border-slate-800">
              <div>
                <p className="text-xs font-semibold text-slate-900 dark:text-white">Delivery &amp; bounce radar</p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  See immediately if a message sent, bounced, or hit Gmail&apos;s daily quota.
                </p>
              </div>
              <div>
                <p className="text-xs font-semibold text-slate-900 dark:text-white">Stealth open tracking</p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Clean 2×2 PNG pixels engineered to pass strict Microsoft 365 filters.
                </p>
              </div>
              <div>
                <p className="text-xs font-semibold text-slate-900 dark:text-white">Private team workspaces</p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Isolated recipients, personal Muse AI API keys, and self-view blocking.
                </p>
              </div>
            </div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 14, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: 0.38, delay: 0.06, ease: [0.16, 1, 0.3, 1] }}
            className="lg:col-span-5 surface-card rounded-xl p-6 sm:p-8 space-y-5"
          >
            <div>
              <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Sign in to your workspace</h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Sign in with Google to access your private BeaconMail dashboard and live Gmail delivery monitoring.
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
              className="btn-press w-full inline-flex items-center justify-center gap-3 px-4 py-2.5 text-sm font-medium text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-600 disabled:opacity-50 rounded-lg shadow-xs whitespace-nowrap cursor-pointer"
            >
              <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true" className="shrink-0">
                <path
                  fill="#EA4335"
                  d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                />
                <path
                  fill="#4285F4"
                  d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                />
                <path
                  fill="#FBBC05"
                  d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                />
                <path
                  fill="#34A853"
                  d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                />
              </svg>
              {signingIn ? 'Signing in...' : 'Sign in with Google'}
            </button>

            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              Your tracking pixels and redirect links continue recording opens 24/7 even when you are signed out.
            </p>
          </motion.div>
        </div>
      </main>
    </div>
  );
}
