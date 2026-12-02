import { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, KeyRound, Play, Plus, Trash2 } from 'lucide-react';
import type { ApiKeySummary, AppConfig } from '../types';
import {
  createApiKey,
  fetchApiKeys,
  revokeApiKey,
  testMuseConnectorEndpoint,
  updateAppConfig,
} from '../lib/api';
import { copyToClipboard, formatExactTimestamp } from '../lib/format';

interface MuseConnectViewProps {
  config: AppConfig;
  onConfigUpdated: () => Promise<void>;
}

export function MuseConnectView({ config, onConfigUpdated }: MuseConnectViewProps) {
  const [customBaseUrl, setCustomBaseUrl] = useState(config.customBaseUrl);
  const [ignoreSeconds, setIgnoreSeconds] = useState(config.ignoreInitialSeconds);
  const [savingConfig, setSavingConfig] = useState(false);
  const [configMsg, setConfigMsg] = useState<string | null>(null);
  const [configErr, setConfigErr] = useState<string | null>(null);

  const [keys, setKeys] = useState<ApiKeySummary[]>([]);
  const [loadingKeys, setLoadingKeys] = useState(true);
  const [newKeyName, setNewKeyName] = useState('Muse AI Personal Agent');
  const [creatingKey, setCreatingKey] = useState(false);
  const [freshSecret, setFreshSecret] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [testApiKey, setTestApiKey] = useState('');
  const [testingApi, setTestingApi] = useState(false);
  const [testOutput, setTestOutput] = useState<string | null>(null);

  useEffect(() => {
    setCustomBaseUrl(config.customBaseUrl);
    setIgnoreSeconds(config.ignoreInitialSeconds);
  }, [config.customBaseUrl, config.ignoreInitialSeconds]);

  async function loadKeys() {
    setLoadingKeys(true);
    try {
      const list = await fetchApiKeys();
      setKeys(list);
    } finally {
      setLoadingKeys(false);
    }
  }

  useEffect(() => {
    loadKeys();
  }, []);

  async function handleCopy(id: string, text: string) {
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    }
  }

  async function handleSaveConfig(e: React.FormEvent) {
    e.preventDefault();
    setSavingConfig(true);
    setConfigMsg(null);
    setConfigErr(null);
    try {
      await updateAppConfig({
        customBaseUrl: customBaseUrl.trim(),
        ignoreInitialSeconds: Number(ignoreSeconds),
      });
      await onConfigUpdated();
      setConfigMsg('Tracking endpoint settings saved.');
    } catch (err) {
      setConfigErr(err instanceof Error ? err.message : 'Failed to save configuration.');
    } finally {
      setSavingConfig(false);
    }
  }

  async function handleGenerateKey(e: React.FormEvent) {
    e.preventDefault();
    setCreatingKey(true);
    try {
      const created = await createApiKey(newKeyName.trim() || 'Muse AI Connector');
      setFreshSecret(created.secretKey);
      setTestApiKey(created.secretKey);
      await loadKeys();
    } finally {
      setCreatingKey(false);
    }
  }

  async function handleRevoke(id: string) {
    await revokeApiKey(id);
    await loadKeys();
  }

  async function handleRunConnectorTest() {
    if (!testApiKey.trim()) return;
    setTestingApi(true);
    setTestOutput(null);
    try {
      const result = await testMuseConnectorEndpoint(testApiKey.trim());
      setTestOutput(JSON.stringify(result, null, 2));
      await loadKeys();
    } catch (err) {
      setTestOutput(`Error: ${err instanceof Error ? err.message : 'Request failed'}`);
    } finally {
      setTestingApi(false);
    }
  }

  const baseUrl = config.effectiveBaseUrl;
  const openApiUrl = `${baseUrl}/api/connect/openapi.json`;

  const museMemoryRule = `Whenever I ask you to draft or send an outreach email:
1. Call POST ${baseUrl}/api/connect/create-tracker with JSON body {"recipient": "<recipient email>", "subject": "<subject>", "campaign": "<campaign name>", "links": [{"label": "<link text>", "url": "<destination url>"}]}.
2. Authenticate using header Authorization: Bearer <YOUR_BEACONMAIL_API_KEY>.
3. Embed the returned "pixelHtml" 1x1 image tag at the end of the HTML email body, and replace any CTA URLs with the returned "trackedUrl" values.
4. When I ask who viewed or clicked my emails, call GET ${baseUrl}/api/connect/stats and summarize the opened emails, view counts, and link clicks.`;

  const curlSnippet = `curl -X POST "${baseUrl}/api/connect/create-tracker" \\
  -H "Authorization: Bearer ${freshSecret || 'YOUR_BEACONMAIL_API_KEY'}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "recipient": "alex@company.com",
    "recipientName": "Alex Rivera",
    "subject": "Follow-up on our intro call",
    "campaign": "Muse AI Outreach",
    "links": [
      { "label": "View Proposal", "url": "https://example.com/proposal" }
    ]
  }'`;

  return (
    <div className="space-y-8 max-w-5xl">
      {/* 1. Public Endpoint & Grace Window Settings */}
      <section className="bg-white border border-slate-200 rounded-lg p-6">
        <div className="pb-4 border-b border-slate-200">
          <h2 className="text-base font-semibold text-slate-900">1. Public tracking server URL</h2>
          <p className="mt-1 text-xs text-slate-600 leading-relaxed">
            When recipients open your email in Gmail, Apple Mail, or Outlook, their email client loads the 1×1 pixel from this URL.
            Ensure you share or deploy this app so external email servers can reach the URL without requiring sign-in.
          </p>
        </div>

        <form onSubmit={handleSaveConfig} className="mt-5 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
            <div className="md:col-span-8">
              <label htmlFor="customBaseUrl" className="block text-xs font-medium text-slate-700 mb-1.5">
                Public base URL override (leave blank to use detected URL)
              </label>
              <input
                id="customBaseUrl"
                type="url"
                value={customBaseUrl}
                onChange={(e) => setCustomBaseUrl(e.target.value)}
                placeholder={config.detectedBaseUrl}
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                Active endpoint: <span className="font-mono text-slate-700">{baseUrl}</span>
              </p>
            </div>

            <div className="md:col-span-4">
              <label htmlFor="ignoreSeconds" className="block text-xs font-medium text-slate-700 mb-1.5">
                Ignore initial preview window (sec)
              </label>
              <input
                id="ignoreSeconds"
                type="number"
                min={0}
                max={60}
                value={ignoreSeconds}
                onChange={(e) => setIgnoreSeconds(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                Filters out instant sender previews right after pixel creation.
              </p>
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 pt-1">
            <div>
              {configMsg && <p className="text-xs font-medium text-emerald-700">{configMsg}</p>}
              {configErr && <p className="text-xs font-medium text-red-700">{configErr}</p>}
            </div>
            <button
              type="submit"
              disabled={savingConfig}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {savingConfig ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        </form>
      </section>

      {/* 2. API Keys for Muse AI Custom Connector */}
      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
        <div className="pb-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">2. Muse AI connector API keys</h2>
            <p className="mt-1 text-xs text-slate-600">
              Generate a bearer API key so Muse AI can automatically create tracking pixels and query open statistics.
              Keys are stored as one-way SHA-256 hashes on the server.
            </p>
          </div>
          <a
            href="/api/connect/openapi.json"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            OpenAPI 3.1 Schema
          </a>
        </div>

        <form onSubmit={handleGenerateKey} className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <input
            type="text"
            value={newKeyName}
            onChange={(e) => setNewKeyName(e.target.value)}
            placeholder="Key label (e.g. Muse AI Connector)"
            aria-label="API key label"
            className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
          />
          <button
            type="submit"
            disabled={creatingKey}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            {creatingKey ? 'Generating...' : 'Generate API Key'}
          </button>
        </form>

        {freshSecret && (
          <div className="bg-slate-50 border border-slate-300 rounded-md p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-slate-900">
                Copy your new API key now — it will not be shown again
              </p>
              <button
                type="button"
                onClick={() => handleCopy('fresh-key', freshSecret)}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-800 cursor-pointer"
              >
                {copiedId === 'fresh-key' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedId === 'fresh-key' ? 'Copied' : 'Copy secret'}
              </button>
            </div>
            <code className="block text-xs font-mono text-slate-900 break-all bg-white border border-slate-200 rounded-sm px-3 py-2">
              {freshSecret}
            </code>
          </div>
        )}

        {/* Existing Keys Table */}
        <div className="border border-slate-200 rounded-md overflow-hidden">
          {loadingKeys ? (
            <div className="p-4 text-xs text-slate-500">Loading keys...</div>
          ) : keys.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No API keys generated yet. Create one above to connect Muse AI via REST or OpenAPI.
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-medium">
                  <th className="py-2.5 px-4">Label</th>
                  <th className="py-2.5 px-4">Key prefix</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4">Last used</th>
                  <th className="py-2.5 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {keys.map((k) => (
                  <tr key={k.id}>
                    <td className="py-2.5 px-4 font-medium text-slate-900">{k.name}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-600">{k.prefix}••••</td>
                    <td className="py-2.5 px-4">
                      <span className={k.revoked ? 'text-red-700 font-medium' : 'text-emerald-700 font-medium'}>
                        {k.revoked ? 'Revoked' : 'Active'}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-500">
                      {k.lastUsedAt ? formatExactTimestamp(k.lastUsedAt) : 'Never'}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      {!k.revoked && (
                        <button
                          type="button"
                          onClick={() => handleRevoke(k.id)}
                          className="inline-flex items-center gap-1 text-red-700 hover:text-red-800 font-medium cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Revoke
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {/* 3. Muse AI Persistent Instruction & API Reference */}
      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-6">
        <div className="pb-4 border-b border-slate-200">
          <h2 className="text-base font-semibold text-slate-900">3. Connect directly to Muse AI</h2>
          <p className="mt-1 text-xs text-slate-600">
            Import the OpenAPI schema into Muse AI&apos;s custom API connectors, then save this instruction in Muse AI&apos;s memory so every outgoing email is automatically tracked.
          </p>
        </div>

        <div className="space-y-4">
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-semibold text-slate-800">OpenAPI connector URL</span>
              <button
                type="button"
                onClick={() => handleCopy('openapi-url', openApiUrl)}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-800 cursor-pointer"
              >
                {copiedId === 'openapi-url' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedId === 'openapi-url' ? 'Copied' : 'Copy URL'}
              </button>
            </div>
            <code className="block p-3 bg-slate-50 border border-slate-200 rounded-md text-xs font-mono text-slate-800 break-all">
              {openApiUrl}
            </code>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-semibold text-slate-800">
                Muse AI persistent memory instruction
              </span>
              <button
                type="button"
                onClick={() => handleCopy('muse-rule', museMemoryRule)}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-800 cursor-pointer"
              >
                {copiedId === 'muse-rule' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedId === 'muse-rule' ? 'Copied' : 'Copy instruction'}
              </button>
            </div>
            <pre className="p-3.5 bg-slate-50 border border-slate-200 rounded-md text-xs font-mono text-slate-800 whitespace-pre-wrap break-all leading-relaxed">
              {museMemoryRule}
            </pre>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-semibold text-slate-800">HTTP example (Create Tracker)</span>
              <button
                type="button"
                onClick={() => handleCopy('curl', curlSnippet)}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-800 cursor-pointer"
              >
                {copiedId === 'curl' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedId === 'curl' ? 'Copied' : 'Copy cURL'}
              </button>
            </div>
            <pre className="p-3.5 bg-slate-50 border border-slate-200 rounded-md text-xs font-mono text-slate-800 overflow-x-auto leading-relaxed">
              {curlSnippet}
            </pre>
          </div>
        </div>

        {/* Live Connector Tester */}
        <div className="pt-5 border-t border-slate-200 space-y-3">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-slate-500" />
            <h3 className="text-sm font-semibold text-slate-900">Verify connector authentication</h3>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="password"
              value={testApiKey}
              onChange={(e) => setTestApiKey(e.target.value)}
              placeholder="Paste a generated bm_live_... API key to test GET /api/connect/stats"
              aria-label="API key to test"
              className="flex-1 px-3 py-2 text-xs font-mono border border-slate-300 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            />
            <button
              type="button"
              disabled={testingApi || !testApiKey.trim()}
              onClick={handleRunConnectorTest}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              {testingApi ? 'Testing...' : 'Test Endpoint'}
            </button>
          </div>
          {testOutput && (
            <pre className="p-3.5 bg-slate-50 border border-slate-200 rounded-md text-xs font-mono text-slate-800 overflow-x-auto max-h-56">
              {testOutput}
            </pre>
          )}
        </div>
      </section>

      {/* 4. Honest Tracking Accuracy Guide */}
      <section className="bg-white border border-slate-200 rounded-lg p-6">
        <h2 className="text-base font-semibold text-slate-900">4. Accuracy notes for Gmail &amp; Apple Mail</h2>
        <div className="mt-4 grid grid-cols-1 md:grid-cols-3 gap-6 text-xs text-slate-600 leading-relaxed">
          <div>
            <p className="font-semibold text-slate-900">Gmail Image Proxy</p>
            <p className="mt-1">
              Gmail caches images through GoogleImageProxy when the recipient opens the email. BeaconMail detects this user agent and marks it transparently as an image proxy open.
            </p>
          </div>
          <div>
            <p className="font-semibold text-slate-900">Apple Mail Privacy Protection</p>
            <p className="mt-1">
              Apple Mail may pre-load tracking pixels in the background. BeaconMail flags suspected proxy prefetches so you can distinguish proxy loads from direct client opens.
            </p>
          </div>
          <div>
            <p className="font-semibold text-slate-900">Pair with Tracked Links</p>
            <p className="mt-1">
              Adding at least one tracked link (such as a calendar or proposal link) gives you a 100% reliable signal of genuine recipient interest regardless of image blocking.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
