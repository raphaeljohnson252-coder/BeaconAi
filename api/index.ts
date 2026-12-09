import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { Express, Request, Response } from 'express';
import { createClient } from '@supabase/supabase-js';
import type { SupabaseClient } from '@supabase/supabase-js';

type DeviceCategory = 'Desktop' | 'Mobile' | 'Proxy' | 'Unknown';

interface FirebaseAppletConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId?: string;
}

// 1x1 transparent GIF (42 bytes — kept for backward compatibility with legacy /t/*.gif links)
const TRANSPARENT_GIF = Buffer.from(
  'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
  'base64'
);

// Valid 2x2 fully transparent RGBA PNG (74 bytes — avoids 1x1 .gif spy-pixel heuristics)
export const TRANSPARENT_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR4nGNgYGBg+M/A8B8ABh0CAf3a7g0AAAAASUVORK5CYII=',
  'base64'
);

const API_VERSION = '2.2.0';
export const SAFE_NO_PIXEL_URL = 'https://safe.beaconmail.invalid';

function createRequestId(): string {
  return `req_${crypto.randomBytes(6).toString('hex')}`;
}

export function logApiError(entry: {
  route: string;
  errorCode: string;
  message: string;
  requestId?: string;
  status?: number;
  meta?: Record<string, unknown>;
}): void {
  const payload = {
    level: 'error',
    service: 'beaconmail-api',
    timestamp: new Date().toISOString(),
    requestId: entry.requestId || createRequestId(),
    route: entry.route,
    errorCode: entry.errorCode,
    status: entry.status ?? 500,
    message: entry.message,
    ...(entry.meta ? { meta: entry.meta } : {}),
  };
  console.error(JSON.stringify(payload));
}

function sendApiError(
  res: Response,
  status: number,
  errorCode: string,
  message: string,
  route: string,
  meta?: Record<string, unknown>
): void {
  const requestId = createRequestId();
  logApiError({ route, errorCode, message, requestId, status, meta });
  res.status(status).json({
    error: message,
    errorCode,
    requestId,
  });
}

export function normalizeUtcIso(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return '';
  return new Date(ms).toISOString();
}

function escapeIlikeExact(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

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
// Server-Side Supabase PostgreSQL Client (Preferred when env vars are set)
// =========================================================================
let cachedSupabaseClient: SupabaseClient | null | undefined;

function getSupabaseAdmin(): SupabaseClient | null {
  if (cachedSupabaseClient !== undefined) return cachedSupabaseClient;
  const rawUrl = (process.env.SUPABASE_URL || '').trim();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!rawUrl || !serviceKey) {
    cachedSupabaseClient = null;
    return null;
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      cachedSupabaseClient = null;
      return null;
    }
    cachedSupabaseClient = createClient(parsed.origin, serviceKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
    return cachedSupabaseClient;
  } catch {
    cachedSupabaseClient = null;
    return null;
  }
}

// =========================================================================
// Firebase ID Token Verification (Server-Side Auth Gate for /api/workspace/*)
// =========================================================================
interface VerifiedUser {
  uid: string;
  email: string;
  displayName: string;
  emailVerified?: boolean;
}

const verifiedTokenCache = new Map<string, { user: VerifiedUser; expiresAt: number }>();

async function verifyFirebaseUser(req: Request): Promise<VerifiedUser | null> {
  const authHeader = req.headers.authorization;
  if (typeof authHeader !== 'string' || !authHeader.toLowerCase().startsWith('bearer ')) {
    return null;
  }
  const idToken = authHeader.slice(7).trim();
  if (!idToken || idToken.length < 40 || idToken.length > 8192) {
    return null;
  }
  if (!FB_CONFIG.apiKey) {
    return null;
  }

  const cacheKey = sha256Hex(idToken);
  const now = Date.now();
  const cached = verifiedTokenCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.user;
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(FB_CONFIG.apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken }),
        }
      );
      if (res.status >= 500 && attempt === 0) {
        await new Promise((r) => setTimeout(r, 200));
        continue;
      }
      if (!res.ok) return null;
      const data = (await res.json()) as {
        users?: Array<{
          localId?: string;
          email?: string;
          displayName?: string;
          emailVerified?: boolean;
          disabled?: boolean;
        }>;
      };
      const account = data.users?.[0];
      if (!account?.localId || account.disabled) return null;

      const verified: VerifiedUser = {
        uid: account.localId,
        email: typeof account.email === 'string' ? account.email : '',
        displayName: typeof account.displayName === 'string' ? account.displayName : '',
        emailVerified: Boolean(account.emailVerified),
      };

      // Bounded short-lived cache (60s) to keep workspace polling fast
      if (verifiedTokenCache.size > 500) {
        verifiedTokenCache.clear();
      }
      verifiedTokenCache.set(cacheKey, { user: verified, expiresAt: now + 60_000 });
      return verified;
    } catch {
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 200));
        continue;
      }
      return null;
    }
  }
  return null;
}

// =========================================================================
// Minimal Firestore REST Fallback (used only when Supabase env vars are unset)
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
// Shared Helpers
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

export function parseUserAgent(uaRaw: string): { client: string; device: DeviceCategory; isProxy: boolean } {
  const ua = uaRaw || '';
  const lower = ua.toLowerCase();

  if (lower.includes('googleimageproxy') || lower.includes('ggpht.com')) {
    return { client: 'Gmail Image Proxy', device: 'Proxy', isProxy: true };
  }
  if (lower.includes('yahoomailproxy')) {
    return { client: 'Yahoo Mail Proxy', device: 'Proxy', isProxy: true };
  }
  const hasRealBrowserToken =
    lower.includes('chrome/') ||
    lower.includes('crios/') ||
    lower.includes('firefox/') ||
    lower.includes('fxios/') ||
    lower.includes('safari/') ||
    lower.includes('edg/') ||
    lower.includes('edgios/') ||
    lower.includes('opr/') ||
    lower.includes('opera');
  const isBareAppleMpp =
    lower.includes('mozilla/5.0') &&
    !lower.includes('chrome') &&
    !lower.includes('firefox') &&
    !lower.includes('safari') &&
    !lower.includes('edg') &&
    ua.trim().length <= 16;
  const isWebkitAppleMpp =
    lower.includes('mozilla/5.0') &&
    lower.includes('applewebkit/') &&
    lower.includes('khtml, like gecko') &&
    !hasRealBrowserToken &&
    !lower.includes('iphone') &&
    !lower.includes('ipad') &&
    !lower.includes('android') &&
    !lower.includes('outlook') &&
    !lower.includes('msoffice');
  if (isBareAppleMpp || isWebkitAppleMpp || lower.includes('apple-mail-privacy')) {
    return { client: 'Apple Mail Privacy Proxy', device: 'Proxy', isProxy: true };
  }
  if (
    lower.includes('imageproxy') ||
    lower.includes('mailproxy') ||
    lower.includes('camo asset proxy') ||
    (lower.includes('outlook') && lower.includes('proxy'))
  ) {
    return { client: 'Mail Image Proxy', device: 'Proxy', isProxy: true };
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

// Known email-security link scanners, threat gateways, and chat unfurlers that pre-fetch URLs
// without human interaction. Deliberately does NOT include Gmail Image Proxy, Apple MPP,
// standard browsers, mail clients, or curl/diagnostic HTTP clients.
const AUTOMATED_SCANNER_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /safelinks|atp\.microsoft|microsoft office protocol discovery/i, reason: 'microsoft-safelinks' },
  { pattern: /proofpoint|urldefense/i, reason: 'proofpoint-scanner' },
  { pattern: /mimecast/i, reason: 'mimecast-scanner' },
  { pattern: /barracuda/i, reason: 'barracuda-scanner' },
  { pattern: /symantec|messagelabs|broadcom.*email/i, reason: 'symantec-scanner' },
  { pattern: /forcepoint|ironport|cisco.*esa/i, reason: 'security-gateway' },
  { pattern: /trendmicro|fortiguard|sophos|check\s?point|fireeye/i, reason: 'security-gateway' },
  { pattern: /virustotal|urlscan|google-safety|netcraft|phish/i, reason: 'url-reputation-scanner' },
  { pattern: /slackbot|whatsapp|facebookexternalhit|linkedinbot|twitterbot|discordbot|telegrambot|skypeuripreview|teams-?bot/i, reason: 'chat-link-previewer' },
  { pattern: /applebot|bingpreview|googlebot|bingbot|yandexbot|baiduspider|duckduckbot/i, reason: 'search-crawler' },
  { pattern: /headlesschrome|phantomjs|puppeteer|playwright/i, reason: 'headless-bot' },
];

export function detectAutomatedScanner(
  uaRaw: string,
  method = 'GET',
  headers: Record<string, string | string[] | undefined> = {}
): { isScanner: boolean; reason: string } {
  if (method.toUpperCase() === 'HEAD' || method.toUpperCase() === 'OPTIONS') {
    return { isScanner: true, reason: `http-${method.toLowerCase()}` };
  }

  const purpose = String(
    headers['purpose'] || headers['sec-purpose'] || headers['x-purpose'] || headers['x-moz'] || ''
  ).toLowerCase();
  if (purpose.includes('prefetch') || purpose.includes('preview') || purpose.includes('prerender')) {
    return { isScanner: true, reason: `prefetch-header:${purpose.slice(0, 32)}` };
  }

  const ua = uaRaw || '';
  for (const { pattern, reason } of AUTOMATED_SCANNER_PATTERNS) {
    if (pattern.test(ua)) {
      return { isScanner: true, reason };
    }
  }

  return { isScanner: false, reason: '' };
}

// Short-window click deduplication (10s) to suppress double-clicks and parallel prefetch+click
const CLICK_DEDUP_WINDOW_MS = 10_000;
const recentClickCache = new Map<string, number>();

function isDuplicateRecentClick(dedupKey: string, nowMs = Date.now()): boolean {
  const prev = recentClickCache.get(dedupKey);
  if (prev !== undefined && nowMs - prev < CLICK_DEDUP_WINDOW_MS) {
    return true;
  }
  if (recentClickCache.size > 5000) {
    for (const [k, ts] of recentClickCache.entries()) {
      if (nowMs - ts >= CLICK_DEDUP_WINDOW_MS) recentClickCache.delete(k);
    }
    if (recentClickCache.size > 5000) recentClickCache.clear();
  }
  recentClickCache.set(dedupKey, nowMs);
  return false;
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

function sendPixelAsset(res: Response, format: 'png' | 'gif', headOnly = false): void {
  const payload = format === 'png' ? TRANSPARENT_PNG : TRANSPARENT_GIF;
  const contentType = format === 'png' ? 'image/png' : 'image/gif';
  res.status(200);
  res.set({
    'Content-Type': contentType,
    'Content-Length': String(payload.length),
    'Cache-Control': 'private, no-cache',
    'Cross-Origin-Resource-Policy': 'cross-origin',
  });
  if (headOnly) {
    res.end();
    return;
  }
  res.end(payload);
}

export function buildStealthPixelHtml(pixelUrl: string): string {
  return `<img src="${pixelUrl}" width="2" height="2" alt="" border="0" style="display:block;border:0;outline:none;text-decoration:none;" />`;
}

// Deliverability regression guard: verifies pixelHtml contains none of the spam-filter triggers
// that caused 5.7.1 "Message blocked" rejections on 2026-12-03.
export function validateStealthPixelHtml(pixelHtml: string): { valid: boolean; issues: string[] } {
  const issues: string[] = [];
  if (!/^<img\s+[^>]*src="https?:\/\/[^"]+\/i\/[A-Za-z0-9_-]+\.png"[^>]*\/?>$/i.test(pixelHtml.trim())) {
    issues.push('pixelHtml must be a clean <img> pointing to /i/<token>.png');
  }
  if (/\/t\/|\.gif\b/i.test(pixelHtml)) {
    issues.push('must not use legacy /t/ path or .gif extension');
  }
  if (/width=["']?1["']?\s+height=["']?1["']?|height=["']?1["']?\s+width=["']?1["']?/i.test(pixelHtml)) {
    issues.push('must not use 1x1 spy-pixel dimensions');
  }
  if (/display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?:\.0+)?(?:\s*;|\s*")/i.test(pixelHtml)) {
    issues.push('must not use hidden CSS (display:none, visibility:hidden, opacity:0)');
  }
  if (/[?&](track|beacon|pixel|open)=/i.test(pixelHtml)) {
    issues.push('must not include tracking keywords in query parameters');
  }
  return { valid: issues.length === 0, issues };
}

async function resolveUserTrackingConfig(
  ownerUid: string,
  req: Request,
  supabaseOverride?: SupabaseClient | null
): Promise<{ baseUrl: string; safeNoPixelMode: boolean; profileIgnoreSeconds: number | null }> {
  const supabase = supabaseOverride !== undefined ? supabaseOverride : getSupabaseAdmin();
  let customRaw = '';
  let profileIgnoreSeconds: number | null = null;

  if (supabase) {
    try {
      const { data } = await supabase
        .from('user_profiles')
        .select('custom_base_url, ignore_initial_seconds')
        .eq('uid', ownerUid)
        .maybeSingle();
      if (data) {
        customRaw = typeof data.custom_base_url === 'string' ? data.custom_base_url.trim() : '';
        if (typeof data.ignore_initial_seconds === 'number' && Number.isFinite(data.ignore_initial_seconds)) {
          profileIgnoreSeconds = Math.max(0, Math.min(60, Math.round(data.ignore_initial_seconds)));
        }
      }
    } catch {
      // Fall through to env / request host
    }
  } else {
    try {
      const userDoc = await fsGetDoc(`users/${ownerUid}`);
      if (userDoc) {
        customRaw = typeof userDoc.customBaseUrl === 'string' ? userDoc.customBaseUrl.trim() : '';
        if (typeof userDoc.ignoreInitialSeconds === 'number' && Number.isFinite(userDoc.ignoreInitialSeconds)) {
          profileIgnoreSeconds = Math.max(0, Math.min(60, Math.round(userDoc.ignoreInitialSeconds)));
        }
      }
    } catch {
      // Fall through to env / request host
    }
  }

  if (customRaw.toLowerCase() === SAFE_NO_PIXEL_URL) {
    const fallbackBase = normalizeBaseUrl(process.env.TRACKING_BASE_URL) || getDetectedBaseUrl(req);
    return { baseUrl: fallbackBase, safeNoPixelMode: true, profileIgnoreSeconds };
  }

  const custom = normalizeBaseUrl(customRaw);
  if (custom) {
    return { baseUrl: custom, safeNoPixelMode: false, profileIgnoreSeconds };
  }

  const envTrackingUrl = normalizeBaseUrl(process.env.TRACKING_BASE_URL);
  if (envTrackingUrl) {
    return { baseUrl: envTrackingUrl, safeNoPixelMode: false, profileIgnoreSeconds };
  }

  return { baseUrl: getDetectedBaseUrl(req), safeNoPixelMode: false, profileIgnoreSeconds };
}

interface ParsedLinkInput {
  id: string;
  token: string;
  label: string;
  destinationUrl: string;
  createdAt: string;
}

function parseLinksArray(
  rawLinks: unknown,
  nowIso: string
): { links: ParsedLinkInput[]; error?: string } {
  const parsedLinks: ParsedLinkInput[] = [];
  if (!Array.isArray(rawLinks)) {
    return { links: parsedLinks };
  }
  for (const item of rawLinks.slice(0, 15)) {
    const rawUrl = typeof item === 'string' ? item : (item as { url?: unknown })?.url;
    if (typeof rawUrl === 'string' && !rawUrl.trim()) continue;
    const validUrl = normalizeHttpUrl(rawUrl);
    if (!validUrl) {
      return { links: [], error: 'Each link must be a valid http:// or https:// URL.' };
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
  return { links: parsedLinks };
}

interface VerifiedConnectorKey {
  keyHash: string;
  ownerUid: string;
}

async function resolveConnectorKey(
  req: Request,
  options: { touchLastUsed?: boolean; supabase?: SupabaseClient | null } = {}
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
  const supabase = options.supabase !== undefined ? options.supabase : getSupabaseAdmin();

  if (supabase) {
    const { data, error } = await supabase
      .from('connector_keys')
      .select('key_hash, owner_uid, revoked, last_used_at')
      .eq('key_hash', keyHash)
      .maybeSingle();

    if (error || !data || data.revoked === true || typeof data.owner_uid !== 'string') {
      return null;
    }

    if (options.touchLastUsed) {
      const lastUsedMs = typeof data.last_used_at === 'string' ? Date.parse(data.last_used_at) : 0;
      if (!Number.isFinite(lastUsedMs) || Date.now() - lastUsedMs > 15 * 60 * 1000) {
        void supabase
          .from('connector_keys')
          .update({ last_used_at: new Date().toISOString() })
          .eq('key_hash', keyHash);
      }
    }

    return { keyHash, ownerUid: data.owner_uid };
  }

  // Firestore fallback
  const keyDoc = await fsGetDoc(`connectorKeys/${keyHash}`);
  if (!keyDoc || keyDoc.revoked === true || typeof keyDoc.ownerUid !== 'string') {
    return null;
  }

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

async function fsRunQueryByOwner(
  collectionId: string,
  ownerUid: string,
  limit = 1000
): Promise<Array<Record<string, unknown>>> {
  if (!FB_CONFIG.projectId || !FB_CONFIG.apiKey) return [];
  const url = `${REST_BASE_URL}:runQuery?key=${encodeURIComponent(FB_CONFIG.apiKey)}`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'ownerUid' },
              op: 'EQUAL',
              value: { stringValue: ownerUid },
            },
          },
          limit,
        },
      }),
    });
    if (!res.ok) return [];
    const rows = (await res.json()) as Array<{ document?: { fields?: Record<string, FsValue> } }>;
    return rows
      .filter((row) => Boolean(row.document?.fields))
      .map((row) => fromFsDoc(row.document!));
  } catch {
    return [];
  }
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
  proxyViews?: number;
  uniqueClicks?: number;
  lastClickedAt?: string;
}

// Account-scoped Firestore fallback snapshot (users/{ownerUid}/snapshots/latest)
// so rotating an API key NEVER orphans prior trackers or open history.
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
  if (!ownerUid || !/^[a-zA-Z0-9_-]{1,128}$/.test(ownerUid)) return;
  const accountSnapPath = `users/${ownerUid}/snapshots/latest`;
  let existing = await fsGetDoc(accountSnapPath);
  const existingWasAccount = Boolean(existing);

  // Seamless one-time seed from legacy per-key snapshot if present
  if (!existing && /^[a-f0-9]{64}$/.test(keyHash)) {
    existing = await fsGetDoc(`connectorKeys/${keyHash}/snapshots/latest`);
  }

  const current = {
    totalTracked: typeof existing?.totalTracked === 'number' ? existing.totalTracked : 0,
    openedEmails: typeof existing?.openedEmails === 'number' ? existing.openedEmails : 0,
    totalViews: typeof existing?.totalViews === 'number' ? existing.totalViews : 0,
    totalClicks: typeof existing?.totalClicks === 'number' ? existing.totalClicks : 0,
    recentEmails: Array.isArray(existing?.recentEmails)
      ? (existing.recentEmails as SnapshotEmailSummary[]).slice(0, 200)
      : [],
  };

  const next = updater(current);
  const trimmedRecent = next.recentEmails.slice(0, 200);

  if (existingWasAccount) {
    await fsCommit([
      {
        docPath: accountSnapPath,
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
        docPath: accountSnapPath,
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

const BOOTSTRAP_ADMIN_EMAIL = 'raphael.johnson252@gmail.com';

interface StoredSiteVisitRow {
  id: string;
  visitor_id: string;
  path: string;
  referrer_host: string;
  device: 'Desktop' | 'Mobile' | 'Tablet' | 'Bot' | 'Unknown';
  browser: string;
  country: string;
  ip_hash: string;
  user_uid: string;
  timestamp: string;
}

const MAX_MEMORY_VISITS = 5000;
const memorySiteVisits: StoredSiteVisitRow[] = [];
const visitRateWindowMap = new Map<string, { count: number; resetAt: number }>();

function getConfiguredAdminEmails(): Set<string> {
  const set = new Set<string>([BOOTSTRAP_ADMIN_EMAIL]);
  const raw = (process.env.ADMIN_EMAILS || '').trim();
  if (raw) {
    for (const part of raw.split(',')) {
      const cleaned = part.trim().toLowerCase();
      if (cleaned && cleaned.includes('@')) {
        set.add(cleaned);
      }
    }
  }
  return set;
}

function isMissingRelationError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  if (err.code === '42P01' || err.code === 'PGRST205') return true;
  const msg = String(err.message || '');
  return /does not exist|could not find the table|relation .* does not exist/i.test(msg);
}

function parseVisitorUa(uaRaw: string): {
  device: 'Desktop' | 'Mobile' | 'Tablet' | 'Bot' | 'Unknown';
  browser: string;
} {
  const ua = uaRaw || '';
  if (!ua) return { device: 'Unknown', browser: 'Other' };
  if (/bot|crawler|spider|headless|curl|wget|python-requests|lighthouse|slurp|bingpreview/i.test(ua)) {
    return { device: 'Bot', browser: 'Bot' };
  }
  const device: 'Desktop' | 'Mobile' | 'Tablet' = /ipad|tablet|playbook|silk/i.test(ua)
    ? 'Tablet'
    : /mobi|iphone|ipod|android.*mobile|windows phone/i.test(ua)
      ? 'Mobile'
      : 'Desktop';

  let browser = 'Other';
  if (/edg\//i.test(ua)) browser = 'Edge';
  else if (/opr\/|opera/i.test(ua)) browser = 'Opera';
  else if (/firefox\/|fxios/i.test(ua)) browser = 'Firefox';
  else if (/chrome\/|crios/i.test(ua)) browser = 'Chrome';
  else if (/safari\//i.test(ua)) browser = 'Safari';

  return { device, browser };
}

function extractReferrerHost(rawRef: unknown, reqHost: string): string {
  if (typeof rawRef !== 'string') return '';
  const trimmed = rawRef.trim();
  if (!trimmed || trimmed.length > 1024) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    const host = parsed.hostname.toLowerCase();
    const selfHost = reqHost.split(':')[0].toLowerCase();
    if (!host || host === selfHost) return '';
    return host.slice(0, 160);
  } catch {
    return '';
  }
}

function normalizeVisitPath(rawPath: unknown): string {
  if (typeof rawPath !== 'string') return '/';
  const cleaned = rawPath.trim().split('?')[0].split('#')[0];
  if (!cleaned) return '/';
  const withSlash = cleaned.startsWith('/') ? cleaned : `/${cleaned}`;
  return withSlash.slice(0, 160);
}

async function resolveAdminAccess(
  user: VerifiedUser | null,
  supabase: SupabaseClient | null
): Promise<{ isAdmin: boolean; isBootstrap: boolean }> {
  if (!user || user.emailVerified !== true) {
    return { isAdmin: false, isBootstrap: false };
  }
  const normalizedEmail = (user.email || '').trim().toLowerCase();
  const isBootstrap = normalizedEmail === BOOTSTRAP_ADMIN_EMAIL;
  if (isBootstrap || getConfiguredAdminEmails().has(normalizedEmail)) {
    return { isAdmin: true, isBootstrap };
  }
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('admin_users')
        .select('uid')
        .eq('uid', user.uid)
        .maybeSingle();
      if (!error && data && typeof (data as { uid?: unknown }).uid === 'string') {
        return { isAdmin: true, isBootstrap: false };
      }
    } catch {
      // Table may not exist yet; treat as non-admin
    }
  }
  return { isAdmin: false, isBootstrap: false };
}

export interface TrackingAppDeps {
  supabase?: SupabaseClient | null;
  verifyUser?: (req: Request) => Promise<VerifiedUser | null>;
}

export function createTrackingApp(deps: TrackingAppDeps = {}): Express {
  const resolveSupabase = (): SupabaseClient | null =>
    deps.supabase !== undefined ? deps.supabase : getSupabaseAdmin();
  const resolveFirebaseUser = (req: Request): Promise<VerifiedUser | null> =>
    deps.verifyUser ? deps.verifyUser(req) : verifyFirebaseUser(req);

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  // Public server info (returns active detected base URL & storage backend)
  app.get('/api/server-info', (req: Request, res: Response) => {
    res.json({
      detectedBaseUrl: getDetectedBaseUrl(req),
      storageBackend: resolveSupabase() ? 'supabase' : 'firestore',
      version: API_VERSION,
    });
  });

  // Public health-check endpoint for uptime and storage connectivity monitoring
  const handleHealthCheck = async (_req: Request, res: Response): Promise<void> => {
    const startedAt = Date.now();
    const supabase = resolveSupabase();
    const storage = supabase ? 'supabase' : 'firestore';

    if (supabase) {
      try {
        const { error } = await supabase
          .from('tracked_emails')
          .select('id', { count: 'exact', head: true })
          .limit(1);
        const latencyMs = Date.now() - startedAt;
        if (error) {
          logApiError({
            route: '/api/health',
            errorCode: 'HEALTH_DB_UNREACHABLE',
            message: error.message || 'Supabase health probe failed',
            status: 503,
            meta: { storage, latencyMs },
          });
          res.status(503).json({
            ok: false,
            status: 'degraded',
            storage,
            database: { reachable: false, latencyMs, errorCode: 'HEALTH_DB_UNREACHABLE' },
            timestamp: new Date().toISOString(),
            version: API_VERSION,
          });
          return;
        }
        res.status(200).json({
          ok: true,
          status: 'healthy',
          storage,
          database: { reachable: true, latencyMs },
          timestamp: new Date().toISOString(),
          version: API_VERSION,
        });
        return;
      } catch (err) {
        const latencyMs = Date.now() - startedAt;
        logApiError({
          route: '/api/health',
          errorCode: 'HEALTH_DB_EXCEPTION',
          message: err instanceof Error ? err.message : 'Unexpected health check error',
          status: 503,
          meta: { storage, latencyMs },
        });
        res.status(503).json({
          ok: false,
          status: 'degraded',
          storage,
          database: { reachable: false, latencyMs, errorCode: 'HEALTH_DB_EXCEPTION' },
          timestamp: new Date().toISOString(),
          version: API_VERSION,
        });
        return;
      }
    }

    const configured = Boolean(FB_CONFIG.projectId && FB_CONFIG.apiKey);
    const latencyMs = Date.now() - startedAt;
    res.status(configured ? 200 : 503).json({
      ok: configured,
      status: configured ? 'healthy' : 'degraded',
      storage,
      database: { reachable: configured, latencyMs },
      timestamp: new Date().toISOString(),
      version: API_VERSION,
    });
  };

  app.get(['/api/health', '/api/connect/health'], (req, res) => {
    void handleHealthCheck(req, res);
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

  // =========================================================================
  // AUTHENTICATED SUPABASE WORKSPACE ROUTES (/api/workspace/*)
  // Verified server-side via Firebase ID Token; all data isolated by owner_uid
  // =========================================================================
  app.get('/api/workspace/bootstrap', async (req: Request, res: Response) => {
    const supabase = resolveSupabase();
    if (!supabase) {
      res.status(503).json({ error: 'Supabase storage is not configured on this server.' });
      return;
    }

    const user = await resolveFirebaseUser(req);
    if (!user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    try {
      let { data: profileRow, error: profileErr } = await supabase
        .from('user_profiles')
        .select('uid, email, display_name, custom_base_url, ignore_initial_seconds')
        .eq('uid', user.uid)
        .maybeSingle();

      if (profileErr) {
        console.error('Supabase profile read failed:', profileErr.message);
        res.status(500).json({ error: 'Unable to load workspace profile. Confirm the Supabase SQL schema has been applied.' });
        return;
      }

      if (!profileRow) {
        const defaultProfile = {
          uid: user.uid,
          email: sanitizeText(user.email, 254),
          display_name: sanitizeText(user.displayName, 120),
          custom_base_url: '',
          ignore_initial_seconds: 30,
        };
        const { data: inserted, error: insertErr } = await supabase
          .from('user_profiles')
          .upsert(defaultProfile, { onConflict: 'uid' })
          .select('uid, email, display_name, custom_base_url, ignore_initial_seconds')
          .single();
        if (insertErr) {
          console.error('Supabase profile upsert failed:', insertErr.message);
          res.status(500).json({ error: 'Unable to initialize workspace profile.' });
          return;
        }
        profileRow = inserted;
      }

      // Paginate tracked_emails and tracking_events dynamically using exact row counts
      // and advancing by actual returned page size so PostgREST max_rows caps (500/1000) never truncate.
      const fetchAllEmails = async () => {
        const all: Array<Record<string, unknown>> = [];
        const seenIds = new Set<string>();
        const BATCH = 1000;
        const MAX_ROWS = 20000;
        let offset = 0;
        let exactTotal: number | null = null;
        while (offset < MAX_ROWS) {
          const { data, error, count } = await supabase
            .from('tracked_emails')
            .select(
              'id, owner_uid, token, recipient, recipient_name, subject, campaign, notes, source, links, connector_key_hash, created_at',
              offset === 0 ? { count: 'exact' } : undefined
            )
            .eq('owner_uid', user.uid)
            .order('created_at', { ascending: false })
            .order('id', { ascending: false })
            .range(offset, offset + BATCH - 1);
          if (error) return { data: null, error };
          if (offset === 0 && typeof count === 'number' && Number.isFinite(count)) {
            exactTotal = count;
          }
          const rows = (data || []) as Array<Record<string, unknown>>;
          if (rows.length === 0) break;
          for (const row of rows) {
            const id = String(row.id ?? '');
            if (!id || !seenIds.has(id)) {
              if (id) seenIds.add(id);
              all.push(row);
            }
          }
          offset += rows.length;
          if (exactTotal !== null ? offset >= exactTotal : rows.length < BATCH) break;
        }
        return { data: all, error: null };
      };

      const fetchAllEvents = async () => {
        const all: Array<Record<string, unknown>> = [];
        const seenIds = new Set<string>();
        const BATCH = 1000;
        const MAX_ROWS = 50000;
        let offset = 0;
        let exactTotal: number | null = null;
        while (offset < MAX_ROWS) {
          const { data, error, count } = await supabase
            .from('tracking_events')
            .select(
              'id, owner_uid, email_id, token, type, client, device, is_proxy, is_self_preview, is_test, ip_hash, link_id, link_label, timestamp',
              offset === 0 ? { count: 'exact' } : undefined
            )
            .eq('owner_uid', user.uid)
            .order('timestamp', { ascending: false })
            .order('id', { ascending: false })
            .range(offset, offset + BATCH - 1);
          if (error) return { data: null, error };
          if (offset === 0 && typeof count === 'number' && Number.isFinite(count)) {
            exactTotal = count;
          }
          const rows = (data || []) as Array<Record<string, unknown>>;
          if (rows.length === 0) break;
          for (const row of rows) {
            const id = String(row.id ?? '');
            if (!id || !seenIds.has(id)) {
              if (id) seenIds.add(id);
              all.push(row);
            }
          }
          offset += rows.length;
          if (exactTotal !== null ? offset >= exactTotal : rows.length < BATCH) break;
        }
        return { data: all, error: null };
      };

      const [emailsRes, eventsRes, keysRes] = await Promise.all([
        fetchAllEmails(),
        fetchAllEvents(),
        supabase
          .from('connector_keys')
          .select('key_hash, name, prefix, created_at, last_used_at, revoked')
          .eq('owner_uid', user.uid)
          .order('created_at', { ascending: false })
          .limit(50),
      ]);

      if (emailsRes.error || eventsRes.error || keysRes.error) {
        console.error('Supabase workspace load failed:', {
          emails: emailsRes.error?.message,
          events: eventsRes.error?.message,
          keys: keysRes.error?.message,
        });
        res.status(500).json({ error: 'Unable to load tracked emails from Supabase.' });
        return;
      }

      const profile = {
        uid: profileRow.uid,
        email: profileRow.email || user.email,
        displayName: profileRow.display_name || user.displayName,
        customBaseUrl: profileRow.custom_base_url || '',
        ignoreInitialSeconds:
          typeof profileRow.ignore_initial_seconds === 'number' ? profileRow.ignore_initial_seconds : 30,
      };

      const emails = (emailsRes.data || []).map((row) => ({
        id: String(row.id),
        ownerUid: String(row.owner_uid),
        token: String(row.token),
        recipient: String(row.recipient),
        recipientName: typeof row.recipient_name === 'string' ? row.recipient_name : '',
        subject: String(row.subject),
        campaign: typeof row.campaign === 'string' && row.campaign ? row.campaign : 'General Outreach',
        notes: typeof row.notes === 'string' ? row.notes : '',
        source: typeof row.source === 'string' ? row.source : 'dashboard',
        links: Array.isArray(row.links) ? row.links : [],
        connectorKeyHash: typeof row.connector_key_hash === 'string' ? row.connector_key_hash : '',
        createdAt: typeof row.created_at === 'string' ? row.created_at : new Date().toISOString(),
        collectionName: row.source === 'muse-api' ? 'muse-trackers' : 'user-emails',
      }));

      const events = (eventsRes.data || []).map((row) => ({
        id: String(row.id),
        ownerUid: String(row.owner_uid),
        emailId: String(row.email_id),
        token: String(row.token),
        type: row.type === 'click' ? 'click' : 'open',
        client: typeof row.client === 'string' && row.client ? row.client : 'Email Client',
        device: typeof row.device === 'string' && row.device ? row.device : 'Unknown',
        isProxy: Boolean(row.is_proxy),
        isSelfPreview: Boolean(row.is_self_preview),
        isTest: Boolean(row.is_test),
        ipHash: typeof row.ip_hash === 'string' ? row.ip_hash : '',
        linkId: typeof row.link_id === 'string' ? row.link_id : '',
        linkLabel: typeof row.link_label === 'string' ? row.link_label : '',
        timestamp: typeof row.timestamp === 'string' ? row.timestamp : new Date().toISOString(),
      }));

      const apiKeys = (keysRes.data || []).map((row) => ({
        id: row.key_hash,
        name: row.name || 'Muse AI Connector',
        prefix: row.prefix || 'bm_live_',
        createdAt: row.created_at || new Date().toISOString(),
        lastUsedAt: row.last_used_at || null,
        revoked: Boolean(row.revoked),
      }));

      const adminAccess = await resolveAdminAccess(user, supabase);

      res.set({
        'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
        Pragma: 'no-cache',
      });
      res.json({ profile, emails, events, apiKeys, isAdmin: adminAccess.isAdmin });
    } catch (err) {
      console.error('Workspace bootstrap error:', err);
      res.status(500).json({ error: 'Unable to load workspace.' });
    }
  });

  app.patch('/api/workspace/config', async (req: Request, res: Response) => {
    const supabase = getSupabaseAdmin();
    if (!supabase) {
      res.status(503).json({ error: 'Supabase storage is not configured.' });
      return;
    }

    const user = await resolveFirebaseUser(req);
    if (!user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const updates: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };

    if (typeof body.customBaseUrl === 'string') {
      const trimmed = body.customBaseUrl.trim();
      if (!trimmed) {
        updates.custom_base_url = '';
      } else {
        const normalized = normalizeBaseUrl(trimmed);
        if (!normalized || normalized.length > 512) {
          res.status(400).json({ error: 'Custom base URL must start with http:// or https://.' });
          return;
        }
        updates.custom_base_url = normalized;
      }
    }

    if (typeof body.ignoreInitialSeconds === 'number' && Number.isFinite(body.ignoreInitialSeconds)) {
      updates.ignore_initial_seconds = Math.max(0, Math.min(60, Math.round(body.ignoreInitialSeconds)));
    }

    const { error } = await supabase
      .from('user_profiles')
      .update(updates)
      .eq('uid', user.uid);

    if (error) {
      console.error('Supabase config update failed:', error.message);
      res.status(500).json({ error: 'Unable to save workspace settings.' });
      return;
    }

    res.json({ ok: true });
  });

  app.post('/api/workspace/trackers', async (req: Request, res: Response) => {
    const supabase = resolveSupabase();
    if (!supabase) {
      res.status(503).json({ error: 'Supabase storage is not configured.' });
      return;
    }

    const user = await resolveFirebaseUser(req);
    if (!user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const ignoreInitialSeconds =
      typeof body.ignoreInitialSeconds === 'number' && Number.isFinite(body.ignoreInitialSeconds)
        ? Math.max(0, Math.min(60, Math.round(body.ignoreInitialSeconds)))
        : 30;
    const rawKeyHash = typeof body.connectorKeyHash === 'string' ? body.connectorKeyHash.trim() : '';
    const connectorKeyHash = /^[a-f0-9]{64}$/.test(rawKeyHash) ? rawKeyHash : '';

    const entries: Array<{
      recipient: string;
      recipientName: string;
      subject: string;
      campaign: string;
      notes: string;
      source: 'dashboard' | 'batch-csv';
    }> = [];

    if (Array.isArray(body.recipients)) {
      if (body.recipients.length === 0) {
        res.status(400).json({ error: 'Enter at least one recipient.' });
        return;
      }
      if (body.recipients.length > 100) {
        res.status(400).json({ error: 'Batch limit is 100 recipients per request.' });
        return;
      }
      const defaultSubject = sanitizeText(body.subject, 240);
      const campaign = sanitizeText(body.campaign, 100) || 'Batch Outreach';
      for (const item of body.recipients) {
        const rec = item as { recipient?: unknown; recipientName?: unknown; subject?: unknown };
        const recipient = sanitizeText(rec?.recipient, 254);
        const subject = sanitizeText(rec?.subject, 240) || defaultSubject;
        if (!recipient) {
          res.status(400).json({ error: 'Every row requires a recipient email.' });
          return;
        }
        if (!subject) {
          res.status(400).json({ error: 'Email subject is required.' });
          return;
        }
        entries.push({
          recipient,
          recipientName: sanitizeText(rec?.recipientName, 120),
          subject,
          campaign,
          notes: '',
          source: 'batch-csv',
        });
      }
    } else {
      const recipient = sanitizeText(body.recipient, 254);
      const subject = sanitizeText(body.subject, 240);
      if (!recipient) {
        res.status(400).json({ error: 'Recipient email is required.' });
        return;
      }
      if (!subject) {
        res.status(400).json({ error: 'Email subject is required.' });
        return;
      }
      entries.push({
        recipient,
        recipientName: sanitizeText(body.recipientName, 120),
        subject,
        campaign: sanitizeText(body.campaign, 100) || 'General Outreach',
        notes: sanitizeText(body.notes, 500),
        source: body.source === 'batch-csv' ? 'batch-csv' : 'dashboard',
      });
    }

    const nowIso = new Date().toISOString();
    const emailRows: Array<Record<string, unknown>> = [];
    const linkRows: Array<Record<string, unknown>> = [];

    for (const entry of entries) {
      const { links: parsedLinks, error: linkErr } = parseLinksArray(body.links, nowIso);
      if (linkErr) {
        res.status(400).json({ error: linkErr });
        return;
      }
      const emailId = `em_${crypto.randomBytes(12).toString('hex')}`;
      const token = generateToken(14);
      emailRows.push({
        id: emailId,
        owner_uid: user.uid,
        token,
        recipient: entry.recipient,
        recipient_name: entry.recipientName,
        subject: entry.subject,
        campaign: entry.campaign,
        notes: entry.notes,
        source: entry.source,
        links: parsedLinks,
        connector_key_hash: connectorKeyHash,
        ignore_initial_seconds: ignoreInitialSeconds,
        created_at: nowIso,
      });

      for (const lnk of parsedLinks) {
        linkRows.push({
          link_token: lnk.token,
          owner_uid: user.uid,
          email_id: emailId,
          link_id: lnk.id,
          label: lnk.label,
          destination_url: lnk.destinationUrl,
          connector_key_hash: connectorKeyHash,
          created_at: nowIso,
        });
      }
    }

    const { error: insertEmailsErr } = await supabase.from('tracked_emails').insert(emailRows);
    if (insertEmailsErr) {
      console.error('Supabase insert tracked_emails failed:', insertEmailsErr.message);
      res.status(500).json({ error: 'Unable to save tracker to Supabase.' });
      return;
    }

    if (linkRows.length > 0) {
      const { error: insertLinksErr } = await supabase.from('link_tokens').insert(linkRows);
      if (insertLinksErr) {
        console.error('Supabase insert link_tokens failed:', insertLinksErr.message);
        res.status(500).json({ error: 'Unable to save tracked links to Supabase.' });
        return;
      }
    }

    const createdDocs = emailRows.map((row) => ({
      id: String(row.id),
      ownerUid: String(row.owner_uid),
      token: String(row.token),
      recipient: String(row.recipient),
      recipientName: String(row.recipient_name),
      subject: String(row.subject),
      campaign: String(row.campaign),
      notes: String(row.notes),
      source: row.source as 'dashboard' | 'batch-csv',
      links: row.links as ParsedLinkInput[],
      connectorKeyHash: String(row.connector_key_hash),
      createdAt: String(row.created_at),
      collectionName: 'user-emails' as const,
    }));

    res.status(201).json({ emails: createdDocs });
  });

  app.delete('/api/workspace/trackers/:id', async (req: Request, res: Response) => {
    const supabase = getSupabaseAdmin();
    if (!supabase) {
      res.status(503).json({ error: 'Supabase storage is not configured.' });
      return;
    }

    const user = await verifyFirebaseUser(req);
    if (!user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const emailId = String(req.params.id || '').trim();
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(emailId)) {
      res.status(400).json({ error: 'Invalid tracker ID.' });
      return;
    }

    const { error } = await supabase
      .from('tracked_emails')
      .delete()
      .eq('id', emailId)
      .eq('owner_uid', user.uid);

    if (error) {
      console.error('Supabase delete tracker failed:', error.message);
      res.status(500).json({ error: 'Unable to delete tracker.' });
      return;
    }

    res.json({ ok: true });
  });

  app.delete('/api/workspace/events/:id', async (req: Request, res: Response) => {
    const supabase = getSupabaseAdmin();
    if (!supabase) {
      res.status(503).json({ error: 'Supabase storage is not configured.' });
      return;
    }

    const user = await verifyFirebaseUser(req);
    if (!user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const eventId = String(req.params.id || '').trim();
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(eventId)) {
      res.status(400).json({ error: 'Invalid event ID.' });
      return;
    }

    const { error } = await supabase
      .from('tracking_events')
      .delete()
      .eq('id', eventId)
      .eq('owner_uid', user.uid);

    if (error) {
      console.error('Supabase delete event failed:', error.message);
      res.status(500).json({ error: 'Unable to delete event.' });
      return;
    }

    res.json({ ok: true });
  });

  app.post('/api/workspace/keys', async (req: Request, res: Response) => {
    const supabase = getSupabaseAdmin();
    if (!supabase) {
      res.status(503).json({ error: 'Supabase storage is not configured.' });
      return;
    }

    const user = await verifyFirebaseUser(req);
    if (!user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const safeName = sanitizeText(body.name, 80) || 'Muse AI Connector';
    const secretKey = `bm_live_${crypto.randomBytes(24).toString('hex')}`;
    const prefix = secretKey.slice(0, 14);
    const keyHash = sha256Hex(secretKey);
    const nowIso = new Date().toISOString();

    const { error } = await supabase.from('connector_keys').insert({
      key_hash: keyHash,
      owner_uid: user.uid,
      name: safeName,
      prefix,
      revoked: false,
      created_at: nowIso,
      last_used_at: null,
    });

    if (error) {
      console.error('Supabase create key failed:', error.message);
      res.status(500).json({ error: 'Unable to create connector API key.' });
      return;
    }

    res.status(201).json({
      key: {
        id: keyHash,
        name: safeName,
        prefix,
        createdAt: nowIso,
        lastUsedAt: null,
        revoked: false,
      },
      secretKey,
    });
  });

  app.delete('/api/workspace/keys/:keyHash', async (req: Request, res: Response) => {
    const supabase = getSupabaseAdmin();
    if (!supabase) {
      res.status(503).json({ error: 'Supabase storage is not configured.' });
      return;
    }

    const user = await verifyFirebaseUser(req);
    if (!user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const keyHash = String(req.params.keyHash || '').trim();
    if (!/^[a-f0-9]{64}$/.test(keyHash)) {
      res.status(400).json({ error: 'Invalid key identifier.' });
      return;
    }

    const { error } = await supabase
      .from('connector_keys')
      .update({ revoked: true })
      .eq('key_hash', keyHash)
      .eq('owner_uid', user.uid);

    if (error) {
      console.error('Supabase revoke key failed:', error.message);
      res.status(500).json({ error: 'Unable to revoke API key.' });
      return;
    }

    res.json({ ok: true });
  });

  // =========================================================================
  // 1. PUBLIC TRACKING PIXEL (/i/:token.png stealth PNG + legacy /t/:token.gif)
  // =========================================================================
  app.head(['/i/:token.png', '/i/:token', '/t/:token.gif', '/t/:token'], (req: Request, res: Response) => {
    const isPngRoute = req.path.startsWith('/i/') || /\.png$/i.test(req.path);
    // HEAD probes (security gateways / link validators) receive valid image headers without recording a view
    sendPixelAsset(res, isPngRoute ? 'png' : 'gif', true);
  });

  app.get(['/i/:token.png', '/i/:token', '/t/:token.gif', '/t/:token'], async (req: Request, res: Response) => {
    const isPngRoute = req.path.startsWith('/i/') || /\.png$/i.test(req.path);
    const rawToken = String(req.params.token || '').replace(/\.(gif|png)$/i, '');

    try {
      if (/^[A-Za-z0-9_-]{12,64}$/.test(rawToken)) {
        const supabase = resolveSupabase();
        const ua = req.get('user-agent') || '';
        const parsed = parseUserAgent(ua);
        const isTest = req.query.test === '1';
        const senderCookie = parseCookieValue(req.headers.cookie, 'bm_sender');
        const scannerCheck = detectAutomatedScanner(ua, req.method, req.headers);

        // Suppress known email-security scanners & explicit browser prefetches (never suppresses curl, browsers, Gmail proxy, or Apple MPP)
        if (!isTest && scannerCheck.isScanner) {
          sendPixelAsset(res, isPngRoute ? 'png' : 'gif');
          return;
        }

        if (supabase) {
          const { data: emailRow, error: lookupErr } = await supabase
            .from('tracked_emails')
            .select('id, owner_uid, ignore_initial_seconds, created_at')
            .eq('token', rawToken)
            .maybeSingle();

          if (lookupErr) {
            logApiError({
              route: '/i/:token',
              errorCode: 'PIXEL_LOOKUP_FAILED',
              message: lookupErr.message || 'Failed to look up pixel token',
              status: 500,
              meta: { tokenPrefix: rawToken.slice(0, 6) },
            });
          } else if (emailRow && typeof emailRow.owner_uid === 'string' && typeof emailRow.id === 'string') {
            const matchesSenderCookie =
              senderCookie.length === 24 && senderCookie === computeSenderCookieValue(emailRow.owner_uid);

            // Never record views triggered by the sender's own signed-in browser
            if (!isTest && matchesSenderCookie) {
              sendPixelAsset(res, isPngRoute ? 'png' : 'gif');
              return;
            }

            const ignoreSec =
              typeof emailRow.ignore_initial_seconds === 'number' ? emailRow.ignore_initial_seconds : 0;
            const createdMs = typeof emailRow.created_at === 'string' ? Date.parse(emailRow.created_at) : 0;
            const withinGraceWindow = ignoreSec > 0 && createdMs > 0 && Date.now() - createdMs < ignoreSec * 1000;
            const isSelfPreview = !isTest && withinGraceWindow;
            const eventId = `ev_${crypto.randomBytes(12).toString('hex')}`;

            const eventPayload = {
              id: eventId,
              owner_uid: emailRow.owner_uid,
              email_id: emailRow.id,
              token: rawToken,
              type: 'open',
              client: isTest ? 'Live Verification Test' : parsed.client,
              device: isTest ? 'Desktop' : parsed.device,
              is_proxy: isTest ? false : parsed.isProxy,
              is_self_preview: isSelfPreview,
              is_test: isTest,
              ip_hash: hashClientIp(req),
              link_id: '',
              link_label: '',
              timestamp: new Date().toISOString(),
            };

            let { error: insertErr } = await supabase.from('tracking_events').insert(eventPayload);
            if (insertErr) {
              await new Promise((r) => setTimeout(r, 150));
              const retry = await supabase.from('tracking_events').insert(eventPayload);
              insertErr = retry.error;
            }

            if (insertErr) {
              logApiError({
                route: '/i/:token',
                errorCode: 'PIXEL_EVENT_INSERT_FAILED',
                message: insertErr.message || 'Failed to insert open tracking event',
                status: 500,
                meta: { emailId: emailRow.id },
              });
            }
          }
        } else {
          // Firestore fallback
          const pixelDoc = await fsGetDoc(`pixelTokens/${rawToken}`);
          if (
            pixelDoc &&
            typeof pixelDoc.ownerUid === 'string' &&
            typeof pixelDoc.emailId === 'string'
          ) {
            const ignoreSec =
              typeof pixelDoc.ignoreInitialSeconds === 'number' ? pixelDoc.ignoreInitialSeconds : 0;
            const createdMs = typeof pixelDoc.createdAt === 'string' ? Date.parse(pixelDoc.createdAt) : 0;
            const withinGraceWindow = ignoreSec > 0 && createdMs > 0 && Date.now() - createdMs < ignoreSec * 1000;
            const matchesSenderCookie =
              senderCookie.length === 24 && senderCookie === computeSenderCookieValue(pixelDoc.ownerUid);

            if (!isTest && matchesSenderCookie) {
              sendPixelAsset(res, isPngRoute ? 'png' : 'gif');
              return;
            }

            const isSelfPreview = !isTest && withinGraceWindow;
            const eventId = `ev_${crypto.randomBytes(12).toString('hex')}`;
            const commitRes = await fsCommit([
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
            if (!commitRes.ok) {
              logApiError({
                route: '/i/:token',
                errorCode: 'PIXEL_FIRESTORE_COMMIT_FAILED',
                message: commitRes.message || 'Firestore open event commit failed',
                status: commitRes.status,
                meta: { emailId: pixelDoc.emailId },
              });
            }

            if (!isSelfPreview) {
              const nowIso = new Date().toISOString();
              const keyHash =
                typeof pixelDoc.connectorKeyHash === 'string' ? pixelDoc.connectorKeyHash : '';
              await updateConnectorSnapshot(keyHash, pixelDoc.ownerUid, (cur) => {
                let newlyOpened = false;
                const updatedRecent = cur.recentEmails.map((item) => {
                  if (item.id === pixelDoc.emailId) {
                    if (item.views === 0) newlyOpened = true;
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
      }
    } catch (err) {
      logApiError({
        route: '/i/:token',
        errorCode: 'PIXEL_UNEXPECTED_ERROR',
        message: err instanceof Error ? err.message : 'Unexpected pixel tracking error',
        status: 500,
      });
    }

    sendPixelAsset(res, isPngRoute ? 'png' : 'gif');
  });

  // =========================================================================
  // 2. PUBLIC TRACKED LINK REDIRECT ENDPOINT
  // =========================================================================
  const handleLinkRedirect = async (req: Request, res: Response): Promise<void> => {
    const linkToken = String(req.params.linkToken || '');
    if (!/^[A-Za-z0-9_-]{12,64}$/.test(linkToken)) {
      res.status(404).type('text/plain').send('Tracking link not found.');
      return;
    }

    try {
      const supabase = resolveSupabase();
      const ua = req.get('user-agent') || '';
      const parsed = parseUserAgent(ua);
      const isTest = req.query.test === '1';
      const senderCookie = parseCookieValue(req.headers.cookie, 'bm_sender');
      const scannerCheck = detectAutomatedScanner(ua, req.method, req.headers);
      const ipHash = hashClientIp(req);

      if (supabase) {
        const { data: linkRow, error: lookupErr } = await supabase
          .from('link_tokens')
          .select('owner_uid, email_id, link_id, label, destination_url')
          .eq('link_token', linkToken)
          .maybeSingle();

        if (lookupErr) {
          logApiError({
            route: '/c/:linkToken',
            errorCode: 'CLICK_LOOKUP_FAILED',
            message: lookupErr.message || 'Failed to look up link token',
            status: 500,
            meta: { tokenPrefix: linkToken.slice(0, 6) },
          });
          res.status(500).type('text/plain').send('Unable to process redirect.');
          return;
        }

        if (!linkRow || typeof linkRow.destination_url !== 'string') {
          res.status(404).type('text/plain').send('Tracking link not found.');
          return;
        }

        const safeTarget = normalizeHttpUrl(linkRow.destination_url);
        if (!safeTarget) {
          res.status(400).type('text/plain').send('Invalid destination URL.');
          return;
        }

        const matchesSenderCookie =
          typeof linkRow.owner_uid === 'string' &&
          senderCookie.length === 24 &&
          senderCookie === computeSenderCookieValue(linkRow.owner_uid);

        const linkIdStr = typeof linkRow.link_id === 'string' ? linkRow.link_id : '';
        const shouldRecord = isTest || (!scannerCheck.isScanner && !matchesSenderCookie);

        if (shouldRecord) {
          const dedupKey = `${linkRow.email_id}:${linkIdStr || linkToken}:${ipHash}`;
          let duplicateClick = !isTest && isDuplicateRecentClick(dedupKey);

          // Cross-instance serverless deduplication fallback within 10s window
          if (!duplicateClick && !isTest) {
            const cutoffIso = new Date(Date.now() - CLICK_DEDUP_WINDOW_MS).toISOString();
            const { data: recentRows } = await supabase
              .from('tracking_events')
              .select('id')
              .eq('email_id', linkRow.email_id)
              .eq('type', 'click')
              .eq('ip_hash', ipHash)
              .eq('link_id', linkIdStr)
              .gte('timestamp', cutoffIso)
              .limit(1);
            if (Array.isArray(recentRows) && recentRows.length > 0) {
              duplicateClick = true;
            }
          }

          if (!duplicateClick) {
            const eventId = `ev_${crypto.randomBytes(12).toString('hex')}`;
            const clickPayload = {
              id: eventId,
              owner_uid: linkRow.owner_uid,
              email_id: linkRow.email_id,
              token: linkToken,
              type: 'click',
              client: parsed.client,
              device: parsed.device,
              is_proxy: false,
              is_self_preview: false,
              is_test: isTest,
              ip_hash: ipHash,
              link_id: linkIdStr,
              link_label: typeof linkRow.label === 'string' ? linkRow.label : '',
              timestamp: new Date().toISOString(),
            };
            let { error: insertErr } = await supabase.from('tracking_events').insert(clickPayload);
            if (insertErr) {
              await new Promise((r) => setTimeout(r, 150));
              const retry = await supabase.from('tracking_events').insert(clickPayload);
              insertErr = retry.error;
            }
            if (insertErr) {
              logApiError({
                route: '/c/:linkToken',
                errorCode: 'CLICK_EVENT_INSERT_FAILED',
                message: insertErr.message || 'Failed to record click event',
                status: 500,
                meta: { emailId: linkRow.email_id },
              });
            }
          }
        }

        res.set('Cache-Control', 'no-store');
        if (req.method === 'HEAD') {
          res.status(302).set('Location', safeTarget).end();
          return;
        }
        res.redirect(302, safeTarget);
        return;
      }

      // Firestore fallback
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
        const matchesSenderCookie =
          senderCookie.length === 24 && senderCookie === computeSenderCookieValue(linkDoc.ownerUid);
        const linkIdStr = typeof linkDoc.linkId === 'string' ? linkDoc.linkId : '';
        const shouldRecord = isTest || (!scannerCheck.isScanner && !matchesSenderCookie);

        if (shouldRecord) {
          const dedupKey = `${linkDoc.emailId}:${linkIdStr || linkToken}:${ipHash}`;
          if (isTest || !isDuplicateRecentClick(dedupKey)) {
            const eventId = `ev_${crypto.randomBytes(12).toString('hex')}`;
            const commitRes = await fsCommit([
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
                  isTest,
                  ipHash,
                  linkId: linkIdStr,
                  linkLabel: typeof linkDoc.label === 'string' ? linkDoc.label : '',
                },
                serverTimestampFields: ['timestamp'],
                exists: false,
              },
            ]);
            if (!commitRes.ok) {
              logApiError({
                route: '/c/:linkToken',
                errorCode: 'CLICK_FIRESTORE_COMMIT_FAILED',
                message: commitRes.message || 'Firestore click event commit failed',
                status: commitRes.status,
                meta: { emailId: linkDoc.emailId },
              });
            }

            const keyHash = typeof linkDoc.connectorKeyHash === 'string' ? linkDoc.connectorKeyHash : '';
            await updateConnectorSnapshot(keyHash, linkDoc.ownerUid, (cur) => {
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
      }

      res.set('Cache-Control', 'no-store');
      if (req.method === 'HEAD') {
        res.status(302).set('Location', safeTarget).end();
        return;
      }
      res.redirect(302, safeTarget);
    } catch (err) {
      logApiError({
        route: '/c/:linkToken',
        errorCode: 'CLICK_UNEXPECTED_ERROR',
        message: err instanceof Error ? err.message : 'Unexpected link redirect error',
        status: 500,
      });
      res.status(500).type('text/plain').send('Unable to process redirect.');
    }
  };

  app.head('/c/:linkToken', (req, res) => {
    void handleLinkRedirect(req, res);
  });
  app.get('/c/:linkToken', (req, res) => {
    void handleLinkRedirect(req, res);
  });

  // =========================================================================
  // 3. MUSE AI OPENAPI SCHEMA
  // =========================================================================
  app.get('/api/connect/openapi.json', (req: Request, res: Response) => {
    const baseUrl = getDetectedBaseUrl(req);
    res.json({
      openapi: '3.1.0',
      info: {
        title: 'BeaconMail Email Tracking Connector for Muse AI',
        version: API_VERSION,
        description:
          'Generate per-account stealth 2x2 PNG email open-tracking pixels and tracked links before sending emails, and query real-time campaign-scoped open/click analytics.',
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
        '/api/connect/health': {
          get: {
            operationId: 'getTrackerHealth',
            summary: 'Check server and database health',
            security: [],
            responses: {
              '200': { description: 'Service and storage are healthy' },
              '503': { description: 'Storage backend degraded' },
            },
          },
        },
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
                      ignoreInitialSeconds: {
                        type: 'integer',
                        minimum: 0,
                        maximum: 60,
                        description:
                          'Optional self-preview grace window in seconds (defaults to your workspace setting, typically 30s)',
                      },
                      safeMode: {
                        type: 'boolean',
                        description:
                          'Optional per-request override for account Safe Mode (false forces pixel generation even if dashboard Safe Mode is enabled; true creates a no-pixel tracker)',
                      },
                      requirePixel: {
                        type: 'boolean',
                        description:
                          'If true and Safe Mode would suppress the pixel, returns 409 SAFE_MODE_ACTIVE without creating an empty-pixel tracker',
                      },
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
              '201': { description: 'Tracking pixel and tracked links created (includes pixelSuppressed and reason flags)' },
              '409': { description: 'Account Safe Mode (No Pixel) is enabled and requirePixel was true' },
            },
          },
        },
        '/api/connect/stats': {
          get: {
            operationId: 'getEmailTrackingStats',
            summary: 'Retrieve account-scoped open rates, view counts, and click metrics with campaign filtering and pagination',
            parameters: [
              { name: 'campaign', in: 'query', required: false, schema: { type: 'string' } },
              { name: 'limit', in: 'query', required: false, schema: { type: 'integer', default: 50, minimum: 1, maximum: 200 } },
              { name: 'offset', in: 'query', required: false, schema: { type: 'integer', default: 0, minimum: 0 } },
            ],
            responses: {
              '200': { description: 'Aggregated (filter-scoped) and per-email tracking statistics' },
            },
          },
        },
        '/api/connect/recover-legacy': {
          post: {
            operationId: 'recoverLegacyTrackers',
            summary: 'Migrate any pre-rotation Firestore trackers belonging to your account into Supabase',
            responses: {
              '200': { description: 'Recovery summary with counts of recovered trackers and events' },
            },
          },
        },
      },
    });
  });

  // =========================================================================
  // 4. MUSE AI CREATE TRACKER ENDPOINT (Account-Scoped via Hashed API Key)
  // =========================================================================
  app.post('/api/connect/create-tracker', async (req: Request, res: Response) => {
    const supabase = resolveSupabase();
    try {
      const auth = await resolveConnectorKey(req, { touchLastUsed: true, supabase });
      if (!auth) {
        sendApiError(
          res,
          401,
          'AUTH_INVALID_KEY',
          'Invalid or revoked API key. Generate a personal key in Muse AI Connect.',
          '/api/connect/create-tracker'
        );
        return;
      }

      const body = (req.body || {}) as Record<string, unknown>;
      // Accept standard keys as well as common LLM/agent tool aliases so sends are never dropped
      const recipient = sanitizeText(
        body?.recipient ?? body?.to ?? body?.recipient_email ?? body?.email,
        254
      );
      const subject = sanitizeText(body?.subject ?? body?.email_subject, 240);
      if (!recipient) {
        sendApiError(
          res,
          400,
          'VALIDATION_MISSING_RECIPIENT',
          'Recipient email is required.',
          '/api/connect/create-tracker'
        );
        return;
      }
      if (!subject) {
        sendApiError(
          res,
          400,
          'VALIDATION_MISSING_SUBJECT',
          'Email subject is required.',
          '/api/connect/create-tracker'
        );
        return;
      }

      const recipientName = sanitizeText(
        body?.recipientName ?? body?.recipient_name ?? body?.toName ?? body?.name,
        120
      );
      const campaign =
        sanitizeText(body?.campaign ?? body?.campaign_name ?? body?.sequence, 100) ||
        'Muse AI Outreach';
      const notes = sanitizeText(body?.notes, 500);

      const trackingCfg = await resolveUserTrackingConfig(auth.ownerUid, req, supabase);

      // Respect the account's saved ignore_initial_seconds setting (default 30s on signed-in accounts)
      // to filter instant post-send Gmail/Muse previews & scanner prefetches, while allowing explicit 0..60 overrides.
      let ignoreInitialSeconds = trackingCfg.profileIgnoreSeconds ?? 0;
      if (body?.ignoreInitialSeconds !== undefined && body?.ignoreInitialSeconds !== null) {
        const parsedIgnore = Number(body.ignoreInitialSeconds);
        if (!Number.isFinite(parsedIgnore) || parsedIgnore < 0 || parsedIgnore > 60) {
          sendApiError(
            res,
            400,
            'VALIDATION_INVALID_GRACE_WINDOW',
            'ignoreInitialSeconds must be an integer between 0 and 60.',
            '/api/connect/create-tracker'
          );
          return;
        }
        ignoreInitialSeconds = Math.round(parsedIgnore);
      }

      const emailId = `em_${crypto.randomBytes(12).toString('hex')}`;
      const pixelToken = generateToken(14);
      const nowIso = new Date().toISOString();
      const baseUrl = trackingCfg.baseUrl;
      const safeNoPixelMode =
        typeof body?.safeMode === 'boolean' ? body.safeMode : trackingCfg.safeNoPixelMode;
      const requirePixel = body?.requirePixel === true;

      if (safeNoPixelMode && requirePixel) {
        const requestId = createRequestId();
        logApiError({
          route: '/api/connect/create-tracker',
          errorCode: 'SAFE_MODE_ACTIVE',
          message: 'Pixel suppressed because account Safe Mode (No Pixel) is enabled.',
          requestId,
          status: 409,
        });
        res.status(409).json({
          error:
            'Account Safe Mode (No Pixel) is currently enabled in the BeaconMail dashboard. Disable it in Overview, Sidebar, or Muse AI Connect, or pass {"safeMode": false} to force pixel generation.',
          code: 'SAFE_MODE_ACTIVE',
          errorCode: 'SAFE_MODE_ACTIVE',
          safeMode: true,
          pixelSuppressed: true,
          reason:
            typeof body?.safeMode === 'boolean'
              ? 'request_safe_mode_enabled'
              : 'account_safe_mode_enabled',
          requestId,
        });
        return;
      }

      const { links: parsedLinks, error: linkError } = parseLinksArray(body?.links, nowIso);
      if (linkError) {
        sendApiError(
          res,
          400,
          'VALIDATION_INVALID_LINK',
          linkError,
          '/api/connect/create-tracker'
        );
        return;
      }

      if (supabase) {
        const trackerInsertRow = {
          id: emailId,
          owner_uid: auth.ownerUid,
          token: pixelToken,
          recipient,
          recipient_name: recipientName,
          subject,
          campaign,
          notes,
          source: 'muse-api',
          links: parsedLinks,
          connector_key_hash: auth.keyHash,
          ignore_initial_seconds: ignoreInitialSeconds,
          created_at: nowIso,
        };

        let { error: insertEmailErr } = await supabase.from('tracked_emails').insert(trackerInsertRow);
        if (insertEmailErr) {
          await new Promise((r) => setTimeout(r, 250));
          const retry = await supabase.from('tracked_emails').insert(trackerInsertRow);
          insertEmailErr = retry.error;
        }

        if (insertEmailErr) {
          sendApiError(
            res,
            500,
            'DB_TRACKER_INSERT_FAILED',
            'Failed to persist tracker to database.',
            '/api/connect/create-tracker',
            { dbMessage: insertEmailErr.message }
          );
          return;
        }

        if (parsedLinks.length > 0) {
          const { error: insertLinksErr } = await supabase.from('link_tokens').insert(
            parsedLinks.map((lnk) => ({
              link_token: lnk.token,
              owner_uid: auth.ownerUid,
              email_id: emailId,
              link_id: lnk.id,
              label: lnk.label,
              destination_url: lnk.destinationUrl,
              connector_key_hash: auth.keyHash,
              created_at: nowIso,
            }))
          );
          if (insertLinksErr) {
            sendApiError(
              res,
              500,
              'DB_LINKS_INSERT_FAILED',
              'Failed to persist tracked links to database.',
              '/api/connect/create-tracker',
              { dbMessage: insertLinksErr.message, emailId }
            );
            return;
          }
        }
      } else {
        // Firestore fallback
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
              ignoreInitialSeconds,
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
            const requestId = createRequestId();
            logApiError({
              route: '/api/connect/create-tracker',
              errorCode: 'RESOURCE_EXHAUSTED',
              message: 'Firestore daily write quota exceeded',
              requestId,
              status: 429,
            });
            res.status(429).json({
              error:
                'Firestore daily free-tier write quota exceeded. Quota resets daily at 00:00 Pacific Time (08:00 WAT). Wait for reset or configure Supabase.',
              code: 'RESOURCE_EXHAUSTED',
              errorCode: 'RESOURCE_EXHAUSTED',
              requestId,
            });
            return;
          }
          sendApiError(
            res,
            500,
            'DB_FIRESTORE_COMMIT_FAILED',
            'Failed to persist tracker to database.',
            '/api/connect/create-tracker',
            { status: commitResult.status, dbMessage: commitResult.message }
          );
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
          ].slice(0, 200),
        }));
      }

      // In Safe Delivery Mode (No Pixel), return empty pixelHtml and unwrapped links so sensitive
      // Gmail accounts never embed shared tracking hosts while still logging shifts, bounces & replies.
      const pixelUrl = safeNoPixelMode ? '' : `${baseUrl}/i/${pixelToken}.png`;
      const pixelHtml = safeNoPixelMode ? '' : buildStealthPixelHtml(pixelUrl);
      const pixelSuppressed = safeNoPixelMode;
      const reason = safeNoPixelMode
        ? typeof body?.safeMode === 'boolean'
          ? 'request_safe_mode_enabled'
          : 'account_safe_mode_enabled'
        : null;

      res.status(201).json({
        id: emailId,
        token: pixelToken,
        recipient,
        subject,
        campaign,
        safeMode: safeNoPixelMode,
        pixelSuppressed,
        reason,
        ...(pixelSuppressed
          ? {
              message:
                reason === 'account_safe_mode_enabled'
                  ? 'Safe Mode (No Pixel) is enabled in your BeaconMail dashboard (Overview / Sidebar / Muse AI Connect). Turn it off or pass {"safeMode": false} to resume pixel generation.'
                  : 'Safe Mode (No Pixel) was requested via safeMode: true; pixel and link wrappers were intentionally omitted.',
            }
          : {}),
        pixelUrl,
        pixelHtml,
        links: parsedLinks.map((l) => ({
          label: l.label,
          originalUrl: l.destinationUrl,
          trackedUrl: safeNoPixelMode ? l.destinationUrl : `${baseUrl}/c/${l.token}`,
        })),
      });
    } catch (err) {
      sendApiError(
        res,
        500,
        'INTERNAL_CREATE_TRACKER_ERROR',
        'Unexpected error creating email tracker.',
        '/api/connect/create-tracker',
        { message: err instanceof Error ? err.message : String(err) }
      );
    }
  });

  // =========================================================================
  // 5. MUSE AI STATS ENDPOINT (Account-Scoped, Filter-Accurate, Paginated)
  // =========================================================================
  app.get('/api/connect/stats', async (req: Request, res: Response) => {
    const supabase = resolveSupabase();
    try {
      const auth = await resolveConnectorKey(req, { supabase });
      if (!auth) {
        sendApiError(
          res,
          401,
          'AUTH_INVALID_KEY',
          'Invalid or revoked API key. Generate a personal key in Muse AI Connect.',
          '/api/connect/stats'
        );
        return;
      }

      const campaignRaw = typeof req.query.campaign === 'string' ? req.query.campaign.trim() : '';
      const campaignFilter = campaignRaw.toLowerCase();
      const limitRaw = Number(req.query.limit);
      const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(200, Math.round(limitRaw))) : 50;
      const offsetRaw = Number(req.query.offset);
      const offset = Number.isFinite(offsetRaw) ? Math.max(0, Math.round(offsetRaw)) : 0;

      if (supabase) {
        // Fetch ALL matching account-scoped tracked emails in 1000-row pages so >500 trackers never truncate
        interface EmailRow {
          id: string;
          recipient: string;
          recipient_name?: string | null;
          subject: string;
          campaign?: string | null;
          created_at?: string | null;
        }
        const matchedEmails: EmailRow[] = [];
        const seenEmailIds = new Set<string>();
        const EMAIL_BATCH = 1000;
        const MAX_EMAILS = 20000;
        let emailOffset = 0;
        let exactEmailCount: number | null = null;

        while (emailOffset < MAX_EMAILS) {
          let query = supabase
            .from('tracked_emails')
            .select(
              'id, recipient, recipient_name, subject, campaign, created_at',
              emailOffset === 0 ? { count: 'exact' } : undefined
            )
            .eq('owner_uid', auth.ownerUid)
            .order('created_at', { ascending: false })
            .order('id', { ascending: false })
            .range(emailOffset, emailOffset + EMAIL_BATCH - 1);

          if (campaignRaw) {
            query = query.ilike('campaign', escapeIlikeExact(campaignRaw));
          }

          const { data: batch, error: emailsErr, count } = await query;
          if (emailsErr) {
            sendApiError(
              res,
              500,
              'DB_STATS_EMAILS_QUERY_FAILED',
              'Unable to load tracking statistics.',
              '/api/connect/stats',
              { dbMessage: emailsErr.message }
            );
            return;
          }

          if (emailOffset === 0 && typeof count === 'number' && Number.isFinite(count)) {
            exactEmailCount = count;
          }
          const rows = (batch || []) as EmailRow[];
          if (rows.length === 0) break;
          for (const row of rows) {
            if (!seenEmailIds.has(row.id)) {
              seenEmailIds.add(row.id);
              matchedEmails.push(row);
            }
          }
          emailOffset += rows.length;
          if (exactEmailCount !== null ? emailOffset >= exactEmailCount : rows.length < EMAIL_BATCH) break;
        }

        // Fetch non-self-preview events in safe <=1,000-row pages (respecting PostgREST max_rows=1000)
        // with deterministic newest-first ordering so >1,000 events never silently truncate.
        interface EventRow {
          id?: string | null;
          email_id: string;
          type: string;
          is_proxy?: boolean | null;
          ip_hash?: string | null;
          link_id?: string | null;
          timestamp?: string | null;
        }
        const matchedEvents: EventRow[] = [];
        const seenEventIds = new Set<string>();

        if (matchedEmails.length > 0) {
          if (campaignRaw) {
            // Query events scoped to the matched campaign email IDs in chunks of 200 IDs
            const emailIds = matchedEmails.map((r) => r.id);
            const ID_CHUNK = 200;
            for (let i = 0; i < emailIds.length; i += ID_CHUNK) {
              const idChunk = emailIds.slice(i, i + ID_CHUNK);
              const EVENT_BATCH = 1000;
              let evOffset = 0;
              let exactEvCount: number | null = null;
              while (evOffset < 50000) {
                const { data: evBatch, error: evErr, count } = await supabase
                  .from('tracking_events')
                  .select(
                    'id, email_id, type, is_proxy, ip_hash, link_id, timestamp',
                    evOffset === 0 ? { count: 'exact' } : undefined
                  )
                  .eq('owner_uid', auth.ownerUid)
                  .eq('is_self_preview', false)
                  .in('email_id', idChunk)
                  .order('timestamp', { ascending: false })
                  .order('id', { ascending: false })
                  .range(evOffset, evOffset + EVENT_BATCH - 1);

                if (evErr) {
                  sendApiError(
                    res,
                    500,
                    'DB_STATS_EVENTS_QUERY_FAILED',
                    'Unable to load tracking event statistics.',
                    '/api/connect/stats',
                    { dbMessage: evErr.message }
                  );
                  return;
                }
                if (evOffset === 0 && typeof count === 'number' && Number.isFinite(count)) {
                  exactEvCount = count;
                }
                const evRows = (evBatch || []) as EventRow[];
                if (evRows.length === 0) break;
                for (const ev of evRows) {
                  const evId = typeof ev.id === 'string' ? ev.id : '';
                  if (!evId || !seenEventIds.has(evId)) {
                    if (evId) seenEventIds.add(evId);
                    matchedEvents.push(ev);
                  }
                }
                evOffset += evRows.length;
                if (exactEvCount !== null ? evOffset >= exactEvCount : evRows.length < EVENT_BATCH) break;
              }
            }
          } else {
            // Unfiltered account-wide event fetch in safe 1,000-row pages
            const EVENT_BATCH = 1000;
            let evOffset = 0;
            let exactEvCount: number | null = null;
            while (evOffset < 100000) {
              const { data: evBatch, error: evErr, count } = await supabase
                .from('tracking_events')
                .select(
                  'id, email_id, type, is_proxy, ip_hash, link_id, timestamp',
                  evOffset === 0 ? { count: 'exact' } : undefined
                )
                .eq('owner_uid', auth.ownerUid)
                .eq('is_self_preview', false)
                .order('timestamp', { ascending: false })
                .order('id', { ascending: false })
                .range(evOffset, evOffset + EVENT_BATCH - 1);

              if (evErr) {
                sendApiError(
                  res,
                  500,
                  'DB_STATS_EVENTS_QUERY_FAILED',
                  'Unable to load tracking event statistics.',
                  '/api/connect/stats',
                  { dbMessage: evErr.message }
                );
                return;
              }
              if (evOffset === 0 && typeof count === 'number' && Number.isFinite(count)) {
                exactEvCount = count;
              }
              const evRows = (evBatch || []) as EventRow[];
              if (evRows.length === 0) break;
              for (const ev of evRows) {
                const evId = typeof ev.id === 'string' ? ev.id : '';
                if (!evId || !seenEventIds.has(evId)) {
                  if (evId) seenEventIds.add(evId);
                  matchedEvents.push(ev);
                }
              }
              evOffset += evRows.length;
              if (exactEvCount !== null ? evOffset >= exactEvCount : evRows.length < EVENT_BATCH) break;
            }
          }
        }

        const eventStats = new Map<
          string,
          {
            views: number;
            proxyViews: number;
            clicks: number;
            uniqueClickKeys: Set<string>;
            lastOpenedAt: string;
            lastClickedAt: string;
          }
        >();

        for (const ev of matchedEvents) {
          let cur = eventStats.get(ev.email_id);
          if (!cur) {
            cur = {
              views: 0,
              proxyViews: 0,
              clicks: 0,
              uniqueClickKeys: new Set<string>(),
              lastOpenedAt: '',
              lastClickedAt: '',
            };
            eventStats.set(ev.email_id, cur);
          }
          const tsIso = normalizeUtcIso(ev.timestamp);
          if (ev.type === 'click') {
            cur.clicks += 1;
            cur.uniqueClickKeys.add(`${ev.link_id || ''}:${ev.ip_hash || 'anon'}`);
            if (tsIso && (!cur.lastClickedAt || tsIso > cur.lastClickedAt)) {
              cur.lastClickedAt = tsIso;
            }
          } else {
            cur.views += 1;
            if (ev.is_proxy) cur.proxyViews += 1;
            if (tsIso && (!cur.lastOpenedAt || tsIso > cur.lastOpenedAt)) {
              cur.lastOpenedAt = tsIso;
            }
          }
        }

        let openedEmails = 0;
        let clickedEmails = 0;
        let engagedEmails = 0;
        let totalViews = 0;
        let proxyViews = 0;
        let totalClicks = 0;
        let uniqueClicks = 0;

        // Deterministic sort (createdAt DESC, id DESC) and UTC ISO-8601 normalization
        const normalizedRows: SnapshotEmailSummary[] = matchedEmails
          .map((row) => {
            const st = eventStats.get(row.id);
            const views = st?.views || 0;
            const pViews = st?.proxyViews || 0;
            const clicks = st?.clicks || 0;
            const uClicks = st?.uniqueClickKeys.size || 0;
            const status = clicks > 0 ? 'clicked' : views > 0 ? 'opened' : 'unopened';

            // openedEmails counts strictly pixel opens (views > 0); clickedEmails & engagedEmails tracked separately
            if (views > 0) openedEmails += 1;
            if (clicks > 0) clickedEmails += 1;
            if (views > 0 || clicks > 0) engagedEmails += 1;
            totalViews += views;
            proxyViews += pViews;
            totalClicks += clicks;
            uniqueClicks += uClicks;

            return {
              id: row.id,
              recipient: row.recipient,
              recipientName: row.recipient_name || '',
              subject: row.subject,
              campaign: row.campaign || 'Muse AI Outreach',
              status,
              views,
              proxyViews: pViews,
              clicks,
              uniqueClicks: uClicks,
              lastOpenedAt: st?.lastOpenedAt || '',
              lastClickedAt: st?.lastClickedAt || '',
              createdAt: normalizeUtcIso(row.created_at),
            };
          })
          .sort((a, b) => {
            if (b.createdAt !== a.createdAt) return b.createdAt.localeCompare(a.createdAt);
            return b.id.localeCompare(a.id);
          });

        const totalTracked = normalizedRows.length;
        const pageEmails = normalizedRows.slice(offset, offset + limit);
        const hasMore = offset + pageEmails.length < totalTracked;

        res.json({
          summary: {
            totalTracked,
            openedEmails,
            openRate: totalTracked > 0 ? Math.round((openedEmails / totalTracked) * 1000) / 10 : 0,
            totalViews,
            proxyViews,
            totalClicks,
            uniqueClicks,
            clickedEmails,
            clickRate: totalTracked > 0 ? Math.round((clickedEmails / totalTracked) * 1000) / 10 : 0,
            engagedEmails,
          },
          filters: {
            campaign: campaignRaw || null,
          },
          pagination: {
            total: totalTracked,
            limit,
            offset,
            hasMore,
            nextOffset: hasMore ? offset + pageEmails.length : null,
          },
          count: totalTracked,
          emails: pageEmails,
        });
        return;
      }

      // Firestore fallback (account-scoped first, then legacy per-key fallback)
      const accountSnap = await fsGetDoc(`users/${auth.ownerUid}/snapshots/latest`);
      const snap = accountSnap || (await fsGetDoc(`connectorKeys/${auth.keyHash}/snapshots/latest`));
      const recent = Array.isArray(snap?.recentEmails) ? (snap.recentEmails as SnapshotEmailSummary[]) : [];

      const filtered = (
        campaignFilter
          ? recent.filter((e) => (e.campaign || '').toLowerCase() === campaignFilter)
          : recent
      )
        .map((item) => ({
          ...item,
          createdAt: normalizeUtcIso(item.createdAt),
          lastOpenedAt: normalizeUtcIso(item.lastOpenedAt),
        }))
        .sort((a, b) => {
          if (b.createdAt !== a.createdAt) return b.createdAt.localeCompare(a.createdAt);
          return b.id.localeCompare(a.id);
        });

      // Compute summary strictly over the active filter set (never global when campaign filter is active)
      let totalTracked: number;
      let openedEmails: number;
      let clickedEmails: number;
      let engagedEmails: number;
      let totalViews: number;
      let totalClicks: number;

      if (campaignFilter || recent.length >= (typeof snap?.totalTracked === 'number' ? snap.totalTracked : 0)) {
        totalTracked = filtered.length;
        openedEmails = filtered.filter((e) => e.views > 0).length;
        clickedEmails = filtered.filter((e) => e.clicks > 0).length;
        engagedEmails = filtered.filter((e) => e.views > 0 || e.clicks > 0).length;
        totalViews = filtered.reduce((acc, e) => acc + (e.views || 0), 0);
        totalClicks = filtered.reduce((acc, e) => acc + (e.clicks || 0), 0);
      } else {
        totalTracked = typeof snap?.totalTracked === 'number' ? snap.totalTracked : filtered.length;
        openedEmails = typeof snap?.openedEmails === 'number' ? snap.openedEmails : 0;
        clickedEmails = filtered.filter((e) => e.clicks > 0).length;
        engagedEmails = openedEmails;
        totalViews = typeof snap?.totalViews === 'number' ? snap.totalViews : 0;
        totalClicks = typeof snap?.totalClicks === 'number' ? snap.totalClicks : 0;
      }

      const pageEmails = filtered.slice(offset, offset + limit);
      const hasMore = offset + pageEmails.length < filtered.length;

      res.json({
        summary: {
          totalTracked,
          openedEmails,
          openRate: totalTracked > 0 ? Math.round((openedEmails / totalTracked) * 1000) / 10 : 0,
          totalViews,
          totalClicks,
          clickedEmails,
          clickRate: totalTracked > 0 ? Math.round((clickedEmails / totalTracked) * 1000) / 10 : 0,
          engagedEmails,
        },
        filters: {
          campaign: campaignRaw || null,
        },
        pagination: {
          total: filtered.length,
          limit,
          offset,
          hasMore,
          nextOffset: hasMore ? offset + pageEmails.length : null,
        },
        count: filtered.length,
        emails: pageEmails,
      });
    } catch (err) {
      sendApiError(
        res,
        500,
        'INTERNAL_STATS_ERROR',
        'Unexpected error loading tracking statistics.',
        '/api/connect/stats',
        { message: err instanceof Error ? err.message : String(err) }
      );
    }
  });

  // =========================================================================
  // 6. LEGACY TRACKER RECOVERY (Migrates pre-rotation Firestore docs -> Supabase)
  // =========================================================================
  const runLegacyRecoveryForOwner = async (ownerUid: string, res: Response, route: string): Promise<void> => {
    const supabase = resolveSupabase();
    if (!supabase) {
      sendApiError(
        res,
        503,
        'RECOVERY_REQUIRES_SUPABASE',
        'Legacy recovery requires Supabase storage to be configured.',
        route
      );
      return;
    }

    try {
      const [legacyTrackers, legacyEvents, legacyLinks] = await Promise.all([
        fsRunQueryByOwner('museTrackers', ownerUid, 1000),
        fsRunQueryByOwner('trackingEvents', ownerUid, 5000),
        fsRunQueryByOwner('linkTokens', ownerUid, 2000),
      ]);

      let recoveredEmails = 0;
      let recoveredLinks = 0;
      let recoveredEvents = 0;

      if (legacyTrackers.length > 0) {
        const emailPayload = legacyTrackers
          .filter((doc) => typeof doc.id === 'string' && typeof doc.token === 'string')
          .map((doc) => ({
            id: String(doc.id),
            owner_uid: ownerUid,
            token: String(doc.token),
            recipient: typeof doc.recipient === 'string' ? doc.recipient : '',
            recipient_name: typeof doc.recipientName === 'string' ? doc.recipientName : '',
            subject: typeof doc.subject === 'string' ? doc.subject : '(Recovered tracker)',
            campaign: typeof doc.campaign === 'string' ? doc.campaign : 'Muse AI Outreach',
            notes: typeof doc.notes === 'string' ? doc.notes : '',
            source: typeof doc.source === 'string' ? doc.source : 'muse-api',
            links: Array.isArray(doc.links) ? doc.links : [],
            connector_key_hash: typeof doc.connectorKeyHash === 'string' ? doc.connectorKeyHash : '',
            ignore_initial_seconds: 0,
            created_at: normalizeUtcIso(doc.createdAt) || new Date().toISOString(),
          }));

        if (emailPayload.length > 0) {
          const { error: upsertErr } = await supabase
            .from('tracked_emails')
            .upsert(emailPayload, { onConflict: 'id', ignoreDuplicates: true });
          if (upsertErr) {
            sendApiError(res, 500, 'RECOVERY_EMAILS_UPSERT_FAILED', 'Failed to recover legacy trackers.', route, {
              dbMessage: upsertErr.message,
            });
            return;
          }
          recoveredEmails = emailPayload.length;
        }
      }

      if (legacyLinks.length > 0) {
        const linkPayload = legacyLinks
          .filter((doc) => typeof doc.linkToken === 'string' && typeof doc.emailId === 'string')
          .map((doc) => ({
            link_token: String(doc.linkToken),
            owner_uid: ownerUid,
            email_id: String(doc.emailId),
            link_id: typeof doc.linkId === 'string' ? doc.linkId : '',
            label: typeof doc.label === 'string' ? doc.label : '',
            destination_url: typeof doc.destinationUrl === 'string' ? doc.destinationUrl : '',
            connector_key_hash: typeof doc.connectorKeyHash === 'string' ? doc.connectorKeyHash : '',
            created_at: normalizeUtcIso(doc.createdAt) || new Date().toISOString(),
          }));
        if (linkPayload.length > 0) {
          const { error: linkErr } = await supabase
            .from('link_tokens')
            .upsert(linkPayload, { onConflict: 'link_token', ignoreDuplicates: true });
          if (!linkErr) recoveredLinks = linkPayload.length;
        }
      }

      if (legacyEvents.length > 0) {
        const eventPayload = legacyEvents
          .filter((doc) => typeof doc.id === 'string' && typeof doc.emailId === 'string')
          .map((doc) => ({
            id: String(doc.id),
            owner_uid: ownerUid,
            email_id: String(doc.emailId),
            token: typeof doc.token === 'string' ? doc.token : '',
            type: doc.type === 'click' ? 'click' : 'open',
            client: typeof doc.client === 'string' ? doc.client : 'Email Client',
            device: typeof doc.device === 'string' ? doc.device : 'Unknown',
            is_proxy: Boolean(doc.isProxy),
            is_self_preview: Boolean(doc.isSelfPreview),
            is_test: Boolean(doc.isTest),
            ip_hash: typeof doc.ipHash === 'string' ? doc.ipHash : '',
            link_id: typeof doc.linkId === 'string' ? doc.linkId : '',
            link_label: typeof doc.linkLabel === 'string' ? doc.linkLabel : '',
            timestamp: normalizeUtcIso(doc.timestamp) || new Date().toISOString(),
          }));
        if (eventPayload.length > 0) {
          const { error: evErr } = await supabase
            .from('tracking_events')
            .upsert(eventPayload, { onConflict: 'id', ignoreDuplicates: true });
          if (!evErr) recoveredEvents = eventPayload.length;
        }
      }

      res.json({
        ok: true,
        ownerUid,
        scanned: {
          legacyTrackers: legacyTrackers.length,
          legacyLinks: legacyLinks.length,
          legacyEvents: legacyEvents.length,
        },
        recovered: {
          emails: recoveredEmails,
          links: recoveredLinks,
          events: recoveredEvents,
        },
      });
    } catch (err) {
      sendApiError(res, 500, 'RECOVERY_UNEXPECTED_ERROR', 'Unexpected error during legacy tracker recovery.', route, {
        message: err instanceof Error ? err.message : String(err),
      });
    }
  };

  app.post('/api/connect/recover-legacy', async (req: Request, res: Response) => {
    const supabase = resolveSupabase();
    const auth = await resolveConnectorKey(req, { supabase });
    if (!auth) {
      sendApiError(
        res,
        401,
        'AUTH_INVALID_KEY',
        'Invalid or revoked API key. Generate a personal key in Muse AI Connect.',
        '/api/connect/recover-legacy'
      );
      return;
    }
    await runLegacyRecoveryForOwner(auth.ownerUid, res, '/api/connect/recover-legacy');
  });

  app.post('/api/workspace/recover-legacy', async (req: Request, res: Response) => {
    const user = await verifyFirebaseUser(req);
    if (!user) {
      sendApiError(res, 401, 'AUTH_REQUIRED', 'Authentication required.', '/api/workspace/recover-legacy');
      return;
    }
    await runLegacyRecoveryForOwner(user.uid, res, '/api/workspace/recover-legacy');
  });

  // =========================================================================
  // WEBSITE TRAFFIC TELEMETRY & PRIVATE ADMIN ANALYTICS ROUTES
  // =========================================================================
  app.post('/api/analytics/visit', async (req: Request, res: Response) => {
    res.set('Cache-Control', 'no-store');
    try {
      const ipHash = hashClientIp(req);
      const now = Date.now();
      if (visitRateWindowMap.size > 5000) {
        visitRateWindowMap.clear();
      }
      const bucket = visitRateWindowMap.get(ipHash);
      if (bucket && bucket.resetAt > now) {
        if (bucket.count >= 30) {
          res.status(200).json({ ok: true, throttled: true });
          return;
        }
        bucket.count += 1;
      } else {
        visitRateWindowMap.set(ipHash, { count: 1, resetAt: now + 60_000 });
      }

      const body = (req.body || {}) as Record<string, unknown>;
      const rawVisitor = typeof body.visitorId === 'string' ? body.visitorId.trim() : '';
      const visitorId = /^[a-zA-Z0-9_-]{4,64}$/.test(rawVisitor)
        ? rawVisitor
        : `v_${ipHash.slice(0, 14)}`;
      const visitPath = normalizeVisitPath(body.path);
      const reqHost = String(req.headers['x-forwarded-host'] || req.headers.host || '');
      const referrerHost = extractReferrerHost(body.referrer, reqHost);
      const ua = String(req.headers['user-agent'] || '');
      const { device, browser } = parseVisitorUa(ua);
      const rawCountry = String(
        req.headers['x-vercel-ip-country'] || req.headers['cf-ipcountry'] || ''
      )
        .trim()
        .toUpperCase();
      const country = /^[A-Z]{2}$/.test(rawCountry) ? rawCountry : '';

      // Only associate a userUid when verified via a valid Firebase Bearer token
      let verifiedUid = '';
      if (typeof req.headers.authorization === 'string' && req.headers.authorization.toLowerCase().startsWith('bearer ')) {
        const verified = await resolveFirebaseUser(req);
        if (verified?.uid && /^[a-zA-Z0-9_-]{1,128}$/.test(verified.uid)) {
          verifiedUid = verified.uid;
        }
      }

      const visitId = `vis_${crypto.randomBytes(8).toString('hex')}`;
      const nowIso = new Date().toISOString();
      const visitRow: StoredSiteVisitRow = {
        id: visitId,
        visitor_id: visitorId,
        path: visitPath,
        referrer_host: referrerHost,
        device,
        browser,
        country,
        ip_hash: ipHash,
        user_uid: verifiedUid,
        timestamp: nowIso,
      };

      const supabase = resolveSupabase();
      if (supabase) {
        const { error } = await supabase.from('site_visits').insert(visitRow);
        if (error) {
          if (isMissingRelationError(error)) {
            memorySiteVisits.unshift(visitRow);
            if (memorySiteVisits.length > MAX_MEMORY_VISITS) {
              memorySiteVisits.length = MAX_MEMORY_VISITS;
            }
          } else {
            console.error('Supabase site_visits insert error:', error.message);
          }
        }
      } else {
        try {
          await fsCommit([
            {
              docPath: `siteVisits/${visitId}`,
              fields: {
                id: visitId,
                visitorId,
                path: visitPath,
                referrerHost,
                device,
                browser,
                country,
                ipHash,
                userUid: verifiedUid,
              },
              serverTimestampFields: ['timestamp'],
              exists: false,
            },
          ]);
        } catch {
          memorySiteVisits.unshift(visitRow);
          if (memorySiteVisits.length > MAX_MEMORY_VISITS) {
            memorySiteVisits.length = MAX_MEMORY_VISITS;
          }
        }
      }

      res.status(200).json({ ok: true });
    } catch {
      res.status(200).json({ ok: true });
    }
  });

  app.get('/api/admin/status', async (req: Request, res: Response) => {
    res.set('Cache-Control', 'no-store');
    const user = await resolveFirebaseUser(req);
    if (!user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const access = await resolveAdminAccess(user, resolveSupabase());
    res.json(access);
  });

  app.get('/api/admin/overview', async (req: Request, res: Response) => {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    const supabase = resolveSupabase();
    const user = await resolveFirebaseUser(req);
    if (!user) {
      sendApiError(res, 401, 'AUTH_REQUIRED', 'Authentication required.', '/api/admin/overview');
      return;
    }

    const access = await resolveAdminAccess(user, supabase);
    if (!access.isAdmin) {
      sendApiError(res, 403, 'ADMIN_FORBIDDEN', 'Admin privileges are required to view site analytics.', '/api/admin/overview');
      return;
    }

    if (!supabase) {
      res.status(503).json({ error: 'Supabase storage is not configured on this server.' });
      return;
    }

    const daysParam = Number(req.query.days);
    const days = daysParam === 7 || daysParam === 30 ? daysParam : 14;
    const nowMs = Date.now();
    const rangeStartMs = nowMs - (days - 1) * 24 * 60 * 60 * 1000;
    const rangeStartDate = new Date(rangeStartMs);
    rangeStartDate.setUTCHours(0, 0, 0, 0);
    const rangeStartIso = rangeStartDate.toISOString();

    const paginateAll = async (
      table: string,
      columns: string,
      orderCol: string,
      tieCol: string,
      maxRows: number,
      gteFilter?: { col: string; val: string }
    ): Promise<{ rows: Array<Record<string, unknown>>; missingTable: boolean; error: string | null }> => {
      const all: Array<Record<string, unknown>> = [];
      const seen = new Set<string>();
      const BATCH = 1000;
      let offset = 0;
      let exactTotal: number | null = null;

      while (offset < maxRows) {
        let q = supabase
          .from(table)
          .select(columns, offset === 0 ? { count: 'exact' } : undefined)
          .order(orderCol, { ascending: false })
          .order(tieCol, { ascending: false })
          .range(offset, offset + BATCH - 1);
        if (gteFilter) {
          q = q.gte(gteFilter.col, gteFilter.val);
        }
        const { data, error, count } = await q;
        if (error) {
          if (isMissingRelationError(error)) {
            return { rows: [], missingTable: true, error: null };
          }
          return { rows: [], missingTable: false, error: error.message };
        }
        if (offset === 0 && typeof count === 'number' && Number.isFinite(count)) {
          exactTotal = count;
        }
        const rows = (data || []) as unknown as Array<Record<string, unknown>>;
        if (rows.length === 0) break;
        for (const r of rows) {
          const key = String(r[tieCol] ?? '');
          if (!key || !seen.has(key)) {
            if (key) seen.add(key);
            all.push(r);
          }
        }
        offset += rows.length;
        if (exactTotal !== null ? offset >= exactTotal : rows.length < BATCH) break;
      }

      return { rows: all, missingTable: false, error: null };
    };

    try {
      const [profilesRes, emailsRes, eventsRes, keysRes, adminsRes, visitsRes] = await Promise.all([
        paginateAll('user_profiles', 'uid, email, display_name, created_at, updated_at', 'created_at', 'uid', 10000),
        paginateAll('tracked_emails', 'id, owner_uid, created_at', 'created_at', 'id', 50000),
        paginateAll('tracking_events', 'id, owner_uid, type, is_self_preview, timestamp', 'timestamp', 'id', 100000),
        paginateAll('connector_keys', 'key_hash, owner_uid, revoked, last_used_at, created_at', 'created_at', 'key_hash', 10000),
        paginateAll('admin_users', 'uid, email, granted_by, created_at', 'created_at', 'uid', 1000),
        paginateAll(
          'site_visits',
          'id, visitor_id, path, referrer_host, device, browser, country, ip_hash, user_uid, timestamp',
          'timestamp',
          'id',
          25000,
          { col: 'timestamp', val: rangeStartIso }
        ),
      ]);

      if (profilesRes.error || emailsRes.error || eventsRes.error || keysRes.error) {
        sendApiError(res, 500, 'ADMIN_QUERY_FAILED', 'Unable to load admin analytics.', '/api/admin/overview', {
          profiles: profilesRes.error,
          emails: emailsRes.error,
          events: eventsRes.error,
          keys: keysRes.error,
        });
        return;
      }

      const trafficTableReady = !visitsRes.missingTable && !visitsRes.error;
      const adminTableReady = !adminsRes.missingTable && !adminsRes.error;
      const configuredAdmins = getConfiguredAdminEmails();
      const dbAdminUids = new Set<string>(
        adminsRes.rows.map((r) => String(r.uid || '')).filter(Boolean)
      );

      const visitRows: StoredSiteVisitRow[] = trafficTableReady
        ? visitsRes.rows.map((r) => ({
            id: String(r.id || ''),
            visitor_id: String(r.visitor_id || ''),
            path: String(r.path || '/'),
            referrer_host: String(r.referrer_host || ''),
            device: (r.device as StoredSiteVisitRow['device']) || 'Unknown',
            browser: String(r.browser || 'Other'),
            country: String(r.country || ''),
            ip_hash: String(r.ip_hash || ''),
            user_uid: String(r.user_uid || ''),
            timestamp: normalizeUtcIso(r.timestamp) || new Date().toISOString(),
          }))
        : memorySiteVisits.filter((v) => Date.parse(v.timestamp) >= rangeStartDate.getTime());

      // Per-user aggregations
      const userStats = new Map<
        string,
        {
          uid: string;
          email: string;
          displayName: string;
          createdAt: string;
          lastActiveAt: string;
          trackedEmails: number;
          opens: number;
          clicks: number;
          activeApiKeys: number;
        }
      >();

      const bumpLastActive = (current: string, candidate: string): string => {
        if (!candidate) return current;
        if (!current) return candidate;
        return Date.parse(candidate) > Date.parse(current) ? candidate : current;
      };

      for (const p of profilesRes.rows) {
        const uid = String(p.uid || '');
        if (!uid) continue;
        const createdAt = normalizeUtcIso(p.created_at) || new Date().toISOString();
        const updatedAt = normalizeUtcIso(p.updated_at) || createdAt;
        userStats.set(uid, {
          uid,
          email: String(p.email || ''),
          displayName: String(p.display_name || ''),
          createdAt,
          lastActiveAt: bumpLastActive(createdAt, updatedAt),
          trackedEmails: 0,
          opens: 0,
          clicks: 0,
          activeApiKeys: 0,
        });
      }

      for (const em of emailsRes.rows) {
        const uid = String(em.owner_uid || '');
        if (!uid) continue;
        const ts = normalizeUtcIso(em.created_at);
        let entry = userStats.get(uid);
        if (!entry) {
          entry = {
            uid,
            email: '',
            displayName: '',
            createdAt: ts || new Date().toISOString(),
            lastActiveAt: ts || new Date().toISOString(),
            trackedEmails: 0,
            opens: 0,
            clicks: 0,
            activeApiKeys: 0,
          };
          userStats.set(uid, entry);
        }
        entry.trackedEmails += 1;
        entry.lastActiveAt = bumpLastActive(entry.lastActiveAt, ts);
      }

      let totalOpens = 0;
      let totalClicks = 0;
      for (const ev of eventsRes.rows) {
        if (ev.is_self_preview === true) continue;
        const uid = String(ev.owner_uid || '');
        const entry = userStats.get(uid);
        if (ev.type === 'click') {
          totalClicks += 1;
          if (entry) entry.clicks += 1;
        } else {
          totalOpens += 1;
          if (entry) entry.opens += 1;
        }
      }

      let activeApiKeys = 0;
      for (const k of keysRes.rows) {
        const uid = String(k.owner_uid || '');
        const revoked = Boolean(k.revoked);
        if (!revoked) {
          activeApiKeys += 1;
          const entry = userStats.get(uid);
          if (entry) {
            entry.activeApiKeys += 1;
            const lastUsed = normalizeUtcIso(k.last_used_at);
            entry.lastActiveAt = bumpLastActive(entry.lastActiveAt, lastUsed);
          }
        }
      }

      for (const v of visitRows) {
        if (v.user_uid) {
          const entry = userStats.get(v.user_uid);
          if (entry) {
            entry.lastActiveAt = bumpLastActive(entry.lastActiveAt, v.timestamp);
          }
        }
      }

      // Build daily buckets
      const dailyMap = new Map<
        string,
        { date: string; label: string; visits: number; visitors: Set<string>; signups: number }
      >();
      const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      for (let i = 0; i < days; i++) {
        const d = new Date(rangeStartDate.getTime() + i * 24 * 60 * 60 * 1000);
        const key = d.toISOString().slice(0, 10);
        const label = `${months[d.getUTCMonth()]} ${d.getUTCDate()}`;
        dailyMap.set(key, { date: key, label, visits: 0, visitors: new Set<string>(), signups: 0 });
      }

      const todayKey = new Date(nowMs).toISOString().slice(0, 10);
      const fifteenMinAgoMs = nowMs - 15 * 60 * 1000;
      const sevenDaysAgoMs = nowMs - 7 * 24 * 60 * 60 * 1000;

      const uniqueAll = new Set<string>();
      const uniqueToday = new Set<string>();
      const activeNowSet = new Set<string>();
      let visitsToday = 0;
      let signedInVisits = 0;
      let guestVisits = 0;

      const pageCounts = new Map<string, { count: number; visitors: Set<string> }>();
      const refCounts = new Map<string, number>();
      const deviceCounts = new Map<string, number>();
      const browserCounts = new Map<string, number>();
      const countryCounts = new Map<string, number>();

      for (const v of visitRows) {
        const tsMs = Date.parse(v.timestamp);
        const dayKey = v.timestamp.slice(0, 10);
        const vid = v.visitor_id || v.ip_hash || v.id;
        uniqueAll.add(vid);
        if (dayKey === todayKey) {
          visitsToday += 1;
          uniqueToday.add(vid);
        }
        if (Number.isFinite(tsMs) && tsMs >= fifteenMinAgoMs) {
          activeNowSet.add(vid);
        }
        if (v.user_uid) signedInVisits += 1;
        else guestVisits += 1;

        const bucket = dailyMap.get(dayKey);
        if (bucket) {
          bucket.visits += 1;
          bucket.visitors.add(vid);
        }

        const pEntry = pageCounts.get(v.path) || { count: 0, visitors: new Set<string>() };
        pEntry.count += 1;
        pEntry.visitors.add(vid);
        pageCounts.set(v.path, pEntry);

        const refLabel = v.referrer_host || 'Direct / Bookmark';
        refCounts.set(refLabel, (refCounts.get(refLabel) || 0) + 1);
        deviceCounts.set(v.device || 'Unknown', (deviceCounts.get(v.device || 'Unknown') || 0) + 1);
        browserCounts.set(v.browser || 'Other', (browserCounts.get(v.browser || 'Other') || 0) + 1);
        if (v.country) {
          countryCounts.set(v.country, (countryCounts.get(v.country) || 0) + 1);
        }
      }

      let activeUsers7d = 0;
      let newUsersInRange = 0;
      const usersList = Array.from(userStats.values()).map((u) => {
        const createdMs = Date.parse(u.createdAt);
        const activeMs = Date.parse(u.lastActiveAt);
        if (Number.isFinite(activeMs) && activeMs >= sevenDaysAgoMs) activeUsers7d += 1;
        if (Number.isFinite(createdMs) && createdMs >= rangeStartDate.getTime()) {
          newUsersInRange += 1;
          const signupBucket = dailyMap.get(u.createdAt.slice(0, 10));
          if (signupBucket) signupBucket.signups += 1;
        }
        const emailLower = u.email.trim().toLowerCase();
        const isBootstrapAdmin = emailLower === BOOTSTRAP_ADMIN_EMAIL;
        const isUserAdmin =
          isBootstrapAdmin || configuredAdmins.has(emailLower) || dbAdminUids.has(u.uid);
        return {
          uid: u.uid,
          email: u.email,
          displayName: u.displayName || u.email.split('@')[0] || 'User',
          isAdmin: isUserAdmin,
          isBootstrapAdmin,
          trackedEmails: u.trackedEmails,
          opens: u.opens,
          clicks: u.clicks,
          activeApiKeys: u.activeApiKeys,
          createdAt: u.createdAt,
          lastActiveAt: u.lastActiveAt,
        };
      });
      usersList.sort((a, b) => Date.parse(b.lastActiveAt) - Date.parse(a.lastActiveAt));

      const toRanked = (map: Map<string, number>, max = 10) =>
        Array.from(map.entries())
          .map(([label, count]) => ({ label, count }))
          .sort((a, b) => b.count - a.count)
          .slice(0, max);

      const topPages = Array.from(pageCounts.entries())
        .map(([label, info]) => ({ label, count: info.count, uniqueVisitors: info.visitors.size }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 12);

      const recentVisits = visitRows.slice(0, 40).map((v) => {
        const linkedUser = v.user_uid ? userStats.get(v.user_uid) : undefined;
        return {
          id: v.id,
          visitorId: v.visitor_id,
          path: v.path,
          referrerHost: v.referrer_host || 'Direct',
          device: v.device,
          browser: v.browser,
          country: v.country,
          userEmail: linkedUser?.email || '',
          userName: linkedUser?.displayName || '',
          timestamp: v.timestamp,
        };
      });

      res.json({
        storage: 'supabase',
        trafficTableReady,
        adminTableReady,
        days,
        generatedAt: new Date().toISOString(),
        summary: {
          totalVisits: visitRows.length,
          visitsToday,
          uniqueVisitors: uniqueAll.size,
          uniqueVisitorsToday: uniqueToday.size,
          activeNow15m: activeNowSet.size,
          signedInVisits,
          guestVisits,
          totalUsers: usersList.length,
          activeUsers7d,
          newUsersInRange,
          totalTrackedEmails: emailsRes.rows.length,
          totalOpens,
          totalClicks,
          activeApiKeys,
        },
        dailyTraffic: Array.from(dailyMap.values()).map((d) => ({
          date: d.date,
          label: d.label,
          visits: d.visits,
          uniqueVisitors: d.visitors.size,
          signups: d.signups,
        })),
        topPages,
        topReferrers: toRanked(refCounts, 10),
        devices: toRanked(deviceCounts, 6),
        browsers: toRanked(browserCounts, 8),
        countries: toRanked(countryCounts, 10),
        recentVisits,
        users: usersList,
      });
    } catch (err) {
      sendApiError(res, 500, 'ADMIN_OVERVIEW_ERROR', 'Unexpected error loading admin analytics.', '/api/admin/overview', {
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.post('/api/admin/roles', async (req: Request, res: Response) => {
    res.set('Cache-Control', 'no-store');
    const supabase = resolveSupabase();
    const user = await resolveFirebaseUser(req);
    if (!user) {
      sendApiError(res, 401, 'AUTH_REQUIRED', 'Authentication required.', '/api/admin/roles');
      return;
    }
    const access = await resolveAdminAccess(user, supabase);
    if (!access.isAdmin) {
      sendApiError(res, 403, 'ADMIN_FORBIDDEN', 'Admin privileges are required.', '/api/admin/roles');
      return;
    }
    if (!supabase) {
      res.status(503).json({ error: 'Supabase storage is not configured on this server.' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const targetUid = typeof body.targetUid === 'string' ? body.targetUid.trim() : '';
    const grant = Boolean(body.grant);
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(targetUid)) {
      res.status(400).json({ error: 'Valid targetUid is required.' });
      return;
    }

    const { data: targetProfile, error: profErr } = await supabase
      .from('user_profiles')
      .select('uid, email')
      .eq('uid', targetUid)
      .maybeSingle();

    if (profErr || !targetProfile) {
      res.status(404).json({ error: 'Target user not found.' });
      return;
    }

    const targetEmail = String((targetProfile as { email?: unknown }).email || '').trim().toLowerCase();
    if (!grant && (targetEmail === BOOTSTRAP_ADMIN_EMAIL || targetUid === user.uid)) {
      res.status(400).json({ error: 'You cannot revoke your own admin access or the workspace owner.' });
      return;
    }

    if (grant) {
      const { error } = await supabase.from('admin_users').upsert(
        {
          uid: targetUid,
          email: targetEmail,
          granted_by: user.uid,
          created_at: new Date().toISOString(),
        },
        { onConflict: 'uid' }
      );
      if (error) {
        if (isMissingRelationError(error)) {
          res.status(503).json({
            error: 'Run the SQL setup snippet in Supabase SQL Editor first to create the admin_users table.',
          });
          return;
        }
        res.status(500).json({ error: 'Unable to grant admin access.' });
        return;
      }
    } else {
      const { error } = await supabase.from('admin_users').delete().eq('uid', targetUid);
      if (error) {
        if (isMissingRelationError(error)) {
          res.status(503).json({
            error: 'Run the SQL setup snippet in Supabase SQL Editor first to create the admin_users table.',
          });
          return;
        }
        res.status(500).json({ error: 'Unable to revoke admin access.' });
        return;
      }
    }

    res.json({ ok: true, targetUid, grant });
  });

  return app;
}

const app = createTrackingApp();
export default app;
