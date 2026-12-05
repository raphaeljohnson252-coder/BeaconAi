import { useState } from 'react';
import { Check, Copy, ExternalLink, MousePointerClick, Plus } from 'lucide-react';
import type { TrackedEmailComputed } from '../types';
import { copyToClipboard, formatRelativeTime } from '../lib/format';
import { AnimatedCounter } from './AnimatedCounter';

interface LinksAnalyticsViewProps {
  emails: TrackedEmailComputed[];
  onSelectEmail: (emailId: string) => void;
  onNavigateCreate: () => void;
}

export function LinksAnalyticsView({
  emails,
  onSelectEmail,
  onNavigateCreate,
}: LinksAnalyticsViewProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const rows = emails.flatMap((email) =>
    email.computedLinks.map((link) => {
      const lastClick = link.clicks.length > 0 ? link.clicks[link.clicks.length - 1].timestamp : null;
      return {
        emailId: email.id,
        recipient: email.recipient,
        subject: email.subject,
        campaign: email.campaign,
        link,
        lastClick,
      };
    })
  );

  const totalClicks = rows.reduce((sum, r) => sum + r.link.clickCount, 0);
  const totalUniqueClicks = rows.reduce((sum, r) => sum + r.link.uniqueClickCount, 0);

  async function handleCopy(e: React.MouseEvent, id: string, url: string) {
    e.stopPropagation();
    const ok = await copyToClipboard(url);
    if (ok) {
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 pb-0.5">
        <div>
          <h2 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
            Tracked redirect links
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Every link wrapped by BeaconMail records click timestamps and client details before redirecting the recipient.
          </p>
        </div>
        <button
          type="button"
          onClick={onNavigateCreate}
          className="btn-primary-polish inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white rounded-lg whitespace-nowrap shrink-0 self-start sm:self-auto cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          New Tracked Link
        </button>
      </div>

      {rows.length > 0 && (
        <div className="surface-card rounded-2xl overflow-hidden grid grid-cols-3 divide-x divide-slate-200/80 dark:divide-slate-800/90">
          <div className="p-4 sm:p-5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Active links</p>
            <p className="mt-1.5 text-2xl sm:text-[28px] leading-none font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
              <AnimatedCounter value={rows.length} />
            </p>
          </div>
          <div className="p-4 sm:p-5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Total clicks</p>
            <p className="mt-1.5 text-2xl sm:text-[28px] leading-none font-semibold font-mono tabular-nums text-blue-700 dark:text-sky-400">
              <AnimatedCounter value={totalClicks} />
            </p>
          </div>
          <div className="p-4 sm:p-5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Unique clicks</p>
            <p className="mt-1.5 text-2xl sm:text-[28px] leading-none font-semibold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
              <AnimatedCounter value={totalUniqueClicks} />
            </p>
          </div>
        </div>
      )}

      <div className="surface-card rounded-2xl overflow-hidden">
        {rows.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <MousePointerClick className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto" />
            <h3 className="mt-3 text-base font-semibold text-slate-900 dark:text-white">No tracked links created yet</h3>
            <p className="mt-1 text-xs sm:text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              Add one or more destination URLs when creating an email tracker to measure click-through engagement alongside pixel opens.
            </p>
            <button
              type="button"
              onClick={onNavigateCreate}
              className="btn-primary-polish mt-5 inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white rounded-lg cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Create Tracker with Links
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4">Link &amp; destination</th>
                  <th className="py-3 px-4">Email recipient</th>
                  <th className="py-3 px-4 text-right">Total clicks</th>
                  <th className="py-3 px-4 text-right">Unique</th>
                  <th className="py-3 px-4 text-right">Last clicked</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/80 text-sm">
                {rows.map(({ emailId, recipient, subject, link, lastClick }) => (
                  <tr
                    key={link.id}
                    onClick={() => onSelectEmail(emailId)}
                    className="hover:bg-slate-50/90 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                  >
                    <td className="py-3 px-4 max-w-sm">
                      <p className="font-medium text-slate-900 dark:text-slate-100 truncate">{link.label}</p>
                      <p className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {link.destinationUrl}
                      </p>
                    </td>
                    <td className="py-3 px-4 max-w-xs">
                      <p className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">{recipient}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">{subject}</p>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                      {link.clickCount}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                      {link.uniqueClickCount}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {formatRelativeTime(lastClick)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={(e) => handleCopy(e, link.id, link.trackedUrl)}
                          className="btn-press inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-md cursor-pointer"
                        >
                          {copiedId === link.id ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              Copy Link
                            </>
                          )}
                        </button>
                        <a
                          href={link.trackedUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          title="Test redirect in new tab"
                          className="btn-press p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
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
