import type { User } from 'firebase/auth';
import {
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type {
  ActivityItem,
  ApiKeySummary,
  AppConfig,
  ClickEvent,
  CreatedApiKeyResponse,
  DailySeriesPoint,
  DashboardMetrics,
  DashboardPayload,
  DeviceCategory,
  EmailDeliveryRecord,
  EmailReply,
  OpenEvent,
  TrackedEmail,
  TrackedEmailComputed,
  TrackedLink,
  TrackerSource,
} from '../types';
import {
  buildLagosShiftAnalytics,
  classifyLagosShift,
  formatShiftCsvLabel,
} from './shifts';
import { classifyEmailViews } from './viewConfidence';

export interface UserProfileRecord {
  uid: string;
  email: string;
  displayName: string;
  customBaseUrl: string;
  ignoreInitialSeconds: number;
}

export interface StoredEmailDoc {
  id: string;
  ownerUid: string;
  token: string;
  recipient: string;
  recipientName: string;
  subject: string;
  campaign: string;
  notes: string;
  source: TrackerSource;
  links: Array<{
    id: string;
    token: string;
    label: string;
    destinationUrl: string;
    createdAt: string;
  }>;
  connectorKeyHash: string;
  createdAt: string;
  collectionName: 'user-emails' | 'muse-trackers';
}

export interface StoredEventDoc {
  id: string;
  ownerUid: string;
  emailId: string;
  token: string;
  type: 'open' | 'click';
  client: string;
  device: DeviceCategory;
  isProxy: boolean;
  isSelfPreview: boolean;
  isTest: boolean;
  ipHash: string;
  linkId: string;
  linkLabel: string;
  timestamp: string;
}

function randomBase64Url(bytesLen: number): string {
  const arr = new Uint8Array(bytesLen);
  crypto.getRandomValues(arr);
  let binary = '';
  for (let i = 0; i < arr.length; i++) {
    binary += String.fromCharCode(arr[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function randomHex(bytesLen: number): string {
  const arr = new Uint8Array(bytesLen);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256HexBrowser(input: string): Promise<string> {
  const encoded = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function timestampToIso(value: unknown): string {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (value && typeof value === 'object' && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

function normalizeHttpUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function normalizeBaseUrl(raw: string): string | null {
  const valid = normalizeHttpUrl(raw);
  if (!valid) return null;
  const cleaned = valid.replace(/\/+$/, '');
  return cleaned.length <= 512 ? cleaned : null;
}

function sanitizeText(raw: string | undefined, maxLen: number): string {
  return (raw || '').trim().slice(0, maxLen);
}

export async function ensureUserProfile(user: User): Promise<UserProfileRecord> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data();
      return {
        uid: user.uid,
        email: typeof data.email === 'string' ? data.email : user.email || '',
        displayName: typeof data.displayName === 'string' ? data.displayName : user.displayName || '',
        customBaseUrl: typeof data.customBaseUrl === 'string' ? data.customBaseUrl : '',
        ignoreInitialSeconds:
          typeof data.ignoreInitialSeconds === 'number' ? data.ignoreInitialSeconds : 30,
      };
    }

    const fresh = {
      uid: user.uid,
      email: sanitizeText(user.email || '', 254),
      displayName: sanitizeText(user.displayName || user.email?.split('@')[0] || 'Team Member', 120),
      customBaseUrl: '',
      ignoreInitialSeconds: 30,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, fresh);
    return {
      uid: user.uid,
      email: fresh.email,
      displayName: fresh.displayName,
      customBaseUrl: '',
      ignoreInitialSeconds: 30,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function saveUserConfig(
  uid: string,
  payload: { customBaseUrl: string; ignoreInitialSeconds: number }
): Promise<void> {
  const trimmedUrl = payload.customBaseUrl.trim();
  let normalizedUrl = '';
  if (trimmedUrl !== '') {
    const valid = normalizeBaseUrl(trimmedUrl);
    if (!valid) {
      throw new Error('Public tracking base URL must be a valid http:// or https:// URL (max 512 chars).');
    }
    normalizedUrl = valid;
  }

  const ignoreSec = Math.max(0, Math.min(60, Math.round(Number(payload.ignoreInitialSeconds) || 0)));
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      customBaseUrl: normalizedUrl,
      ignoreInitialSeconds: ignoreSec,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function createUserTracker(
  uid: string,
  input: {
    recipient: string;
    recipientName?: string;
    subject: string;
    campaign?: string;
    notes?: string;
    links?: Array<{ label: string; url: string }>;
    source?: TrackerSource;
  },
  config: AppConfig,
  activeConnectorKeyHash = ''
): Promise<TrackedEmailComputed> {
  const recipient = sanitizeText(input.recipient, 254);
  const subject = sanitizeText(input.subject, 240);
  if (!recipient) throw new Error('Recipient email is required.');
  if (!subject) throw new Error('Email subject is required.');

  const recipientName = sanitizeText(input.recipientName, 120);
  const campaign = sanitizeText(input.campaign, 100) || 'General Outreach';
  const notes = sanitizeText(input.notes, 500);
  const source: TrackerSource = input.source || 'dashboard';
  const nowIso = new Date().toISOString();

  const emailId = `em_${randomHex(12)}`;
  const token = randomBase64Url(14);
  const validKeyHash = /^[a-f0-9]{64}$/.test(activeConnectorKeyHash) ? activeConnectorKeyHash : '';

  const parsedLinks: Array<{
    id: string;
    token: string;
    label: string;
    destinationUrl: string;
    createdAt: string;
  }> = [];

  for (const item of (input.links || []).slice(0, 15)) {
    if (!item.url.trim()) continue;
    const validUrl = normalizeHttpUrl(item.url);
    if (!validUrl) {
      throw new Error(`Invalid link URL "${item.url}". Only http:// and https:// URLs are allowed.`);
    }
    parsedLinks.push({
      id: `lk_${randomHex(8)}`,
      token: randomBase64Url(12),
      label: sanitizeText(item.label, 100) || new URL(validUrl).hostname,
      destinationUrl: validUrl,
      createdAt: nowIso,
    });
  }

  const batch = writeBatch(db);
  batch.set(doc(db, 'users', uid, 'emails', emailId), {
    id: emailId,
    ownerUid: uid,
    token,
    recipient,
    recipientName,
    subject,
    campaign,
    notes,
    source,
    links: parsedLinks,
    connectorKeyHash: validKeyHash,
    createdAt: serverTimestamp(),
  });

  batch.set(doc(db, 'pixelTokens', token), {
    token,
    ownerUid: uid,
    emailId,
    connectorKeyHash: validKeyHash,
    ignoreInitialSeconds: config.ignoreInitialSeconds,
    createdAt: serverTimestamp(),
  });

  for (const lnk of parsedLinks) {
    batch.set(doc(db, 'linkTokens', lnk.token), {
      linkToken: lnk.token,
      ownerUid: uid,
      emailId,
      linkId: lnk.id,
      label: lnk.label,
      destinationUrl: lnk.destinationUrl,
      connectorKeyHash: validKeyHash,
      createdAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `users/${uid}/emails/${emailId}`);
  }

  return computeSingleEmail(
    {
      id: emailId,
      token,
      recipient,
      recipientName,
      subject,
      campaign,
      notes,
      source,
      createdAt: nowIso,
      opens: [],
      links: parsedLinks.map((l) => ({ ...l, clicks: [] })),
    },
    config.effectiveBaseUrl
  );
}

export async function createBatchUserTrackers(
  uid: string,
  input: {
    recipients: Array<{ recipient: string; recipientName?: string; subject?: string }>;
    subject: string;
    campaign?: string;
    links?: Array<{ label: string; url: string }>;
  },
  config: AppConfig,
  activeConnectorKeyHash = ''
): Promise<TrackedEmailComputed[]> {
  if (input.recipients.length === 0) throw new Error('Enter at least one recipient.');
  if (input.recipients.length > 100) throw new Error('Batch limit is 100 recipients per request.');

  const results: TrackedEmailComputed[] = [];
  for (const entry of input.recipients) {
    const created = await createUserTracker(
      uid,
      {
        recipient: entry.recipient,
        recipientName: entry.recipientName,
        subject: entry.subject || input.subject,
        campaign: input.campaign || 'Batch Outreach',
        links: input.links,
        source: 'batch-csv',
      },
      config,
      activeConnectorKeyHash
    );
    results.push(created);
  }
  return results;
}

export async function deleteUserTracker(
  uid: string,
  email: StoredEmailDoc
): Promise<void> {
  const docRef =
    email.collectionName === 'muse-trackers'
      ? doc(db, 'museTrackers', email.id)
      : doc(db, 'users', uid, 'emails', email.id);
  const path = email.collectionName === 'muse-trackers' ? `museTrackers/${email.id}` : `users/${uid}/emails/${email.id}`;

  try {
    await deleteDoc(docRef);
    void deleteDoc(doc(db, 'pixelTokens', email.token)).catch(() => {});
    for (const lnk of email.links) {
      void deleteDoc(doc(db, 'linkTokens', lnk.token)).catch(() => {});
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function deleteTrackingEvent(eventId: string): Promise<void> {
  const path = `trackingEvents/${eventId}`;
  try {
    await deleteDoc(doc(db, 'trackingEvents', eventId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function generateUserConnectorKey(
  uid: string,
  name: string,
  currentPayload: DashboardPayload | null
): Promise<CreatedApiKeyResponse> {
  const safeName = sanitizeText(name, 80) || 'Muse AI Connector';
  const secretKey = `bm_live_${randomHex(24)}`;
  const prefix = secretKey.slice(0, 14);
  const keyHash = await sha256HexBrowser(secretKey);

  try {
    await setDoc(doc(db, 'connectorKeys', keyHash), {
      keyHash,
      ownerUid: uid,
      name: safeName,
      prefix,
      revoked: false,
      createdAt: serverTimestamp(),
      lastUsedAt: null,
    });

    const summary = buildSnapshotPayload(uid, keyHash, currentPayload);
    await setDoc(doc(db, 'connectorKeys', keyHash, 'snapshots', 'latest'), summary);

    return {
      key: {
        id: keyHash,
        name: safeName,
        prefix,
        createdAt: new Date().toISOString(),
        lastUsedAt: null,
        revoked: false,
      },
      secretKey,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `connectorKeys/${keyHash}`);
  }
}

export async function revokeUserConnectorKey(keyHash: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'connectorKeys', keyHash), {
      revoked: true,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `connectorKeys/${keyHash}`);
  }
}

function buildSnapshotPayload(uid: string, keyHash: string, payload: DashboardPayload | null) {
  const emails = payload?.emails || [];
  return {
    ownerUid: uid,
    keyHash,
    totalTracked: payload?.metrics.totalTracked || 0,
    openedEmails: payload?.metrics.openedEmails || 0,
    totalViews: payload?.metrics.totalViews || 0,
    totalClicks: payload?.metrics.totalClicks || 0,
    recentEmails: emails.slice(0, 50).map((e) => ({
      id: e.id,
      recipient: e.recipient,
      recipientName: e.recipientName,
      subject: e.subject,
      campaign: e.campaign,
      status: e.status,
      views: e.validOpenCount,
      clicks: e.totalClickCount,
      lastOpenedAt: e.lastOpenedAt || '',
      createdAt: e.createdAt,
    })),
    updatedAt: serverTimestamp(),
  };
}

export async function syncActiveConnectorSnapshots(
  uid: string,
  activeKeys: ApiKeySummary[],
  payload: DashboardPayload
): Promise<void> {
  for (const key of activeKeys) {
    if (key.revoked || !/^[a-f0-9]{64}$/.test(key.id)) continue;
    try {
      const ref = doc(db, 'connectorKeys', key.id, 'snapshots', 'latest');
      const snap = await getDoc(ref);
      const next = buildSnapshotPayload(uid, key.id, payload);
      if (snap.exists()) {
        const cur = snap.data();
        const curDigest = JSON.stringify({
          totalTracked: cur.totalTracked ?? 0,
          openedEmails: cur.openedEmails ?? 0,
          totalViews: cur.totalViews ?? 0,
          totalClicks: cur.totalClicks ?? 0,
          recentEmails: Array.isArray(cur.recentEmails) ? cur.recentEmails : [],
        });
        const nextDigest = JSON.stringify({
          totalTracked: next.totalTracked,
          openedEmails: next.openedEmails,
          totalViews: next.totalViews,
          totalClicks: next.totalClicks,
          recentEmails: next.recentEmails,
        });
        if (curDigest === nextDigest) {
          continue;
        }
        await updateDoc(ref, {
          totalTracked: next.totalTracked,
          openedEmails: next.openedEmails,
          totalViews: next.totalViews,
          totalClicks: next.totalClicks,
          recentEmails: next.recentEmails,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(ref, next);
      }
    } catch {
      // Best-effort background snapshot sync
    }
  }
}

// =========================================================================
// Client-Side Aggregation & Computation
// =========================================================================
function buildMusePrompt(
  recipient: string,
  subject: string,
  pixelUrl: string,
  pixelHtml: string,
  computedLinks: Array<{ label: string; destinationUrl: string; trackedUrl: string }>
): string {
  const linkLines =
    computedLinks.length > 0
      ? `\nReplace these destination URLs with their tracked links:\n${computedLinks
          .map((l) => `- ${l.label || l.destinationUrl}: ${l.trackedUrl}`)
          .join('\n')}`
      : '';

  return [
    `Send an HTML email to ${recipient} with subject "${subject}".`,
    `At the very end of the HTML email body, include this invisible open-tracking image tag verbatim:`,
    pixelHtml,
    `(Direct pixel image URL if using an image block: ${pixelUrl})`,
    linkLines,
  ]
    .filter(Boolean)
    .join('\n');
}

export function computeSingleEmail(email: TrackedEmail, baseUrl: string): TrackedEmailComputed {
  const pixelUrl = `${baseUrl}/i/${email.token}.png`;
  const pixelHtml = `<img src="${pixelUrl}" width="2" height="2" alt="" border="0" style="display:block;border:0;outline:none;text-decoration:none;" />`;

  const replies = email.replies || [];
  const baseDelivery: EmailDeliveryRecord = email.delivery || {
    status: 'unknown',
    sentAt: null,
    gmailMessageId: null,
    bounce: null,
  };

  const confidenceSummary = classifyEmailViews({
    createdAt: email.createdAt,
    sentAt: baseDelivery.sentAt,
    opens: email.opens,
    links: email.links,
    replies,
  });

  const classifiedOpens = confidenceSummary.classifiedOpens;
  const validOpens = classifiedOpens.filter((o) => !o.isSelfPreview);
  const proxyOpenCount = validOpens.filter((o) => o.isProxy).length;
  const uniqueViewerSet = new Set(validOpens.map((o) => `${o.ipHash}:${o.client}`));

  const computedLinks = email.links.map((link) => {
    const trackedUrl = `${baseUrl}/c/${link.token}`;
    const uniqueClickers = new Set(link.clicks.map((c) => `${c.ipHash}:${c.client}`)).size;
    return {
      ...link,
      trackedUrl,
      clickCount: link.clicks.length,
      uniqueClickCount: uniqueClickers,
    };
  });

  const totalClickCount = computedLinks.reduce((sum, l) => sum + l.clickCount, 0);
  const firstOpenedAt = validOpens.length > 0 ? validOpens[0].timestamp : null;
  const lastOpenedAt = validOpens.length > 0 ? validOpens[validOpens.length - 1].timestamp : null;
  const lastRepliedAt = replies.length > 0 ? replies[replies.length - 1].timestamp : null;

  const resolvedDelivery: EmailDeliveryRecord = email.delivery || {
    status: validOpens.length > 0 || totalClickCount > 0 || replies.length > 0 ? 'sent' : 'unknown',
    sentAt: validOpens.length > 0 || totalClickCount > 0 || replies.length > 0 ? email.createdAt : null,
    gmailMessageId: null,
    bounce: null,
  };

  // If the email already has verified opens, clicks, or replies, it definitely sent
  const delivery: EmailDeliveryRecord =
    resolvedDelivery.status === 'not_sent' &&
    (validOpens.length > 0 || totalClickCount > 0 || replies.length > 0)
      ? { ...resolvedDelivery, status: 'sent', sentAt: email.createdAt }
      : resolvedDelivery;

  const status: TrackedEmailComputed['status'] =
    delivery.status === 'rate_limited'
      ? 'rate_limited'
      : delivery.status === 'bounced'
        ? 'bounced'
        : replies.length > 0
          ? 'replied'
          : totalClickCount > 0
            ? 'clicked'
            : validOpens.length > 0
              ? 'opened'
              : delivery.status === 'not_sent'
                ? 'not_sent'
                : 'unopened';

  const musePrompt = buildMusePrompt(
    email.recipient,
    email.subject,
    pixelUrl,
    pixelHtml,
    computedLinks.map((l) => ({
      label: l.label,
      destinationUrl: l.destinationUrl,
      trackedUrl: l.trackedUrl,
    }))
  );

  const lagosShift = classifyLagosShift(delivery.sentAt || email.createdAt);

  return {
    ...email,
    opens: classifiedOpens,
    pixelUrl,
    pixelHtml,
    musePrompt,
    validOpenCount: validOpens.length,
    uniqueViewerCount: uniqueViewerSet.size,
    proxyOpenCount,
    confirmedOpenCount: confidenceSummary.confirmedOpenCount,
    likelyOpenCount: confidenceSummary.likelyOpenCount,
    autoPreloadCount: confidenceSummary.autoPreloadCount,
    appleAutoPreloadCount: confidenceSummary.appleAutoPreloadCount,
    viewConfidence: confidenceSummary.viewConfidence,
    viewConfidenceLabel: confidenceSummary.viewConfidenceLabel,
    viewConfidenceReason: confidenceSummary.viewConfidenceReason,
    totalClickCount,
    replies,
    replyCount: replies.length,
    lastRepliedAt,
    firstOpenedAt,
    lastOpenedAt,
    delivery,
    shift: lagosShift.shift,
    shiftDate: lagosShift.shiftDate,
    shiftDateLabel: lagosShift.shiftDateLabel,
    lagosTimeLabel: lagosShift.lagosTimeLabel,
    status,
    computedLinks,
  };
}

export function assembleDashboardPayload(
  emailDocs: StoredEmailDoc[],
  eventDocs: StoredEventDoc[],
  config: AppConfig,
  senderIpHashes?: Set<string>,
  repliesByEmailId?: Record<string, EmailReply[]>,
  deliveryByEmailId?: Record<string, EmailDeliveryRecord>
): DashboardPayload {
  const opensByEmail = new Map<string, OpenEvent[]>();
  const clicksByLink = new Map<string, ClickEvent[]>();

  const sortedEvents = [...eventDocs].sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));

  for (const ev of sortedEvents) {
    if (ev.type === 'open') {
      const matchedSenderIp =
        Boolean(senderIpHashes && ev.ipHash && !ev.isTest && !ev.isProxy && senderIpHashes.has(ev.ipHash));
      const list = opensByEmail.get(ev.emailId) || [];
      list.push({
        id: ev.id,
        timestamp: ev.timestamp,
        client: ev.client,
        device: ev.device,
        isProxy: ev.isProxy,
        isSelfPreview: ev.isSelfPreview || matchedSenderIp,
        isTest: ev.isTest,
        ipHash: ev.ipHash,
      });
      opensByEmail.set(ev.emailId, list);
    } else if (ev.type === 'click') {
      const key = `${ev.emailId}:${ev.linkId || ev.token}`;
      const list = clicksByLink.get(key) || [];
      list.push({
        id: ev.id,
        timestamp: ev.timestamp,
        client: ev.client,
        device: ev.device,
        ipHash: ev.ipHash,
      });
      clicksByLink.set(key, list);
    }
  }

  const emails: TrackedEmail[] = emailDocs.map((docItem) => {
    const links: TrackedLink[] = (docItem.links || []).map((l) => {
      const clicksById = clicksByLink.get(`${docItem.id}:${l.id}`) || [];
      const clicksByTok = clicksByLink.get(`${docItem.id}:${l.token}`) || [];
      const mergedClicks = clicksById.length > 0 ? clicksById : clicksByTok;
      return {
        ...l,
        clicks: mergedClicks,
      };
    });

    return {
      id: docItem.id,
      token: docItem.token,
      recipient: docItem.recipient,
      recipientName: docItem.recipientName,
      subject: docItem.subject,
      campaign: docItem.campaign,
      notes: docItem.notes,
      source: docItem.source,
      createdAt: docItem.createdAt,
      opens: opensByEmail.get(docItem.id) || [],
      links,
      replies: repliesByEmailId?.[docItem.id] || [],
      delivery: deliveryByEmailId?.[docItem.id],
    };
  });

  const computedEmails = emails
    .map((e) => computeSingleEmail(e, config.effectiveBaseUrl))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

  const totalTracked = computedEmails.length;
  const bouncedEmails = computedEmails.filter((e) => e.delivery.status === 'bounced').length;
  const rateLimitedEmails = computedEmails.filter((e) => e.delivery.status === 'rate_limited').length;
  const notSentCount = computedEmails.filter((e) => e.delivery.status === 'not_sent').length;
  const sentConfirmed = computedEmails.filter((e) => e.delivery.status === 'sent').length;
  const totalFailed = bouncedEmails + rateLimitedEmails;
  const deliveredDenominator = sentConfirmed + totalFailed;
  const deliveryRate =
    deliveredDenominator > 0 ? Math.round((sentConfirmed / deliveredDenominator) * 1000) / 10 : 100;

  const openedEmails = computedEmails.filter(
    (e) => e.validOpenCount > 0 || e.totalClickCount > 0 || e.replyCount > 0
  ).length;
  const confirmedOpenedEmails = computedEmails.filter((e) => e.viewConfidence === 'confirmed').length;
  const likelyOpenedEmails = computedEmails.filter((e) => e.viewConfidence === 'likely').length;
  const autoOnlyOpenedEmails = computedEmails.filter((e) => e.viewConfidence === 'auto').length;
  const realOpenedEmails = confirmedOpenedEmails + likelyOpenedEmails;

  const clickedEmails = computedEmails.filter((e) => e.totalClickCount > 0).length;
  const repliedEmails = computedEmails.filter((e) => e.replyCount > 0).length;
  const totalViews = computedEmails.reduce((sum, e) => sum + e.validOpenCount, 0);
  const confirmedViews = computedEmails.reduce((sum, e) => sum + e.confirmedOpenCount, 0);
  const likelyViews = computedEmails.reduce((sum, e) => sum + e.likelyOpenCount, 0);
  const autoPreloadViews = computedEmails.reduce((sum, e) => sum + e.autoPreloadCount, 0);
  const proxyViews = computedEmails.reduce((sum, e) => sum + e.proxyOpenCount, 0);
  const totalClicks = computedEmails.reduce((sum, e) => sum + e.totalClickCount, 0);

  const metrics: DashboardMetrics = {
    totalTracked,
    sentConfirmed,
    notSentCount,
    bouncedEmails,
    rateLimitedEmails,
    deliveryRate,
    openedEmails,
    openRate: totalTracked > 0 ? Math.round((openedEmails / totalTracked) * 1000) / 10 : 0,
    confirmedOpenedEmails,
    likelyOpenedEmails,
    autoOnlyOpenedEmails,
    realOpenRate: totalTracked > 0 ? Math.round((realOpenedEmails / totalTracked) * 1000) / 10 : 0,
    totalViews,
    confirmedViews,
    likelyViews,
    autoPreloadViews,
    proxyViews,
    clickedEmails,
    totalClicks,
    clickRate: totalTracked > 0 ? Math.round((clickedEmails / totalTracked) * 1000) / 10 : 0,
    repliedEmails,
    replyRate: totalTracked > 0 ? Math.round((repliedEmails / totalTracked) * 1000) / 10 : 0,
  };

  // Build 14-day Lagos shift analytics & aligned daily wave series
  const { totals: shiftTotals, dailyRows: dailyShiftBreakdown } = buildLagosShiftAnalytics(computedEmails, 14);

  const dailySeries: DailySeriesPoint[] = [...dailyShiftBreakdown]
    .reverse()
    .map((row) => ({
      date: row.date,
      label: row.label,
      opens: 0,
      clicks: 0,
      sent: row.totalSent,
      daySent: row.day.sent,
      nightSent: row.night.sent,
      offSent: row.off.sent,
    }));

  const dayMap = new Map<string, DailySeriesPoint>(dailySeries.map((pt) => [pt.date, pt]));

  for (const email of emails) {
    for (const o of email.opens) {
      if (o.isSelfPreview) continue;
      const key = classifyLagosShift(o.timestamp).shiftDate;
      const b = dayMap.get(key);
      if (b) b.opens += 1;
    }
    for (const l of email.links) {
      for (const c of l.clicks) {
        const key = classifyLagosShift(c.timestamp).shiftDate;
        const b = dayMap.get(key);
        if (b) b.clicks += 1;
      }
    }
  }

  const recentActivity: ActivityItem[] = [];
  for (const email of computedEmails) {
    for (const o of email.opens) {
      if (o.isSelfPreview) continue;
      recentActivity.push({
        id: o.id,
        type: 'open',
        emailId: email.id,
        recipient: email.recipient,
        subject: email.subject,
        campaign: email.campaign,
        timestamp: o.timestamp,
        client: o.client,
        device: o.device,
        isProxy: o.isProxy,
        isTest: o.isTest,
        viewConfidence: o.confidence,
        viewConfidenceReason: o.confidenceReason,
      });
    }
    for (const l of email.links) {
      for (const c of l.clicks) {
        recentActivity.push({
          id: c.id,
          type: 'click',
          emailId: email.id,
          recipient: email.recipient,
          subject: email.subject,
          campaign: email.campaign,
          timestamp: c.timestamp,
          client: c.client,
          device: c.device,
          viewConfidence: 'confirmed',
          viewConfidenceReason: 'Recipient clicked a tracked link',
          linkLabel: l.label,
          destinationUrl: l.destinationUrl,
        });
      }
    }
    for (const r of email.replies || []) {
      recentActivity.push({
        id: `reply_${r.id}`,
        type: 'reply',
        emailId: email.id,
        recipient: email.recipient,
        subject: r.subject || email.subject,
        campaign: email.campaign,
        timestamp: r.timestamp,
        client: 'Gmail Reply',
        device: 'Unknown',
        replyFrom: r.fromName || r.fromEmail,
        replySnippet: r.snippet,
      });
    }
    if (email.delivery?.bounce) {
      const b = email.delivery.bounce;
      recentActivity.push({
        id: `bounce_${b.id}`,
        type: b.category === 'rate_limit' ? 'rate_limit' : 'bounce',
        emailId: email.id,
        recipient: email.recipient,
        subject: email.subject,
        campaign: email.campaign,
        timestamp: b.timestamp,
        client: b.smtpCode ? `SMTP ${b.smtpCode}` : 'Mail Delivery System',
        device: 'Unknown',
        bounceCode: b.smtpCode,
        bounceReason: b.reason,
      });
    }
  }
  recentActivity.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));

  const campaigns = Array.from(new Set(emails.map((e) => e.campaign).filter(Boolean))).sort((a, b) =>
    a.localeCompare(b)
  );

  return {
    config,
    metrics,
    dailySeries,
    shiftTotals,
    dailyShiftBreakdown,
    recentActivity: recentActivity.slice(0, 40),
    campaigns,
    emails: computedEmails,
  };
}

export function downloadEmailsCsv(emails: TrackedEmailComputed[]): void {
  const escapeCsvCell = (value: string | number): string => {
    const str = String(value ?? '');
    const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
    return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };

  const headers = [
    'Recipient',
    'Name',
    'Subject',
    'Campaign',
    'Work Shift (Lagos)',
    'Shift Date (Lagos)',
    'Lagos Time',
    'Source',
    'Delivery Status',
    'Bounce Code',
    'Bounce Reason',
    'Status',
    'View Confidence',
    'Views',
    'Confirmed Direct Views',
    'Likely Proxy Views',
    'Auto-Preload Views (Apple/Proxy)',
    'Unique Viewers',
    'Image Proxy Opens',
    'Link Clicks',
    'Replies',
    'First Opened At',
    'Last Opened At',
    'Last Replied At',
    'Created At',
    'Pixel URL',
  ];

  const rows = emails.map((e) =>
    [
      e.recipient,
      e.recipientName,
      e.subject,
      e.campaign,
      formatShiftCsvLabel(e.shift),
      e.shiftDate,
      e.lagosTimeLabel,
      e.source,
      e.delivery.status,
      e.delivery.bounce?.smtpCode || '',
      e.delivery.bounce?.reason || '',
      e.status,
      e.viewConfidenceLabel,
      e.validOpenCount,
      e.confirmedOpenCount,
      e.likelyOpenCount,
      e.autoPreloadCount,
      e.uniqueViewerCount,
      e.proxyOpenCount,
      e.totalClickCount,
      e.replyCount,
      e.firstOpenedAt || '',
      e.lastOpenedAt || '',
      e.lastRepliedAt || '',
      e.createdAt,
      e.pixelUrl,
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  const csv = [headers.join(','), ...rows].join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `beaconmail-tracking-export.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
