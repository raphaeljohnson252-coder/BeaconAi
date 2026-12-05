import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowRight,
  Check,
  CornerUpLeft,
  Eye,
  Mail,
  Moon,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import { signInWithGoogleAndGmail, signInWithGoogleBasic } from '../firebase';
import { BrandLogo } from './BrandLogo';

interface SignInScreenProps {
  isDark: boolean;
  onToggleDark: () => void;
}

type AuthMode = 'signin' | 'signup';

function GoogleMark() {
  return (
    <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden="true" className="shrink-0">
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
  );
}

export function SignInScreen({ isDark, onToggleDark }: SignInScreenProps) {
  const [mode, setMode] = useState<AuthMode>('signin');
  const [signingInKind, setSigningInKind] = useState<'basic' | 'gmail' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const busy = signingInKind !== null;

  async function handleAuth(kind: 'basic' | 'gmail') {
    setSigningInKind(kind);
    setError(null);
    try {
      if (kind === 'gmail') {
        await signInWithGoogleAndGmail(false);
      } else {
        await signInWithGoogleBasic();
      }
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/unauthorized-domain') {
        setError(
          `This domain (${window.location.hostname}) needs to be added under Firebase Console → Authentication → Settings → Authorized domains.`
        );
      } else if (code !== 'auth/popup-closed-by-user' && code !== 'auth/cancelled-popup-request') {
        setError(err instanceof Error ? err.message : 'Unable to complete Google sign-in.');
      }
    } finally {
      setSigningInKind(null);
    }
  }

  return (
    <div className="min-h-screen flex flex-col text-slate-900 dark:text-slate-100 transition-colors duration-200">
      {/* Minimalist Glass Top Bar */}
      <header className="sticky top-0 z-20 h-16 px-6 lg:px-10 border-b border-slate-200/75 dark:border-slate-800/80 bg-white/80 dark:bg-[#0B111E]/80 backdrop-blur-md flex items-center justify-between gap-6">
        <BrandLogo size="md" />

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => {
              setMode((prev) => (prev === 'signin' ? 'signup' : 'signin'));
              setError(null);
            }}
            className="hidden sm:inline-flex items-center text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {mode === 'signin' ? 'Create workspace' : 'Sign in'}
          </button>

          <button
            type="button"
            onClick={onToggleDark}
            aria-label="Toggle color theme"
            className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isDark ? (
              <Sun className="w-3.5 h-3.5 text-amber-400" />
            ) : (
              <Moon className="w-3.5 h-3.5 text-slate-600" />
            )}
            {isDark ? 'Light' : 'Dark'}
          </button>
        </div>
      </header>

      {/* Split Editorial Canvas */}
      <main className="flex-1 flex items-center justify-center px-5 sm:px-8 py-10 lg:py-14">
        <div className="max-w-6xl w-full grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-center">
          {/* Left Column: Editorial Value Prop + Live Product Preview */}
          <motion.section
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.36, ease: [0.16, 1, 0.3, 1] }}
            className="lg:col-span-7 space-y-7"
          >
            <div className="space-y-4">
              <h1 className="text-3xl sm:text-[42px] font-bold tracking-tight text-slate-900 dark:text-white text-balance leading-[1.08]">
                Delivery, open &amp; reply intelligence for cold outreach.
              </h1>
              <p className="text-sm sm:text-[15px] text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
                Verify every email sent via Muse AI, separate Lagos Day and Night shifts automatically, and catch 5.7.1 bounces before they impact inbox placement.
              </p>
            </div>

            {/* Domain-Authentic Architectural Telemetry Preview */}
            <div className="surface-card rounded-2xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-900 dark:text-white">
                  Outreach pulse
                </span>
                <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  Lagos WAT · Day 3–6 PM · Night 11 PM–2 AM
                </span>
              </div>

              {/* 3-Column Metric Row */}
              <div className="grid grid-cols-3 divide-x divide-slate-200/80 dark:divide-slate-800/80 border-b border-slate-200/80 dark:border-slate-800/80">
                <div className="px-4 sm:px-5 py-3.5">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Delivered</p>
                  <div className="mt-1 flex items-baseline gap-2">
                    <span className="text-lg sm:text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
                      148
                    </span>
                    <span className="text-[11px] font-mono tabular-nums font-medium text-emerald-700 dark:text-emerald-400">
                      98.6%
                    </span>
                  </div>
                </div>
                <div className="px-4 sm:px-5 py-3.5">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Unique opens</p>
                  <div className="mt-1 flex items-baseline gap-2">
                    <span className="text-lg sm:text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
                      64
                    </span>
                    <span className="text-[11px] font-mono tabular-nums font-medium text-blue-700 dark:text-sky-400">
                      43.2%
                    </span>
                  </div>
                </div>
                <div className="px-4 sm:px-5 py-3.5">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Replies</p>
                  <div className="mt-1 flex items-baseline gap-2">
                    <span className="text-lg sm:text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
                      19
                    </span>
                    <span className="text-[11px] font-mono tabular-nums font-medium text-violet-700 dark:text-violet-400">
                      12.8%
                    </span>
                  </div>
                </div>
              </div>

              {/* Minimalist Flowing Wave Silhouette */}
              <div className="px-5 pt-4 pb-2 bg-slate-50/40 dark:bg-slate-950/30 border-b border-slate-200/80 dark:border-slate-800/80">
                <svg
                  viewBox="0 0 560 96"
                  fill="none"
                  aria-hidden="true"
                  className="w-full h-20 overflow-visible"
                >
                  <defs>
                    <linearGradient id="signinWaveOpens" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#2563EB" stopOpacity="0.24" />
                      <stop offset="100%" stopColor="#2563EB" stopOpacity="0.01" />
                    </linearGradient>
                    <linearGradient id="signinWaveReplies" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#10B981" stopOpacity="0.22" />
                      <stop offset="100%" stopColor="#10B981" stopOpacity="0.01" />
                    </linearGradient>
                  </defs>
                  {/* Soft baseline */}
                  <line
                    x1="0"
                    y1="88"
                    x2="560"
                    y2="88"
                    stroke="currentColor"
                    className="text-slate-200 dark:text-slate-800"
                    strokeWidth="1"
                  />
                  {/* Opens Wave */}
                  <path
                    d="M0 72 C 52 68, 78 36, 132 42 C 186 48, 214 22, 272 28 C 330 34, 366 12, 428 18 C 482 23, 518 14, 560 10 L 560 88 L 0 88 Z"
                    fill="url(#signinWaveOpens)"
                  />
                  <path
                    d="M0 72 C 52 68, 78 36, 132 42 C 186 48, 214 22, 272 28 C 330 34, 366 12, 428 18 C 482 23, 518 14, 560 10"
                    stroke="#2563EB"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                  {/* Replies Wave */}
                  <path
                    d="M0 84 C 60 82, 92 64, 152 68 C 212 72, 248 54, 312 58 C 376 62, 412 44, 472 48 C 512 50, 536 40, 560 36 L 560 88 L 0 88 Z"
                    fill="url(#signinWaveReplies)"
                  />
                  <path
                    d="M0 84 C 60 82, 92 64, 152 68 C 212 72, 248 54, 312 58 C 376 62, 412 44, 472 48 C 512 50, 536 40, 560 36"
                    stroke="#10B981"
                    strokeWidth="1.75"
                    strokeLinecap="round"
                  />
                </svg>
              </div>

              {/* Realistic Unboxed Activity Preview */}
              <div className="divide-y divide-slate-200/75 dark:divide-slate-800/80 text-xs">
                <div className="px-5 py-2.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <CornerUpLeft className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 shrink-0" />
                    <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                      amara@northstar.co
                    </span>
                    <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                    <span className="font-medium text-violet-700 dark:text-violet-400 whitespace-nowrap">
                      Replied
                    </span>
                    <span className="hidden sm:inline text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                    <span className="hidden sm:inline font-mono text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      Day Shift
                    </span>
                  </div>
                  <span className="font-mono text-[11px] tabular-nums text-slate-400 dark:text-slate-500 whitespace-nowrap">
                    2m ago
                  </span>
                </div>
                <div className="px-5 py-2.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <Eye className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                      david@kestrelhq.com
                    </span>
                    <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                    <span className="font-medium text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                      Opened (2×)
                    </span>
                    <span className="hidden sm:inline text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                    <span className="hidden sm:inline font-mono text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      Night Shift
                    </span>
                  </div>
                  <span className="font-mono text-[11px] tabular-nums text-slate-400 dark:text-slate-500 whitespace-nowrap">
                    11m ago
                  </span>
                </div>
              </div>
            </div>

            {/* Architectural 3-Column Capabilities */}
            <div className="pt-5 grid grid-cols-1 sm:grid-cols-3 gap-5 border-t border-slate-200/80 dark:border-slate-800/80">
              <div>
                <p className="text-xs font-semibold text-slate-900 dark:text-white">Stealth 2×2 PNG pixels</p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Zero hidden CSS flags. Built for Microsoft 365 and Gmail inbox placement.
                </p>
              </div>
              <div>
                <p className="text-xs font-semibold text-slate-900 dark:text-white">Day &amp; Night shift ledger</p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Cleanly separates 3–6 PM and 11 PM–2 AM Lagos shift totals with zero overlap.
                </p>
              </div>
              <div>
                <p className="text-xs font-semibold text-slate-900 dark:text-white">Isolated team workspaces</p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Private dashboards, personal Muse AI API keys, and self-view blocking.
                </p>
              </div>
            </div>
          </motion.section>

          {/* Right Column: Clean Segmented Sign-In / Sign-Up Card */}
          <motion.section
            initial={{ opacity: 0, y: 14, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: 0.38, delay: 0.06, ease: [0.16, 1, 0.3, 1] }}
            aria-label="Workspace authentication"
            className="lg:col-span-5 surface-card rounded-2xl p-6 sm:p-8 space-y-6"
          >
            {/* Segmented Mode Toggle */}
            <div
              role="tablist"
              aria-label="Choose sign in or create account"
              className="grid grid-cols-2 p-1 bg-slate-100/90 dark:bg-slate-900/90 border border-slate-200/70 dark:border-slate-800 rounded-xl"
            >
              {(
                [
                  { id: 'signin', label: 'Sign in' },
                  { id: 'signup', label: 'Create account' },
                ] as const
              ).map((tab) => {
                const active = mode === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setMode(tab.id);
                      setError(null);
                    }}
                    className={`relative py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'text-slate-900 dark:text-white'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="authModePillBg"
                        transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                        className="absolute inset-0 bg-white dark:bg-slate-800 rounded-lg shadow-xs border border-slate-200/70 dark:border-slate-700/80 pointer-events-none"
                      />
                    )}
                    <span className="relative z-10">{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Dynamic Heading & Context Copy */}
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={mode}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                className="space-y-4"
              >
                <div>
                  <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-white">
                    {mode === 'signin' ? 'Welcome back' : 'Create your private workspace'}
                  </h2>
                  <p className="mt-1.5 text-xs sm:text-[13px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    {mode === 'signin'
                      ? 'Continue with Google to open your BeaconMail dashboard, shift analytics, and live trackers.'
                      : 'Sign up with Google to spin up an isolated team workspace with your own Muse AI API key in one click.'}
                  </p>
                </div>

                {mode === 'signup' && (
                  <ul className="space-y-2 pt-1 text-xs text-slate-600 dark:text-slate-300">
                    <li className="flex items-start gap-2">
                      <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                      <span>Private recipient ledger — never mixed with other team members</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                      <span>Instant personal Muse AI API key &amp; 2×2 stealth pixel endpoint</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                      <span>Works on desktop and mobile browsers — installable on Android</span>
                    </li>
                  </ul>
                )}
              </motion.div>
            </AnimatePresence>

            {error && (
              <div
                role="alert"
                className="bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/70 rounded-xl p-3.5 text-xs text-red-800 dark:text-red-300 leading-relaxed"
              >
                {error}
              </div>
            )}

            {/* Auth Actions */}
            <div className="space-y-3">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleAuth('basic')}
                className="btn-press group w-full h-11 inline-flex items-center justify-between px-4 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-100 dark:text-slate-950 disabled:opacity-50 rounded-xl shadow-xs whitespace-nowrap cursor-pointer"
              >
                <span className="inline-flex items-center gap-3">
                  <span className="w-6 h-6 rounded-full bg-white flex items-center justify-center shadow-2xs shrink-0">
                    <GoogleMark />
                  </span>
                  <span>
                    {signingInKind === 'basic'
                      ? mode === 'signin'
                        ? 'Signing in...'
                        : 'Creating workspace...'
                      : mode === 'signin'
                        ? 'Continue with Google'
                        : 'Create workspace with Google'}
                  </span>
                </span>
                <ArrowRight className="w-4 h-4 opacity-70 transition-transform duration-150 group-hover:translate-x-0.5" />
              </button>

              <div className="relative flex items-center py-0.5">
                <div className="flex-1 border-t border-slate-200/80 dark:border-slate-800" />
                <span className="px-3 text-[11px] font-medium text-slate-400 dark:text-slate-500">
                  or connect delivery radar
                </span>
                <div className="flex-1 border-t border-slate-200/80 dark:border-slate-800" />
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleAuth('gmail')}
                className="btn-press w-full h-10 inline-flex items-center justify-center gap-2 px-4 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900/80 hover:bg-slate-50 dark:hover:bg-slate-800 border border-slate-200/90 dark:border-slate-700/80 disabled:opacity-50 rounded-xl whitespace-nowrap cursor-pointer"
              >
                <Mail className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                <span>
                  {signingInKind === 'gmail'
                    ? 'Connecting Gmail...'
                    : mode === 'signin'
                      ? 'Sign in & sync Gmail delivery monitor'
                      : 'Sign up & enable Gmail bounce radar'}
                </span>
              </button>
            </div>

            {/* Quiet Trust Footer */}
            <div className="pt-4 border-t border-slate-200/80 dark:border-slate-800/80 space-y-3">
              <div className="flex items-start gap-2 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <span>
                  Tracking pixels and redirect links keep recording opens 24/7 even while you are signed out.
                </span>
              </div>

              <p className="text-xs text-slate-500 dark:text-slate-400">
                {mode === 'signin' ? 'New team member?' : 'Already have a workspace?'}{' '}
                <button
                  type="button"
                  onClick={() => {
                    setMode((prev) => (prev === 'signin' ? 'signup' : 'signin'));
                    setError(null);
                  }}
                  className="font-semibold text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  {mode === 'signin' ? 'Create an account' : 'Sign in instead'}
                </button>
              </p>
            </div>
          </motion.section>
        </div>
      </main>
    </div>
  );
}
