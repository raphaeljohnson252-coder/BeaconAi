import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  KeyRound,
  Play,
  Plus,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { ApiKeySummary, AppConfig, CreatedApiKeyResponse } from '../types';
import { testMuseConnectorEndpoint } from '../lib/api';
import { copyToClipboard, formatExactTimestamp } from '../lib/format';

interface MuseConnectViewProps {
  config: AppConfig;
  keys: ApiKeySummary[];
  onSaveConfig: (cfg: { customBaseUrl: string; ignoreInitialSeconds: number }) => Promise<void>;
  onToggleSafeMode: (enabled: boolean) => Promise<void>;
  onGenerateKey: (name: string) => Promise<CreatedApiKeyResponse>;
  onRevokeKey: (keyHash: string) => Promise<void>;
}

type IntegrationTab = 'prompt' | 'openapi' | 'curl';

function isSharedVercelHost(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host.endsWith('.vercel.app') || host === 'localhost' || host === '127.0.0.1';
  } catch {
    return url.includes('.vercel.app');
  }
}

export function MuseConnectView({
  config,
  keys,
  onSaveConfig,
  onToggleSafeMode,
  onGenerateKey,
  onRevokeKey,
}: MuseConnectViewProps) {
  const [customBaseUrl, setCustomBaseUrl] = useState(config.customBaseUrl);
  const [ignoreSeconds, setIgnoreSeconds] = useState(config.ignoreInitialSeconds);
  const [savingConfig, setSavingConfig] = useState(false);
  const [togglingSafeMode, setTogglingSafeMode] = useState(false);
  const [configMsg, setConfigMsg] = useState<string | null>(null);
  const [configErr, setConfigErr] = useState<string | null>(null);

  const [newKeyName, setNewKeyName] = useState('Muse AI Personal Agent');
  const [creatingKey, setCreatingKey] = useState(false);
  const [keyErr, setKeyErr] = useState<string | null>(null);
  const [freshSecret, setFreshSecret] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [integrationTab, setIntegrationTab] = useState<IntegrationTab>('prompt');
  const [testApiKey, setTestApiKey] = useState('');
  const [testingApi, setTestingApi] = useState(false);
  const [testOutput, setTestOutput] = useState<string | null>(null);

  useEffect(() => {
    setCustomBaseUrl(config.customBaseUrl);
    setIgnoreSeconds(config.ignoreInitialSeconds);
  }, [config.customBaseUrl, config.ignoreInitialSeconds]);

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
      await onSaveConfig({
        customBaseUrl: customBaseUrl.trim(),
        ignoreInitialSeconds: Number(ignoreSeconds),
      });
      setConfigMsg('Saved. Muse AI automatically uses these settings on the next tracked email — no new API key required.');
    } catch (err) {
      setConfigErr(err instanceof Error ? err.message : 'Failed to save configuration.');
    } finally {
      setSavingConfig(false);
    }
  }

  async function handleSwitchSafeMode(enableSafe: boolean) {
    if (togglingSafeMode || enableSafe === config.safeNoPixelMode) return;
    setTogglingSafeMode(true);
    setConfigMsg(null);
    setConfigErr(null);
    try {
      await onToggleSafeMode(enableSafe);
      setConfigMsg(
        enableSafe
          ? 'Safe Delivery Mode enabled. Muse AI now logs every sent email with zero pixel and unwrapped links — no new API key needed.'
          : 'Stealth 2×2 PNG tracking re-enabled for your existing Muse AI connection.'
      );
    } catch (err) {
      setConfigErr(err instanceof Error ? err.message : 'Failed to switch delivery mode.');
    } finally {
      setTogglingSafeMode(false);
    }
  }

  async function handleGenerateKey(e: React.FormEvent) {
    e.preventDefault();
    setCreatingKey(true);
    setKeyErr(null);
    try {
      const created = await onGenerateKey(newKeyName.trim() || 'Muse AI Connector');
      setFreshSecret(created.secretKey);
      setTestApiKey(created.secretKey);
    } catch (err) {
      setKeyErr(err instanceof Error ? err.message : 'Failed to generate API key.');
    } finally {
      setCreatingKey(false);
    }
  }

  async function handleRevoke(id: string) {
    setKeyErr(null);
    try {
      await onRevokeKey(id);
    } catch (err) {
      setKeyErr(err instanceof Error ? err.message : 'Failed to revoke API key.');
    }
  }

  async function handleRunConnectorTest() {
    if (!testApiKey.trim()) return;
    setTestingApi(true);
    setTestOutput(null);
    try {
      const result = await testMuseConnectorEndpoint(testApiKey.trim());
      setTestOutput(JSON.stringify(result, null, 2));
    } catch (err) {
      setTestOutput(`Error: ${err instanceof Error ? err.message : 'Request failed'}`);
    } finally {
      setTestingApi(false);
    }
  }

  const baseUrl = config.effectiveBaseUrl;
  const openApiUrl = `${baseUrl}/api/connect/openapi.json`;
  const usingSharedHost = isSharedVercelHost(baseUrl);

  const museMemoryRule = `Whenever I ask you to draft or send an outreach email:
1. Call POST ${baseUrl}/api/connect/create-tracker with JSON body {"recipient": "<recipient email>", "subject": "<subject>", "campaign": "<campaign name>", "links": [{"label": "<link text>", "url": "<destination url>"}]}.
2. Authenticate using header Authorization: Bearer <YOUR_BEACONMAIL_API_KEY>.
3. Embed the returned "pixelHtml" verbatim at the bottom of the HTML email body, and replace any CTA URLs with the returned "trackedUrl" values.
4. When I ask who viewed or clicked my emails, call GET ${baseUrl}/api/connect/stats and summarize the opened emails, view counts, and link clicks.`;

  const curlSnippet = `curl -X POST "${baseUrl}/api/connect/create-tracker" \\
  -H "Authorization: Bearer ${freshSecret || 'YOUR_BEACONMAIL_API_KEY'}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "recipient": "alex@company.com",
    "recipientName": "Alex Rivera",
    "subject": "Follow-up on our intro call",
    "campaign": "Muse AI Outreach"
  }'`;

  return (
    <div className="space-y-6 max-w-5xl">
      <div>
        <h2 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
          Muse AI &amp; tracking settings
        </h2>
        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
          Manage your custom tracking domain, personal connector API keys, and OpenAPI schema.
        </p>
      </div>

      {/* 1. Deliverability, Safe Delivery Mode & Custom Tracking Domain */}
      <section className="surface-card rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="pb-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              1. Deliverability, tracking mode &amp; custom domain
            </h2>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Changes here apply immediately to your existing Muse AI API key — no key rotation or reconnect required.
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 whitespace-nowrap shrink-0">
            <ShieldCheck className="w-4 h-4" />
            {config.safeNoPixelMode ? 'Safe Mode (No Pixel)' : 'Stealth PNG active'}
          </span>
        </div>

        {/* 1-Click Delivery Mode Switch */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            disabled={togglingSafeMode}
            aria-pressed={!config.safeNoPixelMode}
            onClick={() => void handleSwitchSafeMode(false)}
            className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer disabled:opacity-60 ${
              !config.safeNoPixelMode
                ? 'bg-blue-50/70 dark:bg-blue-500/10 border-blue-300 dark:border-blue-500/50'
                : 'bg-slate-50/70 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900 dark:text-white">Stealth 2×2 PNG Pixel</span>
              {!config.safeNoPixelMode && (
                <span className="text-[11px] font-medium text-blue-700 dark:text-blue-400">Active</span>
              )}
            </div>
            <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
              Tracks opens, link clicks, shifts, and Gmail replies. Pair with a custom subdomain below to avoid shared{' '}
              <span className="font-mono">vercel.app</span> filters.
            </p>
          </button>

          <button
            type="button"
            disabled={togglingSafeMode}
            aria-pressed={config.safeNoPixelMode}
            onClick={() => void handleSwitchSafeMode(true)}
            className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer disabled:opacity-60 ${
              config.safeNoPixelMode
                ? 'bg-emerald-50/80 dark:bg-emerald-500/10 border-emerald-300 dark:border-emerald-500/50'
                : 'bg-slate-50/70 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900 dark:text-white">
                Safe Delivery Mode (No Pixel)
              </span>
              {config.safeNoPixelMode && (
                <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">Active</span>
              )}
            </div>
            <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
              Stops tracking-triggered Gmail blocks immediately for free — no domain purchase needed. Still tracks
              sends, Lagos Day/Night shifts, bounces, and Gmail replies.
            </p>
          </button>
        </div>

        {/* Deliverability notice */}
        {config.safeNoPixelMode ? (
          <div className="flex items-start gap-2.5 text-xs text-emerald-800 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 rounded-lg px-3.5 py-3 leading-relaxed">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              <span className="font-semibold">Safe Delivery Mode is active.</span> Muse AI still calls your existing
              endpoint, but receives an empty pixel and clean unwrapped links so Gmail treats every message like a
              plain personal email. Add a custom subdomain below anytime if you want pixel open-tracking back.
            </span>
          </div>
        ) : usingSharedHost ? (
          <div className="flex items-start gap-3 bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/70 rounded-lg p-4 text-xs text-amber-950 dark:text-amber-100">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-1.5 leading-relaxed">
              <p className="font-semibold">
                Team emails getting blocked? Two ways to fix shared <span className="font-mono">vercel.app</span> limits
              </p>
              <p className="text-amber-900/90 dark:text-amber-200/90">
                When multiple team members send cold outreach embedding the same shared{' '}
                <span className="font-mono">*.vercel.app</span> URL, Gmail &amp; Microsoft 365 can flag the link footprint
                and trigger daily sending limits. Choose either fix:
              </p>
              <ol className="list-decimal list-inside space-y-0.5 text-amber-900 dark:text-amber-200">
                <li>
                  <span className="font-semibold">Free &amp; instant:</span> Switch to{' '}
                  <span className="font-semibold">Safe Delivery Mode (No Pixel)</span> above — eliminates blocks right
                  away while keeping send counts, Day/Night shifts, and Gmail reply tracking.
                </li>
                <li>
                  <span className="font-semibold">Keep open-tracking:</span> Point any subdomain you own (e.g.{' '}
                  <span className="font-mono">img.yourdomain.com</span>) to Vercel via CNAME, paste it below, and click{' '}
                  <span className="font-semibold">Save Settings</span>.
                </li>
              </ol>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-400 bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 rounded-lg px-3.5 py-2.5">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>
              Custom tracking domain <span className="font-mono font-medium">{baseUrl}</span> is active for all Muse AI and dashboard trackers.
            </span>
          </div>
        )}

        <form onSubmit={handleSaveConfig} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
            <div className="md:col-span-8">
              <label htmlFor="customBaseUrl" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Custom tracking domain (optional — leave blank for default)
              </label>
              <input
                id="customBaseUrl"
                type="url"
                value={customBaseUrl}
                onChange={(e) => setCustomBaseUrl(e.target.value)}
                placeholder="https://img.yourdomain.com"
                className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700 dark:focus:border-blue-500"
              />
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                {config.safeNoPixelMode
                  ? 'Saving a custom domain automatically enables Stealth 2×2 PNG tracking on that domain.'
                  : <>Active pixel host: <span className="font-mono text-slate-700 dark:text-slate-300">{baseUrl}</span></>}
              </p>
            </div>

            <div className="md:col-span-4">
              <label htmlFor="ignoreSeconds" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Ignore initial preview window (sec)
              </label>
              <input
                id="ignoreSeconds"
                type="number"
                min={0}
                max={60}
                value={ignoreSeconds}
                onChange={(e) => setIgnoreSeconds(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700 dark:focus:border-blue-500"
              />
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                Applied automatically to Muse AI &amp; dashboard sends to block instant post-send views.
              </p>
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 pt-1">
            <div className="min-w-0">
              {configMsg && <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">{configMsg}</p>}
              {configErr && <p className="text-xs font-medium text-red-700 dark:text-red-400">{configErr}</p>}
            </div>
            <button
              type="submit"
              disabled={savingConfig}
              className="btn-primary-polish px-4 py-2 text-xs font-medium text-white disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
            >
              {savingConfig ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        </form>
      </section>

      {/* 2. API Keys for Muse AI Custom Connector */}
      <section className="surface-card rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="pb-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">2. Muse AI connector API keys</h2>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              Existing keys continue working seamlessly across all updates. Keys are stored as one-way SHA-256 hashes.
            </p>
          </div>
          <a
            href="/api/connect/openapi.json"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            OpenAPI 3.1 Schema
          </a>
        </div>

        <form onSubmit={handleGenerateKey} className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <input
            type="text"
            value={newKeyName}
            onChange={(e) => setNewKeyName(e.target.value)}
            placeholder="Key label (e.g. Muse AI Connector)"
            aria-label="API key label"
            className="flex-1 px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700 dark:focus:border-blue-500"
          />
          <button
            type="submit"
            disabled={creatingKey}
            className="btn-primary-polish inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            {creatingKey ? 'Generating...' : 'Generate API Key'}
          </button>
        </form>

        {freshSecret && (
          <div className="bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-slate-900 dark:text-white">
                Copy your new API key now — it will not be shown again
              </p>
              <button
                type="button"
                onClick={() => handleCopy('fresh-key', freshSecret)}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 cursor-pointer"
              >
                {copiedId === 'fresh-key' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedId === 'fresh-key' ? 'Copied' : 'Copy secret'}
              </button>
            </div>
            <code className="block text-xs font-mono text-slate-900 dark:text-slate-100 break-all bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-sm px-3 py-2">
              {freshSecret}
            </code>
          </div>
        )}

        {keyErr && (
          <p role="alert" className="text-xs font-medium text-red-700 dark:text-red-400">
            {keyErr}
          </p>
        )}

        <div className="border border-slate-200 dark:border-slate-800 rounded-md overflow-x-auto">
          {keys.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
              No API keys generated yet. Create one above to connect Muse AI via REST or OpenAPI.
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400 font-semibold">
                  <th className="py-2.5 px-4">Label</th>
                  <th className="py-2.5 px-4">Prefix</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4">Last used</th>
                  <th className="py-2.5 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {keys.map((k) => (
                  <tr key={k.id}>
                    <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100">{k.name}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-600 dark:text-slate-400">{k.prefix}••••</td>
                    <td className="py-2.5 px-4">
                      <span
                        className={
                          k.revoked
                            ? 'text-red-700 dark:text-red-400 font-medium'
                            : 'text-emerald-700 dark:text-emerald-400 font-medium'
                        }
                      >
                        {k.revoked ? 'Revoked' : 'Active'}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {k.lastUsedAt ? formatExactTimestamp(k.lastUsedAt) : 'Never'}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      {!k.revoked && (
                        <button
                          type="button"
                          onClick={() => handleRevoke(k.id)}
                          className="inline-flex items-center gap-1 text-red-700 dark:text-red-400 hover:text-red-800 dark:hover:text-red-300 font-medium cursor-pointer"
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

      {/* 3. Tabbed Muse AI Setup & Endpoint Verifier */}
      <section className="surface-card rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="pb-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">3. Muse AI integration reference</h2>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              Already connected? You don&apos;t need to re-import anything — endpoints and payloads remain 100% compatible.
            </p>
          </div>
          <div
            role="tablist"
            aria-label="Integration snippet type"
            className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg self-start"
          >
            {(
              [
                { id: 'prompt', label: 'Muse Prompt' },
                { id: 'openapi', label: 'OpenAPI URL' },
                { id: 'curl', label: 'cURL' },
              ] as const
            ).map((tab) => {
              const active = integrationTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setIntegrationTab(tab.id)}
                  className={`relative px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'text-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="museTabActiveBg"
                      transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                      className="absolute inset-0 bg-white dark:bg-slate-900 rounded-md shadow-xs pointer-events-none"
                    />
                  )}
                  <span className="relative z-10">{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {integrationTab === 'prompt' && (
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Muse AI persistent memory instruction
              </span>
              <button
                type="button"
                onClick={() => handleCopy('muse-rule', museMemoryRule)}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 cursor-pointer"
              >
                {copiedId === 'muse-rule' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedId === 'muse-rule' ? 'Copied' : 'Copy instruction'}
              </button>
            </div>
            <pre className="p-3.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-xs font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-all leading-relaxed">
              {museMemoryRule}
            </pre>
          </div>
        )}

        {integrationTab === 'openapi' && (
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">OpenAPI 3.1 schema URL</span>
              <button
                type="button"
                onClick={() => handleCopy('openapi-url', openApiUrl)}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 cursor-pointer"
              >
                {copiedId === 'openapi-url' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedId === 'openapi-url' ? 'Copied' : 'Copy URL'}
              </button>
            </div>
            <code className="block p-3.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-xs font-mono text-slate-800 dark:text-slate-200 break-all">
              {openApiUrl}
            </code>
          </div>
        )}

        {integrationTab === 'curl' && (
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                POST /api/connect/create-tracker
              </span>
              <button
                type="button"
                onClick={() => handleCopy('curl', curlSnippet)}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 cursor-pointer"
              >
                {copiedId === 'curl' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedId === 'curl' ? 'Copied' : 'Copy cURL'}
              </button>
            </div>
            <pre className="p-3.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-xs font-mono text-slate-800 dark:text-slate-200 overflow-x-auto leading-relaxed">
              {curlSnippet}
            </pre>
          </div>
        )}

        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
          <div className="flex items-center gap-2">
            <KeyRound className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
            <h3 className="text-xs font-semibold text-slate-900 dark:text-white">Test connector authentication</h3>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="password"
              value={testApiKey}
              onChange={(e) => setTestApiKey(e.target.value)}
              placeholder="Paste a bm_live_... API key to verify GET /api/connect/stats"
              aria-label="API key to test"
              className="flex-1 px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700 dark:focus:border-blue-500"
            />
            <button
              type="button"
              disabled={testingApi || !testApiKey.trim()}
              onClick={handleRunConnectorTest}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              {testingApi ? 'Testing...' : 'Test Endpoint'}
            </button>
          </div>
          {testOutput && (
            <pre className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-xs font-mono text-slate-800 dark:text-slate-200 overflow-x-auto max-h-48">
              {testOutput}
            </pre>
          )}
        </div>
      </section>

      {/* 4. Deliverability & Mail Client Reference */}
      <section className="surface-card rounded-2xl p-5 sm:p-6">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
          4. Deliverability &amp; mail client accuracy
        </h2>
        <div className="mt-3.5 grid grid-cols-1 md:grid-cols-3 gap-5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
          <div>
            <p className="font-semibold text-slate-900 dark:text-slate-100">Microsoft 365 &amp; Spam Filters</p>
            <p className="mt-1">
              BeaconMail avoids <span className="font-mono">display:none</span>, <span className="font-mono">opacity:0</span>, and{' '}
              <span className="font-mono">1×1 .gif</span> spy-pixel signatures. Pairing with a custom tracking subdomain gives the strongest inbox placement.
            </p>
          </div>
          <div>
            <p className="font-semibold text-slate-900 dark:text-slate-100">Gmail Image Proxy</p>
            <p className="mt-1">
              Gmail fetches images via GoogleImageProxy when recipients open your message. BeaconMail identifies proxy opens transparently.
            </p>
          </div>
          <div>
            <p className="font-semibold text-slate-900 dark:text-slate-100">Apple Mail Privacy Protection</p>
            <p className="mt-1">
              Apple Mail may prefetch images in the background. Pair with a tracked link or Gmail reply sync for 100% verified engagement.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
