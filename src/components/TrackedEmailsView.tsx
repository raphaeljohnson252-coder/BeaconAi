import { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertOctagon,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  Eye,
  Mail,
  Plus,
  Search,
  ShieldCheck,
  X,
  Zap,
} from 'lucide-react';
import type { EmailViewConfidence, TrackedEmailComputed, WorkShift } from '../types';
import { copyToClipboard, formatRelativeTime, formatSourceLabel } from '../lib/format';
import { formatShiftShortName } from '../lib/shifts';

interface TrackedEmailsViewProps {
  emails: TrackedEmailComputed[];
  campaigns: string[];
  gmailConnected: boolean;
  shiftFilter: 'all' | WorkShift;
  initialCampaignFilter?: string;
  onShiftFilterChange: (shift: 'all' | WorkShift) => void;
  onConnectGmail: () => Promise<void>;
  onSelectEmail: (emailId: string) => void;
  onNavigateCreate: () => void;
  onTestOpen: (token: string) => Promise<void>;
  onExportCsv: (emailsToExport: TrackedEmailComputed[]) => void;
}

type StatusFilter = 'all' | 'opened' | 'replied' | 'bounced' | 'not_sent' | 'unopened';
type ConfidenceFilter = 'all' | 'real' | EmailViewConfidence;

const PAGE_SIZE = 50;

export function TrackedEmailsView({
  emails,
  campaigns,
  gmailConnected,
  shiftFilter,
  initialCampaignFilter,
  onShiftFilterChange,
  onConnectGmail,
  onSelectEmail,
  onNavigateCreate,
  onTestOpen,
  onExportCsv,
}: TrackedEmailsViewProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [confidenceFilter, setConfidenceFilter] = useState<ConfidenceFilter>('all');
  const [campaignFilter, setCampaignFilter] = useState<string>(initialCampaignFilter || 'all');
  const [page, setPage] = useState(1);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [testingToken, setTestingToken] = useState<string | null>(null);

  useEffect(() => {
    if (initialCampaignFilter) {
      setCampaignFilter(initialCampaignFilter);
    }
  }, [initialCampaignFilter]);

  useEffect(() => {
    setPage(1);
  }, [search, statusFilter, confidenceFilter, campaignFilter, shiftFilter]);

  const statusCounts = useMemo(() => {
    const counts = {
      all: 0,
      opened: 0,
      replied: 0,
      bounced: 0,
      not_sent: 0,
      unopened: 0,
      confirmed: 0,
      likely: 0,
      auto: 0,
      real: 0,
    };
    for (const email of emails) {
      if (campaignFilter !== 'all' && email.campaign !== campaignFilter) continue;
      if (shiftFilter !== 'all' && email.shift !== shiftFilter) continue;
      counts.all += 1;
      if (email.viewConfidence === 'confirmed') {
        counts.confirmed += 1;
        counts.real += 1;
      } else if (email.viewConfidence === 'likely') {
        counts.likely += 1;
        counts.real += 1;
      } else if (email.viewConfidence === 'auto') {
        counts.auto += 1;
      }
      if (email.delivery.status === 'bounced' || email.delivery.status === 'rate_limited') {
        counts.bounced += 1;
      } else if (email.delivery.status === 'not_sent') {
        counts.not_sent += 1;
      }
      if (email.replyCount > 0) counts.replied += 1;
      if (email.validOpenCount > 0 || email.totalClickCount > 0 || email.replyCount > 0) {
        counts.opened += 1;
      } else if (
        email.delivery.status !== 'bounced' &&
        email.delivery.status !== 'rate_limited' &&
        email.delivery.status !== 'not_sent'
      ) {
        counts.unopened += 1;
      }
    }
    return counts;
  }, [emails, campaignFilter, shiftFilter]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return emails.filter((email) => {
      if (shiftFilter !== 'all' && email.shift !== shiftFilter) return false;
      if (confidenceFilter === 'real') {
        if (email.viewConfidence !== 'confirmed' && email.viewConfidence !== 'likely') return false;
      } else if (confidenceFilter !== 'all' && email.viewConfidence !== confidenceFilter) {
        return false;
      }
      if (statusFilter === 'replied' && email.replyCount === 0) return false;
      if (
        statusFilter === 'opened' &&
        email.validOpenCount === 0 &&
        email.totalClickCount === 0 &&
        email.replyCount === 0
      ) {
        return false;
      }
      if (
        statusFilter === 'bounced' &&
        email.delivery.status !== 'bounced' &&
        email.delivery.status !== 'rate_limited'
      ) {
        return false;
      }
      if (statusFilter === 'not_sent' && email.delivery.status !== 'not_sent') {
        return false;
      }
      if (
        statusFilter === 'unopened' &&
        (email.validOpenCount > 0 ||
          email.totalClickCount > 0 ||
          email.replyCount > 0 ||
          email.delivery.status === 'bounced' ||
          email.delivery.status === 'rate_limited' ||
          email.delivery.status === 'not_sent')
      ) {
        return false;
      }
      if (campaignFilter !== 'all' && email.campaign !== campaignFilter) return false;
      if (!q) return true;
      return (
        email.recipient.toLowerCase().includes(q) ||
        email.recipientName.toLowerCase().includes(q) ||
        email.subject.toLowerCase().includes(q) ||
        email.campaign.toLowerCase().includes(q) ||
        email.shiftDateLabel.toLowerCase().includes(q) ||
        email.viewConfidenceLabel.toLowerCase().includes(q) ||
        (email.delivery.bounce?.smtpCode || '').toLowerCase().includes(q)
      );
    });
  }, [emails, search, statusFilter, confidenceFilter, campaignFilter, shiftFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageStart = (safePage - 1) * PAGE_SIZE;
  const paginatedEmails = useMemo(
    () => filtered.slice(pageStart, pageStart + PAGE_SIZE),
    [filtered, pageStart]
  );

  async function handleCopyMusePrompt(e: React.MouseEvent, email: TrackedEmailComputed) {
    e.stopPropagation();
    const ok = await copyToClipboard(email.musePrompt);
    if (ok) {
      setCopiedId(email.id);
      window.setTimeout(() => setCopiedId((prev) => (prev === email.id ? null : prev)), 1800);
    }
  }

  async function handleQuickTest(e: React.MouseEvent, token: string) {
    e.stopPropagation();
    setTestingToken(token);
    try {
      await onTestOpen(token);
    } finally {
      setTestingToken(null);
    }
  }

  return (
    <div className="space-y-5">
      {/* Editorial View Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 pb-0.5">
        <div>
          <h2 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
            Tracked emails
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Delivery status, recipient views, link clicks, and Lagos shift attribution
          </p>
        </div>
        <button
          type="button"
          onClick={onNavigateCreate}
          className="btn-primary-polish inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white rounded-lg whitespace-nowrap shrink-0 self-start sm:self-auto cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          New Tracker
        </button>
      </div>

      {/* Subtle prompt if Gmail delivery sync isn't connected yet */}
      {!gmailConnected && emails.length > 0 && (
        <div className="surface-card rounded-2xl px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <p className="text-slate-600 dark:text-slate-300">
            Connect Gmail to automatically see whether each message <span className="font-semibold text-slate-900 dark:text-white">Sent</span>,{' '}
            <span className="font-semibold text-slate-900 dark:text-white">Not Sent</span>,{' '}
            <span className="font-semibold text-red-600 dark:text-red-400">Bounced</span>, or hit a{' '}
            <span className="font-semibold text-amber-700 dark:text-amber-400">Sending Limit</span>.
          </p>
          <button
            type="button"
            onClick={() => void onConnectGmail()}
            className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-700/60 hover:bg-blue-100/80 dark:hover:bg-blue-500/25 rounded-lg whitespace-nowrap shrink-0 self-start sm:self-auto cursor-pointer"
          >
            <Mail className="w-3.5 h-3.5" />
            Connect Gmail
          </button>
        </div>
      )}

      {/* Filter Toolbar */}
      <div className="surface-card rounded-2xl p-4 space-y-3">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2.5 flex-1 min-w-0">
            <div className="relative flex-1 min-w-[220px] max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search recipient, subject, SMTP code..."
                aria-label="Search tracked emails"
                className="w-full pl-9 pr-8 py-1.5 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700 dark:focus:border-blue-500 transition-colors"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div
              role="group"
              aria-label="Filter by delivery or engagement status"
              className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800/90 rounded-lg self-start overflow-x-auto max-w-full"
            >
              {(
                [
                  { id: 'all', label: 'All', count: statusCounts.all },
                  { id: 'opened', label: 'Opened', count: statusCounts.opened },
                  { id: 'replied', label: 'Replied', count: statusCounts.replied },
                  { id: 'bounced', label: 'Bounced', count: statusCounts.bounced },
                  { id: 'not_sent', label: 'Not Sent', count: statusCounts.not_sent },
                  { id: 'unopened', label: 'Unopened', count: statusCounts.unopened },
                ] as const
              ).map((tab) => {
                const active = statusFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setStatusFilter(tab.id)}
                    className={`relative px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 cursor-pointer ${
                      active
                        ? 'text-slate-900 dark:text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="emailsFilterActiveBg"
                        transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                        className="absolute inset-0 bg-white dark:bg-slate-900 rounded-md shadow-xs pointer-events-none"
                      />
                    )}
                    <span className="relative z-10">{tab.label}</span>
                    <span
                      className={`relative z-10 text-[11px] font-mono tabular-nums ${
                        tab.id === 'bounced' && tab.count > 0
                          ? 'text-red-600 dark:text-red-400 font-semibold'
                          : tab.id === 'not_sent' && tab.count > 0
                            ? 'text-amber-700 dark:text-amber-400 font-semibold'
                            : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>

            <select
              value={shiftFilter}
              onChange={(e) => onShiftFilterChange(e.target.value as 'all' | WorkShift)}
              aria-label="Filter by Lagos work shift"
              className="px-2.5 py-1.5 text-xs font-medium bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700 dark:focus:border-blue-500"
            >
              <option value="all">All shifts (WAT)</option>
              <option value="day">Day Shift · 3–6 PM</option>
              <option value="night">Night Shift · 11 PM–2 AM</option>
              <option value="off">Off-hours</option>
            </select>

            {campaigns.length > 0 && (
              <select
                value={campaignFilter}
                onChange={(e) => setCampaignFilter(e.target.value)}
                aria-label="Filter by campaign"
                className="px-2.5 py-1.5 text-xs font-medium bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700 dark:focus:border-blue-500"
              >
                <option value="all">All campaigns ({campaigns.length})</option>
                {campaigns.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="flex items-center justify-between xl:justify-end gap-2 shrink-0">
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
              {filtered.length} {filtered.length === 1 ? 'email' : 'emails'}
            </span>
            <button
              type="button"
              onClick={() => onExportCsv(filtered)}
              className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700/80 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
          </div>
        </div>

        {/* Viewer Confidence Filter Strip (Real Client vs. Likely vs. Apple/Proxy Auto-views) */}
        <div className="pt-2.5 border-t border-slate-200/70 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Viewer quality:
            </span>
            <div
              role="group"
              aria-label="Filter by viewer confidence"
              className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800/90 rounded-lg overflow-x-auto max-w-full"
            >
              {(
                [
                  { id: 'all', label: 'All views', count: statusCounts.all },
                  { id: 'real', label: 'Real client only', count: statusCounts.real },
                  { id: 'confirmed', label: 'Confirmed', count: statusCounts.confirmed },
                  { id: 'likely', label: 'Likely', count: statusCounts.likely },
                  { id: 'auto', label: 'Auto-view (Apple / Proxy)', count: statusCounts.auto },
                ] as const
              ).map((opt) => {
                const active = confidenceFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setConfidenceFilter(opt.id)}
                    className={`relative px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 cursor-pointer ${
                      active
                        ? 'text-slate-900 dark:text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="emailsConfidenceFilterBg"
                        transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                        className="absolute inset-0 bg-white dark:bg-slate-900 rounded-md shadow-xs pointer-events-none"
                      />
                    )}
                    <span className="relative z-10">{opt.label}</span>
                    <span
                      className={`relative z-10 font-mono tabular-nums ${
                        opt.id === 'confirmed' && opt.count > 0
                          ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                          : opt.id === 'likely' && opt.count > 0
                            ? 'text-blue-700 dark:text-blue-400 font-semibold'
                            : opt.id === 'auto' && opt.count > 0
                              ? 'text-amber-700 dark:text-amber-400 font-semibold'
                              : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {opt.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Confirmed = reply, link click, or direct device · Likely = timed Gmail proxy · Auto = Apple MPP / cache
          </p>
        </div>
      </div>

      {/* Data Grid */}
      <div className="surface-card rounded-2xl overflow-hidden">
        {emails.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <Eye className="w-7 h-7 text-slate-300 dark:text-slate-600 mx-auto" />
            <h3 className="mt-3 text-sm font-semibold text-slate-900 dark:text-white">No tracked emails yet</h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              Create your first tracking pixel to embed in Muse AI, or connect the API so Muse AI generates trackers automatically.
            </p>
            <button
              type="button"
              onClick={onNavigateCreate}
              className="btn-primary-polish mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white rounded-lg cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Create First Tracker
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
              No emails match your current filter
            </p>
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setStatusFilter('all');
                setConfidenceFilter('all');
                setCampaignFilter('all');
                onShiftFilterChange('all');
              }}
              className="mt-2 text-xs font-medium text-blue-700 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 cursor-pointer"
            >
              Reset filters
            </button>
          </div>
        ) : (
          <>
            {/* Touch-Friendly Mobile Email Card List */}
            <ul className="md:hidden divide-y divide-slate-200/80 dark:divide-slate-800/80">
              {paginatedEmails.map((email) => (
                <li key={email.id}>
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => onSelectEmail(email.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectEmail(email.id);
                      }
                    }}
                    className="p-4 active:bg-slate-50 dark:active:bg-slate-800/60 transition-colors space-y-2 cursor-pointer"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {email.recipientName || email.recipient}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {email.subject}
                        </p>
                      </div>
                      <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500 whitespace-nowrap shrink-0">
                        {formatRelativeTime(
                          email.delivery.bounce?.timestamp ||
                            email.lastRepliedAt ||
                            email.lastOpenedAt ||
                            email.createdAt
                        )}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                      {email.delivery.status === 'rate_limited' ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-red-600 dark:text-red-400">
                          <AlertOctagon className="w-3.5 h-3.5" />
                          Limit hit
                        </span>
                      ) : email.delivery.status === 'bounced' ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-red-600 dark:text-red-400">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          {email.delivery.bounce?.category === 'blocked' ? 'Blocked' : 'Bounced'}
                        </span>
                      ) : email.delivery.status === 'not_sent' ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-amber-700 dark:text-amber-400">
                          <Clock className="w-3.5 h-3.5" />
                          Not sent
                        </span>
                      ) : email.delivery.status === 'sent' ? (
                        <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Sent
                        </span>
                      ) : null}

                      <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>

                      {email.replyCount > 0 ? (
                        <span className="font-semibold text-violet-700 dark:text-violet-400">
                          Replied ({email.replyCount})
                        </span>
                      ) : email.totalClickCount > 0 ? (
                        <span className="font-semibold text-blue-700 dark:text-blue-400">
                          {email.totalClickCount} clicks
                        </span>
                      ) : email.validOpenCount > 0 ? (
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          {email.validOpenCount} views
                        </span>
                      ) : (
                        <span className="text-slate-500 dark:text-slate-400">Unopened</span>
                      )}

                      {email.viewConfidence !== 'none' && (
                        <>
                          <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                          <span
                            title={email.viewConfidenceReason}
                            className={`inline-flex items-center gap-1 font-medium ${
                              email.viewConfidence === 'confirmed'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : email.viewConfidence === 'likely'
                                  ? 'text-blue-700 dark:text-blue-400'
                                  : 'text-amber-700 dark:text-amber-400'
                            }`}
                          >
                            {email.viewConfidence === 'confirmed' && (
                              <ShieldCheck className="w-3 h-3 shrink-0" />
                            )}
                            {email.viewConfidenceLabel}
                          </span>
                        </>
                      )}

                      <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>

                      <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {formatShiftShortName(email.shift)} ({email.shiftDateLabel})
                      </span>
                    </div>
                  </div>
                </li>
              ))}
            </ul>

            {/* Desktop Data Grid */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 px-4">Recipient &amp; subject</th>
                    <th className="py-2.5 px-4">Delivery</th>
                    <th className="py-2.5 px-4">Engagement</th>
                    <th className="py-2.5 px-4 text-right">Views</th>
                    <th className="py-2.5 px-4 text-right">Clicks</th>
                    <th className="py-2.5 px-4 text-right">Last activity</th>
                    <th className="py-2.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/80 text-sm">
                  {paginatedEmails.map((email) => (
                    <tr
                      key={email.id}
                      onClick={() => onSelectEmail(email.id)}
                      className="hover:bg-slate-50/90 dark:hover:bg-slate-800/50 transition-colors duration-150 cursor-pointer"
                    >
                      <td className="py-2.5 px-4 max-w-xs">
                        <p className="text-xs sm:text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {email.recipientName ? `${email.recipientName} ` : ''}
                          <span className={email.recipientName ? 'font-normal text-slate-500 dark:text-slate-400' : ''}>
                            {email.recipientName ? `<${email.recipient}>` : email.recipient}
                          </span>
                        </p>
                        <div className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                          <span className="truncate">{email.subject}</span>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                          <span className="whitespace-nowrap shrink-0 text-[11px] font-mono tabular-nums">
                            {formatShiftShortName(email.shift)}
                          </span>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                          <span className="whitespace-nowrap shrink-0 text-[11px]">{email.campaign}</span>
                        </div>
                      </td>

                      {/* Delivery Status Column */}
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        {email.delivery.status === 'rate_limited' ? (
                          <div title={email.delivery.bounce?.reason}>
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-600 dark:text-red-400">
                              <AlertOctagon className="w-3.5 h-3.5 shrink-0" />
                              Limit hit
                            </span>
                            {email.delivery.bounce?.smtpCode && (
                              <span className="block text-[11px] font-mono text-red-500/90 dark:text-red-400/80">
                                SMTP {email.delivery.bounce.smtpCode}
                              </span>
                            )}
                          </div>
                        ) : email.delivery.status === 'bounced' ? (
                          <div title={email.delivery.bounce?.reason}>
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-600 dark:text-red-400">
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                              {email.delivery.bounce?.category === 'blocked'
                                ? 'Blocked'
                                : email.delivery.bounce?.category === 'invalid_address'
                                  ? 'Invalid address'
                                  : 'Bounced'}
                            </span>
                            {email.delivery.bounce?.smtpCode && (
                              <span className="block text-[11px] font-mono text-red-500/90 dark:text-red-400/80">
                                SMTP {email.delivery.bounce.smtpCode}
                              </span>
                            )}
                          </div>
                        ) : email.delivery.status === 'not_sent' ? (
                          <div title="Tracker was created, but no matching sent message was found in Gmail Sent">
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 dark:text-amber-400">
                              <Clock className="w-3.5 h-3.5 shrink-0" />
                              Not sent
                            </span>
                            <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                              Not in Gmail Sent
                            </span>
                          </div>
                        ) : email.delivery.status === 'sent' ? (
                          <div>
                            <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                              Sent
                            </span>
                            <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                              {formatSourceLabel(email.source)}
                            </span>
                          </div>
                        ) : (
                          <div>
                            <span className="text-xs text-slate-500 dark:text-slate-400">
                              {gmailConnected ? 'Checking...' : 'Unverified'}
                            </span>
                            <span className="block text-[11px] text-slate-400 dark:text-slate-500">
                              {formatSourceLabel(email.source)}
                            </span>
                          </div>
                        )}
                      </td>

                      {/* Engagement & View Confidence Column */}
                      <td className="py-2.5 px-4 whitespace-nowrap" title={email.viewConfidenceReason}>
                        {email.replyCount > 0 ? (
                          <span className="text-xs font-semibold text-violet-700 dark:text-violet-400">
                            Replied ({email.replyCount})
                          </span>
                        ) : email.totalClickCount > 0 ? (
                          <span className="text-xs font-semibold text-blue-700 dark:text-blue-400">Clicked</span>
                        ) : email.validOpenCount > 0 ? (
                          <span
                            className={`text-xs font-semibold ${
                              email.viewConfidence === 'auto'
                                ? 'text-amber-700 dark:text-amber-400'
                                : email.viewConfidence === 'likely'
                                  ? 'text-blue-700 dark:text-blue-400'
                                  : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            {email.viewConfidence === 'auto' ? 'Auto-preloaded' : 'Opened'}
                          </span>
                        ) : (
                          <span className="text-xs text-slate-500 dark:text-slate-400">Unopened</span>
                        )}
                        {email.viewConfidence !== 'none' && (
                          <span
                            className={`flex items-center gap-1 text-[11px] font-medium ${
                              email.viewConfidence === 'confirmed'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : email.viewConfidence === 'likely'
                                  ? 'text-blue-700 dark:text-blue-400'
                                  : 'text-amber-700 dark:text-amber-400'
                            }`}
                          >
                            {email.viewConfidence === 'confirmed' && (
                              <ShieldCheck className="w-3 h-3 shrink-0" />
                            )}
                            {email.viewConfidenceLabel}
                          </span>
                        )}
                      </td>

                      <td className="py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                        <span className="text-xs sm:text-sm font-medium text-slate-900 dark:text-slate-100">
                          {email.validOpenCount}
                        </span>
                        {email.autoPreloadCount > 0 ? (
                          <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                            {email.confirmedOpenCount + email.likelyOpenCount > 0
                              ? `${email.confirmedOpenCount + email.likelyOpenCount} real · ${email.autoPreloadCount} auto`
                              : `${email.autoPreloadCount} auto-view`}
                          </span>
                        ) : email.uniqueViewerCount > 0 ? (
                          <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                            {email.uniqueViewerCount} unique
                          </span>
                        ) : null}
                      </td>

                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs sm:text-sm whitespace-nowrap text-slate-900 dark:text-slate-100">
                        {email.totalClickCount}
                      </td>

                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {formatRelativeTime(
                          email.delivery.bounce?.timestamp ||
                            email.lastRepliedAt ||
                            email.lastOpenedAt ||
                            email.createdAt
                        )}
                      </td>

                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={(e) => handleCopyMusePrompt(e, email)}
                            title="Copy Muse AI instruction snippet"
                            className="btn-press inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-md cursor-pointer"
                          >
                            {copiedId === email.id ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                                Copied
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" />
                                Prompt
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            disabled={testingToken === email.token}
                            onClick={(e) => handleQuickTest(e, email.token)}
                            title="Simulate recipient open to verify pixel"
                            className="btn-press inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-md disabled:opacity-50 cursor-pointer"
                          >
                            <Zap className="w-3.5 h-3.5" />
                            {testingToken === email.token ? '...' : 'Test'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="px-4 py-3 border-t border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 flex items-center justify-between gap-4 text-xs">
                <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  Showing {pageStart + 1}–{Math.min(pageStart + PAGE_SIZE, filtered.length)} of {filtered.length}
                </span>
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="btn-press inline-flex items-center gap-1 px-2.5 py-1 font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 rounded-md cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    Prev
                  </button>
                  <span className="px-2 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    {safePage} / {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="btn-press inline-flex items-center gap-1 px-2.5 py-1 font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 rounded-md cursor-pointer"
                  >
                    Next
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
