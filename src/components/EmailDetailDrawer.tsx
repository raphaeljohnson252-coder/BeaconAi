import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertOctagon,
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CornerUpLeft,
  Eye,
  Mail,
  MousePointerClick,
  ShieldCheck,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import type { OpenViewConfidence, TrackedEmailComputed } from '../types';
import type { PixelFreeThreadMessage } from '../lib/gmailReplies';
import { copyToClipboard, formatExactTimestamp, formatSourceLabel } from '../lib/format';
import { getOpenConfidenceBadgeMeta } from '../lib/viewConfidence';

interface EmailDetailDrawerProps {
  email: TrackedEmailComputed | null;
  gmailConnected: boolean;
  onConnectGmail: () => Promise<void>;
  onLoadThread: (recipient: string, subject: string) => Promise<PixelFreeThreadMessage[]>;
  onClose: () => void;
  onTestOpen: (token: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onDismissEvent: (eventId: string) => Promise<void>;
}

export function EmailDetailDrawer({
  email,
  gmailConnected,
  onConnectGmail,
  onLoadThread,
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

  const [threadMessages, setThreadMessages] = useState<PixelFreeThreadMessage[] | null>(null);
  const [loadingThread, setLoadingThread] = useState(false);
  const [threadError, setThreadError] = useState<string | null>(null);

  useEffect(() => {
    setThreadMessages(null);
    setThreadError(null);
    setConfirmDelete(false);
  }, [email?.id]);

  useEffect(() => {
    if (!email) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [email, onClose]);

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

  async function handleFetchPixelFreeThread() {
    if (!email) return;
    setLoadingThread(true);
    setThreadError(null);
    try {
      const msgs = await onLoadThread(email.recipient, email.subject);
      setThreadMessages(msgs);
    } catch (err) {
      setThreadError(err instanceof Error ? err.message : 'Unable to load Gmail thread.');
    } finally {
      setLoadingThread(false);
    }
  }

  const timeline = email
    ? [
        ...email.opens.map((o) => ({
          id: o.id,
          kind: 'open' as const,
          timestamp: o.timestamp,
          client: o.client,
          device: o.device,
          isProxy: o.isProxy,
          isSelfPreview: o.isSelfPreview,
          isTest: o.isTest,
          confidence: o.confidence as OpenViewConfidence | undefined,
          confidenceReason: o.confidenceReason,
          label: '',
          snippet: '',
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
            confidence: 'confirmed' as OpenViewConfidence | undefined,
            confidenceReason: 'Recipient clicked a tracked link (verified human action)',
            label: l.label || l.destinationUrl,
            snippet: '',
          }))
        ),
        ...email.replies.map((r) => ({
          id: `reply_${r.id}`,
          kind: 'reply' as const,
          timestamp: r.timestamp,
          client: r.fromName || r.fromEmail,
          device: 'Unknown' as const,
          isProxy: false,
          isSelfPreview: false,
          isTest: false,
          confidence: 'confirmed' as OpenViewConfidence | undefined,
          confidenceReason: 'Recipient replied directly to this thread',
          label: r.fromName || r.fromEmail,
          snippet: r.snippet,
        })),
        ...(email.delivery.bounce
          ? [
              {
                id: `bounce_${email.delivery.bounce.id}`,
                kind:
                  email.delivery.bounce.category === 'rate_limit'
                    ? ('rate_limit' as const)
                    : ('bounce' as const),
                timestamp: email.delivery.bounce.timestamp,
                client: email.delivery.bounce.smtpCode
                  ? `SMTP ${email.delivery.bounce.smtpCode}`
                  : 'Mail Delivery System',
                device: 'Unknown' as const,
                isProxy: false,
                isSelfPreview: false,
                isTest: false,
                confidence: undefined as OpenViewConfidence | undefined,
                confidenceReason: undefined as string | undefined,
                label: email.delivery.bounce.reason,
                snippet: email.delivery.bounce.snippet,
              },
            ]
          : []),
      ].sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))
    : [];

  return (
    <AnimatePresence>
      {email && (
        <motion.div
          key="email-detail-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-50 flex justify-end bg-slate-950/55 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Tracked email details"
          onClick={onClose}
        >
          <motion.div
            key="email-detail-panel"
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', stiffness: 390, damping: 38, mass: 0.85 }}
            className="w-full max-w-xl bg-white dark:bg-[#0D1422] h-full border-l border-slate-200/90 dark:border-slate-800/90 flex flex-col overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-6 py-4 border-b border-slate-200/80 dark:border-slate-800/80 flex items-start justify-between gap-4">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-slate-900 dark:text-white truncate">{email.subject}</h2>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                  <span className="font-medium text-slate-700 dark:text-slate-300">{email.recipient}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {email.shift === 'day'
                      ? 'Day Shift (3–6 PM WAT)'
                      : email.shift === 'night'
                        ? 'Night Shift (11 PM–2 AM WAT)'
                        : 'Off-hours (WAT)'}{' '}
                    · {email.shiftDateLabel}
                  </span>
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
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {/* Delivery & Bounce Diagnostic Card */}
              {email.delivery.status === 'bounced' || email.delivery.status === 'rate_limited' ? (
                <div className="bg-red-50 dark:bg-red-950/35 border border-red-200 dark:border-red-900/70 rounded-lg p-4 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-red-800 dark:text-red-300">
                      {email.delivery.status === 'rate_limited' ? (
                        <AlertOctagon className="w-4 h-4 shrink-0" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                      )}
                      {email.delivery.status === 'rate_limited'
                        ? 'Gmail sending limit reached'
                        : email.delivery.bounce?.category === 'blocked'
                          ? 'Message blocked by recipient server'
                          : email.delivery.bounce?.category === 'invalid_address'
                            ? 'Recipient address not found'
                            : 'Delivery bounced'}
                    </span>
                    {email.delivery.bounce?.smtpCode && (
                      <span className="font-mono text-[11px] font-semibold text-red-700 dark:text-red-300">
                        SMTP {email.delivery.bounce.smtpCode}
                      </span>
                    )}
                  </div>
                  <p className="text-red-900/90 dark:text-red-200 leading-relaxed">
                    {email.delivery.bounce?.reason}
                  </p>
                  {email.delivery.bounce?.snippet && (
                    <p className="font-mono text-[11px] text-red-800/80 dark:text-red-200/80 bg-white/70 dark:bg-slate-950/60 border border-red-200/80 dark:border-red-900/60 rounded-md p-2.5 break-words">
                      {email.delivery.bounce.snippet}
                    </p>
                  )}
                </div>
              ) : email.delivery.status === 'not_sent' ? (
                <div className="bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/70 rounded-lg p-4 flex items-start gap-2.5 text-xs">
                  <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <p className="font-semibold text-amber-900 dark:text-amber-200">
                      Not found in Gmail Sent folder
                    </p>
                    <p className="text-amber-900/85 dark:text-amber-200/85 leading-relaxed">
                      A tracker was created for this recipient, but no matching sent email appeared in your Gmail Sent
                      folder. It may still be sitting in Drafts or failed before sending.
                    </p>
                  </div>
                </div>
              ) : email.delivery.status === 'sent' ? (
                <div className="bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200/80 dark:border-emerald-800/50 rounded-lg px-4 py-3 flex items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-2 font-medium text-emerald-800 dark:text-emerald-300">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    Confirmed sent via Gmail — no bounce detected
                  </span>
                  {email.delivery.sentAt && (
                    <span className="font-mono text-[11px] tabular-nums text-emerald-700/80 dark:text-emerald-400/80 whitespace-nowrap">
                      {formatExactTimestamp(email.delivery.sentAt)}
                    </span>
                  )}
                </div>
              ) : null}

              {/* Viewer Confidence Diagnostic Strip */}
              {email.viewConfidence !== 'none' && (
                <div
                  className={`rounded-lg border px-4 py-3 text-xs space-y-1.5 ${
                    email.viewConfidence === 'confirmed'
                      ? 'bg-emerald-50/75 dark:bg-emerald-950/25 border-emerald-200/80 dark:border-emerald-800/60'
                      : email.viewConfidence === 'likely'
                        ? 'bg-blue-50/75 dark:bg-blue-950/25 border-blue-200/80 dark:border-blue-800/60'
                        : 'bg-amber-50/80 dark:bg-amber-950/30 border-amber-200/80 dark:border-amber-800/60'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center gap-1.5 font-semibold ${
                        email.viewConfidence === 'confirmed'
                          ? 'text-emerald-800 dark:text-emerald-300'
                          : email.viewConfidence === 'likely'
                            ? 'text-blue-800 dark:text-blue-300'
                            : 'text-amber-900 dark:text-amber-300'
                      }`}
                    >
                      {email.viewConfidence === 'confirmed' ? (
                        <ShieldCheck className="w-4 h-4 shrink-0" />
                      ) : email.viewConfidence === 'likely' ? (
                        <Eye className="w-4 h-4 shrink-0" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                      )}
                      {email.viewConfidenceLabel}
                    </span>
                    {email.validOpenCount > 0 && (
                      <span className="font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
                        {[
                          email.confirmedOpenCount > 0 ? `${email.confirmedOpenCount} direct` : null,
                          email.likelyOpenCount > 0 ? `${email.likelyOpenCount} likely` : null,
                          email.autoPreloadCount > 0 ? `${email.autoPreloadCount} auto` : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    )}
                  </div>
                  <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                    {email.viewConfidenceReason}
                  </p>
                </div>
              )}

              {/* 4-Metric Strip */}
              <div className="grid grid-cols-4 divide-x divide-slate-200/80 dark:divide-slate-800/90 border border-slate-200/90 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/35 rounded-xl overflow-hidden">
                <div className="p-3.5">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Views</p>
                  <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
                    {email.validOpenCount}
                  </p>
                </div>
                <div className="p-3.5">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Unique</p>
                  <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
                    {email.uniqueViewerCount}
                  </p>
                </div>
                <div className="p-3.5">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Clicks</p>
                  <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
                    {email.totalClickCount}
                  </p>
                </div>
                <div className="p-3.5">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Replies</p>
                  <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-violet-700 dark:text-violet-400">
                    {email.replyCount}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleCopy('prompt', email.musePrompt)}
                  className="btn-primary-polish inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white rounded-lg cursor-pointer"
                >
                  {copiedKey === 'prompt' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedKey === 'prompt' ? 'Copied Prompt' : 'Copy Muse AI Prompt'}
                </button>
                <button
                  type="button"
                  onClick={() => handleCopy('html', email.pixelHtml)}
                  className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md cursor-pointer"
                >
                  {copiedKey === 'html' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedKey === 'html' ? 'Copied HTML' : 'Copy Pixel HTML'}
                </button>
                <button
                  type="button"
                  disabled={testing}
                  onClick={handleTest}
                  className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md disabled:opacity-50 cursor-pointer"
                >
                  <Zap className="w-3.5 h-3.5" />
                  {testing ? 'Firing...' : 'Test Pixel Open'}
                </button>
              </div>

              {/* Replies & Safe Pixel-Free Gmail Conversation Reader */}
              <div className="bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <p className="text-xs font-semibold text-slate-900 dark:text-white">
                      Replies &amp; pixel-free message preview
                    </p>
                  </div>
                  {gmailConnected ? (
                    <button
                      type="button"
                      disabled={loadingThread}
                      onClick={() => void handleFetchPixelFreeThread()}
                      className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                    >
                      {loadingThread
                        ? 'Loading...'
                        : threadMessages
                          ? 'Refresh thread'
                          : 'Read thread safely'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void onConnectGmail()}
                      className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 whitespace-nowrap cursor-pointer"
                    >
                      <Mail className="w-3.5 h-3.5" />
                      Connect Gmail
                    </button>
                  )}
                </div>

                {threadError && (
                  <p className="text-xs text-red-700 dark:text-red-400">{threadError}</p>
                )}

                {threadMessages ? (
                  threadMessages.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      No matching Gmail conversation found yet for {email.recipient}.
                    </p>
                  ) : (
                    <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
                      {threadMessages.map((msg) => (
                        <div
                          key={msg.id}
                          className={`p-3 rounded-md border text-xs ${
                            msg.isFromMe
                              ? 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                              : 'bg-violet-50/60 dark:bg-violet-950/30 border-violet-200 dark:border-violet-800/60'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {msg.isFromMe ? 'You (Sent)' : msg.fromName}
                            </span>
                            <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                              {formatExactTimestamp(msg.timestamp)}
                            </span>
                          </div>
                          <p className="text-slate-700 dark:text-slate-300 whitespace-pre-wrap break-words leading-relaxed">
                            {msg.bodyText.slice(0, 800)}
                            {msg.bodyText.length > 800 ? '…' : ''}
                          </p>
                        </div>
                      ))}
                    </div>
                  )
                ) : email.replies.length > 0 ? (
                  <div className="space-y-2">
                    {email.replies.map((reply) => (
                      <div
                        key={reply.id}
                        className="p-3 bg-white dark:bg-slate-900 border border-violet-200 dark:border-violet-800/60 rounded-md text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-violet-800 dark:text-violet-300 truncate">
                            {reply.fromName}
                          </span>
                          <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                            {formatExactTimestamp(reply.timestamp)}
                          </span>
                        </div>
                        <p className="mt-1 text-slate-700 dark:text-slate-300 leading-relaxed">
                          {reply.snippet || '(Reply received)'}
                        </p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {gmailConnected
                      ? 'No reply from this recipient yet. Click "Read thread safely" to check your sent email here without firing your tracking pixel.'
                      : 'Connect Gmail to verify delivery, catch bounces, detect replies, and safely read sent emails without triggering views.'}
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Tracking image URL <span className="font-normal text-slate-500 dark:text-slate-400">(stealth 2×2 PNG)</span>
                  </p>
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
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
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
                  <p className="text-xs text-slate-500 dark:text-slate-400 py-4 border border-slate-200 dark:border-slate-800 rounded-lg text-center">
                    No opens, clicks, replies, or bounces recorded yet.
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                    {timeline.map((ev) => {
                      const openMeta =
                        ev.kind === 'open'
                          ? getOpenConfidenceBadgeMeta(ev.confidence, ev.client)
                          : null;
                      return (
                        <li key={ev.id} className="p-3 flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 text-xs">
                              {ev.kind === 'rate_limit' ? (
                                <AlertOctagon className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0" />
                              ) : ev.kind === 'bounce' ? (
                                <AlertTriangle className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0" />
                              ) : ev.kind === 'reply' ? (
                                <CornerUpLeft className="w-3.5 h-3.5 text-violet-700 dark:text-violet-400 shrink-0" />
                              ) : ev.kind === 'click' ? (
                                <MousePointerClick className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400 shrink-0" />
                              ) : openMeta?.tone === 'amber' ? (
                                <Eye className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                              ) : openMeta?.tone === 'blue' ? (
                                <Eye className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400 shrink-0" />
                              ) : openMeta?.tone === 'slate' ? (
                                <Eye className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0" />
                              ) : (
                                <Eye className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
                              )}
                              <span className="font-medium text-slate-900 dark:text-slate-100">
                                {ev.kind === 'rate_limit'
                                  ? 'Gmail sending limit reached'
                                  : ev.kind === 'bounce'
                                    ? ev.label
                                    : ev.kind === 'reply'
                                      ? `Replied by ${ev.label}`
                                      : ev.kind === 'click'
                                        ? `Clicked: ${ev.label}`
                                        : openMeta?.tone === 'amber'
                                          ? 'Auto-preloaded image'
                                          : 'Opened email'}
                              </span>
                            </div>
                            {(ev.kind === 'reply' || ev.kind === 'bounce' || ev.kind === 'rate_limit') && ev.snippet && (
                              <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-300 line-clamp-2">
                                “{ev.snippet}”
                              </p>
                            )}
                            <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500 dark:text-slate-400">
                              {openMeta ? (
                                <>
                                  <span
                                    title={ev.confidenceReason}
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
                              ) : ev.kind === 'click' || ev.kind === 'reply' ? (
                                <>
                                  <span
                                    title={ev.confidenceReason}
                                    className="font-medium text-emerald-700 dark:text-emerald-400"
                                  >
                                    Confirmed client
                                  </span>
                                  <span aria-hidden="true">·</span>
                                </>
                              ) : null}
                              <span>{ev.kind === 'reply' ? 'Gmail Reply' : ev.client}</span>
                              {ev.kind !== 'reply' && ev.kind !== 'bounce' && ev.kind !== 'rate_limit' && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{ev.device}</span>
                                </>
                              )}
                            </div>
                          </div>
                          <div className="flex flex-col items-end gap-1 shrink-0">
                            <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                              {formatExactTimestamp(ev.timestamp)}
                            </span>
                            {(ev.kind === 'open' || ev.kind === 'click') && !ev.isSelfPreview && (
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
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>

            {/* Footer */}
            <div className="px-6 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 flex items-center justify-between gap-4">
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
                    className="btn-press px-2.5 py-1 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded-sm cursor-pointer"
                  >
                    {deleting ? 'Deleting...' : 'Confirm'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="px-2.5 py-1 text-xs text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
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
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
