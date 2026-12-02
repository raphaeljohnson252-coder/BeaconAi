import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { Express, NextFunction, Request, Response } from 'express';

type DeviceCategory = 'Desktop' | 'Mobile' | 'Proxy' | 'Unknown';
type TrackerSource = 'dashboard' | 'muse-api' | 'batch-csv';

interface OpenEvent {
  id: string;
  timestamp: string;
  client: string;
  device: DeviceCategory;
  isProxy: boolean;
  isSelfPreview: boolean;
  isTest: boolean;
  ipHash: string;
}

interface ClickEvent {
  id: string;
  timestamp: string;
  client: string;
  device: DeviceCategory;
  ipHash: string;
}

interface TrackedLink {
  id: string;
  token: string;
  label: string;
  destinationUrl: string;
  createdAt: string;
  clicks: ClickEvent[];
}

interface TrackedEmail {
  id: string;
  token: string;
  recipient: string;
  recipientName: string;
  subject: string;
  campaign: string;
  notes: string;
  source: TrackerSource;
  createdAt: string;
  opens: OpenEvent[];
  links: TrackedLink[];
}

interface TrackedEmailComputed extends TrackedEmail {
  pixelUrl: string;
  pixelHtml: string;
  musePrompt: string;
  validOpenCount: number;
  uniqueViewerCount: number;
  proxyOpenCount: number;
  totalClickCount: number;
  firstOpenedAt: string | null;
  lastOpenedAt: string | null;
  status: 'clicked' | 'opened' | 'unopened';
  computedLinks: Array<
    TrackedLink & {
      trackedUrl: string;
      clickCount: number;
      uniqueClickCount: number;
    }
  >;
}

interface ActivityItem {
  id: string;
  type: 'open' | 'click';
  emailId: string;
  recipient: string;
  subject: string;
  campaign: string;
  timestamp: string;
  client: string;
  device: DeviceCategory;
  isProxy?: boolean;
  isTest?: boolean;
  linkLabel?: string;
  destinationUrl?: string;
}

interface DailySeriesPoint {
  date: string;
  label: string;
  opens: number;
  clicks: number;
  sent: number;
}

interface ApiKeySummary {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  revoked: boolean;
}

interface StoredApiKey extends ApiKeySummary {
  keyHash: string;
}

interface TrackerStore {
  settings: {
    customBaseUrl: string;
    ignoreInitialSeconds: number;
  };
  emails: TrackedEmail[];
  apiKeys: StoredApiKey[];
}

// 1x1 transparent GIF (42 bytes)
const TRANSPARENT_GIF = Buffer.from(
  'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
  'base64'
);

const IS_VERCEL = process.env.VERCEL === '1' || Boolean(process.env.VERCEL_ENV);
const DATA_DIR = IS_VERCEL
  ? path.resolve(os.tmpdir(), 'beaconmail-data')
  : path.resolve(process.cwd(), 'data');
const STORE_PATH = path.resolve(DATA_DIR, 'tracker-store.json');
const TEMP_STORE_PATH = path.resolve(DATA_DIR, 'tracker-store.json.tmp');

if (!STORE_PATH.startsWith(DATA_DIR + path.sep) || !TEMP_STORE_PATH.startsWith(DATA_DIR + path.sep)) {
  throw new Error('Invalid store path configuration');
}

function createEmptyStore(): TrackerStore {
  return {
    settings: {
      customBaseUrl: '',
      ignoreInitialSeconds: 5,
    },
    emails: [],
    apiKeys: [],
  };
}

function saveStore(data: TrackerStore): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(TEMP_STORE_PATH, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(TEMP_STORE_PATH, STORE_PATH);
  } catch (err) {
    console.warn('Unable to persist tracker store to disk, continuing in memory:', err);
  }
}

function loadStore(): TrackerStore {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(STORE_PATH)) {
      const fresh = createEmptyStore();
      saveStore(fresh);
      return fresh;
    }
    const raw = fs.readFileSync(STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<TrackerStore>;
    return {
      settings: {
        customBaseUrl: typeof parsed.settings?.customBaseUrl === 'string' ? parsed.settings.customBaseUrl : '',
        ignoreInitialSeconds:
          typeof parsed.settings?.ignoreInitialSeconds === 'number' &&
          Number.isFinite(parsed.settings.ignoreInitialSeconds)
            ? Math.max(0, Math.min(60, Math.round(parsed.settings.ignoreInitialSeconds)))
            : 5,
      },
      emails: Array.isArray(parsed.emails) ? parsed.emails : [],
      apiKeys: Array.isArray(parsed.apiKeys) ? parsed.apiKeys : [],
    };
  } catch (err) {
    console.warn('Failed to load tracker store, starting with empty in-memory store:', err);
    return createEmptyStore();
  }
}

const store: TrackerStore = loadStore();

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function generateToken(byteLength = 12): string {
  return crypto.randomBytes(byteLength).toString('base64url');
}

function normalizeHttpUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function normalizeBaseUrl(raw: unknown): string | null {
  const valid = normalizeHttpUrl(raw);
  if (!valid) return null;
  return valid.replace(/\/+$/, '');
}

function sanitizeText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().slice(0, maxLen);
}

function getDetectedBaseUrl(req: Request): string {
  const envUrl = normalizeBaseUrl(process.env.APP_URL);
  if (envUrl) return envUrl;

  const protoHeader = req.headers['x-forwarded-proto'];
  const proto =
    typeof protoHeader === 'string' && (protoHeader.startsWith('https') || protoHeader.startsWith('http'))
      ? protoHeader.split(',')[0].trim()
      : req.protocol || 'https';

  const fwdHost = req.headers['x-forwarded-host'];
  const host =
    (typeof fwdHost === 'string' && fwdHost.split(',')[0].trim()) ||
    req.get('host') ||
    (process.env.VERCEL_URL ? process.env.VERCEL_URL : 'localhost:3000');

  const candidate = normalizeBaseUrl(`${proto}://${host}`);
  return candidate || 'http://localhost:3000';
}

function getEffectiveConfig(req: Request) {
  const detectedBaseUrl = getDetectedBaseUrl(req);
  const customBaseUrl = store.settings.customBaseUrl;
  const effectiveBaseUrl = customBaseUrl || detectedBaseUrl;
  return {
    detectedBaseUrl,
    customBaseUrl,
    effectiveBaseUrl,
    ignoreInitialSeconds: store.settings.ignoreInitialSeconds,
  };
}

function parseUserAgent(uaRaw: string): { client: string; device: DeviceCategory; isProxy: boolean } {
  const ua = uaRaw || '';
  const lower = ua.toLowerCase();

  if (lower.includes('googleimageproxy')) {
    return { client: 'Gmail Image Proxy', device: 'Proxy', isProxy: true };
  }
  if (
    lower.includes('mozilla/5.0') &&
    !lower.includes('chrome') &&
    !lower.includes('firefox') &&
    !lower.includes('safari') &&
    !lower.includes('edg') &&
    ua.trim().length <= 16
  ) {
    return { client: 'Apple Mail Privacy Proxy', device: 'Proxy', isProxy: true };
  }
  if (lower.includes('applemail') || lower.includes('cfnetwork')) {
    return { client: 'Apple Mail', device: 'Desktop', isProxy: false };
  }
  if (lower.includes('outlook') || lower.includes('msoffice') || lower.includes('microsoft office')) {
    return { client: 'Microsoft Outlook', device: 'Desktop', isProxy: false };
  }
  if (lower.includes('thunderbird')) {
    return { client: 'Mozilla Thunderbird', device: 'Desktop', isProxy: false };
  }
  if (lower.includes('yahoomailproxy')) {
    return { client: 'Yahoo Mail Proxy', device: 'Proxy', isProxy: true };
  }
  if (lower.includes('iphone') || lower.includes('ipad')) {
    return { client: 'iOS Mail / Safari', device: 'Mobile', isProxy: false };
  }
  if (lower.includes('android')) {
    return { client: 'Android Mail / Browser', device: 'Mobile', isProxy: false };
  }
  if (lower.includes('edg/')) {
    return { client: 'Microsoft Edge', device: 'Desktop', isProxy: false };
  }
  if (lower.includes('firefox/')) {
    return { client: 'Mozilla Firefox', device: 'Desktop', isProxy: false };
  }
  if (lower.includes('chrome/')) {
    return { client: 'Google Chrome', device: 'Desktop', isProxy: false };
  }
  if (lower.includes('safari/')) {
    return { client: 'Apple Safari', device: 'Desktop', isProxy: false };
  }
  return { client: 'Email Client', device: 'Unknown', isProxy: false };
}

function hashClientIp(req: Request): string {
  const xff = req.headers['x-forwarded-for'];
  const rawIp =
    typeof xff === 'string' && xff.length > 0
      ? xff.split(',')[0].trim()
      : req.ip || req.socket.remoteAddress || 'unknown';
  return sha256Hex(`beaconmail-ip:${rawIp}`).slice(0, 12);
}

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
    `At the very end of the HTML email body, include this 1x1 open-tracking pixel verbatim:`,
    pixelHtml,
    `(Direct pixel image URL if using an image block: ${pixelUrl})`,
    linkLines,
  ]
    .filter(Boolean)
    .join('\n');
}

function computeEmail(email: TrackedEmail, baseUrl: string): TrackedEmailComputed {
  const pixelUrl = `${baseUrl}/t/${email.token}.gif`;
  const pixelHtml = `<img src="${pixelUrl}" width="1" height="1" alt="" style="display:none;width:1px;height:1px;border:0;opacity:0;" />`;

  const validOpens = email.opens.filter((o) => !o.isSelfPreview);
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

  const status: 'clicked' | 'opened' | 'unopened' =
    totalClickCount > 0 ? 'clicked' : validOpens.length > 0 ? 'opened' : 'unopened';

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

  return {
    ...email,
    pixelUrl,
    pixelHtml,
    musePrompt,
    validOpenCount: validOpens.length,
    uniqueViewerCount: uniqueViewerSet.size,
    proxyOpenCount,
    totalClickCount,
    firstOpenedAt,
    lastOpenedAt,
    status,
    computedLinks,
  };
}

function buildDailySeries(emails: TrackedEmail[]): DailySeriesPoint[] {
  const days: DailySeriesPoint[] = [];
  const map = new Map<string, DailySeriesPoint>();
  const now = new Date();

  for (let i = 13; i >= 0; i--) {
    const d = new Date(now);
    d.setUTCHours(0, 0, 0, 0);
    d.setUTCDate(d.getUTCDate() - i);
    const key = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
    const point: DailySeriesPoint = { date: key, label, opens: 0, clicks: 0, sent: 0 };
    days.push(point);
    map.set(key, point);
  }

  for (const email of emails) {
    const sentKey = email.createdAt.slice(0, 10);
    const sentBucket = map.get(sentKey);
    if (sentBucket) sentBucket.sent += 1;

    for (const open of email.opens) {
      if (open.isSelfPreview) continue;
      const openKey = open.timestamp.slice(0, 10);
      const bucket = map.get(openKey);
      if (bucket) bucket.opens += 1;
    }

    for (const link of email.links) {
      for (const click of link.clicks) {
        const clickKey = click.timestamp.slice(0, 10);
        const bucket = map.get(clickKey);
        if (bucket) bucket.clicks += 1;
      }
    }
  }

  return days;
}

function buildDashboardPayload(req: Request) {
  const config = getEffectiveConfig(req);
  const computedEmails = store.emails
    .map((e) => computeEmail(e, config.effectiveBaseUrl))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

  const totalTracked = computedEmails.length;
  const openedEmails = computedEmails.filter((e) => e.validOpenCount > 0 || e.totalClickCount > 0).length;
  const clickedEmails = computedEmails.filter((e) => e.totalClickCount > 0).length;
  const totalViews = computedEmails.reduce((sum, e) => sum + e.validOpenCount, 0);
  const proxyViews = computedEmails.reduce((sum, e) => sum + e.proxyOpenCount, 0);
  const totalClicks = computedEmails.reduce((sum, e) => sum + e.totalClickCount, 0);

  const metrics = {
    totalTracked,
    openedEmails,
    openRate: totalTracked > 0 ? Math.round((openedEmails / totalTracked) * 1000) / 10 : 0,
    totalViews,
    proxyViews,
    clickedEmails,
    totalClicks,
    clickRate: totalTracked > 0 ? Math.round((clickedEmails / totalTracked) * 1000) / 10 : 0,
  };

  const recentActivity: ActivityItem[] = [];
  for (const email of store.emails) {
    for (const open of email.opens) {
      if (open.isSelfPreview) continue;
      recentActivity.push({
        id: open.id,
        type: 'open',
        emailId: email.id,
        recipient: email.recipient,
        subject: email.subject,
        campaign: email.campaign,
        timestamp: open.timestamp,
        client: open.client,
        device: open.device,
        isProxy: open.isProxy,
        isTest: open.isTest,
      });
    }
    for (const link of email.links) {
      for (const click of link.clicks) {
        recentActivity.push({
          id: click.id,
          type: 'click',
          emailId: email.id,
          recipient: email.recipient,
          subject: email.subject,
          campaign: email.campaign,
          timestamp: click.timestamp,
          client: click.client,
          device: click.device,
          linkLabel: link.label,
          destinationUrl: link.destinationUrl,
        });
      }
    }
  }
  recentActivity.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));

  const campaignSet = new Set<string>();
  for (const email of store.emails) {
    if (email.campaign) campaignSet.add(email.campaign);
  }

  return {
    config,
    metrics,
    dailySeries: buildDailySeries(store.emails),
    recentActivity: recentActivity.slice(0, 40),
    campaigns: Array.from(campaignSet).sort((a, b) => a.localeCompare(b)),
    emails: computedEmails,
  };
}

function createTrackedEmailRecord(input: {
  recipient: unknown;
  recipientName?: unknown;
  subject: unknown;
  campaign?: unknown;
  notes?: unknown;
  source: TrackerSource;
  links?: unknown;
}): { email?: TrackedEmail; error?: string } {
  const recipient = sanitizeText(input.recipient, 254);
  const subject = sanitizeText(input.subject, 240);
  if (!recipient) {
    return { error: 'Recipient email or identifier is required.' };
  }
  if (!subject) {
    return { error: 'Email subject is required.' };
  }

  const recipientName = sanitizeText(input.recipientName, 120);
  const campaign = sanitizeText(input.campaign, 100) || 'General Outreach';
  const notes = sanitizeText(input.notes, 500);
  const nowIso = new Date().toISOString();

  const links: TrackedLink[] = [];
  if (Array.isArray(input.links)) {
    for (const item of input.links.slice(0, 15)) {
      if (typeof item === 'string') {
        const validUrl = normalizeHttpUrl(item);
        if (!validUrl) {
          return { error: `Invalid link URL: ${item}. Only http:// and https:// URLs are supported.` };
        }
        links.push({
          id: crypto.randomUUID(),
          token: generateToken(10),
          label: new URL(validUrl).hostname,
          destinationUrl: validUrl,
          createdAt: nowIso,
          clicks: [],
        });
      } else if (item && typeof item === 'object') {
        const record = item as { label?: unknown; url?: unknown };
        const rawUrl = record.url;
        if (typeof rawUrl === 'string' && !rawUrl.trim()) continue;
        const validUrl = normalizeHttpUrl(rawUrl);
        if (!validUrl) {
          return { error: 'Each link must be a valid http:// or https:// URL.' };
        }
        const label = sanitizeText(record.label, 100) || new URL(validUrl).hostname;
        links.push({
          id: crypto.randomUUID(),
          token: generateToken(10),
          label,
          destinationUrl: validUrl,
          createdAt: nowIso,
          clicks: [],
        });
      }
    }
  }

  const email: TrackedEmail = {
    id: crypto.randomUUID(),
    token: generateToken(12),
    recipient,
    recipientName,
    subject,
    campaign,
    notes,
    source: input.source,
    createdAt: nowIso,
    opens: [],
    links,
  };

  return { email };
}

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function verifyConnectorApiKey(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  const apiKeyHeader = req.headers['x-api-key'];
  let candidate = '';

  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    candidate = authHeader.slice(7).trim();
  } else if (typeof apiKeyHeader === 'string') {
    candidate = apiKeyHeader.trim();
  }

  if (!candidate || candidate.length < 16 || candidate.length > 128) {
    res.status(401).json({ error: 'Missing or invalid API key. Pass Authorization: Bearer <key> or X-API-Key.' });
    return;
  }

  const candidateHash = Buffer.from(sha256Hex(candidate), 'hex');
  const matched = store.apiKeys.find((k) => {
    if (k.revoked) return false;
    const storedBuf = Buffer.from(k.keyHash, 'hex');
    if (storedBuf.length !== candidateHash.length) return false;
    return crypto.timingSafeEqual(storedBuf, candidateHash);
  });

  if (!matched) {
    res.status(401).json({ error: 'API key is invalid or revoked.' });
    return;
  }

  matched.lastUsedAt = new Date().toISOString();
  saveStore(store);
  next();
}

export function createTrackingApp(): Express {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  // 1. PUBLIC TRACKING PIXEL ENDPOINT (1x1 transparent GIF)
  app.get(['/t/:token.gif', '/t/:token'], (req: Request, res: Response) => {
    const rawToken = String(req.params.token || '').replace(/\.gif$/i, '');
    if (/^[A-Za-z0-9_-]{8,64}$/.test(rawToken)) {
      const email = store.emails.find((e) => e.token === rawToken);
      if (email) {
        const ua = req.get('user-agent') || '';
        const parsed = parseUserAgent(ua);
        const isTest = req.query.test === '1';
        const ageMs = Date.now() - Date.parse(email.createdAt);
        const isSelfPreview = !isTest && ageMs < store.settings.ignoreInitialSeconds * 1000;

        const event: OpenEvent = {
          id: crypto.randomUUID(),
          timestamp: new Date().toISOString(),
          client: isTest ? 'Live Verification Test' : parsed.client,
          device: isTest ? 'Desktop' : parsed.device,
          isProxy: isTest ? false : parsed.isProxy,
          isSelfPreview,
          isTest,
          ipHash: hashClientIp(req),
        };
        email.opens.push(event);
        saveStore(store);
      }
    }

    res.status(200);
    res.set({
      'Content-Type': 'image/gif',
      'Content-Length': String(TRANSPARENT_GIF.length),
      'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
      Pragma: 'no-cache',
      Expires: '0',
      'Cross-Origin-Resource-Policy': 'cross-origin',
    });
    res.end(TRANSPARENT_GIF);
  });

  // 2. PUBLIC TRACKED LINK REDIRECT ENDPOINT
  app.get('/c/:linkToken', (req: Request, res: Response) => {
    const linkToken = String(req.params.linkToken || '');
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(linkToken)) {
      res.status(404).type('text/plain').send('Tracking link not found.');
      return;
    }

    let matchedLink: TrackedLink | null = null;
    for (const email of store.emails) {
      const found = email.links.find((l) => l.token === linkToken);
      if (found) {
        matchedLink = found;
        break;
      }
    }

    if (!matchedLink) {
      res.status(404).type('text/plain').send('Tracking link not found.');
      return;
    }

    const safeTarget = normalizeHttpUrl(matchedLink.destinationUrl);
    if (!safeTarget) {
      res.status(400).type('text/plain').send('Invalid destination URL.');
      return;
    }

    const parsed = parseUserAgent(req.get('user-agent') || '');
    const clickEvent: ClickEvent = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      client: parsed.client,
      device: parsed.device,
      ipHash: hashClientIp(req),
    };
    matchedLink.clicks.push(clickEvent);
    saveStore(store);

    res.set('Cache-Control', 'no-store');
    res.redirect(302, safeTarget);
  });

  // 3. MUSE AI EXTERNAL CONNECTOR API
  app.get('/api/connect/openapi.json', (req: Request, res: Response) => {
    const { effectiveBaseUrl } = getEffectiveConfig(req);
    res.json({
      openapi: '3.1.0',
      info: {
        title: 'BeaconMail Email Tracking Connector for Muse AI',
        version: '1.0.0',
        description:
          'Generate 1x1 email open-tracking pixels and tracked links before sending emails from Muse AI, and query real-time recipient open/click analytics.',
      },
      servers: [{ url: effectiveBaseUrl }],
      components: {
        securitySchemes: {
          BearerAuth: {
            type: 'http',
            scheme: 'bearer',
          },
        },
      },
      security: [{ BearerAuth: [] }],
      paths: {
        '/api/connect/create-tracker': {
          post: {
            operationId: 'createEmailTracker',
            summary: 'Create an email open-tracking pixel and optional tracked links',
            requestBody: {
              required: true,
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    required: ['recipient', 'subject'],
                    properties: {
                      recipient: { type: 'string', description: 'Recipient email address' },
                      recipientName: { type: 'string', description: 'Optional recipient full name' },
                      subject: { type: 'string', description: 'Email subject line' },
                      campaign: { type: 'string', description: 'Campaign or sequence label' },
                      notes: { type: 'string', description: 'Optional context notes' },
                      links: {
                        type: 'array',
                        description: 'Optional URLs to wrap with click tracking',
                        items: {
                          type: 'object',
                          required: ['url'],
                          properties: {
                            label: { type: 'string' },
                            url: { type: 'string', format: 'uri' },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
            responses: {
              '201': { description: 'Tracking pixel and tracked links created' },
            },
          },
        },
        '/api/connect/stats': {
          get: {
            operationId: 'getEmailTrackingStats',
            summary: 'Retrieve open rates, view counts, and click metrics for tracked emails',
            parameters: [
              { name: 'campaign', in: 'query', required: false, schema: { type: 'string' } },
              { name: 'limit', in: 'query', required: false, schema: { type: 'integer', default: 50 } },
            ],
            responses: {
              '200': { description: 'Aggregated and per-email tracking statistics' },
            },
          },
        },
      },
    });
  });

  app.post('/api/connect/create-tracker', verifyConnectorApiKey, (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const result = createTrackedEmailRecord({
      recipient: body?.recipient,
      recipientName: body?.recipientName,
      subject: body?.subject,
      campaign: body?.campaign,
      notes: body?.notes,
      links: body?.links,
      source: 'muse-api',
    });

    if (result.error || !result.email) {
      res.status(400).json({ error: result.error || 'Invalid payload.' });
      return;
    }

    store.emails.unshift(result.email);
    saveStore(store);

    const { effectiveBaseUrl } = getEffectiveConfig(req);
    const computed = computeEmail(result.email, effectiveBaseUrl);
    res.status(201).json({
      id: computed.id,
      token: computed.token,
      recipient: computed.recipient,
      subject: computed.subject,
      campaign: computed.campaign,
      pixelUrl: computed.pixelUrl,
      pixelHtml: computed.pixelHtml,
      links: computed.computedLinks.map((l) => ({
        label: l.label,
        originalUrl: l.destinationUrl,
        trackedUrl: l.trackedUrl,
      })),
    });
  });

  app.get('/api/connect/stats', verifyConnectorApiKey, (req: Request, res: Response) => {
    const campaignFilter = typeof req.query.campaign === 'string' ? req.query.campaign.trim().toLowerCase() : '';
    const limitRaw = Number(req.query.limit);
    const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(200, Math.round(limitRaw))) : 50;

    const payload = buildDashboardPayload(req);
    const filtered = campaignFilter
      ? payload.emails.filter((e) => e.campaign.toLowerCase() === campaignFilter)
      : payload.emails;

    res.json({
      summary: payload.metrics,
      count: filtered.length,
      emails: filtered.slice(0, limit).map((e) => ({
        id: e.id,
        recipient: e.recipient,
        recipientName: e.recipientName,
        subject: e.subject,
        campaign: e.campaign,
        status: e.status,
        views: e.validOpenCount,
        uniqueViewers: e.uniqueViewerCount,
        clicks: e.totalClickCount,
        firstOpenedAt: e.firstOpenedAt,
        lastOpenedAt: e.lastOpenedAt,
        createdAt: e.createdAt,
      })),
    });
  });

  // 4. DASHBOARD APPLICATION API
  app.get('/api/dashboard', (req: Request, res: Response) => {
    res.json(buildDashboardPayload(req));
  });

  app.patch('/api/config', (req: Request, res: Response) => {
    const body = req.body as { customBaseUrl?: unknown; ignoreInitialSeconds?: unknown };

    if (typeof body.customBaseUrl === 'string') {
      const trimmed = body.customBaseUrl.trim();
      if (trimmed === '') {
        store.settings.customBaseUrl = '';
      } else {
        const valid = normalizeBaseUrl(trimmed);
        if (!valid) {
          res.status(400).json({ error: 'Public tracking base URL must be a valid http:// or https:// URL.' });
          return;
        }
        store.settings.customBaseUrl = valid;
      }
    }

    if (typeof body.ignoreInitialSeconds === 'number' && Number.isFinite(body.ignoreInitialSeconds)) {
      store.settings.ignoreInitialSeconds = Math.max(0, Math.min(60, Math.round(body.ignoreInitialSeconds)));
    }

    saveStore(store);
    res.json(getEffectiveConfig(req));
  });

  app.post('/api/emails', (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const result = createTrackedEmailRecord({
      recipient: body?.recipient,
      recipientName: body?.recipientName,
      subject: body?.subject,
      campaign: body?.campaign,
      notes: body?.notes,
      links: body?.links,
      source: 'dashboard',
    });

    if (result.error || !result.email) {
      res.status(400).json({ error: result.error || 'Invalid tracker data.' });
      return;
    }

    store.emails.unshift(result.email);
    saveStore(store);

    const { effectiveBaseUrl } = getEffectiveConfig(req);
    res.status(201).json(computeEmail(result.email, effectiveBaseUrl));
  });

  app.post('/api/emails/batch', (req: Request, res: Response) => {
    const body = req.body as {
      recipients?: unknown;
      subject?: unknown;
      campaign?: unknown;
      links?: unknown;
    };

    if (!Array.isArray(body?.recipients) || body.recipients.length === 0) {
      res.status(400).json({ error: 'Provide at least one recipient.' });
      return;
    }
    if (body.recipients.length > 200) {
      res.status(400).json({ error: 'Batch limit is 200 recipients per request.' });
      return;
    }

    const created: TrackedEmail[] = [];
    for (const item of body.recipients) {
      const entry =
        typeof item === 'string'
          ? { recipient: item, recipientName: '', subject: body.subject }
          : (item as { recipient?: unknown; recipientName?: unknown; subject?: unknown });

      const result = createTrackedEmailRecord({
        recipient: entry.recipient,
        recipientName: entry.recipientName,
        subject: entry.subject || body.subject,
        campaign: body.campaign,
        links: body.links,
        source: 'batch-csv',
      });

      if (result.error || !result.email) {
        res.status(400).json({ error: result.error || 'Invalid batch entry.' });
        return;
      }
      created.push(result.email);
    }

    store.emails.unshift(...created);
    saveStore(store);

    const { effectiveBaseUrl } = getEffectiveConfig(req);
    res.status(201).json({
      count: created.length,
      emails: created.map((e) => computeEmail(e, effectiveBaseUrl)),
    });
  });

  app.delete('/api/emails/:id', (req: Request, res: Response) => {
    const id = String(req.params.id || '');
    const index = store.emails.findIndex((e) => e.id === id);
    if (index === -1) {
      res.status(404).json({ error: 'Tracked email not found.' });
      return;
    }
    store.emails.splice(index, 1);
    saveStore(store);
    res.status(204).end();
  });

  app.get('/api/keys', (_req: Request, res: Response) => {
    const safeKeys: ApiKeySummary[] = store.apiKeys.map(({ keyHash: _hash, ...rest }) => rest);
    res.json({ keys: safeKeys });
  });

  app.post('/api/keys', (req: Request, res: Response) => {
    const name = sanitizeText((req.body as { name?: unknown })?.name, 80) || 'Muse AI Connector';
    const rawSecret = `bm_live_${crypto.randomBytes(24).toString('hex')}`;
    const prefix = rawSecret.slice(0, 14);
    const keyRecord: StoredApiKey = {
      id: crypto.randomUUID(),
      name,
      prefix,
      keyHash: sha256Hex(rawSecret),
      createdAt: new Date().toISOString(),
      lastUsedAt: null,
      revoked: false,
    };

    store.apiKeys.unshift(keyRecord);
    saveStore(store);

    const { keyHash: _omit, ...safeSummary } = keyRecord;
    res.status(201).json({
      key: safeSummary,
      secretKey: rawSecret,
    });
  });

  app.delete('/api/keys/:id', (req: Request, res: Response) => {
    const id = String(req.params.id || '');
    const found = store.apiKeys.find((k) => k.id === id);
    if (!found) {
      res.status(404).json({ error: 'API key not found.' });
      return;
    }
    found.revoked = true;
    saveStore(store);
    res.status(204).end();
  });

  app.get('/api/export.csv', (req: Request, res: Response) => {
    const payload = buildDashboardPayload(req);
    const headers = [
      'Recipient',
      'Name',
      'Subject',
      'Campaign',
      'Source',
      'Status',
      'Views',
      'Unique Viewers',
      'Image Proxy Opens',
      'Link Clicks',
      'First Opened At',
      'Last Opened At',
      'Created At',
      'Pixel URL',
    ];

    const rows = payload.emails.map((e) =>
      [
        e.recipient,
        e.recipientName,
        e.subject,
        e.campaign,
        e.source,
        e.status,
        e.validOpenCount,
        e.uniqueViewerCount,
        e.proxyOpenCount,
        e.totalClickCount,
        e.firstOpenedAt || '',
        e.lastOpenedAt || '',
        e.createdAt,
        e.pixelUrl,
      ]
        .map(escapeCsvCell)
        .join(',')
    );

    const csv = [headers.join(','), ...rows].join('\r\n');
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="beaconmail-tracking-export.csv"',
    });
    res.send(csv);
  });

  return app;
}

const app = createTrackingApp();
export default app;
