import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  CornerUpLeft,
  Download,
  Eye,
  Mail,
  MousePointerClick,
  Plug,
  Plus,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type { DashboardPayload } from '../types';
import { formatRelativeTime } from '../lib/format';

interface OverviewViewProps {
  data: DashboardPayload;
  gmailConnected: boolean;
  syncingReplies: boolean;
  onConnectGmail: () => Promise<void>;
  onSyncReplies: () => Promise<void>;
  onOpenSelfViewBlocker: () => void;
  onNavigate: (tab: 'overview' | 'emails' | 'create' | 'muse' | 'links') => void;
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
  syncingReplies,
  onConnectGmail,
  onSyncReplies,
  onOpenSelfViewBlocker,
  onNavigate,
  onSelectEmail,
  onExportCsv,
}: OverviewViewProps) {
  const { metrics, dailySeries, recentActivity } = data;
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);

  const maxDayValue = useMemo(
    () => Math.max(4, ...dailySeries.map((d) => Math.max(d.opens, d.clicks))),
    [dailySeries]
  );

  const activeDay = hoveredIndex !== null ? dailySeries[hoveredIndex] : null;
  const usingSharedHost = isSharedVercelHost(data.config.effectiveBaseUrl);

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <section
        aria-label="Key tracking metrics"
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800">
          <div className="p-5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Tracked emails</p>
            <p className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-white font-mono tabular-nums">
              {metrics.totalTracked}
            </p>
            <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
              Across {data.campaigns.length} {data.campaigns.length === 1 ? 'campaign' : 'campaigns'}
            </p>
          </div>

          <div className="p-5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Unique opens</p>
            <div className="mt-2 flex items-baseline gap-2.5">
              <p className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-white font-mono tabular-nums">
                {metrics.openedEmails}
              </p>
              <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400 font-mono tabular-nums">
                {metrics.openRate.toFixed(1)}%
              </span>
            </div>
            <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {metrics.totalViews} total views
            </p>
          </div>

          <div className="p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Replies received</p>
              {gmailConnected ? (
                <button
                  type="button"
                  disabled={syncingReplies}
                  onClick={() => void onSyncReplies()}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className={`w-3 h-3 ${syncingReplies ? 'animate-spin' : ''}`} />
                  {syncingReplies ? 'Syncing' : 'Sync'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void onConnectGmail()}
                  className="text-[11px] font-medium text-blue-700 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 cursor-pointer"
                >
                  Connect Gmail
                </button>
              )}
            </div>
            <div className="mt-2 flex items-baseline gap-2.5">
              <p className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-white font-mono tabular-nums">
                {metrics.repliedEmails}
              </p>
              <span className="text-xs font-medium text-violet-700 dark:text-violet-400 font-mono tabular-nums">
                {metrics.replyRate.toFixed(1)}%
              </span>
            </div>
            <div className="mt-2.5 h-1 w-full bg-slate-100 dark:bg-slate-800 rounded-xs overflow-hidden">
              <div
                className="h-full bg-violet-600 dark:bg-violet-500 transition-all duration-300"
                style={{ width: `${Math.min(100, metrics.replyRate)}%` }}
              />
            </div>
          </div>

          <div className="p-5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Link clicks</p>
            <div className="mt-2 flex items-baseline gap-2.5">
              <p className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-white font-mono tabular-nums">
                {metrics.totalClicks}
              </p>
              <span className="text-xs font-medium text-blue-700 dark:text-blue-400 font-mono tabular-nums">
                {metrics.clickRate.toFixed(1)}% CTR
              </span>
            </div>
            <div className="mt-2.5 h-1 w-full bg-slate-100 dark:bg-slate-800 rounded-xs overflow-hidden">
              <div
                className="h-full bg-blue-700 dark:bg-blue-500 transition-all duration-300"
                style={{ width: `${Math.min(100, metrics.clickRate)}%` }}
              />
            </div>
          </div>
        </div>
      </section>

      {/* Onboarding Banner when no emails tracked yet */}
      {metrics.totalTracked === 0 && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6">
          <div className="max-w-3xl">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white text-balance">
              Track opens, clicks, and replies on outreach emails sent through Muse AI
            </h2>
            <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              BeaconMail generates deliverability-safe 2×2 transparent PNG trackers and redirect links via REST API,
              logging recipient opens and clicks in real time without browser extensions.
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => onNavigate('create')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Create First Tracker
              </button>
              <button
                type="button"
                onClick={() => onNavigate('muse')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700/80 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plug className="w-3.5 h-3.5" />
                Connect Muse AI
              </button>
            </div>
          </div>
        </section>
      )}

      {/* 14-Day Engagement Chart */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">14-day engagement</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Daily pixel opens and tracked link clicks
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-300">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 bg-blue-700 dark:bg-blue-500 rounded-[2px] inline-block" aria-hidden="true" />
              Opens
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 bg-emerald-600 dark:bg-emerald-500 rounded-[2px] inline-block" aria-hidden="true" />
              Clicks
            </span>
            <span className="font-mono tabular-nums text-slate-700 dark:text-slate-200 border-l border-slate-200 dark:border-slate-700 pl-3 min-w-[170px] text-right">
              {activeDay
                ? `${activeDay.label}: ${activeDay.opens} opens · ${activeDay.clicks} clicks`
                : `Peak: ${maxDayValue} events/day`}
            </span>
          </div>
        </div>

        <div className="mt-5 relative">
          {/* Subtle horizontal gridlines */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-2 bottom-6 flex flex-col justify-between"
          >
            <div className="border-t border-dashed border-slate-200/80 dark:border-slate-800" />
            <div className="border-t border-dashed border-slate-200/80 dark:border-slate-800" />
            <div className="border-t border-slate-200 dark:border-slate-800" />
          </div>

          <div className="relative grid grid-cols-14 gap-1.5 sm:gap-2 items-end h-40 pt-2">
            {dailySeries.map((day, idx) => {
              const openHeight = Math.round((day.opens / maxDayValue) * 100);
              const clickHeight = Math.round((day.clicks / maxDayValue) * 100);
              const isHovered = hoveredIndex === idx;
              return (
                <div
                  key={day.date}
                  onMouseEnter={() => setHoveredIndex(idx)}
                  onMouseLeave={() => setHoveredIndex(null)}
                  className={`flex flex-col items-center h-full justify-end rounded-xs px-0.5 transition-colors ${
                    isHovered ? 'bg-slate-100/80 dark:bg-slate-800/60' : ''
                  }`}
                >
                  <div className="w-full flex items-end justify-center gap-1 h-28">
                    <div
                      title={`${day.label}: ${day.opens} opens`}
                      className="w-2.5 bg-blue-700 dark:bg-blue-500 rounded-t-[2px] transition-all duration-150"
                      style={{
                        height: day.opens > 0 ? `${Math.max(8, openHeight)}%` : '2px',
                        opacity: day.opens > 0 ? 1 : 0.18,
                      }}
                    />
                    <div
                      title={`${day.label}: ${day.clicks} clicks`}
                      className="w-2.5 bg-emerald-600 dark:bg-emerald-500 rounded-t-[2px] transition-all duration-150"
                      style={{
                        height: day.clicks > 0 ? `${Math.max(8, clickHeight)}%` : '2px',
                        opacity: day.clicks > 0 ? 1 : 0.18,
                      }}
                    />
                  </div>
                  <span className="mt-2 text-[10px] sm:text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    {idx % 2 === 0 || idx === dailySeries.length - 1 ? day.label.replace(' ', '\u00A0') : ''}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Bottom 2-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Live Activity Feed */}
        <section className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Recent activity</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Live opens, clicks, and Gmail replies
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('emails')}
              className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              All emails
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {recentActivity.length === 0 ? (
            <div className="px-6 py-12 text-center">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                No recipient events yet
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                Opens, link clicks, and replies appear here as soon as recipients engage with tracked emails.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-200 dark:divide-slate-800">
              {recentActivity.slice(0, 10).map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => onSelectEmail(item.emailId)}
                    className="w-full text-left px-5 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors flex items-start justify-between gap-3 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs sm:text-sm">
                        {item.type === 'reply' ? (
                          <CornerUpLeft className="w-3.5 h-3.5 text-violet-700 dark:text-violet-400 shrink-0" />
                        ) : item.type === 'click' ? (
                          <MousePointerClick className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400 shrink-0" />
                        ) : (
                          <Eye className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
                        )}
                        <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                          {item.type === 'reply' ? item.replyFrom || item.recipient : item.recipient}
                        </span>
                        <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                        <span
                          className={
                            item.type === 'reply'
                              ? 'text-violet-700 dark:text-violet-400 font-medium whitespace-nowrap'
                              : item.type === 'click'
                                ? 'text-blue-700 dark:text-blue-400 font-medium whitespace-nowrap'
                                : 'text-emerald-700 dark:text-emerald-400 font-medium whitespace-nowrap'
                          }
                        >
                          {item.type === 'reply'
                            ? 'Replied'
                            : item.type === 'click'
                              ? 'Clicked'
                              : 'Opened'}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300 truncate">
                        {item.type === 'reply' && item.replySnippet
                          ? `“${item.replySnippet}”`
                          : `${item.subject}${item.linkLabel ? ` — ${item.linkLabel}` : ''}`}
                      </p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500 dark:text-slate-400">
                        <span>{item.client}</span>
                        {item.type !== 'reply' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{item.device}</span>
                          </>
                        )}
                        {item.isProxy && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-amber-700 dark:text-amber-400">Image proxy</span>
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
              ))}
            </ul>
          )}
        </section>

        {/* Deliverability & Quick Actions */}
        <section className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-200 dark:divide-slate-800">
          <div className="p-5 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Deliverability &amp; tracker health
              </h2>
              <span className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400 font-medium">
                Stealth 2×2 PNG
              </span>
            </div>

            <div className="space-y-1.5">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Active tracking domain</p>
              <code className="block font-mono text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 break-all">
                {data.config.effectiveBaseUrl}
              </code>
            </div>

            {usingSharedHost ? (
              <div className="flex items-start gap-2.5 bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/70 rounded-md p-3 text-xs text-amber-950 dark:text-amber-100">
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-medium leading-snug">
                    Running on a shared host — custom domain recommended for Microsoft 365 outreach
                  </p>
                  <p className="text-[11px] text-amber-900/85 dark:text-amber-200/85 leading-relaxed">
                    Stealth PNG markup is active now. For maximum cold-email deliverability, add a custom subdomain in
                    Muse Connect — Muse AI updates automatically with zero reconnect.
                  </p>
                  <button
                    type="button"
                    onClick={() => onNavigate('muse')}
                    className="inline-flex items-center gap-1 pt-0.5 text-xs font-semibold text-amber-900 dark:text-amber-300 hover:underline cursor-pointer"
                  >
                    Set custom tracking domain
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Custom tracking domain active — optimal inbox reputation</span>
              </div>
            )}
          </div>

          <div className="p-5 space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Quick actions
            </h3>
            <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden">
              {!gmailConnected && (
                <button
                  type="button"
                  onClick={() => void onConnectGmail()}
                  className="w-full flex items-center justify-between px-3.5 py-2.5 text-left text-xs font-medium text-violet-700 dark:text-violet-300 bg-violet-50/50 dark:bg-violet-500/10 hover:bg-violet-50 dark:hover:bg-violet-500/15 transition-colors cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2">
                    <Mail className="w-3.5 h-3.5 shrink-0" />
                    Connect Gmail to track client replies
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                </button>
              )}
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
                  Export tracking ledger (CSV)
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
