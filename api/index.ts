import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { Express, Request, Response } from 'express';

type DeviceCategory = 'Desktop' | 'Mobile' | 'Proxy' | 'Unknown';

interface FirebaseAppletConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId?: string;
}

// 1x1 transparent GIF (42 bytes)
const TRANSPARENT_GIF = Buffer.from(
  'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
  'base64'
);

function loadFirebaseConfig(): FirebaseAppletConfig {
  const candidates = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    path.resolve(process.cwd(), '..', 'firebase-applet-config.json'),
  ];
  for (const filePath of candidates) {
    try {
      if (fs.existsSync(filePath)) {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<FirebaseAppletConfig>;
        if (parsed.projectId && parsed.apiKey) {
          return {
            projectId: parsed.projectId,
            apiKey: parsed.apiKey,
            firestoreDatabaseId: parsed.firestoreDatabaseId || '(default)',
          };
        }
      }
    } catch {
      // Try next candidate
    }
  }
  return {
    projectId: process.env.FIREBASE_PROJECT_ID || '',
    apiKey: process.env.FIREBASE_API_KEY || '',
    firestoreDatabaseId: process.env.FIREBASE_DATABASE_ID || '(default)',
  };
}

const FB_CONFIG = loadFirebaseConfig();
const DB_ID = FB_CONFIG.firestoreDatabaseId || '(default)';
const DOC_BASE_PATH = `projects/${FB_CONFIG.projectId}/databases/${DB_ID}/documents`;
const REST_BASE_URL = `https://firestore.googleapis.com/v1/${DOC_BASE_PATH}`;

// =========================================================================
// Minimal Firestore REST Value Encoders / Decoders
// =========================================================================
type FsValue =
  | { stringValue: string }
  | { integerValue: string }
  | { booleanValue: boolean }
  | { nullValue: null }
  | { timestampValue: string }
  | { arrayValue: { values?: FsValue[] } }
  | { mapValue: { fields?: Record<string, FsValue> } };

function toFsValue(val: unknown): FsValue {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') return { integerValue: String(Math.round(val)) };
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => toFsValue(item)) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FsValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = toFsValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function toFsFields(obj: Record<string, unknown>): Record<string, FsValue> {
  const fields: Record<string, FsValue> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      fields[k] = toFsValue(v);
    }
  }
  return fields;
}

function fromFsValue(v: FsValue | undefined): unknown {
  if (!v || typeof v !== 'object') return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) {
    return (v.arrayValue.values || []).map((item) => fromFsValue(item));
  }
  if ('mapValue' in v) {
    const out: Record<string, unknown> = {};
    for (const [k, child] of Object.entries(v.mapValue.fields || {})) {
      out[k] = fromFsValue(child);
    }
    return out;
  }
  return null;
}

function fromFsDoc(doc: { fields?: Record<string, FsValue> }): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(doc.fields || {})) {
    out[k] = fromFsValue(v);
  }
  return out;
}

async function fsGetDoc(relativeDocPath: string): Promise<Record<string, unknown> | null> {
  if (!FB_CONFIG.projectId || !FB_CONFIG.apiKey) return null;
  const url = `${REST_BASE_URL}/${relativeDocPath}?key=${encodeURIComponent(FB_CONFIG.apiKey)}`;
  const res = await fetch(url, { cache: 'no-store' });
  if (res.status === 404) return null;
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    console.error(`Firestore GET ${relativeDocPath} failed (${res.status}):`, errText);
    return null;
  }
  const json = (await res.json()) as { fields?: Record<string, FsValue> };
  return fromFsDoc(json);
}

interface CommitWrite {
  docPath: string;
  fields: Record<string, unknown>;
  serverTimestampFields?: string[];
  updateMask?: string[];
  exists?: boolean;
}

interface CommitResult {
  ok: boolean;
  status: number;
  errorStatus?: string;
  message?: string;
}

async function fsCommit(writes: CommitWrite[]): Promise<CommitResult> {
  if (!FB_CONFIG.projectId || !FB_CONFIG.apiKey) {
    return { ok: false, status: 500, message: 'Firebase configuration is missing.' };
  }
  const url = `${REST_BASE_URL}:commit?key=${encodeURIComponent(FB_CONFIG.apiKey)}`;
  const body = {
    writes: writes.map((w) => {
      const entry: Record<string, unknown> = {
        update: {
          name: `${DOC_BASE_PATH}/${w.docPath}`,
          fields: toFsFields(w.fields),
        },
      };
      if (w.updateMask && w.updateMask.length > 0) {
        entry.updateMask = { fieldPaths: w.updateMask };
      }
      if (typeof w.exists === 'boolean') {
        entry.currentDocument = { exists: w.exists };
      }
      if (w.serverTimestampFields && w.serverTimestampFields.length > 0) {
        entry.updateTransforms = w.serverTimestampFields.map((fieldPath) => ({
          fieldPath,
          setToServerValue: 'REQUEST_TIME',
        }));
      }
      return entry;
    }),
  };

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    let errorStatus: string | undefined;
    let message: string | undefined;
    try {
      const parsed = JSON.parse(errText) as { error?: { status?: string; message?: string } };
      errorStatus = parsed?.error?.status;
      message = parsed?.error?.message;
    } catch {
      // Non-JSON response body
    }
    console.error(`Firestore commit failed (${res.status}):`, errText);
    return { ok: false, status: res.status, errorStatus, message };
  }
  return { ok: true, status: res.status };
}

// =========================================================================
// Helpers
// =========================================================================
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

function computeSenderCookieValue(ownerUid: string): string {
  return sha256Hex(`beaconmail-sender:${ownerUid}`).slice(0, 24);
}

function parseCookieValue(cookieHeader: string | undefined, name: string): string {
  if (!cookieHeader) return '';
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return '';
}

interface VerifiedConnectorKey {
  keyHash: string;
  ownerUid: string;
}

async function resolveConnectorKey(
  req: Request,
  options: { touchLastUsed?: boolean } = {}
): Promise<VerifiedConnectorKey | null> {
  const authHeader = req.headers.authorization;
  const apiKeyHeader = req.headers['x-api-key'];
  let candidate = '';

  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    candidate = authHeader.slice(7).trim();
  } else if (typeof apiKeyHeader === 'string') {
    candidate = apiKeyHeader.trim();
  }

  if (!candidate || candidate.length < 16 || candidate.length > 128) {
    return null;
  }

  const keyHash = sha256Hex(candidate);
  const keyDoc = await fsGetDoc(`connectorKeys/${keyHash}`);
  if (!keyDoc || keyDoc.revoked === true || typeof keyDoc.ownerUid !== 'string') {
    return null;
  }

  // Throttle lastUsedAt writes to at most once per hour (never write on read-only stats queries)
  if (options.touchLastUsed) {
    const lastUsedMs = typeof keyDoc.lastUsedAt === 'string' ? Date.parse(keyDoc.lastUsedAt) : 0;
    const staleMs = 60 * 60 * 1000;
    if (!Number.isFinite(lastUsedMs) || Date.now() - lastUsedMs > staleMs) {
      void fsCommit([
        {
          docPath: `connectorKeys/${keyHash}`,
          fields: {},
          updateMask: ['lastUsedAt'],
          serverTimestampFields: ['lastUsedAt'],
          exists: true,
        },
      ]);
    }
  }

  return { keyHash, ownerUid: keyDoc.ownerUid };
}

interface SnapshotEmailSummary {
  id: string;
  recipient: string;
  recipientName: string;
  subject: string;
  campaign: string;
  status: string;
  views: number;
  clicks: number;
  lastOpenedAt: string;
  createdAt: string;
}

async function updateConnectorSnapshot(
  keyHash: string,
  ownerUid: string,
  updater: (current: {
    totalTracked: number;
    openedEmails: number;
    totalViews: number;
    totalClicks: number;
    recentEmails: SnapshotEmailSummary[];
  }) => {
    totalTracked: number;
    openedEmails: number;
    totalViews: number;
    totalClicks: number;
    recentEmails: SnapshotEmailSummary[];
  }
): Promise<void> {
  if (!/^[a-f0-9]{64}$/.test(keyHash)) return;
  const snapPath = `connectorKeys/${keyHash}/snapshots/latest`;
  const existing = await fsGetDoc(snapPath);
  const current = {
    totalTracked: typeof existing?.totalTracked === 'number' ? existing.totalTracked : 0,
    openedEmails: typeof existing?.openedEmails === 'number' ? existing.openedEmails : 0,
    totalViews: typeof existing?.totalViews === 'number' ? existing.totalViews : 0,
    totalClicks: typeof existing?.totalClicks === 'number' ? existing.totalClicks : 0,
    recentEmails: Array.isArray(existing?.recentEmails)
      ? (existing.recentEmails as SnapshotEmailSummary[]).slice(0, 50)
      : [],
  };

  const next = updater(current);
  const trimmedRecent = next.recentEmails.slice(0, 50);

  if (existing) {
    await fsCommit([
      {
        docPath: snapPath,
        fields: {
          totalTracked: next.totalTracked,
          openedEmails: next.openedEmails,
          totalViews: next.totalViews,
          totalClicks: next.totalClicks,
          recentEmails: trimmedRecent,
        },
        updateMask: ['totalTracked', 'openedEmails', 'totalViews', 'totalClicks', 'recentEmails', 'updatedAt'],
        serverTimestampFields: ['updatedAt'],
        exists: true,
      },
    ]);
  } else {
    await fsCommit([
      {
        docPath: snapPath,
        fields: {
          ownerUid,
          keyHash,
          totalTracked: next.totalTracked,
          openedEmails: next.openedEmails,
          totalViews: next.totalViews,
          totalClicks: next.totalClicks,
          recentEmails: trimmedRecent,
        },
        serverTimestampFields: ['updatedAt'],
        exists: false,
      },
    ]);
  }
}

export function createTrackingApp(): Express {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  // Public server info (returns active detected base URL)
  app.get('/api/server-info', (req: Request, res: Response) => {
    res.json({
      detectedBaseUrl: getDetectedBaseUrl(req),
    });
  });

  // Sender Self-View Shield: sets an HttpOnly sender cookie on this tracking domain & returns caller's hashed IP
  app.post('/api/sender-shield', (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const uid = typeof body.uid === 'string' ? body.uid.trim() : '';
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) {
      res.status(400).json({ error: 'Invalid user identifier.' });
      return;
    }

    const cookieVal = computeSenderCookieValue(uid);
    const forwardedProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').toLowerCase();
    const isHttps = forwardedProto.includes('https');
    const cookieAttrs = [
      `bm_sender=${encodeURIComponent(cookieVal)}`,
      'Path=/',
      'Max-Age=31536000',
      'HttpOnly',
      isHttps ? 'SameSite=None' : 'SameSite=Lax',
      ...(isHttps ? ['Secure'] : []),
    ].join('; ');

    res.setHeader('Set-Cookie', cookieAttrs);
    res.set('Cache-Control', 'no-store');
    res.json({
      ok: true,
      ipHash: hashClientIp(req),
    });
  });

  // 1. PUBLIC 1x1 TRANSPARENT GIF TRACKING PIXEL
  app.get(['/t/:token.gif', '/t/:token'], async (req: Request, res: Response) => {
    const rawToken = String(req.params.token || '').replace(/\.gif$/i, '');

    try {
      if (/^[A-Za-z0-9_-]{12,64}$/.test(rawToken)) {
        const pixelDoc = await fsGetDoc(`pixelTokens/${rawToken}`);
        if (
          pixelDoc &&
          typeof pixelDoc.ownerUid === 'string' &&
          typeof pixelDoc.emailId === 'string'
        ) {
          const ua = req.get('user-agent') || '';
          const parsed = parseUserAgent(ua);
          const isTest = req.query.test === '1';
          const ignoreSec = typeof pixelDoc.ignoreInitialSeconds === 'number' ? pixelDoc.ignoreInitialSeconds : 30;
          const createdMs = typeof pixelDoc.createdAt === 'string' ? Date.parse(pixelDoc.createdAt) : 0;
          const withinGraceWindow = createdMs > 0 && Date.now() - createdMs < ignoreSec * 1000;
          const senderCookie = parseCookieValue(req.headers.cookie, 'bm_sender');
          const matchesSenderCookie =
            senderCookie.length === 24 && senderCookie === computeSenderCookieValue(pixelDoc.ownerUid);

          // Never record views triggered by the sender's own signed-in browser
          if (!isTest && matchesSenderCookie) {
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
            return;
          }

          const isSelfPreview = !isTest && withinGraceWindow;

          const eventId = `ev_${crypto.randomBytes(12).toString('hex')}`;
          await fsCommit([
            {
              docPath: `trackingEvents/${eventId}`,
              fields: {
                id: eventId,
                ownerUid: pixelDoc.ownerUid,
                emailId: pixelDoc.emailId,
                token: rawToken,
                type: 'open',
                client: isTest ? 'Live Verification Test' : parsed.client,
                device: isTest ? 'Desktop' : parsed.device,
                isProxy: isTest ? false : parsed.isProxy,
                isSelfPreview,
                isTest,
                ipHash: hashClientIp(req),
                linkId: '',
                linkLabel: '',
              },
              serverTimestampFields: ['timestamp'],
              exists: false,
            },
          ]);

          if (
            !isSelfPreview &&
            typeof pixelDoc.connectorKeyHash === 'string' &&
            pixelDoc.connectorKeyHash.length === 64
          ) {
            const nowIso = new Date().toISOString();
            await updateConnectorSnapshot(pixelDoc.connectorKeyHash, pixelDoc.ownerUid, (cur) => {
              let newlyOpened = false;
              const updatedRecent = cur.recentEmails.map((item) => {
                if (item.id === pixelDoc.emailId) {
                  if (item.views === 0 && item.clicks === 0) newlyOpened = true;
                  return {
                    ...item,
                    views: item.views + 1,
                    status: item.clicks > 0 ? 'clicked' : 'opened',
                    lastOpenedAt: nowIso,
                  };
                }
                return item;
              });
              return {
                ...cur,
                totalViews: cur.totalViews + 1,
                openedEmails: cur.openedEmails + (newlyOpened ? 1 : 0),
                recentEmails: updatedRecent,
              };
            });
          }
        }
      }
    } catch (err) {
      console.error('Pixel tracking error:', err);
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
  app.get('/c/:linkToken', async (req: Request, res: Response) => {
    const linkToken = String(req.params.linkToken || '');
    if (!/^[A-Za-z0-9_-]{12,64}$/.test(linkToken)) {
      res.status(404).type('text/plain').send('Tracking link not found.');
      return;
    }

    try {
      const linkDoc = await fsGetDoc(`linkTokens/${linkToken}`);
      if (!linkDoc || typeof linkDoc.destinationUrl !== 'string') {
        res.status(404).type('text/plain').send('Tracking link not found.');
        return;
      }

      const safeTarget = normalizeHttpUrl(linkDoc.destinationUrl);
      if (!safeTarget) {
        res.status(400).type('text/plain').send('Invalid destination URL.');
        return;
      }

      if (typeof linkDoc.ownerUid === 'string' && typeof linkDoc.emailId === 'string') {
        const parsed = parseUserAgent(req.get('user-agent') || '');
        const eventId = `ev_${crypto.randomBytes(12).toString('hex')}`;
        await fsCommit([
          {
            docPath: `trackingEvents/${eventId}`,
            fields: {
              id: eventId,
              ownerUid: linkDoc.ownerUid,
              emailId: linkDoc.emailId,
              token: linkToken,
              type: 'click',
              client: parsed.client,
              device: parsed.device,
              isProxy: false,
              isSelfPreview: false,
              isTest: false,
              ipHash: hashClientIp(req),
              linkId: typeof linkDoc.linkId === 'string' ? linkDoc.linkId : '',
              linkLabel: typeof linkDoc.label === 'string' ? linkDoc.label : '',
            },
            serverTimestampFields: ['timestamp'],
            exists: false,
          },
        ]);

        if (typeof linkDoc.connectorKeyHash === 'string' && linkDoc.connectorKeyHash.length === 64) {
          await updateConnectorSnapshot(linkDoc.connectorKeyHash, linkDoc.ownerUid, (cur) => {
            const updatedRecent = cur.recentEmails.map((item) =>
              item.id === linkDoc.emailId
                ? { ...item, clicks: item.clicks + 1, status: 'clicked' }
                : item
            );
            return {
              ...cur,
              totalClicks: cur.totalClicks + 1,
              recentEmails: updatedRecent,
            };
          });
        }
      }

      res.set('Cache-Control', 'no-store');
      res.redirect(302, safeTarget);
    } catch (err) {
      console.error('Link redirect error:', err);
      res.status(500).type('text/plain').send('Unable to process redirect.');
    }
  });

  // 3. MUSE AI OPENAPI SCHEMA
  app.get('/api/connect/openapi.json', (req: Request, res: Response) => {
    const baseUrl = getDetectedBaseUrl(req);
    res.json({
      openapi: '3.1.0',
      info: {
        title: 'BeaconMail Email Tracking Connector for Muse AI',
        version: '2.0.0',
        description:
          'Generate per-user 1x1 email open-tracking pixels and tracked links before sending emails from Muse AI, and query real-time recipient open/click analytics.',
      },
      servers: [{ url: baseUrl }],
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
            summary: 'Retrieve open rates, view counts, and click metrics for your private tracked emails',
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

  // 4. MUSE AI CREATE TRACKER ENDPOINT (Per-User Isolated via Hashed API Key)
  app.post('/api/connect/create-tracker', async (req: Request, res: Response) => {
    const auth = await resolveConnectorKey(req, { touchLastUsed: true });
    if (!auth) {
      res.status(401).json({ error: 'Invalid or revoked API key. Generate a personal key in Muse AI Connect.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const recipient = sanitizeText(body?.recipient, 254);
    const subject = sanitizeText(body?.subject, 240);
    if (!recipient) {
      res.status(400).json({ error: 'Recipient email is required.' });
      return;
    }
    if (!subject) {
      res.status(400).json({ error: 'Email subject is required.' });
      return;
    }

    const recipientName = sanitizeText(body?.recipientName, 120);
    const campaign = sanitizeText(body?.campaign, 100) || 'Muse AI Outreach';
    const notes = sanitizeText(body?.notes, 500);

    const emailId = `em_${crypto.randomBytes(12).toString('hex')}`;
    const pixelToken = generateToken(14);
    const nowIso = new Date().toISOString();
    const baseUrl = getDetectedBaseUrl(req);

    const parsedLinks: Array<{
      id: string;
      token: string;
      label: string;
      destinationUrl: string;
      createdAt: string;
    }> = [];

    if (Array.isArray(body?.links)) {
      for (const item of body.links.slice(0, 15)) {
        const rawUrl = typeof item === 'string' ? item : (item as { url?: unknown })?.url;
        if (typeof rawUrl === 'string' && !rawUrl.trim()) continue;
        const validUrl = normalizeHttpUrl(rawUrl);
        if (!validUrl) {
          res.status(400).json({ error: 'Each link must be a valid http:// or https:// URL.' });
          return;
        }
        const rawLabel = typeof item === 'object' && item ? (item as { label?: unknown }).label : '';
        parsedLinks.push({
          id: `lk_${crypto.randomBytes(8).toString('hex')}`,
          token: generateToken(12),
          label: sanitizeText(rawLabel, 100) || new URL(validUrl).hostname,
          destinationUrl: validUrl,
          createdAt: nowIso,
        });
      }
    }

    const writes: CommitWrite[] = [
      {
        docPath: `museTrackers/${emailId}`,
        fields: {
          id: emailId,
          ownerUid: auth.ownerUid,
          token: pixelToken,
          recipient,
          recipientName,
          subject,
          campaign,
          notes,
          source: 'muse-api',
          links: parsedLinks,
          connectorKeyHash: auth.keyHash,
        },
        serverTimestampFields: ['createdAt'],
        exists: false,
      },
      {
        docPath: `pixelTokens/${pixelToken}`,
        fields: {
          token: pixelToken,
          ownerUid: auth.ownerUid,
          emailId,
          connectorKeyHash: auth.keyHash,
          ignoreInitialSeconds: 30,
        },
        serverTimestampFields: ['createdAt'],
        exists: false,
      },
      ...parsedLinks.map((lnk) => ({
        docPath: `linkTokens/${lnk.token}`,
        fields: {
          linkToken: lnk.token,
          ownerUid: auth.ownerUid,
          emailId,
          linkId: lnk.id,
          label: lnk.label,
          destinationUrl: lnk.destinationUrl,
          connectorKeyHash: auth.keyHash,
        },
        serverTimestampFields: ['createdAt'],
        exists: false,
      })),
    ];

    const commitResult = await fsCommit(writes);
    if (!commitResult.ok) {
      if (commitResult.status === 429 || commitResult.errorStatus === 'RESOURCE_EXHAUSTED') {
        res.status(429).json({
          error:
            'Firestore daily free-tier write quota exceeded. Quota resets daily at 00:00 Pacific Time (08:00 WAT). Wait for reset or upgrade to a standard Firestore database.',
          code: 'RESOURCE_EXHAUSTED',
        });
        return;
      }
      res.status(500).json({ error: 'Failed to persist tracker to database.' });
      return;
    }

    await updateConnectorSnapshot(auth.keyHash, auth.ownerUid, (cur) => ({
      ...cur,
      totalTracked: cur.totalTracked + 1,
      recentEmails: [
        {
          id: emailId,
          recipient,
          recipientName,
          subject,
          campaign,
          status: 'unopened',
          views: 0,
          clicks: 0,
          lastOpenedAt: '',
          createdAt: nowIso,
        },
        ...cur.recentEmails,
      ].slice(0, 50),
    }));

    const pixelUrl = `${baseUrl}/t/${pixelToken}.gif`;
    const pixelHtml = `<img src="${pixelUrl}" width="1" height="1" alt="" style="display:none;width:1px;height:1px;border:0;opacity:0;" />`;

    res.status(201).json({
      id: emailId,
      token: pixelToken,
      recipient,
      subject,
      campaign,
      pixelUrl,
      pixelHtml,
      links: parsedLinks.map((l) => ({
        label: l.label,
        originalUrl: l.destinationUrl,
        trackedUrl: `${baseUrl}/c/${l.token}`,
      })),
    });
  });

  // 5. MUSE AI STATS ENDPOINT (Per-User Isolated via Hashed API Key)
  app.get('/api/connect/stats', async (req: Request, res: Response) => {
    const auth = await resolveConnectorKey(req);
    if (!auth) {
      res.status(401).json({ error: 'Invalid or revoked API key. Generate a personal key in Muse AI Connect.' });
      return;
    }

    const campaignFilter = typeof req.query.campaign === 'string' ? req.query.campaign.trim().toLowerCase() : '';
    const limitRaw = Number(req.query.limit);
    const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(50, Math.round(limitRaw))) : 50;

    const snap = await fsGetDoc(`connectorKeys/${auth.keyHash}/snapshots/latest`);
    const totalTracked = typeof snap?.totalTracked === 'number' ? snap.totalTracked : 0;
    const openedEmails = typeof snap?.openedEmails === 'number' ? snap.openedEmails : 0;
    const totalViews = typeof snap?.totalViews === 'number' ? snap.totalViews : 0;
    const totalClicks = typeof snap?.totalClicks === 'number' ? snap.totalClicks : 0;
    const recent = Array.isArray(snap?.recentEmails) ? (snap.recentEmails as SnapshotEmailSummary[]) : [];

    const filtered = campaignFilter
      ? recent.filter((e) => (e.campaign || '').toLowerCase() === campaignFilter)
      : recent;

    res.json({
      summary: {
        totalTracked,
        openedEmails,
        openRate: totalTracked > 0 ? Math.round((openedEmails / totalTracked) * 1000) / 10 : 0,
        totalViews,
        totalClicks,
      },
      count: filtered.length,
      emails: filtered.slice(0, limit),
    });
  });

  return app;
}

const app = createTrackingApp();
export default app;
