import { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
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

  // SVG Ring geometry (148x148 canvas, centered at 74,74)
  const size = 148;
  const cx = size / 2;
  const cy = size / 2;

  const outerRadius = 59;
  const outerCirc = 2 * Math.PI * outerRadius;
  const outerDashOffset = outerCirc * (1 - goalRatio);

  const innerRadius = 43;
  const innerCirc = 2 * Math.PI * innerRadius;
  const innerDashOffset = innerCirc * (1 - gmailUsageRatio);

  // Compute radial tick position on inner ring showing where the Daily Goal sits vs Gmail limit
  const goalAngleRad = -Math.PI / 2 + goalVsLimitRatio * 2 * Math.PI;
  const tickInnerX = cx + (innerRadius - 5) * Math.cos(goalAngleRad);
  const tickInnerY = cy + (innerRadius - 5) * Math.sin(goalAngleRad);
  const tickOuterX = cx + (innerRadius + 5) * Math.cos(goalAngleRad);
  const tickOuterY = cy + (innerRadius + 5) * Math.sin(goalAngleRad);

  const outerStrokeClass =
    gmailQuota?.recentLimitBounce || gmailUsagePct >= 95
      ? 'stroke-red-600 dark:stroke-red-400'
      : goalReached
        ? 'stroke-emerald-600 dark:stroke-emerald-400'
        : gmailUsagePct >= 80
          ? 'stroke-amber-500 dark:stroke-amber-400'
          : 'stroke-blue-600 dark:stroke-sky-400';

  const innerStrokeClass =
    gmailQuota?.recentLimitBounce || gmailUsagePct >= 90
      ? 'stroke-red-500 dark:stroke-red-400'
      : gmailUsagePct >= 75
        ? 'stroke-amber-500 dark:stroke-amber-400'
        : 'stroke-slate-400 dark:stroke-slate-500';

  return (
    <motion.section
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.26, delay: 0.03, ease: [0.16, 1, 0.3, 1] }}
      aria-label="Daily email sending goal"
      className="surface-card rounded-2xl overflow-hidden"
    >
      {/* Header Row */}
      <div className="px-5 py-4 border-b border-slate-200/80 dark:border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Target className="w-4 h-4 text-blue-700 dark:text-blue-400 shrink-0" />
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
                {GOAL_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setDraftGoal(String(preset))}
                    className={`px-2 py-1 text-[11px] font-mono tabular-nums font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      parsedDraft === preset
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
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
      {editing && draftExceedsLimit && (
        <div className="px-5 py-2.5 bg-amber-50/90 dark:bg-amber-950/35 border-b border-amber-200/80 dark:border-amber-800/60 flex items-center gap-2 text-xs text-amber-900 dark:text-amber-200">
          <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
          <span>
            {parsedDraft.toLocaleString()} emails/day exceeds your {gmailDailyLimit.toLocaleString()}/24h Gmail sending
            limit and may trigger Gmail rate-limit blocks.
          </span>
        </div>
      )}

      {/* Main Content: Left Circular Progress Ring + Right Breakdown & Limit Scale */}
      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200/80 dark:divide-slate-800/80">
        {/* Left: Dual Concentric Circular Progress Ring */}
        <div className="lg:col-span-4 p-5 sm:p-6 flex flex-col items-center justify-center">
          <div className="relative flex items-center justify-center">
            <svg
              width={size}
              height={size}
              viewBox={`0 0 ${size} ${size}`}
              role="img"
              aria-label={`Daily goal completion ${goalCompletionPct} percent, ${todayTrackedSent} of ${dailyGoal} emails sent today. Gmail 24-hour usage ${gmailUsagePct} percent of ${gmailDailyLimit} limit.`}
              className="overflow-visible"
            >
              {/* Outer Goal Track */}
              <circle
                cx={cx}
                cy={cy}
                r={outerRadius}
                fill="none"
                strokeWidth={11}
                className="stroke-slate-100 dark:stroke-slate-800"
              />
              {/* Outer Goal Progress Arc */}
              <motion.circle
                cx={cx}
                cy={cy}
                r={outerRadius}
                fill="none"
                strokeWidth={11}
                strokeLinecap="round"
                strokeDasharray={outerCirc}
                initial={{ strokeDashoffset: outerCirc }}
                animate={{ strokeDashoffset: outerDashOffset }}
                transition={{ duration: 0.65, ease: [0.16, 1, 0.3, 1] }}
                transform={`rotate(-90 ${cx} ${cy})`}
                className={outerStrokeClass}
              />

              {/* Inner Gmail Daily Limit Track */}
              <circle
                cx={cx}
                cy={cy}
                r={innerRadius}
                fill="none"
                strokeWidth={5.5}
                className="stroke-slate-100 dark:stroke-slate-800/90"
              />
              {/* Inner Gmail 24h Usage Arc */}
              <motion.circle
                cx={cx}
                cy={cy}
                r={innerRadius}
                fill="none"
                strokeWidth={5.5}
                strokeLinecap="round"
                strokeDasharray={innerCirc}
                initial={{ strokeDashoffset: innerCirc }}
                animate={{ strokeDashoffset: innerDashOffset }}
                transition={{ duration: 0.75, delay: 0.05, ease: [0.16, 1, 0.3, 1] }}
                transform={`rotate(-90 ${cx} ${cy})`}
                className={innerStrokeClass}
              />

              {/* Radial Marker on Inner Ring showing Daily Goal vs. Gmail Daily Limit */}
              {!goalExceedsLimit && (
                <line
                  x1={tickInnerX}
                  y1={tickInnerY}
                  x2={tickOuterX}
                  y2={tickOuterY}
                  strokeWidth={2}
                  strokeLinecap="round"
                  className="stroke-slate-900 dark:stroke-white"
                >
                  <title>
                    Daily goal ({dailyGoal}) is {goalVsLimitPct}% of {gmailDailyLimit} Gmail daily limit
                  </title>
                </line>
              )}
            </svg>

            {/* Center Metric inside Ring */}
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-4">
              <span className="text-2xl font-semibold tracking-tight font-mono tabular-nums text-slate-900 dark:text-white leading-none">
                <AnimatedCounter value={goalCompletionPct} suffix="%" />
              </span>
              <span
                className={`mt-1 text-[11px] font-medium leading-tight ${
                  goalReached
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {goalReached ? 'Goal met' : `of ${dailyGoal.toLocaleString()} goal`}
              </span>
            </div>
          </div>

          {/* Quiet Ring Legend (no pills, no dots) */}
          <div className="mt-3.5 flex items-center justify-center gap-4 text-[11px] text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span
                className={`w-3 h-0.5 rounded-full ${
                  goalReached ? 'bg-emerald-600 dark:bg-emerald-400' : 'bg-blue-600 dark:bg-sky-400'
                }`}
                aria-hidden="true"
              />
              Daily goal
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className={`w-3 h-0.5 rounded-full ${
                  gmailUsagePct >= 90
                    ? 'bg-red-500 dark:bg-red-400'
                    : gmailUsagePct >= 75
                      ? 'bg-amber-500 dark:bg-amber-400'
                      : 'bg-slate-400 dark:bg-slate-500'
                }`}
                aria-hidden="true"
              />
              Gmail limit ({gmailUsagePct}%)
            </span>
          </div>
        </div>

        {/* Right: Structured Goal KPIs + Gmail Limit Scale */}
        <div className="lg:col-span-8 flex flex-col justify-between divide-y divide-slate-200/80 dark:divide-slate-800/80">
          {/* 3-Column Metric Row */}
          <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200/80 dark:divide-slate-800/80">
            {/* 1. Today's Progress */}
            <div className="p-5">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Sent today</p>
              <div className="mt-2 flex items-baseline gap-1.5 font-mono tabular-nums">
                <span className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
                  <AnimatedCounter value={todayTrackedSent} />
                </span>
                <span className="text-xs text-slate-400 dark:text-slate-500">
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
                      {exceededBy > 0 ? `+${exceededBy} above target` : 'Office goal reached'}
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
            <div className="p-5">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Goal vs. Gmail limit</p>
              <div className="mt-2 flex items-baseline gap-1.5 font-mono tabular-nums">
                <span
                  className={`text-2xl font-semibold tracking-tight ${
                    goalExceedsLimit
                      ? 'text-red-600 dark:text-red-400'
                      : goalNearLimit
                        ? 'text-amber-700 dark:text-amber-400'
                        : 'text-slate-900 dark:text-white'
                  }`}
                >
                  <AnimatedCounter value={goalVsLimitPct} suffix="%" />
                </span>
                <span className="text-xs text-slate-400 dark:text-slate-500">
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
            <div className="p-5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  {gmailQuota ? 'Gmail 24h sent' : 'Est. Gmail 24h'}
                </p>
                {gmailConnected ? (
                  <button
                    type="button"
                    disabled={syncingReplies}
                    onClick={() => void onSyncReplies()}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 ${syncingReplies ? 'animate-spin' : ''}`} />
                    {syncingReplies ? 'Syncing' : 'Refresh'}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void onConnectGmail()}
                    className="text-[11px] font-medium text-blue-700 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {gmailPreviouslyLinked ? 'Re-sync' : 'Sync Gmail'}
                  </button>
                )}
              </div>
              <div className="mt-2 flex items-baseline gap-1.5 font-mono tabular-nums">
                <span
                  className={`text-2xl font-semibold tracking-tight ${
                    gmailUsagePct >= 90
                      ? 'text-red-600 dark:text-red-400'
                      : gmailUsagePct >= 75
                        ? 'text-amber-700 dark:text-amber-400'
                        : 'text-slate-900 dark:text-white'
                  }`}
                >
                  <AnimatedCounter value={gmailSent24h} />
                </span>
                <span className="text-xs text-slate-400 dark:text-slate-500">
                  / {gmailDailyLimit.toLocaleString()}
                </span>
              </div>
              <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {remainingBeforeGmailCap.toLocaleString()} remaining in 24h
              </p>
            </div>
          </div>

          {/* Bottom: Gmail Limit Scale Bar with Goal Marker + Shift Breakdown */}
          <div className="p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-600 dark:text-slate-300 font-medium">
                Progress against Gmail daily limit
              </span>
              <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                0 · Goal {dailyGoal.toLocaleString()} ({goalVsLimitPct}%) · Limit {gmailDailyLimit.toLocaleString()}
              </span>
            </div>

            {/* Linear Scale Bar with Goal Marker (SVG, zero inline styles) */}
            <div className="pt-0.5">
              <svg
                viewBox="0 0 1000 18"
                preserveAspectRatio="none"
                role="img"
                aria-label={`${gmailSent24h} of ${gmailDailyLimit} Gmail daily limit used, with daily goal marker at ${dailyGoal}`}
                className="w-full h-4.5 overflow-visible"
              >
                <rect
                  x={0}
                  y={4}
                  width={1000}
                  height={10}
                  rx={5}
                  className="fill-slate-100 dark:fill-slate-800"
                />
                <motion.rect
                  x={0}
                  y={4}
                  width={1000}
                  height={10}
                  rx={5}
                  initial={{ scaleX: 0 }}
                  animate={{
                    scaleX: Math.max(gmailUsageRatio, gmailSent24h > 0 ? 0.014 : 0),
                  }}
                  transition={{ duration: 0.55, ease: [0.16, 1, 0.3, 1] }}
                  className={`origin-left ${
                    gmailQuota?.recentLimitBounce || gmailUsagePct >= 90
                      ? 'fill-red-600 dark:fill-red-500'
                      : gmailUsagePct >= 75
                        ? 'fill-amber-500'
                        : goalReached
                          ? 'fill-emerald-600 dark:fill-emerald-400'
                          : 'fill-blue-600 dark:fill-sky-400'
                  }`}
                />
                {!goalExceedsLimit && (
                  <rect
                    x={Math.min(994, Math.max(4, Math.round(goalVsLimitRatio * 1000) - 2))}
                    y={0}
                    width={4}
                    height={18}
                    rx={2}
                    className="fill-slate-900 dark:fill-white"
                  >
                    <title>
                      Daily goal: {dailyGoal} emails ({goalVsLimitPct}% of {gmailDailyLimit} Gmail daily limit)
                    </title>
                  </rect>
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
                <span>Sync Gmail to replace estimate with live 24h quota</span>
              )}
            </div>
          </div>
        </div>
      </div>
    </motion.section>
  );
}
