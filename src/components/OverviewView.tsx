import { useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertOctagon,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  CornerUpLeft,
  Download,
  ExternalLink,
  Eye,
  Flame,
  Gauge,
  Mail,
  MousePointerClick,
  Plug,
  Plus,
  RefreshCw,
  Shield,
  ShieldCheck,
} from 'lucide-react';
import { FIREBASE_PROJECT_ID } from '../firebase';
import type { DashboardPayload, GmailQuotaStatus, WorkShift } from '../types';
import { formatRelativeTime } from '../lib/format';
import { getOpenConfidenceBadgeMeta } from '../lib/viewConfidence';
import { DailyWaveChart } from './DailyWaveChart';
import { DailyGoalCard } from './DailyGoalCard';
import { ShiftAnalyticsCard } from './ShiftAnalyticsCard';
import { AnimatedCounter } from './AnimatedCounter';

interface OverviewViewProps {
  data: DashboardPayload;
  gmailConnected: boolean;
  gmailPreviouslyLinked: boolean;
  gmailLastSyncedAt: string | null;
  gmailQuota: GmailQuotaStatus | null;
  gmailSyncError?: string | null;
  syncingReplies: boolean;
  onConnectGmail: () => Promise<void>;
  onSyncReplies: () => Promise<void>;
  onToggleSafeMode: (enabled: boolean) => Promise<void>;
  onOpenSelfViewBlocker: () => void;
  onNavigate: (tab: 'overview' | 'emails' | 'insights' | 'create' | 'muse' | 'links') => void;
  onInspectShift: (shift: WorkShift) => void;
  onSelectEmail: (emailId: string) => void;
  onExportCsv: () => void;
}

function isSharedVercelHost(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host.endsWith('.vercel.app') || host === 'localhost' || host === '127.0.0.1';
  } catch {
    return url.includes('.vercel.app');
  }
}

export function OverviewView({
  data,
  gmailConnected,
  gmailPreviouslyLinked,
  gmailLastSyncedAt,
  gmailQuota,
  gmailSyncError,
  syncingReplies,
  onConnectGmail,
  onSyncReplies,
  onToggleSafeMode,
  onOpenSelfViewBlocker,
  onNavigate,
  onInspectShift,
  onSelectEmail,
  onExportCsv,
}: OverviewViewProps) {
  const [togglingSafeMode, setTogglingSafeMode] = useState(false);
  const [activityFilter, setActivityFilter] = useState<'all' | 'real'>('all');
  const { metrics, dailySeries, recentActivity } = data;
  const safeMode = data.config.safeNoPixelMode;
  const usingSharedHost = !safeMode && isSharedVercelHost(data.config.effectiveBaseUrl);
  const hasGmailData = gmailConnected || Boolean(gmailQuota);
  const totalFailed = metrics.bouncedEmails + metrics.rateLimitedEmails;
  const bounceRatePct =
    metrics.totalTracked > 0 ? (totalFailed / metrics.totalTracked) * 100 : 0;
  const hotLeadsCount = data.emails.filter(
    (e) =>
      e.replyCount === 0 &&
      e.delivery.status !== 'bounced' &&
      e.delivery.status !== 'rate_limited' &&
      (e.totalClickCount > 0 || e.confirmedOpenCount + e.likelyOpenCount >= 2)
  ).length;
  const autoActivityCount = recentActivity.filter(
    (item) => item.type === 'open' && item.viewConfidence === 'auto'
  ).length;
  const filteredActivity =
    activityFilter === 'real'
      ? recentActivity.filter((item) => !(item.type === 'open' && item.viewConfidence === 'auto'))
      : recentActivity;

  async function handleSwitchMode(enableSafe: boolean) {
    if (togglingSafeMode || enableSafe === safeMode) return;
    setTogglingSafeMode(true);
    try {
      await onToggleSafeMode(enableSafe);
    } finally {
      setTogglingSafeMode(false);
    }
  }

  const quotaRatio = gmailQuota
    ? Math.min(1, gmailQuota.sentLast24h / Math.max(1, gmailQuota.dailyLimit))
    : 0;
  const quotaPct = Math.round(quotaRatio * 100);
  const showDeliverabilityGuardrail =
    !safeMode &&
    ((metrics.totalTracked >= 5 && bounceRatePct >= 5) || quotaPct >= 80);

  const handleKpiMouseMove = (e: React.MouseEvent<HTMLElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty('--mx', `${e.clientX - rect.left}px`);
    e.currentTarget.style.setProperty('--my', `${e.clientY - rect.top}px`);
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Crisp Editorial Workspace Context Row */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-2.5">
        <div>
          <h2 className="text-lg sm:text-xl xl:text-2xl font-semibold tracking-tight text-slate-900 dark:text-white text-balance">
            Outreach pulse
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2">
            <span>
              {data.campaigns.length} {data.campaigns.length === 1 ? 'campaign' : 'campaigns'}
            </span>
            <span aria-hidden="true">·</span>
            <span className={safeMode ? 'text-emerald-700 dark:text-emerald-400 font-medium' : undefined}>
              {safeMode ? 'Safe Delivery Mode (No Pixel)' : 'Stealth 2×2 PNG active'}
            </span>
            {gmailConnected ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                  Gmail delivery monitor synced
                </span>
              </>
            ) : gmailLastSyncedAt ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-slate-500 dark:text-slate-400">
                  Gmail synced {formatRelativeTime(gmailLastSyncedAt)}
                </span>
              </>
            ) : null}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 self-start md:self-auto">
          {/* Above-the-fold 1-click Delivery Mode Switch */}
          <div
            role="group"
            aria-label="Quick delivery protection mode"
            className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 rounded-lg"
          >
            <button
              type="button"
              disabled={togglingSafeMode}
              aria-pressed={!safeMode}
              onClick={() => void handleSwitchMode(false)}
              className={`relative px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 ${
                !safeMode
                  ? 'text-slate-900 dark:text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {!safeMode && (
                <motion.span
                  layoutId="overviewDeliveryModeBg"
                  transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                  className="absolute inset-0 bg-white dark:bg-slate-900 rounded-md shadow-xs pointer-events-none"
                />
              )}
              <span className="relative z-10">Stealth PNG</span>
            </button>
            <button
              type="button"
              disabled={togglingSafeMode}
              aria-pressed={safeMode}
              onClick={() => void handleSwitchMode(true)}
              className={`relative inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 ${
                safeMode
                  ? 'text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {safeMode && (
                <motion.span
                  layoutId="overviewDeliveryModeBg"
                  transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                  className="absolute inset-0 bg-emerald-600 dark:bg-emerald-500 rounded-md shadow-xs pointer-events-none"
                />
              )}
              <Shield className="relative z-10 w-3.5 h-3.5 shrink-0" />
              <span className="relative z-10">Safe Mode (No Pixel)</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('emails')}
            className="group inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-blue-700 dark:hover:text-blue-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>Inspect full ledger</span>
            <ArrowRight className="w-3.5 h-3.5 transition-transform duration-150 group-hover:translate-x-0.5" />
          </button>
        </div>
      </div>

      {/* KPI Strip — Interactive Pointer Spotlight + Animated Tabular Roll-ups */}
      <motion.section
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
        aria-label="Key tracking metrics"
        className="surface-card rounded-2xl overflow-hidden"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-px bg-slate-200/80 dark:bg-slate-800/90">
          {/* 1. Delivery & Bounces */}
          <button
            type="button"
            onMouseMove={handleKpiMouseMove}
            onClick={() => onNavigate('emails')}
            className="kpi-cell group flex flex-col justify-between p-4 xl:p-5 text-left bg-white/95 dark:bg-[#0D1422] hover:bg-slate-50/90 dark:hover:bg-slate-800/45 min-w-0 cursor-pointer"
          >
            <div className="relative z-10 w-full">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  Tracked &amp; delivery
                </p>
                {hasGmailData && (
                  <span
                    className={`text-[11px] font-mono tabular-nums font-medium whitespace-nowrap shrink-0 ${
                      totalFailed > 0
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    {metrics.deliveryRate.toFixed(1)}% sent
                  </span>
                )}
              </div>
              <div className="mt-2.5 flex items-baseline gap-2">
                <p className="text-2xl xl:text-[32px] leading-none font-semibold tracking-tight text-slate-900 dark:text-white font-mono tabular-nums">
                  <AnimatedCounter value={metrics.totalTracked} />
                </p>
                {totalFailed > 0 && (
                  <span className="text-xs font-medium text-red-600 dark:text-red-400 font-mono tabular-nums whitespace-nowrap">
                    {totalFailed} bounced
                  </span>
                )}
              </div>
            </div>
            <p className="relative z-10 mt-3 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {hasGmailData
                ? `${metrics.sentConfirmed} sent · ${metrics.notSentCount} not sent`
                : `Across ${data.campaigns.length} ${data.campaigns.length === 1 ? 'campaign' : 'campaigns'}`}
            </p>
          </button>

          {/* 2. Unique Opens */}
          <button
            type="button"
            onMouseMove={handleKpiMouseMove}
            onClick={() => onNavigate('emails')}
            className="kpi-cell group flex flex-col justify-between p-4 xl:p-5 text-left bg-white/95 dark:bg-[#0D1422] hover:bg-slate-50/90 dark:hover:bg-slate-800/45 min-w-0 cursor-pointer"
          >
            <div className="relative z-10 w-full">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  Unique opens
                </p>
                <span
                  className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0"
                  title={
                    metrics.openedEmails > 0
                      ? `${metrics.confirmedOpenedEmails} confirmed client · ${metrics.likelyOpenedEmails} likely client · ${metrics.autoOnlyOpenedEmails} auto-view only (${metrics.realOpenRate.toFixed(1)}% real client open rate)`
                      : `${metrics.totalViews} total views`
                  }
                >
                  {metrics.openedEmails > 0
                    ? metrics.autoOnlyOpenedEmails > 0
                      ? `${metrics.realOpenRate.toFixed(1)}% real`
                      : `${metrics.totalViews} views`
                    : `${metrics.totalViews} views`}
                </span>
              </div>
              <div className="mt-2.5 flex items-baseline gap-2">
                <p className="text-2xl xl:text-[32px] leading-none font-semibold tracking-tight text-slate-900 dark:text-white font-mono tabular-nums">
                  <AnimatedCounter value={metrics.openedEmails} />
                </p>
                <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400 font-mono tabular-nums whitespace-nowrap">
                  <AnimatedCounter value={metrics.openRate} decimals={1} suffix="%" />
                </span>
              </div>
            </div>
            <div className="relative z-10 mt-3 w-full space-y-2">
              <div className="h-1 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                <motion.div
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: Math.min(1, metrics.openRate / 100) }}
                  transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
                  className="h-full w-full origin-left bg-emerald-600 dark:bg-emerald-400"
                />
              </div>
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] font-mono tabular-nums leading-snug text-slate-500 dark:text-slate-400">
                {metrics.openedEmails > 0 ? (
                  <>
                    <span className="text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                      {metrics.confirmedOpenedEmails} confirmed
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="text-blue-700 dark:text-blue-400 whitespace-nowrap">
                      {metrics.likelyOpenedEmails} likely
                    </span>
                    {metrics.autoOnlyOpenedEmails > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-amber-700 dark:text-amber-400 whitespace-nowrap">
                          {metrics.autoOnlyOpenedEmails} auto
                        </span>
                      </>
                    )}
                  </>
                ) : (
                  <span>No opens recorded yet</span>
                )}
              </div>
            </div>
          </button>

          {/* 3. Replies Received */}
          <div
            onMouseMove={handleKpiMouseMove}
            className="kpi-cell flex flex-col justify-between p-4 xl:p-5 bg-white/95 dark:bg-[#0D1422] min-w-0"
          >
            <div className="relative z-10 w-full">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  Replies received
                </p>
                {gmailConnected ? (
                  <button
                    type="button"
                    disabled={syncingReplies}
                    onClick={() => void onSyncReplies()}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 ${syncingReplies ? 'animate-spin' : ''}`} />
                    {syncingReplies ? 'Syncing' : 'Sync'}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void onConnectGmail()}
                    className="text-[11px] font-medium text-blue-700 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {gmailPreviouslyLinked ? 'Re-sync' : 'Connect Gmail'}
                  </button>
                )}
              </div>
              <div className="mt-2.5 flex items-baseline gap-2">
                <p className="text-2xl xl:text-[32px] leading-none font-semibold tracking-tight text-slate-900 dark:text-white font-mono tabular-nums">
                  <AnimatedCounter value={metrics.repliedEmails} />
                </p>
                <span className="text-xs font-medium text-violet-700 dark:text-violet-400 font-mono tabular-nums whitespace-nowrap">
                  <AnimatedCounter value={metrics.replyRate} decimals={1} suffix="%" />
                </span>
              </div>
            </div>
            <div className="relative z-10 mt-3 w-full space-y-2">
              <div className="h-1 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                <motion.div
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: Math.min(1, metrics.replyRate / 100) }}
                  transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
                  className="h-full w-full origin-left bg-violet-600 dark:bg-violet-400"
                />
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {gmailConnected
                  ? 'Live Gmail reply tracking'
                  : 'Connect Gmail to sync replies'}
              </p>
            </div>
          </div>

          {/* 4. Link Clicks */}
          <button
            type="button"
            onMouseMove={handleKpiMouseMove}
            onClick={() => onNavigate('links')}
            className="kpi-cell group flex flex-col justify-between p-4 xl:p-5 text-left bg-white/95 dark:bg-[#0D1422] hover:bg-slate-50/90 dark:hover:bg-slate-800/45 min-w-0 cursor-pointer"
          >
            <div className="relative z-10 w-full">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  Link clicks
                </p>
                <ArrowRight className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-blue-600 dark:group-hover:text-blue-400 shrink-0" />
              </div>
              <div className="mt-2.5 flex items-baseline gap-2">
                <p className="text-2xl xl:text-[32px] leading-none font-semibold tracking-tight text-slate-900 dark:text-white font-mono tabular-nums">
                  <AnimatedCounter value={metrics.totalClicks} />
                </p>
                <span className="text-xs font-medium text-blue-700 dark:text-blue-400 font-mono tabular-nums whitespace-nowrap">
                  <AnimatedCounter value={metrics.clickRate} decimals={1} suffix="% CTR" />
                </span>
              </div>
            </div>
            <div className="relative z-10 mt-3 w-full space-y-2">
              <div className="h-1 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                <motion.div
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: Math.min(1, metrics.clickRate / 100) }}
                  transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
                  className="h-full w-full origin-left bg-blue-600 dark:bg-sky-400"
                />
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {metrics.clickedEmails > 0
                  ? `${metrics.clickedEmails} unique clicked`
                  : 'Verified human link clicks'}
              </p>
            </div>
          </button>
        </div>
      </motion.section>

      {/* Proactive Deliverability Guardrail (protects Gmail before daily locks) */}
      {showDeliverabilityGuardrail && (
        <div
          role="alert"
          className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/90 dark:bg-amber-950/35 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-950 dark:text-amber-100"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              <span className="font-semibold">Deliverability guardrail:</span>{' '}
              {bounceRatePct >= 5
                ? `${bounceRatePct.toFixed(1)}% of tracked emails bounced (${totalFailed} failed).`
                : `You are at ${quotaPct}% of your 24-hour Gmail sending limit.`}{' '}
              Switch to <span className="font-semibold">Safe Mode (No Pixel)</span> to protect your inbox reputation
              while keeping send and shift counts active.
            </p>
          </div>
          <button
            type="button"
            disabled={togglingSafeMode}
            onClick={() => void handleSwitchMode(true)}
            className="btn-press inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-700 dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-slate-950 rounded-lg whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            <Shield className="w-3.5 h-3.5" />
            Enable Safe Mode
          </button>
        </div>
      )}

      {/* Onboarding Banner when no emails tracked yet */}
      {metrics.totalTracked === 0 && (
        <motion.section
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.28, delay: 0.04, ease: [0.16, 1, 0.3, 1] }}
          className="surface-card rounded-2xl p-6"
        >
          <div className="max-w-3xl">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white text-balance">
              Track delivery, bounces, opens, and replies on outreach sent via Muse AI
            </h2>
            <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              BeaconMail pairs deliverability-safe 2×2 PNG trackers with live Gmail delivery verification so you know
              instantly whether each email landed, bounced, hit sending limits, or was opened.
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => onNavigate('create')}
                className="btn-primary-polish inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Create First Tracker
              </button>
              <button
                type="button"
                onClick={() => onNavigate('muse')}
                className="btn-press inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700/80 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plug className="w-3.5 h-3.5" />
                Connect Muse AI
              </button>
            </div>
          </div>
        </motion.section>
      )}

      {/* Daily Email Sending Goal KPI Section (250 Office Target vs. Gmail Daily Limit) */}
      <DailyGoalCard
        dailyShiftBreakdown={data.dailyShiftBreakdown}
        gmailQuota={gmailQuota}
        gmailConnected={gmailConnected}
        gmailPreviouslyLinked={gmailPreviouslyLinked}
        syncingReplies={syncingReplies}
        onConnectGmail={onConnectGmail}
        onSyncReplies={onSyncReplies}
      />

      {/* 14-Day Flowing Liquid Wave Chart */}
      <DailyWaveChart dailySeries={dailySeries} />

      {/* Lagos Day Shift (3-6 PM) vs. Night Shift (11 PM-2 AM) Breakdown */}
      <ShiftAnalyticsCard
        shiftTotals={data.shiftTotals}
        dailyShiftBreakdown={data.dailyShiftBreakdown}
        onInspectShift={onInspectShift}
      />

      {/* Bottom 2-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Live Activity Feed */}
        <motion.section
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.28, delay: 0.09, ease: [0.16, 1, 0.3, 1] }}
          className="lg:col-span-7 surface-card rounded-2xl overflow-hidden"
        >
          <div className="px-5 py-3.5 border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Recent activity</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Live opens, clicks, replies, and bounce alerts
              </p>
            </div>
            <div className="flex items-center gap-3">
              {recentActivity.length > 0 && (
                <div
                  role="group"
                  aria-label="Filter activity by confidence"
                  className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 rounded-lg"
                >
                  {(
                    [
                      { id: 'all', label: 'All', title: undefined },
                      {
                        id: 'real',
                        label: 'Real client',
                        title:
                          autoActivityCount > 0
                            ? `Hide ${autoActivityCount} Apple / proxy auto-preloads`
                            : 'Show confirmed and likely client activity only',
                      },
                    ] as const
                  ).map((opt) => {
                    const active = activityFilter === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setActivityFilter(opt.id)}
                        title={opt.title}
                        className={`relative px-2 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                          active
                            ? 'text-slate-900 dark:text-white'
                            : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                        }`}
                      >
                        {active && (
                          <motion.span
                            layoutId="overviewActivityFilterBg"
                            transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                            className="absolute inset-0 bg-white dark:bg-slate-900 rounded-md shadow-xs pointer-events-none"
                          />
                        )}
                        <span className="relative z-10">{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              )}
              <button
                type="button"
                onClick={() => onNavigate('emails')}
                className="group text-xs font-medium text-blue-700 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              >
                All emails
                <ArrowRight className="w-3.5 h-3.5 transition-transform duration-150 group-hover:translate-x-0.5" />
              </button>
            </div>
          </div>

          {recentActivity.length === 0 ? (
            <div className="px-6 py-12 text-center">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                No recipient events yet
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                Opens, link clicks, bounces, and replies appear here as soon as activity arrives.
              </p>
            </div>
          ) : filteredActivity.length === 0 ? (
            <div className="px-6 py-12 text-center">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                Only auto-preloads in recent activity
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                Recent opens were flagged as Apple Mail Privacy or instant proxy cache loads.
              </p>
              <button
                type="button"
                onClick={() => setActivityFilter('all')}
                className="mt-3 text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
              >
                Show all activity ({recentActivity.length})
              </button>
            </div>
          ) : (
            <ul className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
              {filteredActivity.slice(0, 10).map((item) => {
                const openMeta =
                  item.type === 'open'
                    ? getOpenConfidenceBadgeMeta(item.viewConfidence, item.client)
                    : null;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => onSelectEmail(item.emailId)}
                      className="interactive-row w-full text-left px-5 py-3 hover:bg-slate-50/90 dark:hover:bg-slate-800/50 flex items-start justify-between gap-3 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-xs sm:text-sm">
                          {item.type === 'rate_limit' ? (
                            <AlertOctagon className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0" />
                          ) : item.type === 'bounce' ? (
                            <AlertTriangle className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0" />
                          ) : item.type === 'reply' ? (
                            <CornerUpLeft className="w-3.5 h-3.5 text-violet-700 dark:text-violet-400 shrink-0" />
                          ) : item.type === 'click' ? (
                            <MousePointerClick className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400 shrink-0" />
                          ) : openMeta?.tone === 'amber' ? (
                            <Eye className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                          ) : openMeta?.tone === 'blue' ? (
                            <Eye className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400 shrink-0" />
                          ) : (
                            <Eye className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
                          )}
                          <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                            {item.type === 'reply' ? item.replyFrom || item.recipient : item.recipient}
                          </span>
                          <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                          <span
                            className={
                              item.type === 'rate_limit' || item.type === 'bounce'
                                ? 'text-red-600 dark:text-red-400 font-medium whitespace-nowrap'
                                : item.type === 'reply'
                                  ? 'text-violet-700 dark:text-violet-400 font-medium whitespace-nowrap'
                                  : item.type === 'click'
                                    ? 'text-blue-700 dark:text-blue-400 font-medium whitespace-nowrap'
                                    : openMeta?.tone === 'amber'
                                      ? 'text-amber-700 dark:text-amber-400 font-medium whitespace-nowrap'
                                      : openMeta?.tone === 'blue'
                                        ? 'text-blue-700 dark:text-blue-400 font-medium whitespace-nowrap'
                                        : 'text-emerald-700 dark:text-emerald-400 font-medium whitespace-nowrap'
                            }
                          >
                            {item.type === 'rate_limit'
                              ? `Limit hit${item.bounceCode ? ` (${item.bounceCode})` : ''}`
                              : item.type === 'bounce'
                                ? `Bounced${item.bounceCode ? ` (${item.bounceCode})` : ''}`
                                : item.type === 'reply'
                                  ? 'Replied'
                                  : item.type === 'click'
                                    ? 'Clicked'
                                    : openMeta?.tone === 'amber'
                                      ? 'Auto-view'
                                      : 'Opened'}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300 truncate">
                          {item.type === 'bounce' || item.type === 'rate_limit'
                            ? item.bounceReason || item.subject
                            : item.type === 'reply' && item.replySnippet
                              ? `“${item.replySnippet}”`
                              : `${item.subject}${item.linkLabel ? ` — ${item.linkLabel}` : ''}`}
                        </p>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500 dark:text-slate-400">
                          {openMeta ? (
                            <>
                              <span
                                title={item.viewConfidenceReason}
                                className={`font-medium ${
                                  openMeta.tone === 'emerald'
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : openMeta.tone === 'blue'
                                      ? 'text-blue-700 dark:text-blue-400'
                                      : openMeta.tone === 'amber'
                                        ? 'text-amber-700 dark:text-amber-400'
                                        : 'text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                {openMeta.label}
                              </span>
                              <span aria-hidden="true">·</span>
                            </>
                          ) : item.type === 'click' || item.type === 'reply' ? (
                            <>
                              <span
                                title={item.viewConfidenceReason}
                                className="font-medium text-emerald-700 dark:text-emerald-400"
                              >
                                Confirmed client
                              </span>
                              <span aria-hidden="true">·</span>
                            </>
                          ) : null}
                          <span>{item.client}</span>
                          {item.type !== 'reply' && item.type !== 'bounce' && item.type !== 'rate_limit' && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{item.device}</span>
                            </>
                          )}
                          {item.isTest && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>Test</span>
                            </>
                          )}
                        </div>
                      </div>
                      <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0 pt-0.5">
                        {formatRelativeTime(item.timestamp)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </motion.section>

        {/* Sending Quota, Deliverability & Quick Actions */}
        <motion.section
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.28, delay: 0.12, ease: [0.16, 1, 0.3, 1] }}
          className="lg:col-span-5 surface-card rounded-2xl divide-y divide-slate-200/80 dark:divide-slate-800/80 overflow-hidden"
        >
          {/* Live Gmail Sending Quota & Delivery Status */}
          <div className="p-5 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-2">
                <Gauge className="w-4 h-4 text-blue-700 dark:text-blue-400 shrink-0" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Sending quota &amp; delivery
                </h2>
              </div>
              {gmailQuota && (
                <span
                  className={`text-[11px] font-mono tabular-nums font-medium ${
                    gmailQuota.recentLimitBounce
                      ? 'text-red-600 dark:text-red-400'
                      : quotaPct >= 75
                        ? 'text-amber-700 dark:text-amber-400'
                        : 'text-emerald-700 dark:text-emerald-400'
                  }`}
                >
                  {gmailQuota.recentLimitBounce
                    ? 'Limit hit'
                    : quotaPct >= 75
                      ? 'Near limit'
                      : 'Healthy'}
                </span>
              )}
            </div>

            {gmailQuota ? (
              <div className="space-y-3">
                {!gmailConnected && (
                  <div className="flex items-center justify-between gap-2 text-[11px] text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 rounded-lg px-3 py-2">
                    <span className="leading-snug">
                      {gmailLastSyncedAt
                        ? `Last synced ${formatRelativeTime(gmailLastSyncedAt)} · Google OAuth refreshes hourly`
                        : 'Google OAuth session expired (1h limit)'}
                    </span>
                    <button
                      type="button"
                      onClick={() => void onConnectGmail()}
                      className="font-semibold text-amber-950 dark:text-amber-200 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Re-sync
                    </button>
                  </div>
                )}
                {gmailSyncError && gmailConnected && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 rounded-md px-2.5 py-1.5 leading-relaxed">
                    {gmailSyncError}
                  </p>
                )}
                <div className="space-y-1.5">
                  <div className="flex items-baseline justify-between text-xs">
                    <span className="text-slate-600 dark:text-slate-400">
                      Last 24 hours ({gmailQuota.isWorkspaceAccount ? 'Workspace' : 'Gmail'})
                    </span>
                    <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                      {gmailQuota.sentLast24h} / {gmailQuota.dailyLimit}
                    </span>
                  </div>
                  <div className="h-2 w-full bg-slate-100 dark:bg-slate-800 rounded-xs overflow-hidden">
                    <motion.div
                      initial={{ scaleX: 0 }}
                      animate={{ scaleX: Math.max(quotaRatio, gmailQuota.sentLast24h > 0 ? 0.02 : 0) }}
                      transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
                      className={`h-full w-full origin-left ${
                        gmailQuota.recentLimitBounce || quotaPct >= 85
                          ? 'bg-red-600 dark:bg-red-500'
                          : quotaPct >= 65
                            ? 'bg-amber-500'
                            : 'bg-blue-700 dark:bg-blue-500'
                      }`}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 divide-x divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg text-center">
                  <div className="py-2 px-2">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">Last hour</p>
                    <p className="mt-0.5 text-sm font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
                      {gmailQuota.sentLast1h}
                    </p>
                  </div>
                  <div className="py-2 px-2">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">Bounced</p>
                    <p
                      className={`mt-0.5 text-sm font-semibold font-mono tabular-nums ${
                        totalFailed > 0
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-slate-900 dark:text-white'
                      }`}
                    >
                      {totalFailed}
                    </p>
                  </div>
                  <div className="py-2 px-2">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">Not sent</p>
                    <p
                      className={`mt-0.5 text-sm font-semibold font-mono tabular-nums ${
                        metrics.notSentCount > 0
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-slate-900 dark:text-white'
                      }`}
                    >
                      {metrics.notSentCount}
                    </p>
                  </div>
                </div>
              </div>
            ) : gmailConnected ? (
              <div className="bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5 space-y-2.5">
                {gmailSyncError ? (
                  <>
                    <p className="text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
                      {gmailSyncError}
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      {/not enabled|gmail api/i.test(gmailSyncError) && FIREBASE_PROJECT_ID && (
                        <a
                          href={`https://console.cloud.google.com/apis/library/gmail.googleapis.com?project=${encodeURIComponent(FIREBASE_PROJECT_ID)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn-primary-polish inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white rounded-lg whitespace-nowrap"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          Enable Gmail API (1-Click)
                        </a>
                      )}
                      <button
                        type="button"
                        disabled={syncingReplies}
                        onClick={() => void onSyncReplies()}
                        className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 rounded-md whitespace-nowrap cursor-pointer"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${syncingReplies ? 'animate-spin' : ''}`} />
                        {syncingReplies ? 'Syncing...' : 'Retry Sync'}
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="flex items-center gap-2.5 text-xs text-slate-600 dark:text-slate-300">
                    <RefreshCw className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 animate-spin shrink-0" />
                    <span>Gmail connected — checking sent emails, bounces, and 24-hour quota...</span>
                  </div>
                )}
              </div>
            ) : (
              <div className="bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5 space-y-2.5">
                {gmailSyncError && (
                  <p className="text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 rounded-md px-2.5 py-2 leading-relaxed">
                    {gmailSyncError}
                  </p>
                )}
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {gmailPreviouslyLinked
                    ? 'Your Google browser session expired after 60 minutes. Click once to refresh live bounce, quota, and reply tracking.'
                    : 'Connect Gmail to verify whether every tracked email actually sent, catch 5.7.1 bounces automatically, and monitor your 24-hour Gmail sending limit in real time.'}
                </p>
                <button
                  type="button"
                  onClick={() => void onConnectGmail()}
                  className="btn-primary-polish inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white rounded-lg whitespace-nowrap cursor-pointer"
                >
                  {gmailPreviouslyLinked ? (
                    <RefreshCw className="w-3.5 h-3.5" />
                  ) : (
                    <Mail className="w-3.5 h-3.5" />
                  )}
                  {gmailPreviouslyLinked ? 'Re-sync Gmail Session' : 'Connect Gmail Delivery Monitor'}
                </button>
              </div>
            )}
          </div>

          {/* Delivery Protection & Tracking Domain */}
          <div className="p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5">
                <Shield className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400 shrink-0" />
                <h3 className="text-xs font-semibold text-slate-900 dark:text-white">Delivery protection</h3>
              </div>
              <span
                className={`text-[11px] font-mono font-medium ${
                  safeMode
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : usingSharedHost
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-emerald-700 dark:text-emerald-400'
                }`}
              >
                {safeMode ? 'No Pixel · Max Inbox' : 'Stealth 2×2 PNG'}
              </span>
            </div>

            {/* 1-Click Delivery Mode Switch (zero API key change) */}
            <div
              role="group"
              aria-label="Tracking delivery mode"
              className="grid grid-cols-2 p-0.5 bg-slate-100 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 rounded-lg"
            >
              <button
                type="button"
                disabled={togglingSafeMode}
                aria-pressed={!safeMode}
                onClick={() => void handleSwitchMode(false)}
                className={`px-2.5 py-1.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60 ${
                  !safeMode
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Stealth 2×2 PNG
              </button>
              <button
                type="button"
                disabled={togglingSafeMode}
                aria-pressed={safeMode}
                onClick={() => void handleSwitchMode(true)}
                className={`px-2.5 py-1.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60 ${
                  safeMode
                    ? 'bg-emerald-600 dark:bg-emerald-500 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Safe Mode (No Pixel)
              </button>
            </div>

            {safeMode ? (
              <div className="flex items-start gap-2 text-xs text-emerald-800 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/60 rounded-lg px-3 py-2.5 leading-relaxed">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>
                  Safe Mode active — emails send with zero tracking pixel and unwrapped links, stopping Gmail blocks
                  immediately while still logging every send, shift, and reply. No new API key needed.
                </span>
              </div>
            ) : (
              <>
                <code className="block font-mono text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 break-all">
                  {data.config.effectiveBaseUrl}
                </code>
                {usingSharedHost ? (
                  <div className="flex items-start justify-between gap-3 text-xs text-amber-800 dark:text-amber-300">
                    <span className="leading-relaxed">
                      Shared <span className="font-mono">vercel.app</span> host. Switch to{' '}
                      <span className="font-semibold">Safe Mode</span> above if emails get blocked, or add a custom
                      subdomain.
                    </span>
                    <button
                      type="button"
                      onClick={() => onNavigate('muse')}
                      className="font-semibold text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Configure
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Custom tracking domain active</span>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Quick Actions */}
          <div className="p-5 space-y-2.5">
            <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">Quick actions</h3>
            <div className="divide-y divide-slate-200/80 dark:divide-slate-800/80 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              <button
                type="button"
                onClick={() => onNavigate('insights')}
                className="w-full flex items-center justify-between px-3.5 py-2.5 text-left text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <Flame className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  Hot leads &amp; campaign insights
                  {hotLeadsCount > 0 && (
                    <span className="text-[11px] font-mono tabular-nums text-amber-700 dark:text-amber-400 font-semibold">
                      ({hotLeadsCount})
                    </span>
                  )}
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              </button>
              <button
                type="button"
                onClick={onOpenSelfViewBlocker}
                className="w-full flex items-center justify-between px-3.5 py-2.5 text-left text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <ShieldCheck className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400 shrink-0" />
                  Install Gmail Self-View Blocker
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('muse')}
                className="w-full flex items-center justify-between px-3.5 py-2.5 text-left text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <Plug className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                  Muse AI API keys &amp; domain settings
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              </button>
              <button
                type="button"
                onClick={onExportCsv}
                className="w-full flex items-center justify-between px-3.5 py-2.5 text-left text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <Download className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                  Export delivery &amp; tracking ledger (CSV)
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              </button>
            </div>
          </div>
        </motion.section>
      </div>
    </div>
  );
}
