import { useEffect, useMemo, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Copy, Download, Eye, Plus, Search, X, Zap } from 'lucide-react';
import type { TrackedEmailComputed } from '../types';
import { copyToClipboard, formatRelativeTime, formatSourceLabel } from '../lib/format';

interface TrackedEmailsViewProps {
  emails: TrackedEmailComputed[];
  campaigns: string[];
  onSelectEmail: (emailId: string) => void;
  onNavigateCreate: () => void;
  onTestOpen: (token: string) => Promise<void>;
  onExportCsv: () => void;
}

type StatusFilter = 'all' | 'replied' | 'opened' | 'clicked' | 'unopened';

const PAGE_SIZE = 50;

export function TrackedEmailsView({
  emails,
  campaigns,
  onSelectEmail,
  onNavigateCreate,
  onTestOpen,
  onExportCsv,
}: TrackedEmailsViewProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [campaignFilter, setCampaignFilter] = useState<string>('all');
  const [page, setPage] = useState(1);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [testingToken, setTestingToken] = useState<string | null>(null);

  // Reset pagination whenever filters change
  useEffect(() => {
    setPage(1);
  }, [search, statusFilter, campaignFilter]);

  // Pre-compute live tab counts scoped to active campaign filter
  const statusCounts = useMemo(() => {
    const counts = { all: 0, replied: 0, opened: 0, clicked: 0, unopened: 0 };
    for (const email of emails) {
      if (campaignFilter !== 'all' && email.campaign !== campaignFilter) continue;
      counts.all += 1;
      if (email.replyCount > 0) counts.replied += 1;
      if (email.totalClickCount > 0) counts.clicked += 1;
      if (email.validOpenCount > 0 || email.totalClickCount > 0 || email.replyCount > 0) {
        counts.opened += 1;
      } else {
        counts.unopened += 1;
      }
    }
    return counts;
  }, [emails, campaignFilter]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return emails.filter((email) => {
      if (statusFilter === 'replied' && email.replyCount === 0) return false;
      if (
        statusFilter === 'opened' &&
        email.validOpenCount === 0 &&
        email.totalClickCount === 0 &&
        email.replyCount === 0
      ) {
        return false;
      }
      if (statusFilter === 'clicked' && email.totalClickCount === 0) return false;
      if (
        statusFilter === 'unopened' &&
        (email.validOpenCount > 0 || email.totalClickCount > 0 || email.replyCount > 0)
      ) {
        return false;
      }
      if (campaignFilter !== 'all' && email.campaign !== campaignFilter) return false;
      if (!q) return true;
      return (
        email.recipient.toLowerCase().includes(q) ||
        email.recipientName.toLowerCase().includes(q) ||
        email.subject.toLowerCase().includes(q) ||
        email.campaign.toLowerCase().includes(q)
      );
    });
  }, [emails, search, statusFilter, campaignFilter]);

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
    <div className="space-y-4">
      {/* Filter Toolbar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2.5 flex-1 min-w-0">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search recipient, subject, campaign..."
              aria-label="Search tracked emails"
              className="w-full pl-9 pr-8 py-1.5 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700 dark:focus:border-blue-500"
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
            aria-label="Filter by open status"
            className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-md self-start overflow-x-auto max-w-full"
          >
            {(
              [
                { id: 'all', label: 'All', count: statusCounts.all },
                { id: 'replied', label: 'Replied', count: statusCounts.replied },
                { id: 'opened', label: 'Opened', count: statusCounts.opened },
                { id: 'clicked', label: 'Clicked', count: statusCounts.clicked },
                { id: 'unopened', label: 'Unopened', count: statusCounts.unopened },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 cursor-pointer ${
                  statusFilter === tab.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <span>{tab.label}</span>
                <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500">
                  {tab.count}
                </span>
              </button>
            ))}
          </div>

          {campaigns.length > 0 && (
            <select
              value={campaignFilter}
              onChange={(e) => setCampaignFilter(e.target.value)}
              aria-label="Filter by campaign"
              className="px-2.5 py-1.5 text-xs font-medium bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700 dark:focus:border-blue-500"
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
            onClick={onExportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700/80 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Data Grid */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        {emails.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <Eye className="w-7 h-7 text-slate-300 dark:text-slate-600 mx-auto" />
            <h3 className="mt-3 text-sm font-semibold text-slate-900 dark:text-white">No tracked emails yet</h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              Create your first tracking pixel to embed in Muse AI, or connect the API so Muse AI generates trackers automatically.
            </p>
            <button
              type="button"
              onClick={onNavigateCreate}
              className="mt-4 inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 rounded-md transition-colors cursor-pointer"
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
                setCampaignFilter('all');
              }}
              className="mt-2 text-xs font-medium text-blue-700 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 cursor-pointer"
            >
              Reset filters
            </button>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-[11px] uppercase tracking-wide font-semibold text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 px-4">Recipient &amp; subject</th>
                    <th className="py-2.5 px-4">Campaign</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4 text-right">Views</th>
                    <th className="py-2.5 px-4 text-right">Clicks</th>
                    <th className="py-2.5 px-4 text-right">Last activity</th>
                    <th className="py-2.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {paginatedEmails.map((email) => (
                    <tr
                      key={email.id}
                      onClick={() => onSelectEmail(email.id)}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                    >
                      <td className="py-2.5 px-4 max-w-xs">
                        <p className="text-xs sm:text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {email.recipientName ? `${email.recipientName} ` : ''}
                          <span className={email.recipientName ? 'font-normal text-slate-500 dark:text-slate-400' : ''}>
                            {email.recipientName ? `<${email.recipient}>` : email.recipient}
                          </span>
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">{email.subject}</p>
                      </td>

                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <p className="text-xs font-medium text-slate-700 dark:text-slate-300">{email.campaign}</p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {formatSourceLabel(email.source)}
                        </p>
                      </td>

                      <td className="py-2.5 px-4 whitespace-nowrap">
                        {email.status === 'replied' ? (
                          <span className="text-xs font-semibold text-violet-700 dark:text-violet-400">
                            Replied ({email.replyCount})
                          </span>
                        ) : email.status === 'clicked' ? (
                          <span className="text-xs font-semibold text-blue-700 dark:text-blue-400">Clicked</span>
                        ) : email.status === 'opened' ? (
                          <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">Opened</span>
                        ) : (
                          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Unopened</span>
                        )}
                        {email.proxyOpenCount > 0 && (
                          <span className="block text-[11px] text-amber-700 dark:text-amber-400">
                            {email.proxyOpenCount} via proxy
                          </span>
                        )}
                      </td>

                      <td className="py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                        <span className="text-xs sm:text-sm font-medium text-slate-900 dark:text-slate-100">
                          {email.validOpenCount}
                        </span>
                        {email.uniqueViewerCount > 0 && (
                          <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                            {email.uniqueViewerCount} unique
                          </span>
                        )}
                      </td>

                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs sm:text-sm whitespace-nowrap text-slate-900 dark:text-slate-100">
                        {email.totalClickCount}
                      </td>

                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {formatRelativeTime(email.lastRepliedAt || email.lastOpenedAt || email.createdAt)}
                      </td>

                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={(e) => handleCopyMusePrompt(e, email)}
                            title="Copy Muse AI instruction snippet"
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-md transition-colors cursor-pointer"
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
                            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-md transition-colors disabled:opacity-50 cursor-pointer"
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
              <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 flex items-center justify-between gap-4 text-xs">
                <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  Showing {pageStart + 1}–{Math.min(pageStart + PAGE_SIZE, filtered.length)} of {filtered.length}
                </span>
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1 px-2.5 py-1 font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 rounded-md transition-colors cursor-pointer"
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
                    className="inline-flex items-center gap-1 px-2.5 py-1 font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 rounded-md transition-colors cursor-pointer"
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
