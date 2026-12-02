import type { User } from 'firebase/auth';
import type { ApiKeySummary, CreatedApiKeyResponse } from '../types';
import type { StoredEmailDoc, StoredEventDoc, UserProfileRecord } from './firestoreStore';

export type StorageBackend = 'supabase' | 'firestore';

export interface ServerInfoResponse {
  detectedBaseUrl: string;
  storageBackend: StorageBackend;
}

export async function fetchServerInfo(): Promise<ServerInfoResponse> {
  try {
    const res = await fetch('/api/server-info', { cache: 'no-store' });
    if (res.ok) {
      const data = (await res.json()) as { detectedBaseUrl?: string; storageBackend?: string };
      return {
        detectedBaseUrl:
          data.detectedBaseUrl ||
          (typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000'),
        storageBackend: data.storageBackend === 'supabase' ? 'supabase' : 'firestore',
      };
    }
  } catch {
    // Fallback to window origin
  }
  return {
    detectedBaseUrl: typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000',
    storageBackend: 'firestore',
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
  const res = await fetch(`/t/${encodeURIComponent(token)}.gif?test=1&cb=${cacheBust}`, {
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
  const idToken = await user.getIdToken();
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
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg =
      typeof (data as { error?: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `Request failed (${res.status})`;
    throw new Error(msg);
  }
  return data as T;
}

export interface WorkspaceBootstrapPayload {
  profile: UserProfileRecord;
  emails: StoredEmailDoc[];
  events: StoredEventDoc[];
  apiKeys: ApiKeySummary[];
}

export async function workspaceBootstrap(user: User): Promise<WorkspaceBootstrapPayload> {
  return workspaceFetch<WorkspaceBootstrapPayload>(user, '/api/workspace/bootstrap');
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
