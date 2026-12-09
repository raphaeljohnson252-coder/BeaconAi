import { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Clock,
  Copy,
  Flame,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import type { TrackedEmailComputed } from '../types';
import { copyToClipboard, formatRelativeTime } from '../lib/format';
import { formatShiftShortName } from '../lib/shifts';
import { AnimatedCounter } from './AnimatedCounter';

interface InsightsViewProps {
  emails: TrackedEmailComputed[];
  onSelectEmail: (emailId: string) => void;
  onInspectCampaign: (campaign: string) => void;
}

type QueueTab = 'hot' | 'overdue' | 'bounced';
type HourMetric = 'opens' | 'sent';
type CampaignSort = 'sent' | 'openRate' | 'replyRate' | 'clicks';

const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;
const LAGOS_OFFSET_MS = 60 * 60 * 1000; // Africa/Lagos is permanently UTC+1 (no DST)

function getLagosHour(iso: string): number | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms + LAGOS_OFFSET_MS).getUTCHours();
}

function formatHourLabel(hour: number): string {
  const period = hour >= 12 ? 'PM' : 'AM';
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12}:00 ${period}`;
}

function isDayShiftHour(hour: number): boolean {
  return hour >= 15 && hour < 18;
}

function isNightShiftHour(hour: number): boolean {
  return hour >= 23 || hour < 2;
}

export function InsightsView({
  emails,
  onSelectEmail,
  onInspectCampaign,
}: InsightsViewProps) {
  const [queueTab, setQueueTab] = useState<QueueTab>('hot');
  const [hourMetric, setHourMetric] = useState<HourMetric>('opens');
  const [hoveredHour, setHoveredHour] = useState<number | null>(null);
  const [campaignSort, setCampaignSort] = useState<CampaignSort>('sent');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const nowMs = Date.now();

  // 1. Smart Follow-Up Queues
  const { hotLeads, overdueFollowUps, bouncedList } = useMemo(() => {
    const hot: Array<{ email: TrackedEmailComputed; score: number }> = [];
    const overdue: TrackedEmailComputed[] = [];
    const bounced: TrackedEmailComputed[] = [];

    for (const email of emails) {
      const isFailed =
        email.delivery.status === 'bounced' || email.delivery.status === 'rate_limited';
      if (isFailed) {
        bounced.push(email);
        continue;
      }
      if (email.delivery.status === 'not_sent') continue;

      if (email.replyCount === 0) {
        const realOpenCount = email.confirmedOpenCount + email.likelyOpenCount;
        // Hot lead: clicked a link OR 2+ confirmed/likely client opens (excludes Apple/proxy auto-preloads)
        if (email.totalClickCount > 0 || realOpenCount >= 2) {
          const score =
            email.totalClickCount * 5 +
            email.confirmedOpenCount * 3 +
            email.likelyOpenCount * 2;
          hot.push({ email, score });
        } else {
          // Overdue follow-up: sent 3+ days ago with 0 replies
          const createdMs = Date.parse(email.createdAt);
          if (Number.isFinite(createdMs) && nowMs - createdMs >= THREE_DAYS_MS) {
            overdue.push(email);
          }
        }
      }
    }

    hot.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return Date.parse(b.email.lastOpenedAt || b.email.createdAt) - Date.parse(a.email.lastOpenedAt || a.email.createdAt);
    });

    overdue.sort((a, b) => {
      // Prioritize opened-once overdue leads first, then oldest
      if (b.validOpenCount !== a.validOpenCount) return b.validOpenCount - a.validOpenCount;
      return Date.parse(a.createdAt) - Date.parse(b.createdAt);
    });

    bounced.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

    return {
      hotLeads: hot.map((item) => item.email),
      overdueFollowUps: overdue,
      bouncedList: bounced,
    };
  }, [emails, nowMs]);

  const activeQueue =
    queueTab === 'hot' ? hotLeads : queueTab === 'overdue' ? overdueFollowUps : bouncedList;

  // 2. 24-Hour Lagos (WAT) Engagement Breakdown
  const hourlyStats = useMemo(() => {
    const buckets = Array.from({ length: 24 }, (_, hour) => ({
      hour,
      sent: 0,
      opens: 0,
      clicks: 0,
      openedEmails: 0,
    }));

    for (const email of emails) {
      const sendHour = getLagosHour(email.createdAt);
      if (sendHour !== null) {
        buckets[sendHour].sent += 1;
        if (email.validOpenCount > 0) {
          buckets[sendHour].openedEmails += 1;
        }
      }
      for (const ev of email.opens) {
        if (ev.isSelfPreview || ev.isTest || ev.confidence === 'auto') continue;
        const h = getLagosHour(ev.timestamp);
        if (h !== null) buckets[h].opens += 1;
      }
      for (const lnk of email.links) {
        for (const cl of lnk.clicks) {
          const h = getLagosHour(cl.timestamp);
          if (h !== null) buckets[h].clicks += 1;
        }
      }
    }
    return buckets;
  }, [emails]);

  const peakHour = useMemo(() => {
    let best = hourlyStats[0];
    for (const b of hourlyStats) {
      if (b.opens > best.opens) best = b;
    }
    return best && best.opens > 0 ? best : null;
  }, [hourlyStats]);

  const maxHourVal = useMemo(() => {
    const vals = hourlyStats.map((b) => (hourMetric === 'opens' ? b.opens : b.sent));
    return Math.max(1, ...vals);
  }, [hourlyStats, hourMetric]);

  // 3. Campaign Comparison Scorecard
  const campaignRows = useMemo(() => {
    const map = new Map<
      string,
      {
        name: string;
        sent: number;
        daySent: number;
        nightSent: number;
        opened: number;
        totalViews: number;
        clicked: number;
        totalClicks: number;
        replied: number;
        bounced: number;
      }
    >();

    for (const email of emails) {
      const key = email.campaign || 'General Outreach';
      let row = map.get(key);
      if (!row) {
        row = {
          name: key,
          sent: 0,
          daySent: 0,
          nightSent: 0,
          opened: 0,
          totalViews: 0,
          clicked: 0,
          totalClicks: 0,
          replied: 0,
          bounced: 0,
        };
        map.set(key, row);
      }
      row.sent += 1;
      if (email.shift === 'day') row.daySent += 1;
      if (email.shift === 'night') row.nightSent += 1;
      if (email.validOpenCount > 0) row.opened += 1;
      row.totalViews += email.validOpenCount;
      if (email.totalClickCount > 0) row.clicked += 1;
      row.totalClicks += email.totalClickCount;
      if (email.replyCount > 0) row.replied += 1;
      if (email.delivery.status === 'bounced' || email.delivery.status === 'rate_limited') {
        row.bounced += 1;
      }
    }

    const list = Array.from(map.values()).map((r) => ({
      ...r,
      openRate: r.sent > 0 ? (r.opened / r.sent) * 100 : 0,
      clickRate: r.sent > 0 ? (r.clicked / r.sent) * 100 : 0,
      replyRate: r.sent > 0 ? (r.replied / r.sent) * 100 : 0,
      bounceRate: r.sent > 0 ? (r.bounced / r.sent) * 100 : 0,
    }));

    list.sort((a, b) => {
      if (campaignSort === 'openRate') return b.openRate - a.openRate || b.sent - a.sent;
      if (campaignSort === 'replyRate') return b.replyRate - a.replyRate || b.replied - a.replied;
      if (campaignSort === 'clicks') return b.totalClicks - a.totalClicks || b.sent - a.sent;
      return b.sent - a.sent;
    });

    return list;
  }, [emails, campaignSort]);

  const topCampaign = useMemo(() => {
    const eligible = campaignRows.filter((c) => c.sent >= 3);
    const pool = eligible.length > 0 ? eligible : campaignRows;
    if (pool.length === 0) return null;
    return [...pool].sort(
      (a, b) => b.replyRate - a.replyRate || b.openRate - a.openRate || b.sent - a.sent
    )[0];
  }, [campaignRows]);

  async function handleCopy(key: string, text: string) {
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedId(key);
      window.setTimeout(() => setCopiedId((prev) => (prev === key ? null : prev)), 1800);
    }
  }

  const activeHourBucket = hoveredHour !== null ? hourlyStats[hoveredHour] : peakHour;

  return (
    <div className="space-y-6">
      {/* Editorial Header */}
      <div>
        <h2 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 dark:text-white text-balance">
          Insights &amp; follow-up leads
        </h2>
        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
          Warm prospects ready for follow-up, peak Lagos engagement hours, and campaign scorecards.
        </p>
      </div>

      {/* 4 Architectural Summary Metrics */}
      <motion.section
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
        className="surface-card rounded-2xl overflow-hidden"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-px bg-slate-200/80 dark:bg-slate-800/90">
          <button
            type="button"
            onClick={() => setQueueTab('hot')}
            className="flex flex-col justify-between p-4 xl:p-5 text-left bg-white/95 dark:bg-[#0D1422] hover:bg-slate-50/90 dark:hover:bg-slate-800/45 transition-colors min-w-0 cursor-pointer"
          >
            <div className="w-full">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">Hot leads waiting</p>
                <Flame className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              </div>
              <p className="mt-2.5 text-2xl xl:text-3xl leading-none font-semibold tracking-tight text-slate-900 dark:text-white font-mono tabular-nums">
                <AnimatedCounter value={hotLeads.length} />
              </p>
            </div>
            <p className="mt-2.5 text-xs text-slate-500 dark:text-slate-400">
              2+ real opens or link click, no reply yet
            </p>
          </button>

          <button
            type="button"
            onClick={() => setQueueTab('overdue')}
            className="flex flex-col justify-between p-4 xl:p-5 text-left bg-white/95 dark:bg-[#0D1422] hover:bg-slate-50/90 dark:hover:bg-slate-800/45 transition-colors min-w-0 cursor-pointer"
          >
            <div className="w-full">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">Overdue follow-ups</p>
                <Clock className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
              </div>
              <p className="mt-2.5 text-2xl xl:text-3xl leading-none font-semibold tracking-tight text-slate-900 dark:text-white font-mono tabular-nums">
                <AnimatedCounter value={overdueFollowUps.length} />
              </p>
            </div>
            <p className="mt-2.5 text-xs text-slate-500 dark:text-slate-400">
              Sent 3+ days ago with 0 replies
            </p>
          </button>

          <div className="flex flex-col justify-between p-4 xl:p-5 bg-white/95 dark:bg-[#0D1422] min-w-0">
            <div className="w-full">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">Peak open hour (WAT)</p>
                <TrendingUp className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              </div>
              <p className="mt-2.5 text-2xl leading-none font-semibold tracking-tight text-slate-900 dark:text-white font-mono tabular-nums">
                {peakHour ? formatHourLabel(peakHour.hour) : '—'}
              </p>
            </div>
            <p className="mt-2.5 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {peakHour
                ? `${peakHour.opens} opens · ${peakHour.clicks} clicks`
                : 'Appears once opens arrive'}
            </p>
          </div>

          <button
            type="button"
            disabled={!topCampaign}
            onClick={() => topCampaign && onInspectCampaign(topCampaign.name)}
            className="flex flex-col justify-between p-4 xl:p-5 text-left bg-white/95 dark:bg-[#0D1422] hover:bg-slate-50/90 dark:hover:bg-slate-800/45 transition-colors min-w-0 cursor-pointer disabled:cursor-default"
          >
            <div className="w-full">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">Top campaign</p>
                {topCampaign && (
                  <span className="text-[11px] font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-medium whitespace-nowrap shrink-0">
                    {topCampaign.openRate.toFixed(0)}% open
                  </span>
                )}
              </div>
              <p className="mt-2.5 text-base xl:text-lg leading-snug font-semibold tracking-tight text-slate-900 dark:text-white truncate">
                {topCampaign ? topCampaign.name : '—'}
              </p>
            </div>
            <p className="mt-2.5 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {topCampaign
                ? `${topCampaign.sent} sent · ${topCampaign.replied} replies`
                : 'No campaigns yet'}
            </p>
          </button>
        </div>
      </motion.section>

      {/* Follow-Up Priority Queue */}
      <section className="surface-card rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200/80 dark:border-slate-800/80 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Smart follow-up queue
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Prioritized list of prospects to follow up with next — click any row to inspect full activity
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div
              role="tablist"
              aria-label="Follow-up queue filter"
              className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800/90 rounded-lg"
            >
              {(
                [
                  { id: 'hot', label: `Hot leads (${hotLeads.length})` },
                  { id: 'overdue', label: `Overdue 3d+ (${overdueFollowUps.length})` },
                  { id: 'bounced', label: `Bounced (${bouncedList.length})` },
                ] as const
              ).map((tab) => {
                const active = queueTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setQueueTab(tab.id)}
                    className={`relative px-2.5 py-1.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'text-slate-900 dark:text-white'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="insightsQueueTab"
                        transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                        className="absolute inset-0 bg-white dark:bg-slate-900 rounded-md shadow-xs pointer-events-none"
                      />
                    )}
                    <span className="relative z-10 font-mono tabular-nums">{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {activeQueue.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const uniqueEmails = Array.from(
                    new Set(activeQueue.slice(0, 100).map((e) => e.recipient))
                  ).join('\n');
                  void handleCopy(`queue-${queueTab}`, uniqueEmails);
                }}
                className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copiedId === `queue-${queueTab}` ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copiedId === `queue-${queueTab}` ? 'Copied emails' : 'Copy email list'}
              </button>
            )}
          </div>
        </div>

        {activeQueue.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              {queueTab === 'hot'
                ? 'No un-replied hot leads right now'
                : queueTab === 'overdue'
                  ? 'No overdue 3-day follow-ups'
                  : 'Zero bounced emails detected'}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              {queueTab === 'hot'
                ? 'Prospects who open your email 2+ times or click a link without replying appear here automatically.'
                : queueTab === 'overdue'
                  ? 'Emails sent over 3 days ago with no reply will surface here so nothing slips through the cracks.'
                  : 'Connect Gmail to catch 5.7.1 blocks and delivery failures automatically.'}
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
            {activeQueue.slice(0, 15).map((item) => (
              <li
                key={item.id}
                className="px-5 py-3 hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors flex items-center justify-between gap-3"
              >
                <button
                  type="button"
                  onClick={() => onSelectEmail(item.id)}
                  className="min-w-0 flex-1 text-left cursor-pointer"
                >
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs sm:text-sm">
                    {queueTab === 'hot' ? (
                      <Flame className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    ) : queueTab === 'bounced' ? (
                      <AlertTriangle className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0" />
                    ) : (
                      <Clock className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                    )}
                    <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                      {item.recipientName ? `${item.recipientName} · ${item.recipient}` : item.recipient}
                    </span>
                    <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                    <span
                      className={`font-mono tabular-nums text-xs font-medium whitespace-nowrap ${
                        queueTab === 'bounced'
                          ? 'text-red-600 dark:text-red-400'
                          : item.totalClickCount > 0
                            ? 'text-blue-700 dark:text-blue-400'
                            : item.confirmedOpenCount + item.likelyOpenCount > 0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : item.autoPreloadCount > 0
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {queueTab === 'bounced'
                        ? item.delivery.bounce?.smtpCode
                          ? `${item.delivery.status === 'rate_limited' ? 'Rate limit' : 'Blocked'} (${item.delivery.bounce.smtpCode})`
                          : item.delivery.status === 'rate_limited'
                            ? 'Rate limited'
                            : 'Bounced'
                        : item.confirmedOpenCount + item.likelyOpenCount > 0
                          ? `${item.confirmedOpenCount + item.likelyOpenCount} real ${
                              item.confirmedOpenCount + item.likelyOpenCount === 1 ? 'open' : 'opens'
                            }${item.totalClickCount > 0 ? ` · ${item.totalClickCount} clicks` : ''}`
                          : item.autoPreloadCount > 0
                            ? `${item.autoPreloadCount} auto-view`
                            : '0 opens'}
                    </span>
                    {queueTab !== 'bounced' && item.viewConfidence !== 'none' && (
                      <>
                        <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                        <span
                          title={item.viewConfidenceReason}
                          className={`inline-flex items-center gap-1 text-[11px] font-medium whitespace-nowrap ${
                            item.viewConfidence === 'confirmed'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : item.viewConfidence === 'likely'
                                ? 'text-blue-700 dark:text-blue-400'
                                : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {item.viewConfidence === 'confirmed' && (
                            <ShieldCheck className="w-3 h-3 shrink-0" />
                          )}
                          {item.viewConfidenceLabel}
                        </span>
                      </>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300 truncate">
                    {item.subject}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2">
                    <span>{item.campaign}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatShiftShortName(item.shift)}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {item.lastOpenedAt
                        ? `Last opened ${formatRelativeTime(item.lastOpenedAt)}`
                        : `Sent ${formatRelativeTime(item.createdAt)}`}
                    </span>
                  </p>
                </button>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleCopy(item.id, item.recipient)}
                    title={`Copy ${item.recipient}`}
                    aria-label={`Copy ${item.recipient}`}
                    className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors cursor-pointer"
                  >
                    {copiedId === item.id ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectEmail(item.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-500/10 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                  >
                    Inspect
                    <ArrowRight className="w-3 h-3" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Best Time to Send — 24-Hour Lagos (WAT) Activity Heatmap */}
      <section className="surface-card rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200/80 dark:border-slate-800/80">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Best hours to send (Lagos · WAT)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              24-hour distribution highlighting your Day (3–6 PM) and Night (11 PM–2 AM) shift windows
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div
              role="group"
              aria-label="Hourly chart metric"
              className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800/90 rounded-lg"
            >
              {(
                [
                  { id: 'opens', label: 'Opens by hour' },
                  { id: 'sent', label: 'Sends by hour' },
                ] as const
              ).map((opt) => {
                const active = hourMetric === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setHourMetric(opt.id)}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {activeHourBucket && (
              <span className="text-xs font-mono tabular-nums text-slate-700 dark:text-slate-200">
                {formatHourLabel(activeHourBucket.hour)}: {activeHourBucket.opens} opens ·{' '}
                {activeHourBucket.sent} sent
              </span>
            )}
          </div>
        </div>

        {/* 24-Bar Interactive Column Grid */}
        <div className="pt-2">
          <div className="grid grid-cols-12 sm:grid-cols-24 gap-1 items-end h-36">
            {hourlyStats.map((bucket) => {
              const val = hourMetric === 'opens' ? bucket.opens : bucket.sent;
              const pct = val > 0 ? Math.max(8, Math.round((val / maxHourVal) * 100)) : 3;
              const inDay = isDayShiftHour(bucket.hour);
              const inNight = isNightShiftHour(bucket.hour);
              const isHovered = hoveredHour === bucket.hour;

              const barColor =
                val === 0
                  ? 'bg-slate-200/70 dark:bg-slate-800/80'
                  : hourMetric === 'opens'
                    ? inDay
                      ? 'bg-amber-500 dark:bg-amber-400'
                      : inNight
                        ? 'bg-indigo-500 dark:bg-indigo-400'
                        : 'bg-emerald-500 dark:bg-emerald-400'
                    : inDay
                      ? 'bg-amber-500 dark:bg-amber-400'
                      : inNight
                        ? 'bg-indigo-500 dark:bg-indigo-400'
                        : 'bg-blue-600 dark:bg-sky-400';

              return (
                <button
                  key={bucket.hour}
                  type="button"
                  onMouseEnter={() => setHoveredHour(bucket.hour)}
                  onMouseLeave={() => setHoveredHour(null)}
                  onFocus={() => setHoveredHour(bucket.hour)}
                  aria-label={`${formatHourLabel(bucket.hour)} WAT: ${bucket.opens} opens, ${bucket.sent} sent`}
                  className={`group flex flex-col items-center justify-end h-full rounded-t-sm transition-colors cursor-pointer ${
                    inDay
                      ? 'bg-amber-50/70 dark:bg-amber-500/[0.06]'
                      : inNight
                        ? 'bg-indigo-50/70 dark:bg-indigo-500/[0.08]'
                        : ''
                  } ${isHovered ? 'ring-1 ring-blue-500/40' : ''}`}
                >
                  <div className="w-full px-0.5 flex items-end justify-center flex-1">
                    <div
                      style={{ height: `${pct}%` }}
                      className={`w-full rounded-t-[3px] transition-all duration-200 ${barColor} ${
                        isHovered ? 'brightness-110' : 'opacity-90 group-hover:opacity-100'
                      }`}
                    />
                  </div>
                  <span className="mt-1.5 text-[9.5px] font-mono tabular-nums text-slate-400 dark:text-slate-500">
                    {bucket.hour % 3 === 0 ? String(bucket.hour).padStart(2, '0') : ''}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-4 text-[11px] text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-amber-500 inline-block" aria-hidden="true" />
              Day Shift (15:00–18:00 WAT)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-indigo-500 inline-block" aria-hidden="true" />
              Night Shift (23:00–02:00 WAT)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className={`w-2.5 h-2.5 rounded-xs inline-block ${
                  hourMetric === 'opens' ? 'bg-emerald-500' : 'bg-blue-600'
                }`}
                aria-hidden="true"
              />
              Other hours
            </span>
          </div>
        </div>
      </section>

      {/* Campaign Performance Scorecard */}
      <section className="surface-card rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200/80 dark:border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Campaign performance comparison
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Click any campaign to inspect its tracked emails
            </p>
          </div>
          <div
            role="group"
            aria-label="Sort campaigns by"
            className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800/90 rounded-lg self-start sm:self-auto"
          >
            {(
              [
                { id: 'sent', label: 'Volume' },
                { id: 'openRate', label: 'Open %' },
                { id: 'clicks', label: 'Clicks' },
                { id: 'replyRate', label: 'Reply %' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setCampaignSort(opt.id)}
                className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  campaignSort === opt.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {campaignRows.length === 0 ? (
          <div className="px-6 py-10 text-center text-xs text-slate-500 dark:text-slate-400">
            Campaign benchmarks will appear here once you send your first tracked emails.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50/80 dark:bg-slate-950/50 border-b border-slate-200/80 dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-5">Campaign</th>
                  <th className="py-2.5 px-4 text-right">Sent (Day / Night)</th>
                  <th className="py-2.5 px-4 text-right">Open rate</th>
                  <th className="py-2.5 px-4 text-right">Clicks</th>
                  <th className="py-2.5 px-4 text-right">Replies</th>
                  <th className="py-2.5 px-5 text-right">Bounced</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/80 font-mono tabular-nums">
                {campaignRows.map((c) => (
                  <tr
                    key={c.name}
                    onClick={() => onInspectCampaign(c.name)}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                  >
                    <td className="py-3 px-5 font-sans font-medium text-slate-900 dark:text-slate-100 max-w-[220px] truncate">
                      {c.name}
                    </td>
                    <td className="py-3 px-4 text-right text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      <span className="font-semibold">{c.sent}</span>
                      <span className="ml-1.5 text-[11px] text-slate-400 dark:text-slate-500">
                        ({c.daySent}d / {c.nightSent}n)
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-2">
                        <div className="hidden sm:block w-14 h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                          <div
                            style={{ width: `${Math.min(100, c.openRate)}%` }}
                            className="h-full bg-emerald-500 dark:bg-emerald-400"
                          />
                        </div>
                        <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                          {c.openRate.toFixed(1)}%
                        </span>
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right text-blue-700 dark:text-blue-400 whitespace-nowrap">
                      {c.totalClicks}
                    </td>
                    <td className="py-3 px-4 text-right text-violet-700 dark:text-violet-400 whitespace-nowrap">
                      {c.replied}
                      {c.replied > 0 && (
                        <span className="ml-1 text-[11px] opacity-80">
                          ({c.replyRate.toFixed(1)}%)
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-5 text-right whitespace-nowrap">
                      <span
                        className={
                          c.bounced > 0
                            ? 'text-red-600 dark:text-red-400 font-medium'
                            : 'text-slate-400 dark:text-slate-500'
                        }
                      >
                        {c.bounced}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
