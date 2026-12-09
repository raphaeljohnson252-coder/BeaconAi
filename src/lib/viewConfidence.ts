import type {
  EmailReply,
  EmailViewConfidence,
  OpenEvent,
  OpenViewConfidence,
  TrackedLink,
} from '../types';

export interface OpenConfidenceResult {
  confidence: OpenViewConfidence;
  shortLabel: string;
  reason: string;
  isAppleMpp: boolean;
}

export interface EmailConfidenceSummary {
  viewConfidence: EmailViewConfidence;
  viewConfidenceLabel: string;
  viewConfidenceReason: string;
  confirmedOpenCount: number;
  likelyOpenCount: number;
  autoPreloadCount: number;
  appleAutoPreloadCount: number;
  classifiedOpens: OpenEvent[];
}

const INSTANT_PROXY_WINDOW_MS = 60 * 1000;
const REOPEN_SPACING_MS = 2 * 60 * 1000;

export function isApplePrivacyProxyClient(client: string): boolean {
  const lower = (client || '').toLowerCase();
  return lower.includes('apple mail privacy') || lower.includes('apple mpp');
}

export function isGenericPrivacyProxyClient(client: string, isProxy: boolean): boolean {
  if (isProxy) return true;
  const lower = (client || '').toLowerCase();
  return (
    lower.includes('image proxy') ||
    lower.includes('mail proxy') ||
    lower.includes('privacy proxy')
  );
}

/**
 * Classifies every open event for an email into:
 * - 'confirmed': Direct open on recipient's device/client (no privacy proxy)
 * - 'likely': Gmail/mail image proxy open after the 60s post-send cache window, or spaced re-opens
 * - 'auto': Apple Mail Privacy Protection (MPP) background fetch or instant (<60s) proxy prefetch
 * - 'self': Filtered sender self-preview
 * - 'test': Manual verification test pixel fire
 */
export function classifyEmailViews(params: {
  createdAt: string;
  sentAt?: string | null;
  opens: OpenEvent[];
  links: TrackedLink[];
  replies: EmailReply[];
}): EmailConfidenceSummary {
  const { createdAt, sentAt, opens, links, replies } = params;
  const baseMs = Date.parse(sentAt || createdAt);
  const validBaseMs = Number.isFinite(baseMs) ? baseMs : 0;

  // Check if there are multiple non-Apple proxy opens spaced at least 2 minutes apart
  const nonAppleProxyTimestamps = opens
    .filter(
      (o) =>
        !o.isSelfPreview &&
        !o.isTest &&
        isGenericPrivacyProxyClient(o.client, o.isProxy) &&
        !isApplePrivacyProxyClient(o.client)
    )
    .map((o) => Date.parse(o.timestamp))
    .filter((ms) => Number.isFinite(ms))
    .sort((a, b) => a - b);

  const hasSpacedProxyReopen =
    nonAppleProxyTimestamps.length >= 2 &&
    nonAppleProxyTimestamps[nonAppleProxyTimestamps.length - 1] - nonAppleProxyTimestamps[0] >=
      REOPEN_SPACING_MS;

  let confirmedOpenCount = 0;
  let likelyOpenCount = 0;
  let autoPreloadCount = 0;
  let appleAutoPreloadCount = 0;

  const classifiedOpens: OpenEvent[] = opens.map((o) => {
    if (o.isSelfPreview) {
      return {
        ...o,
        confidence: 'self',
        confidenceReason: 'Filtered as your own preview within the grace window or sender IP',
      };
    }

    if (o.isTest) {
      return {
        ...o,
        confidence: 'test',
        confidenceReason: 'Manual pixel verification test',
      };
    }

    const isAppleMpp = isApplePrivacyProxyClient(o.client);
    const isProxy = isGenericPrivacyProxyClient(o.client, o.isProxy);

    if (isAppleMpp) {
      autoPreloadCount += 1;
      appleAutoPreloadCount += 1;
      return {
        ...o,
        confidence: 'auto',
        confidenceReason:
          'Apple Mail Privacy Protection automatically pre-loads images in the background even if unopened',
      };
    }

    if (isProxy) {
      const openMs = Date.parse(o.timestamp);
      const elapsedMs =
        validBaseMs > 0 && Number.isFinite(openMs) ? openMs - validBaseMs : Number.POSITIVE_INFINITY;

      // Instant (<60s) single proxy hit is very often Gmail/Yahoo automated caching or a security scanner
      if (elapsedMs >= 0 && elapsedMs < INSTANT_PROXY_WINDOW_MS && !hasSpacedProxyReopen) {
        autoPreloadCount += 1;
        return {
          ...o,
          confidence: 'auto',
          confidenceReason:
            'Image proxy loaded within 60 seconds of sending — often automated mail caching or delivery scanning',
        };
      }

      likelyOpenCount += 1;
      return {
        ...o,
        confidence: 'likely',
        confidenceReason: hasSpacedProxyReopen
          ? 'Multiple spaced opens via mail image proxy — strongly indicates a real reader'
          : 'Loaded via mail image proxy after delivery — likely the recipient (unless viewed in your Sent folder)',
      };
    }

    // Direct non-proxy open (Outlook, iOS Mail, Android, Desktop browser, etc.)
    confirmedOpenCount += 1;
    return {
      ...o,
      confidence: 'confirmed',
      confidenceReason: `Direct open from ${o.client || 'recipient device'} without a privacy proxy`,
    };
  });

  const totalClickCount = links.reduce((sum, l) => sum + l.clicks.length, 0);
  const replyCount = replies.length;

  let viewConfidence: EmailViewConfidence = 'none';
  let viewConfidenceLabel = 'Unopened';
  let viewConfidenceReason = 'No recipient views, clicks, or replies recorded yet.';

  if (replyCount > 0) {
    viewConfidence = 'confirmed';
    viewConfidenceLabel = 'Confirmed client';
    viewConfidenceReason =
      replyCount === 1
        ? 'Recipient replied directly to this email.'
        : `Recipient sent ${replyCount} replies to this thread.`;
  } else if (totalClickCount > 0) {
    viewConfidence = 'confirmed';
    viewConfidenceLabel = 'Confirmed client';
    viewConfidenceReason =
      totalClickCount === 1
        ? 'Recipient clicked a tracked link (automated image proxies never click links).'
        : `Recipient clicked tracked links ${totalClickCount} times (verified human action).`;
  } else if (confirmedOpenCount > 0) {
    viewConfidence = 'confirmed';
    viewConfidenceLabel = 'Confirmed client';
    viewConfidenceReason =
      confirmedOpenCount === 1
        ? 'Opened directly on a recipient device without an Apple or Gmail privacy proxy.'
        : `Opened directly ${confirmedOpenCount} times on a recipient device without a privacy proxy.`;
  } else if (likelyOpenCount > 0) {
    viewConfidence = 'likely';
    viewConfidenceLabel = 'Likely client';
    viewConfidenceReason =
      likelyOpenCount >= 2
        ? `Opened ${likelyOpenCount} times via mail image proxy after delivery — likely a real reader.`
        : 'Opened via mail image proxy after delivery — likely the client, unless you viewed it in Gmail Sent.';
  } else if (autoPreloadCount > 0) {
    viewConfidence = 'auto';
    viewConfidenceLabel =
      appleAutoPreloadCount > 0 ? 'Auto-view (Apple)' : 'Auto-view (Proxy)';
    viewConfidenceReason =
      appleAutoPreloadCount > 0
        ? 'Only Apple Mail Privacy Protection auto-preloads detected. Apple fetches images automatically even when the email is unread.'
        : 'Only an instant post-send image proxy cache load was detected. The recipient may not have opened it yet.';
  }

  return {
    viewConfidence,
    viewConfidenceLabel,
    viewConfidenceReason,
    confirmedOpenCount,
    likelyOpenCount,
    autoPreloadCount,
    appleAutoPreloadCount,
    classifiedOpens,
  };
}

export function getOpenConfidenceBadgeMeta(
  confidence: OpenViewConfidence | undefined,
  client?: string
): { label: string; tone: 'emerald' | 'blue' | 'amber' | 'slate' } {
  if (confidence === 'confirmed') {
    return { label: 'Confirmed client', tone: 'emerald' };
  }
  if (confidence === 'likely') {
    return { label: 'Likely client', tone: 'blue' };
  }
  if (confidence === 'auto') {
    return {
      label: isApplePrivacyProxyClient(client || '') ? 'Auto-view · Apple' : 'Auto-view · Proxy',
      tone: 'amber',
    };
  }
  if (confidence === 'test') {
    return { label: 'Test event', tone: 'slate' };
  }
  return { label: 'Self-view', tone: 'slate' };
}
