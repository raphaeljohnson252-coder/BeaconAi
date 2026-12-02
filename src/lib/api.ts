import type {
  ApiKeySummary,
  AppConfig,
  CreatedApiKeyResponse,
  DashboardPayload,
  TrackedEmailComputed,
} from '../types';

async function parseJson<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message =
      typeof (data as { error?: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `Request failed (${res.status})`;
    throw new Error(message);
  }
  return data as T;
}

export async function fetchDashboard(): Promise<DashboardPayload> {
  const res = await fetch('/api/dashboard', { cache: 'no-store' });
  return parseJson<DashboardPayload>(res);
}

export async function updateAppConfig(payload: {
  customBaseUrl?: string;
  ignoreInitialSeconds?: number;
}): Promise<AppConfig> {
  const res = await fetch('/api/config', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJson<AppConfig>(res);
}

export async function createTracker(payload: {
  recipient: string;
  recipientName?: string;
  subject: string;
  campaign?: string;
  notes?: string;
  links?: Array<{ label: string; url: string }>;
}): Promise<TrackedEmailComputed> {
  const res = await fetch('/api/emails', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJson<TrackedEmailComputed>(res);
}

export async function createBatchTrackers(payload: {
  recipients: Array<{ recipient: string; recipientName?: string; subject?: string }>;
  subject: string;
  campaign?: string;
  links?: Array<{ label: string; url: string }>;
}): Promise<{ count: number; emails: TrackedEmailComputed[] }> {
  const res = await fetch('/api/emails/batch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJson<{ count: number; emails: TrackedEmailComputed[] }>(res);
}

export async function deleteTracker(id: string): Promise<void> {
  const res = await fetch(`/api/emails/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    await parseJson(res);
  }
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

export async function fetchApiKeys(): Promise<ApiKeySummary[]> {
  const res = await fetch('/api/keys', { cache: 'no-store' });
  const data = await parseJson<{ keys: ApiKeySummary[] }>(res);
  return data.keys;
}

export async function createApiKey(name: string): Promise<CreatedApiKeyResponse> {
  const res = await fetch('/api/keys', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  return parseJson<CreatedApiKeyResponse>(res);
}

export async function revokeApiKey(id: string): Promise<void> {
  const res = await fetch(`/api/keys/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    await parseJson(res);
  }
}

export async function testMuseConnectorEndpoint(apiKey: string): Promise<unknown> {
  const res = await fetch('/api/connect/stats?limit=5', {
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
    cache: 'no-store',
  });
  return parseJson<unknown>(res);
}
