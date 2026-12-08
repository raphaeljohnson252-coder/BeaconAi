import type { User } from 'firebase/auth';
import type { AdminOverviewPayload, ApiKeySummary, CreatedApiKeyResponse } from '../types';
import type { StoredEmailDoc, StoredEventDoc, UserProfileRecord } from './firestoreStore';

export type StorageBackend = 'supabase' | 'firestore';

export interface ServerInfoResponse {
  detectedBaseUrl: string;
  storageBackend: StorageBackend;
}

const LAST_BACKEND_STORAGE_KEY = 'beaconmail-storage-backend';

function readRememberedBackend(): StorageBackend {
  try {
    const saved = localStorage.getItem(LAST_BACKEND_STORAGE_KEY);
    if (saved === 'supabase' || saved === 'firestore') return saved;
  } catch {
    // Ignore storage errors
  }
  return 'firestore';
}

export async function fetchServerInfo(): Promise<ServerInfoResponse> {
  const retryDelaysMs = [0, 350, 900];
  for (const delay of retryDelaysMs) {
    if (delay > 0) {
      await new Promise((r) => setTimeout(r, delay));
    }
    try {
      const res = await fetch(`/api/server-info?_t=${Date.now()}`, { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as { detectedBaseUrl?: string; storageBackend?: string };
        const backend: StorageBackend =
          data.storageBackend === 'supabase' ? 'supabase' : 'firestore';
        try {
          localStorage.setItem(LAST_BACKEND_STORAGE_KEY, backend);
        } catch {
          // Ignore storage errors
        }
        return {
          detectedBaseUrl:
            data.detectedBaseUrl ||
            (typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000'),
          storageBackend: backend,
        };
      }
    } catch {
      // Retry on transient cold-start or network errors
    }
  }
  return {
    detectedBaseUrl: typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000',
    storageBackend: readRememberedBackend(),
  };
}

export async function registerSenderShield(uid: string): Promise<{ ipHash: string | null }> {
  try {
    const res = await fetch('/api/sender-shield', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      cache: 'no-store',
      body: JSON.stringify({ uid }),
    });
    if (res.ok) {
      const data = (await res.json()) as { ipHash?: string };
      return { ipHash: typeof data.ipHash === 'string' ? data.ipHash : null };
    }
  } catch {
    // Ignore network errors for optional sender shield
  }
  return { ipHash: null };
}

export async function triggerTestOpen(token: string): Promise<void> {
  const cacheBust = Date.now();
  const res = await fetch(`/i/${encodeURIComponent(token)}.png?test=1&cb=${cacheBust}`, {
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error('Failed to fire tracking pixel.');
  }
}

export async function testMuseConnectorEndpoint(apiKey: string): Promise<unknown> {
  const res = await fetch('/api/connect/stats?limit=5', {
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
    cache: 'no-store',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg =
      typeof (data as { error?: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `Request failed (${res.status})`;
    throw new Error(msg);
  }
  return data;
}

// =========================================================================
// Authenticated Supabase Workspace API Helpers (Bearer Firebase ID Token)
// =========================================================================
async function workspaceFetch<T>(
  user: User,
  path: string,
  options: { method?: string; body?: unknown } = {}
): Promise<T> {
  let forceRefreshToken = false;
  let lastError: Error | null = null;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const idToken = await user.getIdToken(forceRefreshToken);
      const headers: Record<string, string> = {
        Authorization: `Bearer ${idToken}`,
      };
      if (options.body !== undefined) {
        headers['Content-Type'] = 'application/json';
      }
      const res = await fetch(path, {
        method: options.method || 'GET',
        headers,
        cache: 'no-store',
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      });

      // Automatically force-refresh the Firebase ID token once if the server returns 401
      if (res.status === 401 && attempt === 0) {
        forceRefreshToken = true;
        continue;
      }

      // Retry transient serverless cold-start / upstream gateway errors once
      if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt === 0) {
        await new Promise((r) => setTimeout(r, 350));
        continue;
      }

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg =
          typeof (data as { error?: unknown }).error === 'string'
            ? (data as { error: string }).error
            : `Request failed (${res.status})`;
        throw new Error(msg);
      }
      return data as T;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error('Network request failed.');
      if (attempt === 0 && !forceRefreshToken) {
        await new Promise((r) => setTimeout(r, 350));
        continue;
      }
      throw lastError;
    }
  }
  throw lastError || new Error('Workspace request failed.');
}

export interface WorkspaceBootstrapPayload {
  profile: UserProfileRecord;
  emails: StoredEmailDoc[];
  events: StoredEventDoc[];
  apiKeys: ApiKeySummary[];
  isAdmin?: boolean;
}

export async function workspaceBootstrap(user: User): Promise<WorkspaceBootstrapPayload> {
  return workspaceFetch<WorkspaceBootstrapPayload>(
    user,
    `/api/workspace/bootstrap?_t=${Date.now()}`
  );
}

export async function workspaceSaveConfig(
  user: User,
  updates: { customBaseUrl?: string; ignoreInitialSeconds?: number }
): Promise<void> {
  await workspaceFetch<{ ok: boolean }>(user, '/api/workspace/config', {
    method: 'PATCH',
    body: updates,
  });
}

export async function workspaceCreateTracker(
  user: User,
  input: {
    recipient: string;
    recipientName?: string;
    subject: string;
    campaign?: string;
    notes?: string;
    links?: Array<{ label?: string; url: string }>;
    source?: 'dashboard' | 'batch-csv';
    ignoreInitialSeconds?: number;
    connectorKeyHash?: string;
  }
): Promise<StoredEmailDoc> {
  const res = await workspaceFetch<{ emails: StoredEmailDoc[] }>(user, '/api/workspace/trackers', {
    method: 'POST',
    body: input,
  });
  if (!res.emails?.[0]) {
    throw new Error('Failed to create tracker.');
  }
  return res.emails[0];
}

export async function workspaceCreateBatchTrackers(
  user: User,
  input: {
    recipients: Array<{ recipient: string; recipientName?: string; subject?: string }>;
    subject: string;
    campaign?: string;
    links?: Array<{ label: string; url: string }>;
    ignoreInitialSeconds?: number;
    connectorKeyHash?: string;
  }
): Promise<StoredEmailDoc[]> {
  const res = await workspaceFetch<{ emails: StoredEmailDoc[] }>(user, '/api/workspace/trackers', {
    method: 'POST',
    body: input,
  });
  return res.emails || [];
}

export async function workspaceDeleteTracker(user: User, id: string): Promise<void> {
  await workspaceFetch<{ ok: boolean }>(user, `/api/workspace/trackers/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function workspaceDeleteEvent(user: User, id: string): Promise<void> {
  await workspaceFetch<{ ok: boolean }>(user, `/api/workspace/events/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function workspaceGenerateKey(user: User, name: string): Promise<CreatedApiKeyResponse> {
  return workspaceFetch<CreatedApiKeyResponse>(user, '/api/workspace/keys', {
    method: 'POST',
    body: { name },
  });
}

export async function workspaceRevokeKey(user: User, keyHash: string): Promise<void> {
  await workspaceFetch<{ ok: boolean }>(user, `/api/workspace/keys/${encodeURIComponent(keyHash)}`, {
    method: 'DELETE',
  });
}

// =========================================================================
// Website Traffic Telemetry & Private Admin Analytics Helpers
// =========================================================================
const VISITOR_ID_STORAGE_KEY = 'beaconmail-visitor-id';
const recentVisitDedup = new Map<string, number>();

function getOrCreateVisitorId(): string {
  try {
    const saved = localStorage.getItem(VISITOR_ID_STORAGE_KEY);
    if (saved && /^[a-zA-Z0-9_-]{4,64}$/.test(saved)) {
      return saved;
    }
    const bytes = new Uint8Array(9);
    crypto.getRandomValues(bytes);
    const id = `v_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
    localStorage.setItem(VISITOR_ID_STORAGE_KEY, id);
    return id;
  } catch {
    return `v_${Date.now().toString(36)}`;
  }
}

export async function recordSiteVisit(path: string, user?: User | null): Promise<void> {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const dedupKey = `${user?.uid || 'guest'}:${normalizedPath}`;
  const now = Date.now();
  const lastSent = recentVisitDedup.get(dedupKey) || 0;
  if (now - lastSent < 10_000) return;
  recentVisitDedup.set(dedupKey, now);

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (user) {
      try {
        const idToken = await user.getIdToken();
        if (idToken) {
          headers.Authorization = `Bearer ${idToken}`;
        }
      } catch {
        // Record anonymous visit if token retrieval fails
      }
    }
    await fetch('/api/analytics/visit', {
      method: 'POST',
      headers,
      cache: 'no-store',
      keepalive: true,
      body: JSON.stringify({
        visitorId: getOrCreateVisitorId(),
        path: normalizedPath,
        referrer: typeof document !== 'undefined' ? document.referrer || '' : '',
      }),
    });
  } catch {
    // Non-blocking background analytics
  }
}

export async function fetchAdminStatus(user: User): Promise<{ isAdmin: boolean; isBootstrap: boolean }> {
  try {
    return await workspaceFetch<{ isAdmin: boolean; isBootstrap: boolean }>(
      user,
      `/api/admin/status?_t=${Date.now()}`
    );
  } catch {
    return { isAdmin: false, isBootstrap: false };
  }
}

export async function fetchAdminOverview(user: User, days: 7 | 14 | 30): Promise<AdminOverviewPayload> {
  return workspaceFetch<AdminOverviewPayload>(
    user,
    `/api/admin/overview?days=${days}&_t=${Date.now()}`
  );
}

export async function updateAdminRole(user: User, targetUid: string, grant: boolean): Promise<void> {
  await workspaceFetch<{ ok: boolean }>(user, '/api/admin/roles', {
    method: 'POST',
    body: { targetUid, grant },
  });
}
