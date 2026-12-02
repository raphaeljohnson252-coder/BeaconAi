import type { EmailReply } from '../types';
import type { StoredEmailDoc } from './firestoreStore';

export class GmailTokenExpiredError extends Error {
  constructor(message = 'Gmail session expired. Reconnect Gmail to continue tracking replies.') {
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

interface CachedMessageMeta {
  id: string;
  threadId: string;
  fromEmail: string;
  fromName: string;
  subject: string;
  snippet: string;
  timestamp: string;
  timestampMs: number;
}

// In-memory metadata cache so 30s polls only fetch brand-new incoming Gmail message IDs
const messageMetaCache = new Map<string, CachedMessageMeta>();

export function clearGmailMessageCache(): void {
  messageMetaCache.clear();
}

function parseFromHeader(raw: string): { email: string; name: string } {
  const angleMatch = raw.match(/<([^>]+)>/);
  const email = (angleMatch ? angleMatch[1] : raw).trim().toLowerCase();
  const namePart = angleMatch ? raw.slice(0, angleMatch.index).trim().replace(/^["']|["']$/g, '') : '';
  return { email, name: namePart || email };
}

function normalizeSubject(subject: string): string {
  return subject
    .replace(/^(\s*(re|fwd|fw)\s*:\s*)+/gi, '')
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
  if (payload.mimeType === 'text/plain' && payload.body?.data) {
    return decodeBase64Url(payload.body.data).trim();
  }
  if (Array.isArray(payload.parts)) {
    for (const part of payload.parts) {
      const plain = extractPlainTextFromPayload(part);
      if (plain) return plain;
    }
    // Fallback: strip HTML tags cleanly (never renders <img> pixels!)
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
  if (res.status === 403) {
    throw new GmailTokenExpiredError(
      'Gmail read permission was not granted. Click "Connect Gmail Replies" and allow Gmail read access.'
    );
  }
  if (!res.ok) {
    throw new Error(`Gmail API request failed (${res.status}).`);
  }
  return (await res.json()) as T;
}

/**
 * Polls recent incoming Gmail messages (excluding user's own sent messages) and matches replies
 * to tracked BeaconMail emails by recipient address, normalized subject, and timestamp.
 */
export async function syncRepliesForTrackedEmails(
  accessToken: string,
  userEmail: string,
  trackedEmails: StoredEmailDoc[]
): Promise<Record<string, EmailReply[]>> {
  if (trackedEmails.length === 0) return {};

  const myEmailLower = userEmail.trim().toLowerCase();

  // Fetch recent incoming messages from the last 60 days (excludes messages sent by user)
  const listData = await gmailFetch<{ messages?: Array<{ id: string; threadId: string }> }>(
    accessToken,
    `messages?maxResults=60&q=${encodeURIComponent('-from:me newer_than:60d')}`
  );

  const ids = (listData.messages || []).map((m) => m.id);
  const uncachedIds = ids.filter((id) => !messageMetaCache.has(id));

  // Fetch metadata in small parallel batches of 10
  for (let i = 0; i < uncachedIds.length; i += 10) {
    const batch = uncachedIds.slice(i, i + 10);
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

          messageMetaCache.set(id, {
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

  // Group tracked emails by lowercase recipient email for O(1) lookup
  const trackedByRecipient = new Map<string, StoredEmailDoc[]>();
  for (const em of trackedEmails) {
    const recipientEmail = parseFromHeader(em.recipient).email;
    if (!recipientEmail) continue;
    const list = trackedByRecipient.get(recipientEmail) || [];
    list.push(em);
    trackedByRecipient.set(recipientEmail, list);
  }

  const repliesByEmailId: Record<string, EmailReply[]> = {};

  for (const id of ids) {
    const meta = messageMetaCache.get(id);
    if (!meta || !meta.fromEmail || meta.fromEmail === myEmailLower) continue;

    const candidates = trackedByRecipient.get(meta.fromEmail);
    if (!candidates || candidates.length === 0) continue;

    const incomingNormSubj = normalizeSubject(meta.subject);
    const eligible = candidates.filter((c) => {
      const sentMs = Date.parse(c.createdAt) || 0;
      return meta.timestampMs >= sentMs - 5 * 60 * 1000;
    });
    if (eligible.length === 0) continue;

    // Prefer exact/partial normalized subject match; otherwise fall back to most recent sent email to that recipient
    const subjectMatched = eligible.filter((c) => {
      const cSubj = normalizeSubject(c.subject);
      return cSubj.length > 0 && (incomingNormSubj === cSubj || incomingNormSubj.includes(cSubj) || cSubj.includes(incomingNormSubj));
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

  return repliesByEmailId;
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
    // Retry matching recipient only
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
