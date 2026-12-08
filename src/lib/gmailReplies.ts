import type {
  BounceCategory,
  EmailBounceInfo,
  EmailDeliveryRecord,
  EmailReply,
  GmailQuotaStatus,
} from '../types';
import type { StoredEmailDoc } from './firestoreStore';

export class GmailTokenExpiredError extends Error {
  constructor(message = 'Gmail session expired. Reconnect Gmail to continue tracking delivery and replies.') {
    super(message);
    this.name = 'GmailTokenExpiredError';
  }
}

export interface PixelFreeThreadMessage {
  id: string;
  fromName: string;
  fromEmail: string;
  isFromMe: boolean;
  subject: string;
  timestamp: string;
  bodyText: string;
}

export interface GmailSyncResult {
  repliesByEmailId: Record<string, EmailReply[]>;
  deliveryByEmailId: Record<string, EmailDeliveryRecord>;
  quota: GmailQuotaStatus;
}

interface CachedIncomingMeta {
  id: string;
  threadId: string;
  fromEmail: string;
  fromName: string;
  subject: string;
  snippet: string;
  timestamp: string;
  timestampMs: number;
}

interface CachedSentMeta {
  id: string;
  threadId: string;
  toEmails: string[];
  subject: string;
  timestamp: string;
  timestampMs: number;
}

interface CachedBounceMeta {
  id: string;
  threadId: string;
  subject: string;
  failedRecipients: string[];
  smtpCode: string;
  category: BounceCategory;
  reason: string;
  snippet: string;
  timestamp: string;
  timestampMs: number;
}

// In-memory caches so 30s polls only inspect brand-new Gmail message IDs
const incomingMetaCache = new Map<string, CachedIncomingMeta>();
const sentMetaCache = new Map<string, CachedSentMeta>();
const bounceMetaCache = new Map<string, CachedBounceMeta>();

export function clearGmailMessageCache(): void {
  incomingMetaCache.clear();
  sentMetaCache.clear();
  bounceMetaCache.clear();
}

function parseFromHeader(raw: string): { email: string; name: string } {
  const angleMatch = raw.match(/<([^>]+)>/);
  const email = (angleMatch ? angleMatch[1] : raw).trim().toLowerCase();
  const namePart = angleMatch ? raw.slice(0, angleMatch.index).trim().replace(/^["']|["']$/g, '') : '';
  return { email, name: namePart || email };
}

function extractAllEmails(raw: string): string[] {
  if (!raw) return [];
  const matches = raw.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
  return Array.from(new Set(matches.map((m) => m.toLowerCase())));
}

function normalizeSubject(subject: string): string {
  return subject
    .replace(/^(\s*(re|fwd|fw|delivery status notification\s*\(failure\)|undeliverable)\s*:\s*)+/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function decodeBase64Url(data: string): string {
  try {
    const padded = data.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    return '';
  }
}

interface GmailPayloadPart {
  mimeType?: string;
  body?: { data?: string };
  parts?: GmailPayloadPart[];
}

function extractPlainTextFromPayload(payload: GmailPayloadPart | undefined): string {
  if (!payload) return '';
  if (
    (payload.mimeType === 'text/plain' ||
      payload.mimeType === 'message/delivery-status' ||
      payload.mimeType === 'text/rfc822-headers') &&
    payload.body?.data
  ) {
    return decodeBase64Url(payload.body.data).trim();
  }
  if (Array.isArray(payload.parts)) {
    const chunks: string[] = [];
    for (const part of payload.parts) {
      const plain = extractPlainTextFromPayload(part);
      if (plain) chunks.push(plain);
    }
    if (chunks.length > 0) return chunks.join('\n\n');

    // Fallback: strip HTML tags cleanly (never loads <img> pixels!)
    for (const part of payload.parts) {
      if (part.mimeType === 'text/html' && part.body?.data) {
        const html = decodeBase64Url(part.body.data);
        return html
          .replace(/<style[\s\S]*?<\/style>/gi, '')
          .replace(/<script[\s\S]*?<\/script>/gi, '')
          .replace(/<img[^>]*>/gi, '')
          .replace(/<br\s*\/?>/gi, '\n')
          .replace(/<\/p>/gi, '\n\n')
          .replace(/<[^>]+>/g, '')
          .replace(/\n{3,}/g, '\n\n')
          .trim();
      }
    }
  }
  if (payload.mimeType === 'text/html' && payload.body?.data) {
    const html = decodeBase64Url(payload.body.data);
    return html
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<img[^>]*>/gi, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>/gi, '\n\n')
      .replace(/<[^>]+>/g, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }
  return '';
}

function classifyBounce(bodyText: string, snippet: string): {
  smtpCode: string;
  category: BounceCategory;
  reason: string;
} {
  const combined = `${snippet}\n${bodyText}`;
  const lower = combined.toLowerCase();

  // Extract enhanced SMTP code (e.g. 5.7.1, 5.1.1, 5.4.5, 4.2.1) or 3-digit code (550, 421)
  const enhancedMatch = combined.match(/\b([45]\.\d+\.\d+)\b/);
  const basicCodeMatch = combined.match(/\b(550|552|553|554|421|450|451|452)\b/);
  const smtpCode = enhancedMatch?.[1] || basicCodeMatch?.[1] || '';

  if (
    lower.includes('reached a limit for sending mail') ||
    lower.includes('daily user sending quota') ||
    lower.includes('daily sending quota') ||
    lower.includes('sending limit') ||
    lower.includes('user rate limit') ||
    lower.includes('too many messages') ||
    smtpCode === '5.4.5' ||
    smtpCode === '4.2.1' ||
    smtpCode === '4.7.0'
  ) {
    return {
      smtpCode: smtpCode || '5.4.5',
      category: 'rate_limit',
      reason: 'Gmail sending limit reached — pause outreach until your 24-hour quota resets',
    };
  }

  if (
    lower.includes('message blocked') ||
    lower.includes('classified as spam') ||
    lower.includes('message rejected') ||
    lower.includes('blocked by') ||
    lower.includes('spam filter') ||
    lower.includes('policy') ||
    smtpCode === '5.7.1' ||
    smtpCode === '5.7.26'
  ) {
    return {
      smtpCode: smtpCode || '5.7.1',
      category: 'blocked',
      reason: 'Message blocked by recipient spam or security filter',
    };
  }

  if (
    lower.includes('address not found') ||
    lower.includes('user unknown') ||
    lower.includes('does not exist') ||
    lower.includes('no such user') ||
    lower.includes('mailbox unavailable') ||
    lower.includes('domain not found') ||
    smtpCode === '5.1.1' ||
    smtpCode === '5.1.2'
  ) {
    return {
      smtpCode: smtpCode || '5.1.1',
      category: 'invalid_address',
      reason: 'Recipient email address does not exist or could not be found',
    };
  }

  if (lower.includes('mailbox full') || lower.includes('over quota') || smtpCode === '5.2.2') {
    return {
      smtpCode: smtpCode || '5.2.2',
      category: 'bounced',
      reason: 'Recipient mailbox is full',
    };
  }

  return {
    smtpCode: smtpCode || '550',
    category: 'bounced',
    reason: 'Delivery failed — server returned a bounce notice',
  };
}

async function gmailFetch<T>(accessToken: string, path: string): Promise<T> {
  const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
    cache: 'no-store',
  });
  if (res.status === 401) {
    throw new GmailTokenExpiredError();
  }
  if (res.status === 403 || res.status === 429) {
    let reason = '';
    let apiMessage = '';
    try {
      const errBody = (await res.json()) as {
        error?: { message?: string; errors?: Array<{ reason?: string }> };
      };
      reason = (errBody?.error?.errors?.[0]?.reason || '').toLowerCase();
      apiMessage = errBody?.error?.message || '';
    } catch {
      // Ignore non-JSON error body
    }
    const lowerMsg = apiMessage.toLowerCase();

    // Missing scope / user unchecked Gmail permission box -> need fresh consent
    if (
      reason === 'insufficientpermissions' ||
      lowerMsg.includes('insufficient authentication scopes') ||
      lowerMsg.includes('access_token_scope_insufficient') ||
      lowerMsg.includes('insufficient permission')
    ) {
      throw new GmailTokenExpiredError(
        'Gmail read permission was not granted during sign-in. Click "Connect Gmail" and check the box to allow viewing your email messages.'
      );
    }

    // Gmail API disabled in GCP project -> do NOT clear token silently; show actionable message
    if (
      reason === 'accessnotconfigured' ||
      lowerMsg.includes('has not been used in project') ||
      lowerMsg.includes('is disabled')
    ) {
      throw new Error(
        'The Gmail API is not enabled in your Google Cloud project yet. Enable "Gmail API" in Google Cloud Console and click Sync Gmail.'
      );
    }

    // Rate limited -> keep Gmail connected; retry on next poll
    if (
      res.status === 429 ||
      reason === 'ratelimitexceeded' ||
      reason === 'userratelimitexceeded' ||
      reason === 'dailylimitexceeded' ||
      lowerMsg.includes('rate limit')
    ) {
      throw new Error('Gmail API rate limit reached momentarily. Will automatically retry in 30 seconds.');
    }

    throw new Error(apiMessage || `Gmail API access error (${res.status}).`);
  }
  if (!res.ok) {
    throw new Error(`Gmail API request failed (${res.status}).`);
  }
  return (await res.json()) as T;
}

async function gmailListMessageIds(
  accessToken: string,
  query: string,
  maxTotal: number
): Promise<string[]> {
  const ids: string[] = [];
  let pageToken = '';
  while (ids.length < maxTotal) {
    const pageSize = Math.min(500, maxTotal - ids.length);
    const pageParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
    const res = await gmailFetch<{
      messages?: Array<{ id: string; threadId?: string }>;
      nextPageToken?: string;
    }>(accessToken, `messages?maxResults=${pageSize}&q=${encodeURIComponent(query)}${pageParam}`);

    const batch = res.messages || [];
    for (const m of batch) {
      if (m.id) ids.push(m.id);
    }
    if (!res.nextPageToken || batch.length === 0) break;
    pageToken = res.nextPageToken;
  }
  return ids;
}

/**
 * Unified Gmail sync:
 * 1. Matches incoming recipient replies (-from:me)
 * 2. Verifies whether each tracked email actually appears in Gmail SENT (paginated beyond 90 messages)
 * 3. Detects bounces, 5.7.1 spam blocks, and Gmail sending-limit notices from mailer-daemon / postmaster
 * 4. Computes exact rolling 24h & 1h sending volume (paginated beyond 500 messages) against Gmail daily limits
 */
export async function syncGmailDeliveryAndReplies(
  accessToken: string,
  userEmail: string,
  trackedEmails: StoredEmailDoc[]
): Promise<GmailSyncResult> {
  const myEmailLower = userEmail.trim().toLowerCase();
  const isFreeGmail = myEmailLower.endsWith('@gmail.com') || myEmailLower.endsWith('@googlemail.com');
  const dailyLimit = isFreeGmail ? 500 : 2000;

  const nowSec = Math.floor(Date.now() / 1000);
  const after24hSec = nowSec - 24 * 60 * 60;
  const after1hSec = nowSec - 60 * 60;

  const MAX_SENT_WINDOW = 600;

  // Run the 5 paginated list queries in parallel using official Gmail search syntax
  const [incomingIds, sentIds, bounceIds, sent24hIds, sent1hIds] = await Promise.all([
    gmailListMessageIds(
      accessToken,
      '-from:me -from:mailer-daemon -from:postmaster newer_than:60d',
      100
    ),
    gmailListMessageIds(accessToken, 'in:sent newer_than:60d', MAX_SENT_WINDOW),
    gmailListMessageIds(
      accessToken,
      '(from:mailer-daemon OR from:postmaster OR subject:"Delivery Status Notification" OR subject:"Undeliverable") newer_than:60d',
      100
    ),
    gmailListMessageIds(accessToken, `in:sent after:${after24hSec}`, 2500),
    gmailListMessageIds(accessToken, `in:sent after:${after1hSec}`, 500),
  ]);

  // 1. Hydrate uncached incoming replies metadata (gentle concurrency of 6 to avoid Gmail 429s)
  const uncachedIncoming = incomingIds.filter((id) => !incomingMetaCache.has(id));
  for (let i = 0; i < uncachedIncoming.length; i += 6) {
    const batch = uncachedIncoming.slice(i, i + 6);
    await Promise.all(
      batch.map(async (id) => {
        try {
          const msg = await gmailFetch<{
            id: string;
            threadId: string;
            snippet?: string;
            internalDate?: string;
            payload?: { headers?: Array<{ name: string; value: string }> };
          }>(
            accessToken,
            `messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`
          );

          const headers = msg.payload?.headers || [];
          const getHeader = (n: string) =>
            headers.find((h) => h.name.toLowerCase() === n.toLowerCase())?.value || '';

          const from = parseFromHeader(getHeader('From'));
          const subject = getHeader('Subject') || '(No subject)';
          const internalMs = Number(msg.internalDate) || Date.parse(getHeader('Date')) || Date.now();

          incomingMetaCache.set(id, {
            id: msg.id,
            threadId: msg.threadId,
            fromEmail: from.email,
            fromName: from.name,
            subject,
            snippet: decodeHtmlEntities(msg.snippet || '').trim(),
            timestamp: new Date(internalMs).toISOString(),
            timestampMs: internalMs,
          });
        } catch (err) {
          if (err instanceof GmailTokenExpiredError) throw err;
        }
      })
    );
  }

  // 2. Hydrate uncached Sent messages metadata (To + Cc + Bcc + Subject + Date)
  // Hydrate up to 180 newest uncached messages per poll so high-volume accounts warm up smoothly without Gmail 429s
  const uncachedSent = sentIds.filter((id) => !sentMetaCache.has(id)).slice(0, 180);
  for (let i = 0; i < uncachedSent.length; i += 6) {
    const batch = uncachedSent.slice(i, i + 6);
    await Promise.all(
      batch.map(async (id) => {
        try {
          const msg = await gmailFetch<{
            id: string;
            threadId: string;
            internalDate?: string;
            payload?: { headers?: Array<{ name: string; value: string }> };
          }>(
            accessToken,
            `messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Bcc&metadataHeaders=Subject&metadataHeaders=Date`
          );

          const headers = msg.payload?.headers || [];
          const getHeader = (n: string) =>
            headers.find((h) => h.name.toLowerCase() === n.toLowerCase())?.value || '';

          const toEmails = extractAllEmails(
            `${getHeader('To')} ${getHeader('Cc')} ${getHeader('Bcc')}`
          );
          const subject = getHeader('Subject') || '';
          const internalMs = Number(msg.internalDate) || Date.parse(getHeader('Date')) || Date.now();

          sentMetaCache.set(id, {
            id: msg.id,
            threadId: msg.threadId,
            toEmails,
            subject,
            timestamp: new Date(internalMs).toISOString(),
            timestampMs: internalMs,
          });
        } catch (err) {
          if (err instanceof GmailTokenExpiredError) throw err;
        }
      })
    );
  }

  // 3. Hydrate uncached Bounce / Delivery Status Notification messages (full body for SMTP codes)
  const uncachedBounces = bounceIds.filter((id) => !bounceMetaCache.has(id));
  for (let i = 0; i < uncachedBounces.length; i += 5) {
    const batch = uncachedBounces.slice(i, i + 5);
    await Promise.all(
      batch.map(async (id) => {
        try {
          const msg = await gmailFetch<{
            id: string;
            threadId: string;
            snippet?: string;
            internalDate?: string;
            payload?: GmailPayloadPart & { headers?: Array<{ name: string; value: string }> };
          }>(accessToken, `messages/${encodeURIComponent(id)}?format=full`);

          const headers = msg.payload?.headers || [];
          const getHeader = (n: string) =>
            headers.find((h) => h.name.toLowerCase() === n.toLowerCase())?.value || '';

          const subject = getHeader('Subject') || 'Delivery Status Notification';
          const failedHeader = getHeader('X-Failed-Recipients');
          const snippet = decodeHtmlEntities(msg.snippet || '').trim();
          const bodyText = extractPlainTextFromPayload(msg.payload);
          const internalMs = Number(msg.internalDate) || Date.parse(getHeader('Date')) || Date.now();

          const candidateEmails = extractAllEmails(`${failedHeader}\n${snippet}\n${bodyText}`).filter(
            (addr) =>
              addr !== myEmailLower &&
              !addr.startsWith('mailer-daemon@') &&
              !addr.startsWith('postmaster@') &&
              !addr.endsWith('@googlemail.com')
          );

          const classified = classifyBounce(bodyText, snippet);

          bounceMetaCache.set(id, {
            id: msg.id,
            threadId: msg.threadId,
            subject,
            failedRecipients: candidateEmails,
            smtpCode: classified.smtpCode,
            category: classified.category,
            reason: classified.reason,
            snippet: snippet.slice(0, 260),
            timestamp: new Date(internalMs).toISOString(),
            timestampMs: internalMs,
          });
        } catch (err) {
          if (err instanceof GmailTokenExpiredError) throw err;
        }
      })
    );
  }

  // Group tracked emails by lowercase recipient email
  const trackedByRecipient = new Map<string, StoredEmailDoc[]>();
  for (const em of trackedEmails) {
    const recipientEmail = parseFromHeader(em.recipient).email;
    if (!recipientEmail) continue;
    const list = trackedByRecipient.get(recipientEmail) || [];
    list.push(em);
    trackedByRecipient.set(recipientEmail, list);
  }

  // Index sent messages by recipient email
  const sentByRecipient = new Map<string, CachedSentMeta[]>();
  for (const id of sentIds) {
    const s = sentMetaCache.get(id);
    if (!s) continue;
    for (const addr of s.toEmails) {
      const list = sentByRecipient.get(addr) || [];
      list.push(s);
      sentByRecipient.set(addr, list);
    }
  }

  // Match Replies
  const repliesByEmailId: Record<string, EmailReply[]> = {};
  for (const id of incomingIds) {
    const meta = incomingMetaCache.get(id);
    if (!meta || !meta.fromEmail || meta.fromEmail === myEmailLower) continue;

    const candidates = trackedByRecipient.get(meta.fromEmail);
    if (!candidates || candidates.length === 0) continue;

    const incomingNormSubj = normalizeSubject(meta.subject);
    const eligible = candidates.filter((c) => {
      const sentMs = Date.parse(c.createdAt) || 0;
      return meta.timestampMs >= sentMs - 5 * 60 * 1000;
    });
    if (eligible.length === 0) continue;

    const subjectMatched = eligible.filter((c) => {
      const cSubj = normalizeSubject(c.subject);
      return (
        cSubj.length > 0 &&
        (incomingNormSubj === cSubj || incomingNormSubj.includes(cSubj) || cSubj.includes(incomingNormSubj))
      );
    });

    const targetList = subjectMatched.length > 0 ? subjectMatched : eligible;
    targetList.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    const matchedEmail = targetList[0];

    const list = repliesByEmailId[matchedEmail.id] || [];
    list.push({
      id: meta.id,
      threadId: meta.threadId,
      fromEmail: meta.fromEmail,
      fromName: meta.fromName,
      subject: meta.subject,
      snippet: meta.snippet,
      timestamp: meta.timestamp,
    });
    repliesByEmailId[matchedEmail.id] = list;
  }

  for (const emailId of Object.keys(repliesByEmailId)) {
    repliesByEmailId[emailId].sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  }

  // Match Bounces to tracked emails + detect any 24h Gmail sending-limit bounce
  const bounceByEmailId = new Map<string, EmailBounceInfo>();
  let recentLimitBounce: GmailQuotaStatus['recentLimitBounce'] = null;
  const nowMs = Date.now();

  for (const id of bounceIds) {
    const b = bounceMetaCache.get(id);
    if (!b) continue;

    if (b.category === 'rate_limit' && nowMs - b.timestampMs <= 24 * 60 * 60 * 1000) {
      if (!recentLimitBounce || b.timestampMs > Date.parse(recentLimitBounce.timestamp)) {
        recentLimitBounce = {
          timestamp: b.timestamp,
          reason: b.reason,
          smtpCode: b.smtpCode,
        };
      }
    }

    for (const failedAddr of b.failedRecipients) {
      const candidates = trackedByRecipient.get(failedAddr);
      if (!candidates || candidates.length === 0) continue;

      const eligible = candidates.filter((c) => {
        const createdMs = Date.parse(c.createdAt) || 0;
        // Bounce arrives after tracker creation (allow 5m clock skew up to 72h retry window)
        return b.timestampMs >= createdMs - 5 * 60 * 1000 && b.timestampMs <= createdMs + 72 * 60 * 60 * 1000;
      });
      if (eligible.length === 0) continue;

      const bounceNormSubj = normalizeSubject(b.subject);
      const subjectMatched = eligible.filter((c) => {
        const cSubj = normalizeSubject(c.subject);
        return (
          cSubj.length > 0 &&
          (bounceNormSubj.includes(cSubj) || cSubj.includes(bounceNormSubj))
        );
      });

      const targetList = subjectMatched.length > 0 ? subjectMatched : eligible;
      targetList.sort((a, bDoc) => Date.parse(bDoc.createdAt) - Date.parse(a.createdAt));
      const matched = targetList[0];

      const existing = bounceByEmailId.get(matched.id);
      if (!existing || b.timestampMs > Date.parse(existing.timestamp)) {
        bounceByEmailId.set(matched.id, {
          id: b.id,
          threadId: b.threadId,
          timestamp: b.timestamp,
          category: b.category,
          smtpCode: b.smtpCode,
          reason: b.reason,
          snippet: b.snippet,
        });
      }
    }
  }

  // Track the oldest hydrated Sent timestamp so we NEVER falsely mark older emails as "not_sent"
  let oldestHydratedSentMs = Number.POSITIVE_INFINITY;
  let hydratedSentCount = 0;
  for (const id of sentIds) {
    const s = sentMetaCache.get(id);
    if (!s) continue;
    hydratedSentCount += 1;
    if (s.timestampMs < oldestHydratedSentMs) {
      oldestHydratedSentMs = s.timestampMs;
    }
  }
  const sentHistoryTruncated = sentIds.length >= MAX_SENT_WINDOW || hydratedSentCount < sentIds.length;

  // Assemble per-email Delivery Status (sent / not_sent / bounced / rate_limited)
  const deliveryByEmailId: Record<string, EmailDeliveryRecord> = {};
  for (const em of trackedEmails) {
    const recipientEmail = parseFromHeader(em.recipient).email;
    const createdMs = Date.parse(em.createdAt) || 0;
    const emNormSubj = normalizeSubject(em.subject);

    // Find matching sent message in Gmail SENT (-30m to +7d to support batch trackers sent later)
    const sentCandidates = (sentByRecipient.get(recipientEmail) || []).filter((s) => {
      return s.timestampMs >= createdMs - 30 * 60 * 1000 && s.timestampMs <= createdMs + 7 * 24 * 60 * 60 * 1000;
    });

    const sentSubjectMatched = sentCandidates.filter((s) => {
      const sNorm = normalizeSubject(s.subject);
      return emNormSubj.length > 0 && (sNorm === emNormSubj || sNorm.includes(emNormSubj) || emNormSubj.includes(sNorm));
    });

    const matchedSent = (sentSubjectMatched.length > 0 ? sentSubjectMatched : sentCandidates).sort(
      (a, b) => Math.abs(a.timestampMs - createdMs) - Math.abs(b.timestampMs - createdMs)
    )[0];

    const bounce = bounceByEmailId.get(em.id) || null;
    const hasReplies = (repliesByEmailId[em.id] || []).length > 0;

    // Only flag "not_sent" if we actually inspected Gmail Sent messages covering this email's timestamp
    const coveredBySentWindow =
      !sentHistoryTruncated ||
      (Number.isFinite(oldestHydratedSentMs) && createdMs >= oldestHydratedSentMs);

    if (bounce) {
      deliveryByEmailId[em.id] = {
        status: bounce.category === 'rate_limit' ? 'rate_limited' : 'bounced',
        sentAt: matchedSent?.timestamp || null,
        gmailMessageId: matchedSent?.id || null,
        bounce,
      };
    } else if (matchedSent || hasReplies) {
      deliveryByEmailId[em.id] = {
        status: 'sent',
        sentAt: matchedSent?.timestamp || em.createdAt,
        gmailMessageId: matchedSent?.id || null,
        bounce: null,
      };
    } else if (
      coveredBySentWindow &&
      nowMs - createdMs > 3 * 60 * 1000 &&
      nowMs - createdMs < 60 * 24 * 60 * 60 * 1000
    ) {
      // Older than 3 minutes, inside inspected Gmail Sent window, and not in Gmail Sent
      deliveryByEmailId[em.id] = {
        status: 'not_sent',
        sentAt: null,
        gmailMessageId: null,
        bounce: null,
      };
    } else {
      deliveryByEmailId[em.id] = {
        status: 'unknown',
        sentAt: null,
        gmailMessageId: null,
        bounce: null,
      };
    }
  }

  const sentLast24h = sent24hIds.length;
  const sentLast1h = sent1hIds.length;
  const limitWarningActive = Boolean(recentLimitBounce) || sentLast24h >= Math.round(dailyLimit * 0.75);

  return {
    repliesByEmailId,
    deliveryByEmailId,
    quota: {
      sentLast24h,
      sentLast1h,
      dailyLimit,
      isWorkspaceAccount: !isFreeGmail,
      limitWarningActive,
      recentLimitBounce,
      lastSyncedAt: new Date().toISOString(),
    },
  };
}

/**
 * Fetches the full Gmail conversation for a tracked email as pure plain text
 * (zero remote <img> tags loaded) so you can safely review your sent message and replies
 * inside BeaconMail without ever triggering your own tracking pixel.
 */
export async function fetchPixelFreeThreadMessages(
  accessToken: string,
  userEmail: string,
  recipient: string,
  subject: string
): Promise<PixelFreeThreadMessage[]> {
  const recipientEmail = parseFromHeader(recipient).email;
  const cleanSubj = normalizeSubject(subject).replace(/"/g, '');
  const queryParts = [`(to:${recipientEmail} OR from:${recipientEmail})`];
  if (cleanSubj.length >= 3) {
    queryParts.push(`"${cleanSubj.slice(0, 60)}"`);
  }

  const search = await gmailFetch<{ threads?: Array<{ id: string }> }>(
    accessToken,
    `threads?maxResults=2&q=${encodeURIComponent(queryParts.join(' '))}`
  );

  let threadId = search.threads?.[0]?.id;
  if (!threadId) {
    const fallback = await gmailFetch<{ threads?: Array<{ id: string }> }>(
      accessToken,
      `threads?maxResults=1&q=${encodeURIComponent(`(to:${recipientEmail} OR from:${recipientEmail})`)}`
    );
    threadId = fallback.threads?.[0]?.id;
  }
  if (!threadId) return [];

  const thread = await gmailFetch<{
    messages?: Array<{
      id: string;
      snippet?: string;
      internalDate?: string;
      payload?: GmailPayloadPart & { headers?: Array<{ name: string; value: string }> };
    }>;
  }>(accessToken, `threads/${encodeURIComponent(threadId)}?format=full`);

  const myEmailLower = userEmail.trim().toLowerCase();

  return (thread.messages || []).map((msg) => {
    const headers = msg.payload?.headers || [];
    const getHeader = (n: string) =>
      headers.find((h) => h.name.toLowerCase() === n.toLowerCase())?.value || '';
    const from = parseFromHeader(getHeader('From'));
    const internalMs = Number(msg.internalDate) || Date.parse(getHeader('Date')) || Date.now();
    const extracted = extractPlainTextFromPayload(msg.payload);
    return {
      id: msg.id,
      fromName: from.name,
      fromEmail: from.email,
      isFromMe: from.email === myEmailLower,
      subject: getHeader('Subject') || subject,
      timestamp: new Date(internalMs).toISOString(),
      bodyText: extracted || decodeHtmlEntities(msg.snippet || ''),
    };
  });
}
