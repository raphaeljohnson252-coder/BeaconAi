export async function fetchServerInfo(): Promise<{ detectedBaseUrl: string }> {
  try {
    const res = await fetch('/api/server-info', { cache: 'no-store' });
    if (res.ok) {
      const data = (await res.json()) as { detectedBaseUrl?: string };
      if (data.detectedBaseUrl) {
        return { detectedBaseUrl: data.detectedBaseUrl };
      }
    }
  } catch {
    // Fallback to window origin
  }
  return {
    detectedBaseUrl: typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000',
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
