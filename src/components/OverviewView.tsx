import { useState } from 'react';
import {
  ArrowRight,
  CornerUpLeft,
  ExternalLink,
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

  const maxDayValue = Math.max(
    4,
    ...dailySeries.map((d) => Math.max(d.opens, d.clicks, d.sent))
  );

  const activeDay = hoveredIndex !== null ? dailySeries[hoveredIndex] : null;

  return (
    <div className="space-y-8">
      {/* KPI Strip */}
      <section
        aria-label="Key tracking metrics"
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800">
          <div className="p-5 lg:p-6">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Tracked emails</p>
            <p className="mt-2.5 text-3xl font-semibold tracking-tight text-slate-900 dark:text-white font-mono tabular-nums">
              {metrics.totalTracked}
            </p>
            <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
              Across {data.campaigns.length} {data.campaigns.length === 1 ? 'campaign' : 'campaigns'}
            </p>
          </div>

          <div className="p-5 lg:p-6">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Unique opens</p>
            <div className="mt-2.5 flex items-baseline gap-2.5">
              <p className="text-3xl font-semibold tracking-tight text-slate-900 dark:text-white font-mono tabular-nums">
                {metrics.openedEmails}
              </p>
              <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400 font-mono tabular-nums">
                {metrics.openRate.toFixed(1)}% rate
              </span>
            </div>
            <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {metrics.totalViews} total views
            </p>
          </div>

          <div className="p-5 lg:p-6">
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
                  {syncingReplies ? 'Checking' : 'Check'}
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
            <div className="mt-2.5 flex items-baseline gap-2.5">
              <p className="text-3xl font-semibold tracking-tight text-slate-900 dark:text-white font-mono tabular-nums">
                {metrics.repliedEmails}
              </p>
              <span className="text-xs font-medium text-violet-700 dark:text-violet-400 font-mono tabular-nums">
                {metrics.replyRate.toFixed(1)}% reply rate
              </span>
            </div>
            <div className="mt-2.5 h-1 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
              <div
                className="h-full bg-violet-600 dark:bg-violet-500 transition-all duration-300"
                style={{ width: `${Math.min(100, metrics.replyRate)}%` }}
              />
            </div>
          </div>

          <div className="p-5 lg:p-6">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Tracked link clicks</p>
            <div className="mt-2.5 flex items-baseline gap-2.5">
              <p className="text-3xl font-semibold tracking-tight text-slate-900 dark:text-white font-mono tabular-nums">
                {metrics.totalClicks}
              </p>
              <span className="text-xs font-medium text-blue-700 dark:text-blue-400 font-mono tabular-nums">
                {metrics.clickRate.toFixed(1)}% CTR
              </span>
            </div>
            <div className="mt-2.5 h-1 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
              <div
                className="h-full bg-blue-700 dark:bg-blue-500 transition-all duration-300"
                style={{ width: `${Math.min(100, metrics.clickRate)}%` }}
              />
            </div>
          </div>
        </div>
      </section>

      {/* Empty State Banner when no emails tracked yet */}
      {metrics.totalTracked === 0 && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6 lg:p-8">
          <div className="max-w-3xl">
            <h2 className="text-xl font-semibold text-slate-900 dark:text-white text-balance">
              Track opens and clicks on emails sent through Muse AI
            </h2>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Streak CRM relies on a Gmail Chrome extension, so it misses emails sent directly by Muse AI.
              BeaconMail generates standard 1×1 transparent tracking pixels and tracked links—plus a REST API connector—so
              every email Muse AI sends logs real views and clicks here in real time.
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => onNavigate('create')}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Create First Tracker
              </button>
              <button
                type="button"
                onClick={() => onNavigate('muse')}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700/80 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plug className="w-4 h-4" />
                Connect Muse AI Automatically
              </button>
            </div>
          </div>

          <div className="mt-8 pt-6 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-3 gap-6">
            <div>
              <p className="text-xs font-mono text-slate-500 dark:text-slate-400">01. Generate pixel</p>
              <h3 className="mt-1 text-sm font-semibold text-slate-900 dark:text-slate-100">Manual or API-triggered</h3>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Create a pixel here in seconds, batch-generate a campaign CSV, or let Muse AI call your personal connector API automatically.
              </p>
            </div>
            <div>
              <p className="text-xs font-mono text-slate-500 dark:text-slate-400">02. Send via Muse AI</p>
              <h3 className="mt-1 text-sm font-semibold text-slate-900 dark:text-slate-100">Works with any inbox</h3>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Embed the 1×1 HTML image tag and optional tracked links into Muse AI&apos;s email draft—no browser extension required.
              </p>
            </div>
            <div>
              <p className="text-xs font-mono text-slate-500 dark:text-slate-400">03. Measure real engagement</p>
              <h3 className="mt-1 text-sm font-semibold text-slate-900 dark:text-slate-100">Views, clients, and clicks</h3>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Hear a live alert chime as recipients open emails, inspect client/proxy details, and export CSV anytime.
              </p>
            </div>
          </div>
        </section>
      )}

      {/* 14-Day Activity Chart */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">14-day engagement timeline</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Daily email pixel opens and tracked link clicks across all campaigns
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-5 text-xs text-slate-600 dark:text-slate-300">
            <span className="inline-flex items-center gap-2">
              <span className="w-2.5 h-2.5 bg-blue-700 dark:bg-blue-500 rounded-xs inline-block" aria-hidden="true" />
              Opens
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="w-2.5 h-2.5 bg-emerald-600 dark:bg-emerald-500 rounded-xs inline-block" aria-hidden="true" />
              Clicks
            </span>
            {activeDay && (
              <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100 border-l border-slate-200 dark:border-slate-700 pl-4">
                {activeDay.label}: {activeDay.opens} opens · {activeDay.clicks} clicks
              </span>
            )}
          </div>
        </div>

        <div className="mt-6">
          <div className="grid grid-cols-14 gap-2 items-end h-44 pt-4">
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
                    isHovered ? 'bg-slate-50 dark:bg-slate-800/60' : ''
                  }`}
                >
                  <div className="w-full flex items-end justify-center gap-1 h-32">
                    <div
                      title={`${day.label}: ${day.opens} opens`}
                      className="w-2.5 bg-blue-700 dark:bg-blue-500 rounded-t-xs transition-opacity"
                      style={{
                        height: day.opens > 0 ? `${Math.max(8, openHeight)}%` : '2px',
                        opacity: day.opens > 0 ? 1 : 0.2,
                      }}
                    />
                    <div
                      title={`${day.label}: ${day.clicks} clicks`}
                      className="w-2.5 bg-emerald-600 dark:bg-emerald-500 rounded-t-xs transition-opacity"
                      style={{
                        height: day.clicks > 0 ? `${Math.max(8, clickHeight)}%` : '2px',
                        opacity: day.clicks > 0 ? 1 : 0.2,
                      }}
                    />
                  </div>
                  <span className="mt-2 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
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
        <section className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">Recent recipient activity</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Real-time pixel loads and link redirects
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('emails')}
              className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              View all emails
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {recentActivity.length === 0 ? (
            <div className="px-6 py-12 text-center">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                No open or click events recorded yet
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Once a recipient opens an email containing your tracking pixel—or you run a live verification test—each event appears here immediately.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-200 dark:divide-slate-800">
              {recentActivity.slice(0, 10).map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => onSelectEmail(item.emailId)}
                    className="w-full text-left px-6 py-3.5 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors flex items-start justify-between gap-4 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-sm">
                        {item.type === 'reply' ? (
                          <CornerUpLeft className="w-4 h-4 text-violet-700 dark:text-violet-400 shrink-0" />
                        ) : item.type === 'click' ? (
                          <MousePointerClick className="w-4 h-4 text-blue-700 dark:text-blue-400 shrink-0" />
                        ) : (
                          <Eye className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                        )}
                        <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                          {item.type === 'reply' ? item.replyFrom || item.recipient : item.recipient}
                        </span>
                        <span className="text-slate-400 dark:text-slate-600" aria-hidden="true">·</span>
                        <span
                          className={
                            item.type === 'reply'
                              ? 'text-violet-700 dark:text-violet-400 font-medium'
                              : item.type === 'click'
                                ? 'text-blue-700 dark:text-blue-400 font-medium'
                                : 'text-emerald-700 dark:text-emerald-400 font-medium'
                          }
                        >
                          {item.type === 'reply'
                            ? 'Replied to email'
                            : item.type === 'click'
                              ? 'Clicked link'
                              : 'Opened email'}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300 truncate">
                        {item.type === 'reply' && item.replySnippet
                          ? `“${item.replySnippet}”`
                          : `${item.subject}${item.linkLabel ? ` — ${item.linkLabel}` : ''}`}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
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
                            <span className="text-slate-600 dark:text-slate-400">Verification test</span>
                          </>
                        )}
                      </div>
                    </div>
                    <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0 pt-0.5">
                      {formatRelativeTime(item.timestamp)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Muse AI Endpoint Summary */}
        <section className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-200 dark:divide-slate-800">
          <div className="p-6">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">Muse AI connection bridge</h2>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Your active tracking server endpoint receives pixel requests and link redirects from external email clients.
            </p>
            <div className="mt-4">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Active tracking base URL</p>
              <p className="mt-1 font-mono text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 break-all">
                {data.config.effectiveBaseUrl}
              </p>
            </div>
            <div className="mt-4 flex items-center gap-3">
              <button
                type="button"
                onClick={() => onNavigate('muse')}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 cursor-pointer"
              >
                Configure Muse AI API Connector
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="p-6 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Quick actions</h3>
            <div className="space-y-2">
              {!gmailConnected && (
                <button
                  type="button"
                  onClick={() => void onConnectGmail()}
                  className="w-full flex items-center justify-between px-3.5 py-2.5 text-left text-sm text-blue-700 dark:text-blue-400 bg-blue-50/70 dark:bg-blue-500/10 hover:bg-blue-50 dark:hover:bg-blue-500/15 border border-blue-200 dark:border-blue-800/70 rounded-md transition-colors cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2 font-medium">
                    <Mail className="w-4 h-4 shrink-0" />
                    Connect Gmail to track client replies
                  </span>
                  <ArrowRight className="w-4 h-4 shrink-0" />
                </button>
              )}
              <button
                type="button"
                onClick={onOpenSelfViewBlocker}
                className="w-full flex items-center justify-between px-3.5 py-2.5 text-left text-sm text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70 border border-slate-200 dark:border-slate-800 rounded-md transition-colors cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-blue-700 dark:text-blue-400 shrink-0" />
                  Install permanent Gmail Self-View Blocker
                </span>
                <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('create')}
                className="w-full flex items-center justify-between px-3.5 py-2.5 text-left text-sm text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70 border border-slate-200 dark:border-slate-800 rounded-md transition-colors cursor-pointer"
              >
                <span>Generate single or batch tracking pixels</span>
                <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
              </button>
              <button
                type="button"
                onClick={onExportCsv}
                className="w-full flex items-center justify-between px-3.5 py-2.5 text-left text-sm text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70 border border-slate-200 dark:border-slate-800 rounded-md transition-colors cursor-pointer"
              >
                <span>Export tracking ledger to CSV (Streak / Sheets)</span>
                <ExternalLink className="w-4 h-4 text-slate-400 shrink-0" />
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
