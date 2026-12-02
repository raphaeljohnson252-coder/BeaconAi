import { useState } from 'react';
import { Check, Copy, Eye, MousePointerClick, Trash2, X, Zap } from 'lucide-react';
import type { TrackedEmailComputed } from '../types';
import { copyToClipboard, formatExactTimestamp, formatSourceLabel } from '../lib/format';

interface EmailDetailDrawerProps {
  email: TrackedEmailComputed | null;
  onClose: () => void;
  onTestOpen: (token: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onDismissEvent: (eventId: string) => Promise<void>;
}

export function EmailDetailDrawer({
  email,
  onClose,
  onTestOpen,
  onDelete,
  onDismissEvent,
}: EmailDetailDrawerProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [dismissingEventId, setDismissingEventId] = useState<string | null>(null);

  if (!email) return null;

  async function handleCopy(key: string, text: string) {
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    }
  }

  async function handleTest() {
    if (!email) return;
    setTesting(true);
    try {
      await onTestOpen(email.token);
    } finally {
      setTesting(false);
    }
  }

  async function handleDelete() {
    if (!email) return;
    setDeleting(true);
    try {
      await onDelete(email.id);
      setConfirmDelete(false);
      onClose();
    } finally {
      setDeleting(false);
    }
  }

  async function handleDismissEvent(eventId: string) {
    setDismissingEventId(eventId);
    try {
      await onDismissEvent(eventId);
    } finally {
      setDismissingEventId(null);
    }
  }

  const timeline = [
    ...email.opens.map((o) => ({
      id: o.id,
      kind: 'open' as const,
      timestamp: o.timestamp,
      client: o.client,
      device: o.device,
      isProxy: o.isProxy,
      isSelfPreview: o.isSelfPreview,
      isTest: o.isTest,
      label: '',
    })),
    ...email.computedLinks.flatMap((l) =>
      l.clicks.map((c) => ({
        id: c.id,
        kind: 'click' as const,
        timestamp: c.timestamp,
        client: c.client,
        device: c.device,
        isProxy: false,
        isSelfPreview: false,
        isTest: false,
        label: l.label || l.destinationUrl,
      }))
    ),
  ].sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/50 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="Tracked email details"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl bg-white dark:bg-slate-900 h-full border-l border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white truncate">{email.subject}</h2>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-medium text-slate-700 dark:text-slate-300">{email.recipient}</span>
              <span aria-hidden="true">·</span>
              <span>{email.campaign}</span>
              <span aria-hidden="true">·</span>
              <span>{formatSourceLabel(email.source)}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close detail panel"
            className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          <div className="grid grid-cols-3 divide-x divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-md">
            <div className="p-3.5">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Total views</p>
              <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
                {email.validOpenCount}
              </p>
            </div>
            <div className="p-3.5">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Unique viewers</p>
              <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
                {email.uniqueViewerCount}
              </p>
            </div>
            <div className="p-3.5">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Link clicks</p>
              <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
                {email.totalClickCount}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleCopy('prompt', email.musePrompt)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 rounded-md transition-colors cursor-pointer"
            >
              {copiedKey === 'prompt' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedKey === 'prompt' ? 'Copied Prompt' : 'Copy Muse AI Prompt'}
            </button>
            <button
              type="button"
              onClick={() => handleCopy('html', email.pixelHtml)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md transition-colors cursor-pointer"
            >
              {copiedKey === 'html' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedKey === 'html' ? 'Copied HTML' : 'Copy Pixel HTML'}
            </button>
            <button
              type="button"
              disabled={testing}
              onClick={handleTest}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md transition-colors disabled:opacity-50 cursor-pointer"
            >
              <Zap className="w-3.5 h-3.5" />
              {testing ? 'Firing...' : 'Test Pixel Open'}
            </button>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">Tracking pixel URL</p>
              <button
                type="button"
                onClick={() => handleCopy('url', email.pixelUrl)}
                className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 cursor-pointer"
              >
                {copiedKey === 'url' ? 'Copied' : 'Copy'}
              </button>
            </div>
            <code className="block p-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-[11px] font-mono text-slate-700 dark:text-slate-300 break-all">
              {email.pixelUrl}
            </code>
          </div>

          {email.notes && (
            <div className="space-y-1">
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">Notes</p>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{email.notes}</p>
            </div>
          )}

          {email.computedLinks.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Tracked links ({email.computedLinks.length})
              </p>
              <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-md">
                {email.computedLinks.map((link) => (
                  <div key={link.id} className="p-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">{link.label}</p>
                      <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                        {link.trackedUrl}
                      </p>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="text-xs font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {link.clickCount} {link.clickCount === 1 ? 'click' : 'clicks'}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopy(link.id, link.trackedUrl)}
                        className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 cursor-pointer"
                      >
                        {copiedKey === link.id ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-2">
            <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              Event history ({timeline.length})
            </p>
            {timeline.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-4 border border-slate-200 dark:border-slate-800 rounded-md text-center">
                No opens or clicks recorded yet. Use &ldquo;Test Pixel Open&rdquo; above to verify live tracking.
              </p>
            ) : (
              <ul className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-md">
                {timeline.map((ev) => (
                  <li key={ev.id} className="p-3 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-xs">
                        {ev.kind === 'click' ? (
                          <MousePointerClick className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400 shrink-0" />
                        ) : (
                          <Eye className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
                        )}
                        <span className="font-medium text-slate-900 dark:text-slate-100">
                          {ev.kind === 'click' ? `Clicked: ${ev.label}` : 'Opened email'}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500 dark:text-slate-400">
                        <span>{ev.client}</span>
                        <span aria-hidden="true">·</span>
                        <span>{ev.device}</span>
                        {ev.isProxy && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-amber-700 dark:text-amber-400">Image proxy</span>
                          </>
                        )}
                        {ev.isSelfPreview && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-slate-500 dark:text-slate-400">Filtered self-view</span>
                          </>
                        )}
                        {ev.isTest && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-slate-600 dark:text-slate-300">Test event</span>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {formatExactTimestamp(ev.timestamp)}
                      </span>
                      {!ev.isSelfPreview && (
                        <button
                          type="button"
                          disabled={dismissingEventId === ev.id}
                          onClick={() => void handleDismissEvent(ev.id)}
                          title="Remove this event so your own open doesn't count as a recipient view"
                          className="text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-red-700 dark:hover:text-red-400 transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
                        >
                          {dismissingEventId === ev.id ? 'Removing...' : 'That was me'}
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex items-center justify-between gap-4">
          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
            Created {formatExactTimestamp(email.createdAt)}
          </span>
          {confirmDelete ? (
            <div className="flex items-center gap-2">
              <span className="text-xs text-red-700 dark:text-red-400 font-medium">Delete tracker?</span>
              <button
                type="button"
                disabled={deleting}
                onClick={handleDelete}
                className="px-2.5 py-1 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded-sm cursor-pointer"
              >
                {deleting ? 'Deleting...' : 'Confirm'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="px-2 py-1 text-xs text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="inline-flex items-center gap-1 text-xs font-medium text-red-700 dark:text-red-400 hover:text-red-800 dark:hover:text-red-300 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
