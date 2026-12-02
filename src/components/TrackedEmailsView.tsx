import { useMemo, useState } from 'react';
import { Check, Copy, Download, Eye, Plus, Search, Zap } from 'lucide-react';
import type { TrackedEmailComputed } from '../types';
import { copyToClipboard, formatRelativeTime, formatSourceLabel } from '../lib/format';

interface TrackedEmailsViewProps {
  emails: TrackedEmailComputed[];
  campaigns: string[];
  onSelectEmail: (emailId: string) => void;
  onNavigateCreate: () => void;
  onTestOpen: (token: string) => Promise<void>;
}

type StatusFilter = 'all' | 'opened' | 'clicked' | 'unopened';

export function TrackedEmailsView({
  emails,
  campaigns,
  onSelectEmail,
  onNavigateCreate,
  onTestOpen,
}: TrackedEmailsViewProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [campaignFilter, setCampaignFilter] = useState<string>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [testingToken, setTestingToken] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return emails.filter((email) => {
      if (statusFilter === 'opened' && email.validOpenCount === 0 && email.totalClickCount === 0) {
        return false;
      }
      if (statusFilter === 'clicked' && email.totalClickCount === 0) {
        return false;
      }
      if (statusFilter === 'unopened' && (email.validOpenCount > 0 || email.totalClickCount > 0)) {
        return false;
      }
      if (campaignFilter !== 'all' && email.campaign !== campaignFilter) {
        return false;
      }
      if (!q) return true;
      return (
        email.recipient.toLowerCase().includes(q) ||
        email.recipientName.toLowerCase().includes(q) ||
        email.subject.toLowerCase().includes(q) ||
        email.campaign.toLowerCase().includes(q)
      );
    });
  }, [emails, search, statusFilter, campaignFilter]);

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
      {/* Filter Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-1 min-w-0">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search recipient, subject, campaign..."
              aria-label="Search tracked emails"
              className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            />
          </div>

          <div
            role="group"
            aria-label="Filter by open status"
            className="inline-flex items-center p-1 bg-slate-100 rounded-md self-start"
          >
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'opened', label: 'Opened' },
                { id: 'clicked', label: 'Clicked' },
                { id: 'unopened', label: 'Unopened' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  statusFilter === tab.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {campaigns.length > 0 && (
            <select
              value={campaignFilter}
              onChange={(e) => setCampaignFilter(e.target.value)}
              aria-label="Filter by campaign"
              className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            >
              <option value="all">All campaigns</option>
              {campaigns.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <a
            href="/api/export.csv"
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </a>
        </div>
      </div>

      {/* Data Grid */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {emails.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <Eye className="w-8 h-8 text-slate-300 mx-auto" />
            <h3 className="mt-3 text-base font-semibold text-slate-900">No tracked emails yet</h3>
            <p className="mt-1 text-sm text-slate-500 max-w-md mx-auto">
              Create your first tracking pixel to embed in Muse AI, or connect the API so Muse AI generates trackers automatically.
            </p>
            <button
              type="button"
              onClick={onNavigateCreate}
              className="mt-5 inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Create First Tracker
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-medium text-slate-800">No emails match your current filter</p>
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setStatusFilter('all');
                setCampaignFilter('all');
              }}
              className="mt-2 text-xs font-medium text-blue-700 hover:text-blue-800 cursor-pointer"
            >
              Reset filters
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-3 px-4">Recipient &amp; subject</th>
                  <th className="py-3 px-4">Campaign</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Views</th>
                  <th className="py-3 px-4 text-right">Clicks</th>
                  <th className="py-3 px-4 text-right">Last opened</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {filtered.map((email) => (
                  <tr
                    key={email.id}
                    onClick={() => onSelectEmail(email.id)}
                    className="hover:bg-slate-50 transition-colors cursor-pointer"
                  >
                    <td className="py-3 px-4 max-w-xs">
                      <p className="font-medium text-slate-900 truncate">
                        {email.recipientName ? `${email.recipientName} ` : ''}
                        <span className={email.recipientName ? 'font-normal text-slate-500' : ''}>
                          {email.recipientName ? `<${email.recipient}>` : email.recipient}
                        </span>
                      </p>
                      <p className="text-xs text-slate-600 truncate mt-0.5">{email.subject}</p>
                    </td>

                    <td className="py-3 px-4 whitespace-nowrap">
                      <p className="text-xs text-slate-700">{email.campaign}</p>
                      <p className="text-xs text-slate-500 mt-0.5">{formatSourceLabel(email.source)}</p>
                    </td>

                    <td className="py-3 px-4 whitespace-nowrap">
                      {email.status === 'clicked' ? (
                        <span className="text-xs font-medium text-blue-700">Clicked</span>
                      ) : email.status === 'opened' ? (
                        <span className="text-xs font-medium text-emerald-700">Opened</span>
                      ) : (
                        <span className="text-xs font-medium text-slate-500">Unopened</span>
                      )}
                      {email.proxyOpenCount > 0 && (
                        <span className="block text-[11px] text-amber-700 mt-0.5">
                          {email.proxyOpenCount} via proxy
                        </span>
                      )}
                    </td>

                    <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                      <span className="font-medium text-slate-900">{email.validOpenCount}</span>
                      {email.uniqueViewerCount > 0 && (
                        <span className="block text-[11px] text-slate-500">
                          {email.uniqueViewerCount} unique
                        </span>
                      )}
                    </td>

                    <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap text-slate-900">
                      {email.totalClickCount}
                    </td>

                    <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-500 whitespace-nowrap">
                      {formatRelativeTime(email.lastOpenedAt)}
                    </td>

                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={(e) => handleCopyMusePrompt(e, email)}
                          title="Copy Muse AI instruction snippet"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
                        >
                          {copiedId === email.id ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-700" />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              Muse Prompt
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          disabled={testingToken === email.token}
                          onClick={(e) => handleQuickTest(e, email.token)}
                          title="Simulate recipient open to verify pixel"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md transition-colors disabled:opacity-50 cursor-pointer"
                        >
                          <Zap className="w-3.5 h-3.5" />
                          {testingToken === email.token ? 'Firing...' : 'Test'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
