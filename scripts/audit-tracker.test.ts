import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  buildStealthPixelHtml,
  createTrackingApp,
  detectAutomatedScanner,
  parseUserAgent,
  SAFE_NO_PIXEL_URL,
  TRANSPARENT_PNG,
  validateStealthPixelHtml,
} from '../api/index.ts';
import { classifyEmailViews, getOpenConfidenceBadgeMeta } from '../src/lib/viewConfidence.ts';

type Row = Record<string, unknown>;

function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

// Lightweight in-memory Supabase query builder for deterministic end-to-end HTTP tests
class InMemorySupabase {
  tables: Record<string, Row[]> = {
    user_profiles: [],
    connector_keys: [],
    tracked_emails: [],
    link_tokens: [],
    tracking_events: [],
    site_visits: [],
    admin_users: [],
  };
  failNextOnTable: Record<string, string | null> = {};
  maxRowsPerResponse = 1000;

  from(table: string) {
    const self = this;
    const filters: Array<(r: Row) => boolean> = [];
    const orders: Array<{ col: string; ascending: boolean }> = [];
    let rangeSpec: { from: number; to: number } | null = null;
    let limitCount: number | null = null;
    let mode: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
    let payload: Row[] | Row | null = null;
    let headOnly = false;

    const execute = async (): Promise<{ data: unknown; error: { message: string } | null; count?: number }> => {
      const forcedErr = self.failNextOnTable[table];
      if (forcedErr) {
        self.failNextOnTable[table] = null;
        return { data: null, error: { message: forcedErr } };
      }
      const rows = self.tables[table] || (self.tables[table] = []);

      if (mode === 'insert') {
        const items = Array.isArray(payload) ? payload : payload ? [payload] : [];
        for (const item of items) {
          const record: Row = { ...item };
          if (table === 'tracking_events' && !record.timestamp) {
            record.timestamp = new Date().toISOString();
          }
          rows.push(record);
        }
        return { data: items, error: null };
      }

      if (mode === 'upsert') {
        const items = Array.isArray(payload) ? payload : payload ? [payload] : [];
        const saved: Row[] = [];
        for (const item of items) {
          const existing = rows.find(
            (r) => (r.id && r.id === item.id) || (r.uid && r.uid === item.uid)
          );
          if (existing) {
            saved.push(existing);
          } else {
            const copy = { ...item };
            rows.push(copy);
            saved.push(copy);
          }
        }
        return { data: saved, error: null };
      }

      if (mode === 'update') {
        const patch = (payload || {}) as Row;
        for (const row of rows) {
          if (filters.every((fn) => fn(row))) {
            Object.assign(row, patch);
          }
        }
        return { data: null, error: null };
      }

      if (mode === 'delete') {
        self.tables[table] = rows.filter((row) => !filters.every((fn) => fn(row)));
        return { data: null, error: null };
      }

      let matched = rows.filter((r) => filters.every((fn) => fn(r)));
      if (orders.length > 0) {
        matched = [...matched].sort((a, b) => {
          for (const ord of orders) {
            const av = String(a[ord.col] ?? '');
            const bv = String(b[ord.col] ?? '');
            if (av !== bv) {
              return ord.ascending ? av.localeCompare(bv) : bv.localeCompare(av);
            }
          }
          return 0;
        });
      }
      const totalCount = matched.length;
      if (rangeSpec) {
        matched = matched.slice(rangeSpec.from, rangeSpec.to + 1).slice(0, self.maxRowsPerResponse);
      } else if (limitCount !== null) {
        matched = matched.slice(0, Math.min(limitCount, self.maxRowsPerResponse));
      } else {
        matched = matched.slice(0, self.maxRowsPerResponse);
      }
      return { data: headOnly ? null : matched, error: null, count: totalCount };
    };

    const builder: Record<string, unknown> = {
      select(_cols?: string, opts?: { head?: boolean }) {
        if (mode !== 'insert' && mode !== 'upsert' && mode !== 'update') {
          mode = 'select';
        }
        headOnly = Boolean(opts?.head);
        return builder;
      },
      insert(data: Row | Row[]) {
        mode = 'insert';
        payload = data;
        return builder;
      },
      upsert(data: Row | Row[]) {
        mode = 'upsert';
        payload = data;
        return builder;
      },
      update(data: Row) {
        mode = 'update';
        payload = data;
        return builder;
      },
      delete() {
        mode = 'delete';
        return builder;
      },
      eq(col: string, val: unknown) {
        filters.push((r) => r[col] === val);
        return builder;
      },
      ilike(col: string, pattern: string) {
        const unescaped = pattern.replace(/\\([%_\\])/g, '$1').toLowerCase();
        filters.push((r) => String(r[col] ?? '').toLowerCase() === unescaped);
        return builder;
      },
      in(col: string, vals: unknown[]) {
        const set = new Set(vals);
        filters.push((r) => set.has(r[col]));
        return builder;
      },
      gte(col: string, val: string) {
        filters.push((r) => String(r[col] ?? '') >= val);
        return builder;
      },
      order(col: string, opts?: { ascending?: boolean }) {
        orders.push({ col, ascending: opts?.ascending !== false });
        return builder;
      },
      range(from: number, to: number) {
        rangeSpec = { from, to };
        return builder;
      },
      limit(n: number) {
        limitCount = n;
        return builder;
      },
      async maybeSingle() {
        const res = await execute();
        const arr = Array.isArray(res.data) ? res.data : [];
        return { data: arr[0] ?? null, error: res.error };
      },
      async single() {
        const res = await execute();
        const arr = Array.isArray(res.data) ? res.data : [];
        return { data: arr[0] ?? null, error: res.error };
      },
      then(resolve: (v: unknown) => void, reject?: (e: unknown) => void) {
        return execute().then(resolve, reject);
      },
    };
    return builder;
  }
}

async function runTests(): Promise<void> {
  delete process.env.APP_URL;
  delete process.env.TRACKING_BASE_URL;
  const db = new InMemorySupabase();
  const key1 = 'bm_live_key_alpha_11111111111111111111';
  const key2 = 'bm_live_key_rotated_222222222222222222';
  const otherUserKey = 'bm_live_key_other_33333333333333333333';

  const profileUserKey = 'bm_live_key_prof_44444444444444444444';
  const safeUserKey = 'bm_live_key_safe_55555555555555555555';

  db.tables.connector_keys.push(
    { key_hash: sha256Hex(key1), owner_uid: 'user_main', revoked: false, last_used_at: null },
    { key_hash: sha256Hex(key2), owner_uid: 'user_main', revoked: false, last_used_at: null },
    { key_hash: sha256Hex(otherUserKey), owner_uid: 'user_other', revoked: false, last_used_at: null },
    { key_hash: sha256Hex(profileUserKey), owner_uid: 'user_profile', revoked: false, last_used_at: null },
    { key_hash: sha256Hex(safeUserKey), owner_uid: 'user_safe', revoked: false, last_used_at: null }
  );

  db.tables.user_profiles.push(
    {
      uid: 'user_profile',
      email: 'profile@example.com',
      display_name: 'Profile User',
      custom_base_url: '',
      ignore_initial_seconds: 30,
    },
    {
      uid: 'user_safe',
      email: 'safe@example.com',
      display_name: 'Safe Mode User',
      custom_base_url: SAFE_NO_PIXEL_URL,
      ignore_initial_seconds: 30,
    }
  );

  const app = createTrackingApp({
    supabase: db as unknown as SupabaseClient,
    verifyUser: async (req) => {
      const token = (req.header('authorization') || '').replace(/^Bearer\s+/i, '').trim();
      if (token === 'fb_token_heavy') {
        return { uid: 'user_heavy', email: 'heavy@example.com', displayName: 'Heavy Sender', emailVerified: true };
      }
      if (token === 'fb_token_admin') {
        return {
          uid: 'user_owner_admin',
          email: 'raphael.johnson252@gmail.com',
          displayName: 'Workspace Owner',
          emailVerified: true,
        };
      }
      if (token === 'fb_token_unverified_admin') {
        return {
          uid: 'user_spoof',
          email: 'raphael.johnson252@gmail.com',
          displayName: 'Spoofed Unverified',
          emailVerified: false,
        };
      }
      if (token === 'fb_token_member') {
        return {
          uid: 'user_profile',
          email: 'profile@example.com',
          displayName: 'Profile User',
          emailVerified: true,
        };
      }
      return null;
    },
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;

  try {
    // -----------------------------------------------------------------------
    // TEST 1: Health Check & Error Visibility (Item 6)
    // -----------------------------------------------------------------------
    const healthOk = await fetch(`${base}/api/health`);
    assert.equal(healthOk.status, 200);
    const healthJson = (await healthOk.json()) as Record<string, unknown>;
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.status, 'healthy');
    assert.equal(healthJson.storage, 'supabase');

    db.failNextOnTable.tracked_emails = 'simulated connection refused';
    const healthFail = await fetch(`${base}/api/connect/health`);
    assert.equal(healthFail.status, 503);
    const healthFailJson = (await healthFail.json()) as Record<string, unknown>;
    assert.equal(healthFailJson.ok, false);
    assert.equal(healthFailJson.status, 'degraded');

    // Structured validation error codes
    const badReq = await fetch(`${base}/api/connect/create-tracker`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key1}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ subject: 'Missing recipient' }),
    });
    assert.equal(badReq.status, 400);
    const badReqJson = (await badReq.json()) as Record<string, unknown>;
    assert.equal(badReqJson.errorCode, 'VALIDATION_MISSING_RECIPIENT');
    assert.ok(typeof badReqJson.requestId === 'string' && badReqJson.requestId.startsWith('req_'));

    // -----------------------------------------------------------------------
    // TEST 2: Deliverability Regression Guard (Item 5)
    // -----------------------------------------------------------------------
    assert.equal(TRANSPARENT_PNG.length, 74, 'Stealth 2x2 PNG must be 74 bytes');
    const cleanHtml = buildStealthPixelHtml('https://beaconai-alpha.vercel.app/i/WUJg6yuvQbY-hEEM7Fc.png');
    assert.equal(validateStealthPixelHtml(cleanHtml).valid, true);
    assert.equal(
      validateStealthPixelHtml('<img src="https://beaconai-alpha.vercel.app/t/abc123456789.gif" width="1" height="1" style="display:none;" />').valid,
      false
    );
    assert.equal(
      validateStealthPixelHtml('<img src="https://beaconai-alpha.vercel.app/i/abc123456789.png" width="2" height="2" style="opacity:0;" />').valid,
      false
    );

    // -----------------------------------------------------------------------
    // TEST 3: Pixel Recording Across curl, Chrome, Safari, Gmail, Apple MPP, HEAD, Scanners (Item 1)
    // -----------------------------------------------------------------------
    const createRes = await fetch(`${base}/api/connect/create-tracker`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key1}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        recipient: 'lead@example.com',
        subject: 'Diagnostic Test',
        campaign: 'tracker-diagnostic',
        links: [{ label: 'Site', url: 'https://example.com/offer' }],
      }),
    });
    assert.equal(createRes.status, 201);
    const tracker = (await createRes.json()) as {
      id: string;
      token: string;
      pixelUrl: string;
      pixelHtml: string;
      links: Array<{ trackedUrl: string; originalUrl: string }>;
    };
    assert.equal(validateStealthPixelHtml(tracker.pixelHtml).valid, true);

    // Immediate fetches via curl, Chrome, Safari must ALL record views (no 30s self-preview black hole!)
    for (const ua of [
      'curl/8.7.1',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
    ]) {
      const px = await fetch(tracker.pixelUrl, {
        headers: { 'User-Agent': ua, Accept: 'image/png,*/*', 'Accept-Language': 'en-US,en;q=0.9' },
      });
      assert.equal(px.status, 200);
      assert.equal(px.headers.get('content-type'), 'image/png');
      const buf = Buffer.from(await px.arrayBuffer());
      assert.equal(buf.length, 74);
    }

    // Gmail Image Proxy & Apple MPP record views and are flagged as proxyViews
    await fetch(tracker.pixelUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 5.1; rv:11.0) Gecko Firefox/11.0 (via ggpht.com GoogleImageProxy)' },
    });
    await fetch(tracker.pixelUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
    });

    // HEAD probe, Proofpoint scanner, and sender cookie must NOT record views
    const headPx = await fetch(tracker.pixelUrl, { method: 'HEAD' });
    assert.equal(headPx.status, 200);
    await fetch(tracker.pixelUrl, { headers: { 'User-Agent': 'Proofpoint-URLDefense/1.0' } });
    const senderCookieVal = sha256Hex('beaconmail-sender:user_main').slice(0, 24);
    await fetch(tracker.pixelUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 Chrome/130.0.0.0',
        Cookie: `bm_sender=${senderCookieVal}`,
      },
    });

    // Verify exact pixel counts: 3 direct + 2 proxy = 5 views, 2 proxyViews
    const diagStatsRes = await fetch(`${base}/api/connect/stats?campaign=tracker-diagnostic`, {
      headers: { Authorization: `Bearer ${key1}` },
    });
    const diagStats = (await diagStatsRes.json()) as {
      summary: Record<string, number>;
      emails: Array<Record<string, unknown>>;
    };
    assert.equal(diagStats.summary.totalTracked, 1);
    assert.equal(diagStats.summary.totalViews, 5);
    assert.equal(diagStats.summary.proxyViews, 2);
    assert.equal(diagStats.summary.openedEmails, 1);
    assert.ok(String(diagStats.emails[0].lastOpenedAt).endsWith('Z'), 'lastOpenedAt must be UTC ISO-8601');

    // Verify optional ignoreInitialSeconds still suppresses immediate self-preview when explicitly requested
    const graceRes = await fetch(`${base}/api/connect/create-tracker`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key1}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        recipient: 'grace@example.com',
        subject: 'Grace Window Test',
        campaign: 'grace-test',
        ignoreInitialSeconds: 30,
      }),
    });
    const graceTracker = (await graceRes.json()) as { pixelUrl: string };
    await fetch(graceTracker.pixelUrl, { headers: { 'User-Agent': 'Mozilla/5.0 Chrome/130.0.0.0' } });
    const graceStats = (await (
      await fetch(`${base}/api/connect/stats?campaign=grace-test`, { headers: { Authorization: `Bearer ${key1}` } })
    ).json()) as { summary: Record<string, number> };
    assert.equal(graceStats.summary.totalViews, 0, 'Explicit ignoreInitialSeconds: 30 suppresses immediate self-preview');

    // -----------------------------------------------------------------------
    // TEST 4: Click Tracking, Scanner Filtering & Repeat Click Dedup (Item 2)
    // -----------------------------------------------------------------------
    const trackedUrl = tracker.links[0].trackedUrl;

    // Security scanners & HEAD still receive 302 redirect, but record 0 clicks
    const scannerRequests: Array<{ method: string; headers: Record<string, string> }> = [
      { method: 'HEAD', headers: { 'User-Agent': 'Mozilla/5.0 Chrome/130.0.0.0' } },
      { method: 'GET', headers: { 'User-Agent': 'Mozilla/5.0 Microsoft Office Protocol Discovery' } },
      { method: 'GET', headers: { 'User-Agent': 'Proofpoint-URLDefense/2.0' } },
      { method: 'GET', headers: { 'User-Agent': 'Mimecast-TTP-Scanner' } },
      { method: 'GET', headers: { 'User-Agent': 'Slackbot-LinkExpanding 1.0' } },
      { method: 'GET', headers: { 'User-Agent': 'Mozilla/5.0 Chrome/130.0.0.0', 'Sec-Purpose': 'prefetch' } },
    ];
    for (const scannerReq of scannerRequests) {
      const scRes = await fetch(trackedUrl, { ...scannerReq, redirect: 'manual' });
      assert.equal(scRes.status, 302);
      assert.equal(scRes.headers.get('location'), 'https://example.com/offer');
    }

    // Real recipient clicks twice rapidly from same IP -> deduplicated to 1 click
    const click1 = await fetch(trackedUrl, {
      redirect: 'manual',
      headers: { 'User-Agent': 'Mozilla/5.0 Chrome/130.0.0.0', 'X-Forwarded-For': '203.0.113.10' },
    });
    assert.equal(click1.status, 302);
    assert.equal(click1.headers.get('location'), 'https://example.com/offer');

    const click1Dup = await fetch(trackedUrl, {
      redirect: 'manual',
      headers: { 'User-Agent': 'Mozilla/5.0 Chrome/130.0.0.0', 'X-Forwarded-For': '203.0.113.10' },
    });
    assert.equal(click1Dup.status, 302);

    // Second distinct IP clicks -> counts as 2nd click (uniqueClicks: 2)
    const click2 = await fetch(trackedUrl, {
      redirect: 'manual',
      headers: { 'User-Agent': 'Mozilla/5.0 Safari/605.1.15', 'X-Forwarded-For': '203.0.113.22' },
    });
    assert.equal(click2.status, 302);

    const postClickStats = (await (
      await fetch(`${base}/api/connect/stats?campaign=tracker-diagnostic`, {
        headers: { Authorization: `Bearer ${key1}` },
      })
    ).json()) as { summary: Record<string, number>; emails: Array<Record<string, unknown>> };
    assert.equal(postClickStats.summary.totalClicks, 2, 'Scanners ignored & rapid double-click deduplicated');
    assert.equal(postClickStats.summary.uniqueClicks, 2);
    assert.equal(postClickStats.emails[0].status, 'clicked');

    // -----------------------------------------------------------------------
    // TEST 5: Click-only Email Does NOT Inflate openedEmails (Item 7)
    // -----------------------------------------------------------------------
    const clickOnlyCreate = await fetch(`${base}/api/connect/create-tracker`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key1}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        recipient: 'clickonly@example.com',
        subject: 'Click Only',
        campaign: 'seo-oz-wave',
        links: [{ label: 'Audit', url: 'https://example.com/audit' }],
      }),
    });
    const clickOnlyTracker = (await clickOnlyCreate.json()) as { links: Array<{ trackedUrl: string }> };
    await fetch(clickOnlyTracker.links[0].trackedUrl, {
      redirect: 'manual',
      headers: { 'User-Agent': 'Mozilla/5.0 Chrome/130.0.0.0', 'X-Forwarded-For': '198.51.100.7' },
    });

    // Add 3 more emails to seo-oz-wave for campaign summary & pagination tests
    for (let i = 1; i <= 3; i++) {
      await fetch(`${base}/api/connect/create-tracker`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key1}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recipient: `prospect${i}@example.com`,
          subject: `Wave email ${i}`,
          campaign: 'seo-oz-wave',
        }),
      });
    }

    // -----------------------------------------------------------------------
    // TEST 6: Campaign-Scoped Summary & Pagination & Ordering (Items 3 & 7)
    // -----------------------------------------------------------------------
    const wavePage1 = (await (
      await fetch(`${base}/api/connect/stats?campaign=seo-oz-wave&limit=2&offset=0`, {
        headers: { Authorization: `Bearer ${key1}` },
      })
    ).json()) as {
      summary: Record<string, number>;
      pagination: { total: number; limit: number; offset: number; hasMore: boolean; nextOffset: number | null };
      count: number;
      emails: Array<{ id: string; campaign: string; createdAt: string; views: number; clicks: number }>;
    };

    assert.equal(wavePage1.summary.totalTracked, 4, 'Summary must scope strictly to seo-oz-wave (4, not global 6)');
    assert.equal(wavePage1.summary.openedEmails, 0, 'Click-only email with 0 views must NOT increment openedEmails');
    assert.equal(wavePage1.summary.clickedEmails, 1, 'Click-only email increments clickedEmails');
    assert.equal(wavePage1.summary.engagedEmails, 1, 'Click-only email increments engagedEmails');
    assert.equal(wavePage1.count, 4);
    assert.equal(wavePage1.emails.length, 2);
    assert.equal(wavePage1.pagination.hasMore, true);
    assert.equal(wavePage1.pagination.nextOffset, 2);

    const wavePage2 = (await (
      await fetch(`${base}/api/connect/stats?campaign=seo-oz-wave&limit=2&offset=2`, {
        headers: { Authorization: `Bearer ${key1}` },
      })
    ).json()) as typeof wavePage1;

    assert.equal(wavePage2.emails.length, 2);
    assert.equal(wavePage2.pagination.hasMore, false);
    assert.equal(wavePage2.pagination.nextOffset, null);

    const allWaveIds = [...wavePage1.emails, ...wavePage2.emails].map((e) => e.id);
    assert.equal(new Set(allWaveIds).size, 4, 'Pagination must cover all 4 unique items with zero overlap');

    // Verify deterministic descending createdAt order + UTC ISO-8601 format
    const allWave = [...wavePage1.emails, ...wavePage2.emails];
    for (let i = 0; i < allWave.length; i++) {
      assert.ok(allWave[i].createdAt.endsWith('Z'), 'createdAt must be UTC ISO-8601');
      if (i > 0) {
        assert.ok(allWave[i - 1].createdAt >= allWave[i].createdAt, 'Must be sorted createdAt DESC');
      }
    }

    // -----------------------------------------------------------------------
    // TEST 7: API Key Rotation Preserves Account History + Tenant Isolation (Item 4)
    // -----------------------------------------------------------------------
    // Revoke key1 (simulating key rotation on 2026-12-02)
    db.tables.connector_keys[0].revoked = true;

    const revokedRes = await fetch(`${base}/api/connect/stats`, {
      headers: { Authorization: `Bearer ${key1}` },
    });
    assert.equal(revokedRes.status, 401);
    const revokedJson = (await revokedRes.json()) as Record<string, unknown>;
    assert.equal(revokedJson.errorCode, 'AUTH_INVALID_KEY');

    // New rotated key2 for same account MUST still see all 6 trackers & full open/click history!
    const rotatedStats = (await (
      await fetch(`${base}/api/connect/stats`, {
        headers: { Authorization: `Bearer ${key2}` },
      })
    ).json()) as { summary: Record<string, number>; count: number };
    assert.equal(rotatedStats.summary.totalTracked, 6, 'Rotated API key must preserve all account trackers');
    assert.equal(rotatedStats.summary.totalViews, 5);
    assert.equal(rotatedStats.summary.totalClicks, 3);

    // Different account key must see 0 trackers (strict isolation)
    const otherStats = (await (
      await fetch(`${base}/api/connect/stats`, {
        headers: { Authorization: `Bearer ${otherUserKey}` },
      })
    ).json()) as { summary: Record<string, number> };
    assert.equal(otherStats.summary.totalTracked, 0, 'Other accounts must never see user_main trackers');

    // Quick unit checks on UA parser & scanner detector
    assert.equal(parseUserAgent('GoogleImageProxy').isProxy, true);
    assert.equal(parseUserAgent('Mozilla/5.0').client, 'Apple Mail Privacy Proxy');
    assert.equal(detectAutomatedScanner('curl/8.7.1', 'GET').isScanner, false);
    assert.equal(detectAutomatedScanner('Proofpoint/1.0', 'GET').isScanner, true);

    // -----------------------------------------------------------------------
    // TEST 8: >1,000-Message Bootstrap Pagination, Profile Grace Window, & Safe Mode
    // -----------------------------------------------------------------------
    // 8a. Seed 1,250 emails for user_heavy and verify /api/workspace/bootstrap returns ALL 1,250
    const baseTime = Date.parse('2026-12-01T00:00:00.000Z');
    for (let i = 0; i < 1250; i++) {
      db.tables.tracked_emails.push({
        id: `em_heavy_${String(i).padStart(4, '0')}`,
        owner_uid: 'user_heavy',
        token: `tok_heavy_${i}`,
        recipient: `lead${i}@example.com`,
        recipient_name: `Lead ${i}`,
        subject: `Outreach #${i}`,
        campaign: 'Scale Wave',
        notes: '',
        source: 'muse-api',
        links: [],
        connector_key_hash: '',
        ignore_initial_seconds: 30,
        created_at: new Date(baseTime + i * 1000).toISOString(),
      });
    }
    const bootRes = await fetch(`${base}/api/workspace/bootstrap`, {
      headers: { Authorization: 'Bearer fb_token_heavy' },
    });
    assert.equal(bootRes.status, 200);
    const bootJson = (await bootRes.json()) as { emails: Array<{ id: string }> };
    assert.equal(bootJson.emails.length, 1250, 'Workspace bootstrap must paginate beyond 1,000 tracked emails');

    // 8b. Profile ignore_initial_seconds (30s) suppresses immediate false 10:11 post-send views
    const profCreateRes = await fetch(`${base}/api/connect/create-tracker`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${profileUserKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        recipient: 'instant@example.com',
        subject: 'Profile Grace Check',
        campaign: 'profile-grace',
      }),
    });
    assert.equal(profCreateRes.status, 201);
    const profTracker = (await profCreateRes.json()) as { pixelUrl: string; safeMode: boolean };
    assert.equal(profTracker.safeMode, false);
    await fetch(profTracker.pixelUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 Chrome/130.0.0.0' },
    });
    const profStats = (await (
      await fetch(`${base}/api/connect/stats?campaign=profile-grace`, {
        headers: { Authorization: `Bearer ${profileUserKey}` },
      })
    ).json()) as { summary: Record<string, number> };
    assert.equal(
      profStats.summary.totalViews,
      0,
      'User profile ignore_initial_seconds (30s) must filter immediate post-send preview fetches'
    );

    // 8c. Safe Delivery Mode (No Pixel) logs the tracker cleanly with explicit pixelSuppressed & reason
    const safeCreateRes = await fetch(`${base}/api/connect/create-tracker`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${safeUserKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        recipient: 'strict@corp.example.com',
        subject: 'Zero-Pixel Outreach',
        campaign: 'safe-mode-wave',
        links: [{ label: 'Deck', url: 'https://example.com/deck' }],
      }),
    });
    assert.equal(safeCreateRes.status, 201);
    const safeTracker = (await safeCreateRes.json()) as {
      safeMode: boolean;
      pixelSuppressed: boolean;
      reason: string | null;
      message?: string;
      pixelUrl: string;
      pixelHtml: string;
      links: Array<{ trackedUrl: string; originalUrl: string }>;
    };
    assert.equal(safeTracker.safeMode, true);
    assert.equal(safeTracker.pixelSuppressed, true);
    assert.equal(safeTracker.reason, 'account_safe_mode_enabled');
    assert.ok(typeof safeTracker.message === 'string' && safeTracker.message.length > 0);
    assert.equal(safeTracker.pixelUrl, '');
    assert.equal(safeTracker.pixelHtml, '');
    assert.equal(safeTracker.links[0].trackedUrl, 'https://example.com/deck');

    // 8d. requirePixel: true under Safe Mode returns 409 SAFE_MODE_ACTIVE without creating an orphan tracker
    const requirePixelRes = await fetch(`${base}/api/connect/create-tracker`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${safeUserKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        recipient: 'blocked-when-safe@corp.example.com',
        subject: 'Requires Pixel',
        campaign: 'safe-mode-wave',
        requirePixel: true,
      }),
    });
    assert.equal(requirePixelRes.status, 409);
    const requirePixelJson = (await requirePixelRes.json()) as Record<string, unknown>;
    assert.equal(requirePixelJson.errorCode, 'SAFE_MODE_ACTIVE');
    assert.equal(requirePixelJson.pixelSuppressed, true);
    assert.equal(requirePixelJson.reason, 'account_safe_mode_enabled');

    // 8e. Explicit safeMode: false overrides dashboard Safe Mode for a single request
    const overrideRes = await fetch(`${base}/api/connect/create-tracker`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${safeUserKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        recipient: 'override@corp.example.com',
        subject: 'Force Pixel',
        campaign: 'safe-mode-override',
        safeMode: false,
      }),
    });
    assert.equal(overrideRes.status, 201);
    const overrideJson = (await overrideRes.json()) as {
      safeMode: boolean;
      pixelSuppressed: boolean;
      reason: string | null;
      pixelUrl: string;
      pixelHtml: string;
    };
    assert.equal(overrideJson.safeMode, false);
    assert.equal(overrideJson.pixelSuppressed, false);
    assert.equal(overrideJson.reason, null);
    assert.ok(overrideJson.pixelUrl.endsWith('.png'));
    assert.equal(validateStealthPixelHtml(overrideJson.pixelHtml).valid, true);

    const safeStats = (await (
      await fetch(`${base}/api/connect/stats?campaign=safe-mode-wave`, {
        headers: { Authorization: `Bearer ${safeUserKey}` },
      })
    ).json()) as { summary: Record<string, number> };
    assert.equal(
      safeStats.summary.totalTracked,
      1,
      'Safe Mode send must be counted while rejected requirePixel request creates 0 orphan rows'
    );

    // -----------------------------------------------------------------------
    // TEST 9: 400-Tracker High-Volume Acceptance Test (No Silent Rate Limit)
    // -----------------------------------------------------------------------
    let firstWavePixelUrl = '';
    for (let i = 0; i < 400; i++) {
      const res = await fetch(`${base}/api/connect/create-tracker`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key2}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recipient: `wave400_${i}@example.com`,
          subject: `Christmas Outreach #${i + 1}`,
          campaign: 'scale-400-acceptance',
        }),
      });
      assert.equal(res.status, 201, `Tracker #${i + 1} must succeed with 201`);
      const body = (await res.json()) as {
        safeMode: boolean;
        pixelSuppressed: boolean;
        reason: string | null;
        pixelUrl: string;
        pixelHtml: string;
      };
      assert.equal(body.safeMode, false);
      assert.equal(body.pixelSuppressed, false);
      assert.equal(body.reason, null);
      assert.ok(body.pixelUrl.includes('/i/') && body.pixelUrl.endsWith('.png'));
      assert.equal(validateStealthPixelHtml(body.pixelHtml).valid, true);
      if (i === 0) firstWavePixelUrl = body.pixelUrl;
    }

    // Open the first tracker from the 400-email run and verify stats reflect all 400 + 1 view
    const waveOpenRes = await fetch(firstWavePixelUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36' },
    });
    assert.equal(waveOpenRes.status, 200);
    const wave400Stats = (await (
      await fetch(`${base}/api/connect/stats?campaign=scale-400-acceptance&limit=50&offset=0`, {
        headers: { Authorization: `Bearer ${key2}` },
      })
    ).json()) as { summary: Record<string, number>; pagination: { total: number; hasMore: boolean } };
    assert.equal(wave400Stats.summary.totalTracked, 400);
    assert.equal(wave400Stats.summary.openedEmails, 1);
    assert.equal(wave400Stats.summary.totalViews, 1);
    assert.equal(wave400Stats.pagination.total, 400);
    assert.equal(wave400Stats.pagination.hasMore, true);

    // -----------------------------------------------------------------------
    // TEST 10: Permanent Counting Reliability (>1,000-Event Cap, Retries, Field Aliases)
    // -----------------------------------------------------------------------
    const heavyKey = 'bm_live_key_heavy_6666666666666666666';
    db.tables.connector_keys.push({
      key_hash: sha256Hex(heavyKey),
      owner_uid: 'user_heavy',
      revoked: false,
      last_used_at: null,
    });

    // Seed 1,350 open events across user_heavy's 1,250 emails
    for (let i = 0; i < 1350; i++) {
      const emailIdx = i % 1250;
      db.tables.tracking_events.push({
        id: `ev_heavy_${String(i).padStart(4, '0')}`,
        email_id: `em_heavy_${String(emailIdx).padStart(4, '0')}`,
        owner_uid: 'user_heavy',
        type: 'open',
        timestamp: new Date(baseTime + 3600_000 + i * 1000).toISOString(),
        ip_hash: `ip_${i % 50}`,
        user_agent: 'Mozilla/5.0 Chrome/131.0.0.0',
        device: 'Desktop',
        client: 'Chrome',
        is_proxy: false,
        is_self_preview: false,
        is_test: false,
      });
    }

    // Simulate even a strict 500-row PostgREST max_rows server cap
    db.maxRowsPerResponse = 500;
    try {
      const heavyBootRes = await fetch(`${base}/api/workspace/bootstrap`, {
        headers: { Authorization: 'Bearer fb_token_heavy' },
      });
      assert.ok((heavyBootRes.headers.get('cache-control') || '').includes('no-store'));
      const heavyBoot = (await heavyBootRes.json()) as {
        emails: Array<{ id: string }>;
        events: Array<{ id: string }>;
      };
      assert.equal(heavyBoot.emails.length, 1250, 'Bootstrap must paginate past 500/1000 PostgREST cap for emails');
      assert.equal(heavyBoot.events.length, 1350, 'Bootstrap must paginate past 500/1000 PostgREST cap for tracking_events');

      const heavyStats = (await (
        await fetch(`${base}/api/connect/stats?limit=10&offset=0`, {
          headers: { Authorization: `Bearer ${heavyKey}` },
        })
      ).json()) as { summary: Record<string, number> };
      assert.equal(heavyStats.summary.totalTracked, 1250, '/api/connect/stats must count all 1,250 tracked emails');
      assert.equal(heavyStats.summary.totalViews, 1350, '/api/connect/stats must paginate past PostgREST cap for >1,000 events');
      assert.equal(heavyStats.summary.openedEmails, 1250, 'Every opened email across >1,000 events must be counted');
    } finally {
      db.maxRowsPerResponse = 1000;
    }

    // Transient 1st-attempt DB insert error on create-tracker must auto-retry and succeed + accept field aliases
    db.failNextOnTable.tracked_emails = 'transient supabase socket reset';
    const aliasRetryRes = await fetch(`${base}/api/connect/create-tracker`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key2}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        to: 'alias-retry@example.com',
        recipient_name: 'Alias Recipient',
        email_subject: 'Alias & Retry Check',
        campaign_name: 'reliability-test',
      }),
    });
    assert.equal(aliasRetryRes.status, 201, 'create-tracker must recover from transient 1st-attempt DB failure and accept aliases');
    const aliasTracker = (await aliasRetryRes.json()) as {
      id: string;
      recipient: string;
      subject: string;
      campaign: string;
      pixelUrl: string;
    };
    assert.equal(aliasTracker.recipient, 'alias-retry@example.com');
    assert.equal(aliasTracker.subject, 'Alias & Retry Check');
    assert.equal(aliasTracker.campaign, 'reliability-test');
    const persistedAliasRow = db.tables.tracked_emails.find((r) => r.id === aliasTracker.id);
    assert.equal(persistedAliasRow?.recipient_name, 'Alias Recipient');

    // Transient 1st-attempt DB insert error on pixel open must auto-retry and persist the open
    db.failNextOnTable.tracking_events = 'transient connection reset';
    const retryOpenRes = await fetch(aliasTracker.pixelUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131.0.0.0 Safari/537.36' },
    });
    assert.equal(retryOpenRes.status, 200);
    const reliabilityStats = (await (
      await fetch(`${base}/api/connect/stats?campaign=reliability-test`, {
        headers: { Authorization: `Bearer ${key2}` },
      })
    ).json()) as {
      summary: Record<string, number>;
      emails: Array<{ recipientName: string }>;
    };
    assert.equal(reliabilityStats.summary.totalTracked, 1, 'Retried tracker must appear in stats');
    assert.equal(reliabilityStats.summary.totalViews, 1, 'Retried open event must persist and count in stats');
    assert.equal(reliabilityStats.emails[0]?.recipientName, 'Alias Recipient');

    // -----------------------------------------------------------------------
    // TEST 11: Website Traffic Telemetry & Private Admin RBAC Enforcement
    // -----------------------------------------------------------------------
    // Non-admin & unverified admin spoof MUST be rejected with 403
    const memberAdminRes = await fetch(`${base}/api/admin/overview`, {
      headers: { Authorization: 'Bearer fb_token_member' },
    });
    assert.equal(memberAdminRes.status, 403, 'Non-admin user must receive 403 on /api/admin/overview');

    const spoofAdminRes = await fetch(`${base}/api/admin/overview`, {
      headers: { Authorization: 'Bearer fb_token_unverified_admin' },
    });
    assert.equal(spoofAdminRes.status, 403, 'Unverified email matching admin address must be rejected with 403');

    // Record a guest visit and an authenticated user visit
    const guestVisitRes = await fetch(`${base}/api/analytics/visit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1',
        'x-vercel-ip-country': 'NG',
      },
      body: JSON.stringify({
        visitorId: 'v_guest_alpha123',
        path: '/sign-in?utm_source=twitter',
        referrer: 'https://t.co/somepost',
      }),
    });
    assert.equal(guestVisitRes.status, 200);

    const authVisitRes = await fetch(`${base}/api/analytics/visit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer fb_token_member',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
        'x-vercel-ip-country': 'US',
      },
      body: JSON.stringify({
        visitorId: 'v_member_beta456',
        path: '/overview',
        referrer: 'https://google.com/search?q=beaconmail',
      }),
    });
    assert.equal(authVisitRes.status, 200);

    // Verified owner admin gets complete traffic + user analytics
    const adminOverviewRes = await fetch(`${base}/api/admin/overview?days=14`, {
      headers: { Authorization: 'Bearer fb_token_admin' },
    });
    assert.equal(adminOverviewRes.status, 200);
    const adminOverview = (await adminOverviewRes.json()) as {
      trafficTableReady: boolean;
      summary: { totalVisits: number; uniqueVisitors: number; signedInVisits: number; guestVisits: number; totalUsers: number };
      topPages: Array<{ label: string; count: number }>;
      topReferrers: Array<{ label: string; count: number }>;
      countries: Array<{ label: string; count: number }>;
      users: Array<{ uid: string; email: string; isAdmin: boolean }>;
    };
    assert.equal(adminOverview.trafficTableReady, true);
    assert.equal(adminOverview.summary.totalVisits, 2);
    assert.equal(adminOverview.summary.uniqueVisitors, 2);
    assert.equal(adminOverview.summary.guestVisits, 1);
    assert.equal(adminOverview.summary.signedInVisits, 1);
    assert.ok(adminOverview.topPages.some((p) => p.label === '/sign-in'), 'Query string stripped from visit path');
    assert.ok(adminOverview.topReferrers.some((r) => r.label === 't.co'));
    assert.ok(adminOverview.countries.some((c) => c.label === 'NG'));

    // Grant admin role to user_profile, verify they gain access, then revoke and verify 403 again
    const grantRes = await fetch(`${base}/api/admin/roles`, {
      method: 'POST',
      headers: { Authorization: 'Bearer fb_token_admin', 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetUid: 'user_profile', grant: true }),
    });
    assert.equal(grantRes.status, 200);

    const grantedStatus = (await (
      await fetch(`${base}/api/admin/status`, {
        headers: { Authorization: 'Bearer fb_token_member' },
      })
    ).json()) as { isAdmin: boolean };
    assert.equal(grantedStatus.isAdmin, true, 'Granted user must immediately see admin status');

    const revokeRes = await fetch(`${base}/api/admin/roles`, {
      method: 'POST',
      headers: { Authorization: 'Bearer fb_token_admin', 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetUid: 'user_profile', grant: false }),
    });
    assert.equal(revokeRes.status, 200);

    const revokedAdminRes = await fetch(`${base}/api/admin/overview`, {
      headers: { Authorization: 'Bearer fb_token_member' },
    });
    assert.equal(revokedAdminRes.status, 403, 'Revoked user must immediately lose admin access');

    // -----------------------------------------------------------------------
    // TEST 12: View Confidence Classification (Confirmed / Likely / Auto-view)
    // -----------------------------------------------------------------------
    // 12a. Expanded Apple MPP & generic image proxy User-Agent parsing
    const appleMppWebkit = parseUserAgent(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)'
    );
    assert.equal(appleMppWebkit.client, 'Apple Mail Privacy Proxy');
    assert.equal(appleMppWebkit.isProxy, true);

    const realSafari = parseUserAgent(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15'
    );
    assert.equal(realSafari.client, 'Apple Safari');
    assert.equal(realSafari.isProxy, false);

    const genericProxy = parseUserAgent('Camo Asset Proxy 2.3.0');
    assert.equal(genericProxy.client, 'Mail Image Proxy');
    assert.equal(genericProxy.isProxy, true);

    const sentIso = '2026-12-09T10:00:00.000Z';

    // 12b. Apple MPP open only -> Auto-view (Apple)
    const appleOnly = classifyEmailViews({
      createdAt: sentIso,
      opens: [
        {
          id: 'ev_apple_1',
          timestamp: '2026-12-09T10:05:00.000Z',
          ipHash: 'h1',
          device: 'Proxy',
          client: 'Apple Mail Privacy Proxy',
          isProxy: true,
          isSelfPreview: false,
          isTest: false,
        },
      ],
      links: [],
      replies: [],
    });
    assert.equal(appleOnly.viewConfidence, 'auto');
    assert.equal(appleOnly.viewConfidenceLabel, 'Auto-view (Apple)');
    assert.equal(appleOnly.autoPreloadCount, 1);
    assert.equal(appleOnly.appleAutoPreloadCount, 1);
    assert.equal(appleOnly.confirmedOpenCount, 0);
    assert.equal(appleOnly.likelyOpenCount, 0);
    assert.equal(
      getOpenConfidenceBadgeMeta(appleOnly.classifiedOpens[0].confidence, appleOnly.classifiedOpens[0].client).label,
      'Auto-view · Apple'
    );

    // 12c. Single Gmail Image Proxy hit 15s after send -> Auto-view (Proxy)
    const instantProxy = classifyEmailViews({
      createdAt: sentIso,
      opens: [
        {
          id: 'ev_gmail_fast',
          timestamp: '2026-12-09T10:00:15.000Z',
          ipHash: 'h2',
          device: 'Proxy',
          client: 'Gmail Image Proxy',
          isProxy: true,
          isSelfPreview: false,
          isTest: false,
        },
      ],
      links: [],
      replies: [],
    });
    assert.equal(instantProxy.viewConfidence, 'auto');
    assert.equal(instantProxy.viewConfidenceLabel, 'Auto-view (Proxy)');
    assert.equal(instantProxy.autoPreloadCount, 1);
    assert.equal(instantProxy.appleAutoPreloadCount, 0);

    // 12d. Gmail Image Proxy open 10 minutes after send -> Likely client
    const timedGmail = classifyEmailViews({
      createdAt: sentIso,
      opens: [
        {
          id: 'ev_gmail_later',
          timestamp: '2026-12-09T10:10:00.000Z',
          ipHash: 'h3',
          device: 'Proxy',
          client: 'Gmail Image Proxy',
          isProxy: true,
          isSelfPreview: false,
          isTest: false,
        },
      ],
      links: [],
      replies: [],
    });
    assert.equal(timedGmail.viewConfidence, 'likely');
    assert.equal(timedGmail.viewConfidenceLabel, 'Likely client');
    assert.equal(timedGmail.likelyOpenCount, 1);

    // 12e. Direct non-proxy open (Outlook / iOS) -> Confirmed client
    const directOpen = classifyEmailViews({
      createdAt: sentIso,
      opens: [
        {
          id: 'ev_direct_1',
          timestamp: '2026-12-09T10:04:00.000Z',
          ipHash: 'h4',
          device: 'Mobile',
          client: 'iOS Mail / Safari',
          isProxy: false,
          isSelfPreview: false,
          isTest: false,
        },
      ],
      links: [],
      replies: [],
    });
    assert.equal(directOpen.viewConfidence, 'confirmed');
    assert.equal(directOpen.viewConfidenceLabel, 'Confirmed client');
    assert.equal(directOpen.confirmedOpenCount, 1);

    // 12f. Apple MPP auto-preload + recipient link click -> upgrades overall verdict to Confirmed client
    const applePlusClick = classifyEmailViews({
      createdAt: sentIso,
      opens: appleOnly.classifiedOpens,
      links: [
        {
          id: 'lnk_1',
          token: 'ltok_1',
          label: 'Portfolio',
          destinationUrl: 'https://example.com/work',
          createdAt: sentIso,
          clicks: [
            {
              id: 'clk_1',
              timestamp: '2026-12-09T10:12:00.000Z',
              ipHash: 'h5',
              device: 'Mobile',
              client: 'iOS Mail / Safari',
            },
          ],
        },
      ],
      replies: [],
    });
    assert.equal(applePlusClick.viewConfidence, 'confirmed');
    assert.equal(applePlusClick.viewConfidenceLabel, 'Confirmed client');
    assert.equal(applePlusClick.autoPreloadCount, 1);

    console.log('ALL 12 AUDIT, REGRESSION, RELIABILITY, ADMIN RBAC & VIEW CONFIDENCE TESTS PASSED (100% GREEN)');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

runTests().catch((err) => {
  console.error('AUDIT TEST FAILED:', err);
  process.exit(1);
});
