import { useEffect, useId, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Pencil,
  RefreshCw,
  RotateCcw,
  Target,
  X,
} from 'lucide-react';
import type { DailyShiftRow, GmailQuotaStatus } from '../types';
import { getCurrentLagosShiftInfo } from '../lib/shifts';
import { AnimatedCounter } from './AnimatedCounter';

export const DEFAULT_DAILY_OFFICE_GOAL = 250;
const DAILY_GOAL_STORAGE_KEY = 'beaconmail_daily_sending_goal_v1';
const GOAL_PRESETS = [150, 250, 400, 500];

interface DailyGoalCardProps {
  dailyShiftBreakdown: DailyShiftRow[];
  gmailQuota: GmailQuotaStatus | null;
  gmailConnected: boolean;
  gmailPreviouslyLinked: boolean;
  syncingReplies: boolean;
  onConnectGmail: () => Promise<void>;
  onSyncReplies: () => Promise<void>;
}

function loadStoredGoal(): number {
  if (typeof window === 'undefined') return DEFAULT_DAILY_OFFICE_GOAL;
  try {
    const raw = window.localStorage.getItem(DAILY_GOAL_STORAGE_KEY);
    if (!raw) return DEFAULT_DAILY_OFFICE_GOAL;
    const parsed = Math.round(Number(raw));
    if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 5000) {
      return parsed;
    }
  } catch {
    // Ignore storage read errors in restricted environments
  }
  return DEFAULT_DAILY_OFFICE_GOAL;
}

export function DailyGoalCard({
  dailyShiftBreakdown,
  gmailQuota,
  gmailConnected,
  gmailPreviouslyLinked,
  syncingReplies,
  onConnectGmail,
  onSyncReplies,
}: DailyGoalCardProps) {
  const uid = useId().replace(/:/g, '');
  const [dailyGoal, setDailyGoal] = useState<number>(() => loadStoredGoal());
  const [editing, setEditing] = useState(false);
  const [draftGoal, setDraftGoal] = useState<string>(() => String(loadStoredGoal()));

  const lagosNow = useMemo(() => getCurrentLagosShiftInfo(), []);

  useEffect(() => {
    try {
      window.localStorage.setItem(DAILY_GOAL_STORAGE_KEY, String(dailyGoal));
    } catch {
      // Ignore storage write errors
    }
  }, [dailyGoal]);

  const todayRow = useMemo(() => {
    return (
      dailyShiftBreakdown.find((r) => r.date === lagosNow.todayShiftDate) ||
      dailyShiftBreakdown[0] ||
      null
    );
  }, [dailyShiftBreakdown, lagosNow.todayShiftDate]);

  const todayTrackedSent = todayRow?.totalSent ?? 0;
  const daySent = todayRow?.day.sent ?? 0;
  const nightSent = todayRow?.night.sent ?? 0;
  const offSent = todayRow?.off.sent ?? 0;

  const gmailDailyLimit = gmailQuota?.dailyLimit ?? 500;
  const gmailSent24h = gmailQuota ? gmailQuota.sentLast24h : todayTrackedSent;
  const gmailLimitLabel = gmailQuota
    ? gmailQuota.isWorkspaceAccount
      ? 'Google Workspace limit'
      : 'Gmail daily limit'
    : 'Standard Gmail limit';

  const goalRatio = dailyGoal > 0 ? Math.min(1, todayTrackedSent / dailyGoal) : 0;
  const goalCompletionPct = dailyGoal > 0 ? Math.round((todayTrackedSent / dailyGoal) * 100) : 0;
  const goalReached = todayTrackedSent >= dailyGoal;
  const remainingForGoal = Math.max(0, dailyGoal - todayTrackedSent);
  const exceededBy = Math.max(0, todayTrackedSent - dailyGoal);

  const gmailUsageRatio = Math.min(1, gmailSent24h / Math.max(1, gmailDailyLimit));
  const gmailUsagePct = Math.round((gmailSent24h / Math.max(1, gmailDailyLimit)) * 100);
  const remainingBeforeGmailCap = Math.max(0, gmailDailyLimit - gmailSent24h);
  const gmailCapWarning = Boolean(gmailQuota?.recentLimitBounce) || gmailUsagePct >= 95;
  const gmailCapNear = !gmailCapWarning && gmailUsagePct >= 75;

  const goalVsLimitRatio = Math.min(1, dailyGoal / Math.max(1, gmailDailyLimit));
  const goalVsLimitPct = Math.round((dailyGoal / Math.max(1, gmailDailyLimit)) * 100);
  const goalExceedsLimit = dailyGoal > gmailDailyLimit;
  const goalNearLimit = !goalExceedsLimit && goalVsLimitPct >= 85;

  const parsedDraft = Math.round(Number(draftGoal));
  const draftValid = Number.isFinite(parsedDraft) && parsedDraft >= 1 && parsedDraft <= 5000;
  const draftExceedsLimit = draftValid && parsedDraft > gmailDailyLimit;

  function openEditor() {
    setDraftGoal(String(dailyGoal));
    setEditing(true);
  }

  function commitGoal(value?: number) {
    const next = value ?? parsedDraft;
    if (!Number.isFinite(next) || next < 1 || next > 5000) return;
    setDailyGoal(Math.round(next));
    setDraftGoal(String(Math.round(next)));
    setEditing(false);
  }

  function handleResetOfficeGoal() {
    setDailyGoal(DEFAULT_DAILY_OFFICE_GOAL);
    setDraftGoal(String(DEFAULT_DAILY_OFFICE_GOAL));
    setEditing(false);
  }

  // Liquid Orb + Concentric Ring SVG geometry (168x168 canvas, centered at 84,84)
  const size = 168;
  const cx = size / 2;
  const cy = size / 2;

  const outerRadius = 70;
  const outerCirc = 2 * Math.PI * outerRadius;
  const outerDashOffset = outerCirc * (1 - goalRatio);

  const innerRadius = 56;
  const innerCirc = 2 * Math.PI * innerRadius;
  const innerDashOffset = innerCirc * (1 - gmailUsageRatio);

  // Inner glass orb radius & liquid wave surface position
  // Keep fill visually framed between 14% and 84% so the live running waves stay visible even at 100%+
  const orbRadius = 46;
  const orbTop = cy - orbRadius;
  const orbBottom = cy + orbRadius;
  const visualLiquidFill = todayTrackedSent === 0 ? 0.1 : 0.16 + goalRatio * 0.68;
  const liquidSurfaceY = Math.round(orbBottom - (orbBottom - orbTop) * visualLiquidFill);

  // Radial marker on inner Gmail ring showing where the Daily Goal sits against the Gmail cap
  const goalAngleRad = -Math.PI / 2 + goalVsLimitRatio * 2 * Math.PI;
  const tickInnerX = cx + (innerRadius - 5) * Math.cos(goalAngleRad);
  const tickInnerY = cy + (innerRadius - 5) * Math.sin(goalAngleRad);
  const tickOuterX = cx + (innerRadius + 5) * Math.cos(goalAngleRad);
  const tickOuterY = cy + (innerRadius + 5) * Math.sin(goalAngleRad);

  // Palette for Daily Goal Liquid (Emerald-Teal once 250 goal is met, Electric Ocean Blue while filling)
  const goalColors = goalReached
    ? {
        top: '#6EE7B7',
        mid: '#10B981',
        deep: '#047857',
        backTop: '#A7F3D0',
        backBottom: '#059669',
        meniscus: '#D1FAE5',
        bubble: '#A7F3D0',
        glow: '#10B981',
      }
    : {
        top: '#38BDF8',
        mid: '#2563EB',
        deep: '#1E3A8A',
        backTop: '#7DD3FC',
        backBottom: '#1D4ED8',
        meniscus: '#BAE6FD',
        bubble: '#BAE6FD',
        glow: '#38BDF8',
      };

  // Palette for Gmail 24h Limit Liquid (Crimson >= 95%, Amber 75-94%, Ocean Blue < 75%)
  const limitColors = gmailCapWarning
    ? {
        start: '#FB7185',
        mid: '#EF4444',
        end: '#B91C1C',
        crest: '#FECDD3',
        glow: '#EF4444',
      }
    : gmailCapNear
      ? {
          start: '#FCD34D',
          mid: '#F59E0B',
          end: '#B45309',
          crest: '#FEF3C7',
          glow: '#F59E0B',
        }
      : {
          start: '#38BDF8',
          mid: '#2563EB',
          end: '#1D4ED8',
          crest: '#BAE6FD',
          glow: '#38BDF8',
        };

  // Horizontal liquid conduit fill width in viewBox 0 0 1000 22
  const barFillWidth = Math.max(
    gmailUsageRatio * 1000,
    gmailSent24h > 0 ? 18 : 0
  );

  return (
    <motion.section
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.26, delay: 0.03, ease: [0.16, 1, 0.3, 1] }}
      aria-label="Daily email sending goal"
      className="surface-card rounded-2xl overflow-hidden"
    >
      {/* Header Row */}
      <div className="px-4 sm:px-5 py-3 border-b border-slate-200/80 dark:border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Target className="w-4 h-4 text-blue-700 dark:text-sky-400 shrink-0" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Daily sending goal
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2">
            <span>Office target: {DEFAULT_DAILY_OFFICE_GOAL}/day</span>
            <span aria-hidden="true">·</span>
            <span>{todayRow?.label ? `${todayRow.label} (Lagos WAT)` : 'Today (Lagos WAT)'}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {gmailLimitLabel}: {gmailDailyLimit.toLocaleString()}/24h
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          {!editing ? (
            <>
              {dailyGoal !== DEFAULT_DAILY_OFFICE_GOAL && (
                <button
                  type="button"
                  onClick={handleResetOfficeGoal}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset to {DEFAULT_DAILY_OFFICE_GOAL}
                </button>
              )}
              <button
                type="button"
                onClick={openEditor}
                className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700/80 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" />
                Set daily goal
              </button>
            </>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                commitGoal();
              }}
              className="flex flex-wrap items-center gap-1.5"
            >
              <label htmlFor="daily-goal-input" className="sr-only">
                Daily email sending goal
              </label>
              <input
                id="daily-goal-input"
                type="number"
                min={1}
                max={5000}
                step={10}
                value={draftGoal}
                onChange={(e) => setDraftGoal(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setEditing(false);
                  }
                }}
                autoFocus
                className="w-24 px-2.5 py-1.5 text-xs font-mono tabular-nums font-medium text-slate-900 dark:text-white bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600"
              />
              <div
                role="group"
                aria-label="Quick daily goal presets"
                className="hidden md:inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800/90 rounded-lg"
              >
                {GOAL_PRESETS.map((preset) => {
                  const active = parsedDraft === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setDraftGoal(String(preset))}
                      className={`relative px-2 py-1 text-[11px] font-mono tabular-nums font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'text-slate-900 dark:text-white'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="dailyGoalPresetActive"
                          transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                          className="absolute inset-0 bg-white dark:bg-slate-900 rounded-md shadow-xs pointer-events-none"
                        />
                      )}
                      <span className="relative z-10">{preset}</span>
                    </button>
                  );
                })}
              </div>
              <button
                type="submit"
                disabled={!draftValid}
                className="btn-primary-polish inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white rounded-lg whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <Check className="w-3.5 h-3.5" />
                Save
              </button>
              <button
                type="button"
                onClick={() => setEditing(false)}
                aria-label="Cancel editing daily goal"
                className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-lg transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </form>
          )}
        </div>
      </div>

      {/* Inline Limit Warning while Editing */}
      <AnimatePresence initial={false}>
        {editing && draftExceedsLimit && (
          <motion.div
            key="goal-limit-warning"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden border-b border-amber-200/80 dark:border-amber-800/60"
          >
            <div className="px-5 py-2.5 bg-amber-50/90 dark:bg-amber-950/35 flex items-center gap-2 text-xs text-amber-900 dark:text-amber-200">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
              <span>
                {parsedDraft.toLocaleString()} emails/day exceeds your {gmailDailyLimit.toLocaleString()}/24h Gmail sending
                limit and may trigger Gmail rate-limit blocks.
              </span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Main Content: Left Liquid Progress Orb + Right Structured Metrics & Flowing Conduit */}
      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200/80 dark:divide-slate-800/80">
        {/* Left: Liquid Glass Orb with Concentric Progress Rings */}
        <div className="lg:col-span-4 p-4 xl:p-5 flex flex-col items-center justify-center">
          <div className="relative flex items-center justify-center w-[138px] h-[138px] xl:w-[158px] xl:h-[158px]">
            <svg
              viewBox={`0 0 ${size} ${size}`}
              role="img"
              aria-label={`Daily goal completion ${goalCompletionPct} percent, ${todayTrackedSent} of ${dailyGoal} emails sent today. Gmail 24-hour usage ${gmailUsagePct} percent of ${gmailDailyLimit} limit.`}
              className="w-full h-full overflow-visible select-none"
            >
              <defs>
                {/* Spherical glass chamber clip */}
                <clipPath id={`goal-orb-clip-${uid}`}>
                  <circle cx={cx} cy={cy} r={orbRadius} />
                </clipPath>

                {/* Primary goal liquid vertical gradient */}
                <linearGradient id={`goal-liq-front-${uid}`} x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor={goalColors.top} stopOpacity="0.92" />
                  <stop offset="48%" stopColor={goalColors.mid} stopOpacity="0.94" />
                  <stop offset="100%" stopColor={goalColors.deep} stopOpacity="0.98" />
                </linearGradient>

                {/* Back harmonic liquid wave gradient */}
                <linearGradient id={`goal-liq-back-${uid}`} x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor={goalColors.backTop} stopOpacity="0.52" />
                  <stop offset="100%" stopColor={goalColors.backBottom} stopOpacity="0.55" />
                </linearGradient>

                {/* Outer goal ring luminous gradient */}
                <linearGradient id={`goal-ring-grad-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor={goalColors.top} />
                  <stop offset="55%" stopColor={goalColors.mid} />
                  <stop offset="100%" stopColor={goalColors.deep} />
                </linearGradient>

                {/* Inner Gmail limit ring gradient */}
                <linearGradient id={`limit-ring-grad-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor={limitColors.start} />
                  <stop offset="60%" stopColor={limitColors.mid} />
                  <stop offset="100%" stopColor={limitColors.end} />
                </linearGradient>

                {/* Glass lens reflection sheen */}
                <linearGradient id={`orb-glass-shine-${uid}`} x1="15%" y1="5%" x2="85%" y2="95%">
                  <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.48" />
                  <stop offset="35%" stopColor="#FFFFFF" stopOpacity="0.06" />
                  <stop offset="100%" stopColor={goalColors.top} stopOpacity="0.16" />
                </linearGradient>

                {/* Center legibility backdrop so white percentage always stays crisp over waves */}
                <radialGradient id={`orb-text-scrim-${uid}`} cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="#070B14" stopOpacity="0.52" />
                  <stop offset="65%" stopColor="#070B14" stopOpacity="0.22" />
                  <stop offset="100%" stopColor="#070B14" stopOpacity="0" />
                </radialGradient>

                {/* Ambient halo behind orb */}
                <radialGradient id={`orb-ambient-glow-${uid}`} cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor={goalColors.glow} stopOpacity="0.2" />
                  <stop offset="70%" stopColor={goalColors.glow} stopOpacity="0.04" />
                  <stop offset="100%" stopColor={goalColors.glow} stopOpacity="0" />
                </radialGradient>

                {/* Subtle luminous glow for meniscus & ring */}
                <filter id={`goal-liq-glow-${uid}`} x="-25%" y="-25%" width="150%" height="150%">
                  <feGaussianBlur stdDeviation="2.2" result="blur" />
                  <feMerge>
                    <feMergeNode in="blur" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
              </defs>

              {/* Soft ambient pool behind orb */}
              <circle cx={cx} cy={cy} r={80} fill={`url(#orb-ambient-glow-${uid})`} />

              {/* Outer Goal Ring Track */}
              <circle
                cx={cx}
                cy={cy}
                r={outerRadius}
                fill="none"
                strokeWidth={9.5}
                className="stroke-slate-200/80 dark:stroke-slate-800/90"
              />
              {/* Outer Goal Luminous Progress Arc */}
              <motion.circle
                cx={cx}
                cy={cy}
                r={outerRadius}
                fill="none"
                stroke={`url(#goal-ring-grad-${uid})`}
                strokeWidth={9.5}
                strokeLinecap="round"
                strokeDasharray={outerCirc}
                initial={{ strokeDashoffset: outerCirc }}
                animate={{ strokeDashoffset: outerDashOffset }}
                transition={{ duration: 0.72, ease: [0.16, 1, 0.3, 1] }}
                transform={`rotate(-90 ${cx} ${cy})`}
                filter={`url(#goal-liq-glow-${uid})`}
              />

              {/* Inner Gmail Daily Limit Ring Track */}
              <circle
                cx={cx}
                cy={cy}
                r={innerRadius}
                fill="none"
                strokeWidth={4.5}
                className="stroke-slate-200/75 dark:stroke-slate-800/80"
              />
              {/* Inner Gmail 24h Usage Arc */}
              <motion.circle
                cx={cx}
                cy={cy}
                r={innerRadius}
                fill="none"
                stroke={`url(#limit-ring-grad-${uid})`}
                strokeWidth={4.5}
                strokeLinecap="round"
                strokeDasharray={innerCirc}
                initial={{ strokeDashoffset: innerCirc }}
                animate={{ strokeDashoffset: innerDashOffset }}
                transition={{ duration: 0.82, delay: 0.05, ease: [0.16, 1, 0.3, 1] }}
                transform={`rotate(-90 ${cx} ${cy})`}
              />

              {/* Radial Goal Target Tick on Gmail Limit Ring */}
              {!goalExceedsLimit && (
                <line
                  x1={tickInnerX}
                  y1={tickInnerY}
                  x2={tickOuterX}
                  y2={tickOuterY}
                  strokeWidth={2.2}
                  strokeLinecap="round"
                  className="stroke-slate-900 dark:stroke-white"
                >
                  <title>
                    Daily goal ({dailyGoal}) is {goalVsLimitPct}% of {gmailDailyLimit} Gmail daily limit
                  </title>
                </line>
              )}

              {/* Glass Orb Chamber Base */}
              <circle
                cx={cx}
                cy={cy}
                r={orbRadius}
                className="fill-slate-100/90 dark:fill-slate-950/90"
              />

              {/* Animated Running Liquid Inside the Spherical Glass Chamber */}
              <g clipPath={`url(#goal-orb-clip-${uid})`}>
                <motion.g
                  initial={false}
                  animate={{ y: liquidSurfaceY }}
                  transition={{ type: 'spring', stiffness: 62, damping: 16 }}
                >
                  {/* Back harmonic wave (slower, reverse flow) */}
                  <g className="vessel-wave-back">
                    <path
                      d="M -140 2 Q -105 -5 -70 2 T 0 2 T 70 2 T 140 2 T 210 2 T 280 2 L 280 120 L -140 120 Z"
                      fill={`url(#goal-liq-back-${uid})`}
                    />
                  </g>

                  {/* Front luminous liquid wave */}
                  <g className="vessel-wave-front">
                    <path
                      d="M -140 0 Q -105 5.5 -70 0 T 0 0 T 70 0 T 140 0 T 210 0 T 280 0 L 280 120 L -140 120 Z"
                      fill={`url(#goal-liq-front-${uid})`}
                    />
                    {/* Glowing liquid meniscus edge */}
                    <path
                      d="M -140 0 Q -105 5.5 -70 0 T 0 0 T 70 0 T 140 0 T 210 0 T 280 0"
                      fill="none"
                      stroke={goalColors.meniscus}
                      strokeWidth="1.6"
                      strokeOpacity="0.92"
                      filter={`url(#goal-liq-glow-${uid})`}
                    />
                  </g>

                  {/* Gently rising micro-bubbles */}
                  <circle cx="66" cy="28" r="1.7" fill={goalColors.bubble} className="vessel-bubble-1" />
                  <circle cx="88" cy="40" r="1.4" fill="#FFFFFF" opacity="0.7" className="vessel-bubble-2" />
                  <circle cx="102" cy="24" r="2" fill={goalColors.bubble} className="vessel-bubble-3" />
                </motion.g>

                {/* Subtle contrast scrim right behind the numeric readout */}
                <circle cx={cx} cy={cy} r={34} fill={`url(#orb-text-scrim-${uid})`} />

                {/* Curved glass specular reflection highlights */}
                <path
                  d="M 52 68 C 56 54 68 46 82 44"
                  fill="none"
                  stroke="#FFFFFF"
                  strokeOpacity="0.46"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                />
                <path
                  d="M 48 79 C 48 75.5 48.8 73 49.6 71"
                  fill="none"
                  stroke="#FFFFFF"
                  strokeOpacity="0.38"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </g>

              {/* Outer Glass Rim of Sphere */}
              <circle
                cx={cx}
                cy={cy}
                r={orbRadius}
                fill={`url(#orb-glass-shine-${uid})`}
                strokeWidth={1.3}
                className="stroke-slate-300/90 dark:stroke-slate-600/75"
              />
            </svg>

            {/* Center Metric Readout over Liquid Orb */}
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-5">
              <span
                className={`text-2xl font-semibold tracking-tight font-mono tabular-nums leading-none drop-shadow-xs ${
                  todayTrackedSent > 0 ? 'text-white' : 'text-slate-900 dark:text-white'
                }`}
              >
                <AnimatedCounter value={goalCompletionPct} suffix="%" />
              </span>
              <span
                className={`mt-1 text-[11px] font-medium leading-tight ${
                  goalReached
                    ? 'text-emerald-100'
                    : todayTrackedSent > 0
                      ? 'text-sky-100'
                      : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {goalReached ? 'Goal met' : `of ${dailyGoal.toLocaleString()} goal`}
              </span>
            </div>
          </div>

          {/* Quiet Dual-Ring Legend (hairline color swatches, zero dots/pills) */}
          <div className="mt-2.5 flex flex-wrap items-center justify-center gap-x-3.5 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span
                className={`w-3.5 h-1 rounded-full ${
                  goalReached
                    ? 'bg-gradient-to-r from-emerald-400 to-emerald-600'
                    : 'bg-gradient-to-r from-sky-400 to-blue-600'
                }`}
                aria-hidden="true"
              />
              Daily goal ({goalCompletionPct}%)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className={`w-3.5 h-1 rounded-full ${
                  gmailCapWarning
                    ? 'bg-gradient-to-r from-rose-400 to-red-600'
                    : gmailCapNear
                      ? 'bg-gradient-to-r from-amber-300 to-amber-600'
                      : 'bg-gradient-to-r from-sky-400 to-blue-600'
                }`}
                aria-hidden="true"
              />
              Gmail cap ({gmailUsagePct}%)
            </span>
          </div>
        </div>

        {/* Right: Structured Goal KPIs + Flowing Liquid Gmail Conduit */}
        <div className="lg:col-span-8 flex flex-col justify-between divide-y divide-slate-200/80 dark:divide-slate-800/80">
          {/* 3-Column Metric Row */}
          <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200/80 dark:divide-slate-800/80">
            {/* 1. Today's Progress */}
            <div className="p-4 xl:p-5 min-w-0">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">Sent today</p>
              <div className="mt-1.5 flex items-baseline gap-1.5 font-mono tabular-nums">
                <span className="text-xl xl:text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
                  <AnimatedCounter value={todayTrackedSent} />
                </span>
                <span className="text-xs text-slate-400 dark:text-slate-500 whitespace-nowrap">
                  / {dailyGoal.toLocaleString()}
                </span>
              </div>
              <p
                className={`mt-1.5 text-xs flex items-center gap-1 ${
                  goalReached
                    ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {goalReached ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span className="font-mono tabular-nums">
                      {exceededBy > 0 ? `+${exceededBy.toLocaleString()} above target` : 'Office goal reached'}
                    </span>
                  </>
                ) : (
                  <span className="font-mono tabular-nums">
                    {remainingForGoal.toLocaleString()} left to hit target
                  </span>
                )}
              </p>
            </div>

            {/* 2. Goal vs Gmail Daily Limit */}
            <div className="p-4 xl:p-5 min-w-0">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">Goal vs. Gmail limit</p>
              <div className="mt-1.5 flex items-baseline gap-1.5 font-mono tabular-nums">
                <span
                  className={`text-xl xl:text-2xl font-semibold tracking-tight ${
                    goalExceedsLimit
                      ? 'text-red-600 dark:text-red-400'
                      : goalNearLimit
                        ? 'text-amber-700 dark:text-amber-400'
                        : 'text-slate-900 dark:text-white'
                  }`}
                >
                  <AnimatedCounter value={goalVsLimitPct} suffix="%" />
                </span>
                <span className="text-xs text-slate-400 dark:text-slate-500 whitespace-nowrap">
                  of {gmailDailyLimit.toLocaleString()}
                </span>
              </div>
              <p
                className={`mt-1.5 text-xs ${
                  goalExceedsLimit
                    ? 'text-red-600 dark:text-red-400 font-medium'
                    : goalNearLimit
                      ? 'text-amber-700 dark:text-amber-400 font-medium'
                      : 'text-emerald-700 dark:text-emerald-400'
                }`}
              >
                {goalExceedsLimit
                  ? 'Over daily Gmail ceiling'
                  : goalNearLimit
                    ? 'Tight safety margin'
                    : `${(gmailDailyLimit - dailyGoal).toLocaleString()} buffer under cap`}
              </p>
            </div>

            {/* 3. Gmail 24h Capacity */}
            <div className="p-4 xl:p-5 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  {gmailQuota ? 'Gmail 24h sent' : 'Est. Gmail 24h'}
                </p>
                {gmailConnected ? (
                  <button
                    type="button"
                    disabled={syncingReplies}
                    onClick={() => void onSyncReplies()}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 dark:text-sky-400 hover:text-blue-800 dark:hover:text-sky-300 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 ${syncingReplies ? 'animate-spin' : ''}`} />
                    {syncingReplies ? 'Syncing' : 'Refresh'}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void onConnectGmail()}
                    className="text-[11px] font-medium text-blue-700 dark:text-sky-400 hover:text-blue-800 dark:hover:text-sky-300 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {gmailPreviouslyLinked ? 'Re-sync' : 'Sync Gmail'}
                  </button>
                )}
              </div>
              <div className="mt-1.5 flex items-baseline gap-1.5 font-mono tabular-nums">
                <span
                  className={`text-xl xl:text-2xl font-semibold tracking-tight ${
                    gmailCapWarning
                      ? 'text-red-600 dark:text-red-400'
                      : gmailCapNear
                        ? 'text-amber-700 dark:text-amber-400'
                        : 'text-slate-900 dark:text-white'
                  }`}
                >
                  <AnimatedCounter value={gmailSent24h} />
                </span>
                <span className="text-xs text-slate-400 dark:text-slate-500 whitespace-nowrap">
                  / {gmailDailyLimit.toLocaleString()}
                </span>
              </div>
              <p
                className={`mt-1.5 text-xs font-mono tabular-nums ${
                  gmailCapWarning
                    ? 'text-red-600 dark:text-red-400 font-medium'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {gmailCapWarning
                  ? `At ${gmailUsagePct}% of ${gmailDailyLimit.toLocaleString()} Gmail cap`
                  : `${remainingBeforeGmailCap.toLocaleString()} remaining in 24h`}
              </p>
            </div>
          </div>

          {/* Bottom: Flowing Liquid Glass Conduit against Gmail Daily Limit */}
          <div className="p-4 xl:p-5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-700 dark:text-slate-200 font-medium">
                Flow against Gmail daily limit
              </span>
              <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                0 · Goal {dailyGoal.toLocaleString()} ({goalVsLimitPct}%) · Limit {gmailDailyLimit.toLocaleString()}
              </span>
            </div>

            {/* Glassy Running Liquid Tube with Goal Marker */}
            <div className="pt-0.5">
              <svg
                viewBox="0 0 1000 22"
                preserveAspectRatio="none"
                role="img"
                aria-label={`${gmailSent24h} of ${gmailDailyLimit} Gmail daily limit used, with daily goal marker at ${dailyGoal}`}
                className="w-full h-5.5 overflow-visible select-none"
              >
                <defs>
                  {/* Rounded horizontal glass tube clip */}
                  <clipPath id={`limit-tube-clip-${uid}`}>
                    <motion.rect
                      x={0}
                      y={4}
                      initial={false}
                      animate={{ width: barFillWidth }}
                      transition={{ type: 'spring', stiffness: 260, damping: 28 }}
                      height={14}
                      rx={7}
                    />
                  </clipPath>

                  {/* Running liquid fill gradient */}
                  <linearGradient id={`limit-tube-grad-${uid}`} x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor={limitColors.end} />
                    <stop offset="55%" stopColor={limitColors.mid} />
                    <stop offset="100%" stopColor={limitColors.start} />
                  </linearGradient>

                  {/* Sweeping liquid specular sheen */}
                  <linearGradient id={`limit-sheen-${uid}`} x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0" />
                    <stop offset="50%" stopColor="#FFFFFF" stopOpacity="0.34" />
                    <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
                  </linearGradient>
                </defs>

                {/* Glass Channel Background */}
                <rect
                  x={0}
                  y={4}
                  width={1000}
                  height={14}
                  rx={7}
                  className="fill-slate-100 dark:fill-slate-900 stroke-slate-200/90 dark:stroke-slate-700/80"
                  strokeWidth={1}
                />

                {/* Flowing Liquid Fill inside Tube */}
                <g clipPath={`url(#limit-tube-clip-${uid})`}>
                  <rect
                    x={0}
                    y={4}
                    width={1000}
                    height={14}
                    fill={`url(#limit-tube-grad-${uid})`}
                  />

                  {/* Moving internal liquid current wave */}
                  <g className="chart-liquid-fast">
                    <path
                      d="M -280 9 Q -210 5 -140 9 T 0 9 T 140 9 T 280 9 T 420 9 T 560 9 T 700 9 T 840 9 T 980 9 T 1120 9 T 1260 9 L 1260 22 L -280 22 Z"
                      fill={limitColors.crest}
                      fillOpacity="0.22"
                    />
                  </g>

                  {/* Traveling liquid gloss sweep */}
                  <g className="chart-liquid-sheen">
                    <rect
                      x={0}
                      y={4}
                      width={220}
                      height={14}
                      fill={`url(#limit-sheen-${uid})`}
                    />
                  </g>

                  {/* Crisp top glass specular highlight line */}
                  <line
                    x1={6}
                    y1={7}
                    x2={Math.max(6, barFillWidth - 6)}
                    y2={7}
                    stroke="#FFFFFF"
                    strokeOpacity="0.35"
                    strokeWidth={1.6}
                    strokeLinecap="round"
                  />
                </g>

                {/* Vertical Goal Target Pin on Gmail Limit Scale */}
                {!goalExceedsLimit && (
                  <motion.rect
                    initial={false}
                    animate={{ x: Math.min(994, Math.max(4, Math.round(goalVsLimitRatio * 1000) - 2)) }}
                    transition={{ type: 'spring', stiffness: 320, damping: 30 }}
                    y={0}
                    width={4}
                    height={22}
                    rx={2}
                    className="fill-slate-900 dark:fill-white"
                  >
                    <title>
                      Daily goal: {dailyGoal} emails ({goalVsLimitPct}% of {gmailDailyLimit} Gmail daily limit)
                    </title>
                  </motion.rect>
                )}
              </svg>
            </div>

            {/* Quiet Shift Context Footer */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
              <div className="flex flex-wrap items-center gap-x-2 font-mono tabular-nums">
                <span>Day shift (3–6 PM): {daySent}</span>
                <span aria-hidden="true">·</span>
                <span>Night shift (11 PM–2 AM): {nightSent}</span>
                {offSent > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>Off-hours: {offSent}</span>
                  </>
                )}
              </div>
              {!gmailQuota && (
                <span>Sync Gmail to replace 500 estimate with live 24h quota</span>
              )}
            </div>
          </div>
        </div>
      </div>
    </motion.section>
  );
}
