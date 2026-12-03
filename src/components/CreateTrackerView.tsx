import { useState } from 'react';
import { Check, Copy, Download, Plus, Trash2, Zap } from 'lucide-react';
import type { TrackedEmailComputed } from '../types';
import { copyToClipboard } from '../lib/format';

interface SingleTrackerInput {
  recipient: string;
  recipientName?: string;
  subject: string;
  campaign?: string;
  notes?: string;
  links?: Array<{ label: string; url: string }>;
}

interface BatchTrackerInput {
  recipients: Array<{ recipient: string; recipientName?: string; subject?: string }>;
  subject: string;
  campaign?: string;
  links?: Array<{ label: string; url: string }>;
}

interface CreateTrackerViewProps {
  onCreateSingle: (input: SingleTrackerInput) => Promise<TrackedEmailComputed>;
  onCreateBatch: (input: BatchTrackerInput) => Promise<TrackedEmailComputed[]>;
  onTestOpen: (token: string) => Promise<void>;
  onOpenDetail: (emailId: string) => void;
}

interface LinkDraft {
  id: string;
  label: string;
  url: string;
}

const INPUT_CLASS =
  'w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700 dark:focus:border-blue-500';

export function CreateTrackerView({
  onCreateSingle,
  onCreateBatch,
  onTestOpen,
  onOpenDetail,
}: CreateTrackerViewProps) {
  const [mode, setMode] = useState<'single' | 'batch'>('single');

  const [recipient, setRecipient] = useState('');
  const [recipientName, setRecipientName] = useState('');
  const [subject, setSubject] = useState('');
  const [campaign, setCampaign] = useState('');
  const [notes, setNotes] = useState('');
  const [links, setLinks] = useState<LinkDraft[]>([{ id: '1', label: '', url: '' }]);

  const [batchText, setBatchText] = useState('');
  const [batchSubject, setBatchSubject] = useState('');
  const [batchCampaign, setBatchCampaign] = useState('');
  const [batchLinkLabel, setBatchLinkLabel] = useState('');
  const [batchLinkUrl, setBatchLinkUrl] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdSingle, setCreatedSingle] = useState<TrackedEmailComputed | null>(null);
  const [createdBatch, setCreatedBatch] = useState<TrackedEmailComputed[] | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [testDone, setTestDone] = useState(false);
  const [testing, setTesting] = useState(false);

  async function handleCopy(field: string, text: string) {
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedField(field);
      window.setTimeout(() => setCopiedField((prev) => (prev === field ? null : prev)), 1800);
    }
  }

  function addLinkRow() {
    setLinks((prev) => [...prev, { id: String(Date.now()), label: '', url: '' }]);
  }

  function updateLinkRow(id: string, key: 'label' | 'url', value: string) {
    setLinks((prev) => prev.map((row) => (row.id === id ? { ...row, [key]: value } : row)));
  }

  function removeLinkRow(id: string) {
    setLinks((prev) => (prev.length > 1 ? prev.filter((row) => row.id !== id) : [{ id: '1', label: '', url: '' }]));
  }

  async function handleCreateSingle(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setTestDone(false);
    setSubmitting(true);
    try {
      const cleanedLinks = links
        .filter((l) => l.url.trim().length > 0)
        .map((l) => ({ label: l.label.trim(), url: l.url.trim() }));

      const created = await onCreateSingle({
        recipient: recipient.trim(),
        recipientName: recipientName.trim(),
        subject: subject.trim(),
        campaign: campaign.trim() || 'General Outreach',
        notes: notes.trim(),
        links: cleanedLinks,
      });

      setCreatedSingle(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create tracker.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateBatch(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const lines = batchText
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);

      if (lines.length === 0) {
        throw new Error('Enter at least one recipient email (one per line).');
      }

      const recipients = lines.map((line) => {
        const parts = line.split(',').map((p) => p.trim());
        return {
          recipient: parts[0] || '',
          recipientName: parts[1] || '',
          subject: parts[2] || undefined,
        };
      });

      const batchLinks =
        batchLinkUrl.trim().length > 0
          ? [{ label: batchLinkLabel.trim() || 'Primary Link', url: batchLinkUrl.trim() }]
          : [];

      const createdList = await onCreateBatch({
        recipients,
        subject: batchSubject.trim(),
        campaign: batchCampaign.trim() || 'Batch Outreach',
        links: batchLinks,
      });

      setCreatedBatch(createdList);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create batch trackers.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLiveTest() {
    if (!createdSingle) return;
    setTesting(true);
    try {
      await onTestOpen(createdSingle.token);
      setTestDone(true);
    } finally {
      setTesting(false);
    }
  }

  function downloadBatchCsv() {
    if (!createdBatch) return;
    const escape = (val: string) => {
      const safe = /^[=+\-@\t\r]/.test(val) ? `'${val}` : val;
      return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    };
    const header = ['Recipient', 'Name', 'Subject', 'Campaign', 'Pixel URL', 'Pixel HTML', 'Tracked Link'];
    const rows = createdBatch.map((item) => [
      item.recipient,
      item.recipientName,
      item.subject,
      item.campaign,
      item.pixelUrl,
      item.pixelHtml,
      item.computedLinks[0]?.trackedUrl || '',
    ]);
    const csv = [header.join(','), ...rows.map((r) => r.map(escape).join(','))].join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `beaconmail-batch-${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Create email tracking pixel</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Generate a deliverability-safe 2×2 transparent PNG tracker, optional tracked links, and a Muse AI prompt snippet.
          </p>
        </div>
        <div
          role="group"
          aria-label="Creation mode"
          className="inline-flex items-center p-1 bg-slate-100 dark:bg-slate-800 rounded-md self-start"
        >
          <button
            type="button"
            onClick={() => {
              setMode('single');
              setError(null);
            }}
            className={`px-3 py-1.5 text-xs font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              mode === 'single'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            Single Email
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('batch');
              setError(null);
            }}
            className={`px-3 py-1.5 text-xs font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              mode === 'batch'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            Batch Campaign (CSV)
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/70 rounded-md px-4 py-3 text-xs font-medium text-red-800 dark:text-red-300"
        >
          {error}
        </div>
      )}

      {mode === 'single' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleCreateSingle}
            className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6 space-y-5"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="recipient" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Recipient email *
                </label>
                <input
                  id="recipient"
                  type="text"
                  required
                  value={recipient}
                  onChange={(e) => setRecipient(e.target.value)}
                  placeholder="jordan@company.com"
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label htmlFor="recipientName" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Recipient name
                </label>
                <input
                  id="recipientName"
                  type="text"
                  value={recipientName}
                  onChange={(e) => setRecipientName(e.target.value)}
                  placeholder="Jordan Lee"
                  className={INPUT_CLASS}
                />
              </div>
            </div>

            <div>
              <label htmlFor="subject" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Email subject line *
              </label>
              <input
                id="subject"
                type="text"
                required
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Quick follow-up on Q4 partnership proposal"
                className={INPUT_CLASS}
              />
            </div>

            <div>
              <label htmlFor="campaign" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Campaign or sequence tag
              </label>
              <input
                id="campaign"
                type="text"
                value={campaign}
                onChange={(e) => setCampaign(e.target.value)}
                placeholder="Q4 Agency Outreach"
                className={INPUT_CLASS}
              />
            </div>

            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Tracked redirect links (optional)
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Click tracking confirms real engagement even when Apple Mail blocks or pre-loads images.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={addLinkRow}
                  className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add link
                </button>
              </div>

              <div className="space-y-2">
                {links.map((row) => (
                  <div key={row.id} className="grid grid-cols-12 gap-2 items-center">
                    <input
                      type="text"
                      value={row.label}
                      onChange={(e) => updateLinkRow(row.id, 'label', e.target.value)}
                      placeholder="Label (e.g. Deck)"
                      aria-label="Link label"
                      className="col-span-4 px-2.5 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700 dark:focus:border-blue-500"
                    />
                    <input
                      type="url"
                      value={row.url}
                      onChange={(e) => updateLinkRow(row.id, 'url', e.target.value)}
                      placeholder="https://example.com/proposal"
                      aria-label="Destination URL"
                      className="col-span-7 px-2.5 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700 dark:focus:border-blue-500"
                    />
                    <button
                      type="button"
                      onClick={() => removeLinkRow(row.id)}
                      aria-label="Remove link"
                      className="col-span-1 flex items-center justify-center p-2 text-slate-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="notes" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Internal notes
              </label>
              <textarea
                id="notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional CRM context or follow-up reminder"
                className={INPUT_CLASS}
              />
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {submitting ? 'Generating...' : 'Generate Tracking Pixel'}
              </button>
            </div>
          </form>

          <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6">
            {!createdSingle ? (
              <div className="py-12 text-center">
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                  Generated assets will appear here
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                  Fill in a recipient and subject line on the left to get an invisible HTML pixel, raw image URL, and a copy-paste Muse AI prompt.
                </p>
              </div>
            ) : (
              <div className="space-y-5">
                <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
                  <div>
                    <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">Tracker ready</p>
                    <h3 className="text-base font-semibold text-slate-900 dark:text-white mt-0.5">
                      {createdSingle.recipient}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{createdSingle.subject}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={testing}
                      onClick={handleLiveTest}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md transition-colors cursor-pointer"
                    >
                      <Zap className="w-3.5 h-3.5" />
                      {testing ? 'Testing...' : testDone ? 'Verified' : 'Test Pixel'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenDetail(createdSingle.id)}
                      className="px-3 py-1.5 text-xs font-medium text-blue-700 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 cursor-pointer"
                    >
                      Inspect
                    </button>
                  </div>
                </div>

                {testDone && (
                  <p className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">
                    Live test open recorded. Your pixel endpoint responded with a clean 2×2 transparent PNG and logged the view.
                  </p>
                )}

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      1. Ready-to-paste Muse AI prompt
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopy('prompt', createdSingle.musePrompt)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 cursor-pointer"
                    >
                      {copiedField === 'prompt' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedField === 'prompt' ? 'Copied' : 'Copy prompt'}
                    </button>
                  </div>
                  <pre className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-xs font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-all">
                    {createdSingle.musePrompt}
                  </pre>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      2. Invisible HTML pixel tag
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopy('html', createdSingle.pixelHtml)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 cursor-pointer"
                    >
                      {copiedField === 'html' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedField === 'html' ? 'Copied' : 'Copy HTML'}
                    </button>
                  </div>
                  <code className="block p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-xs font-mono text-slate-800 dark:text-slate-200 break-all">
                    {createdSingle.pixelHtml}
                  </code>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      3. Direct pixel image URL
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopy('url', createdSingle.pixelUrl)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 cursor-pointer"
                    >
                      {copiedField === 'url' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedField === 'url' ? 'Copied' : 'Copy URL'}
                    </button>
                  </div>
                  <code className="block p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-xs font-mono text-slate-800 dark:text-slate-200 break-all">
                    {createdSingle.pixelUrl}
                  </code>
                </div>

                {createdSingle.computedLinks.length > 0 && (
                  <div>
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-200 mb-2">
                      4. Tracked redirect links
                    </p>
                    <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-md">
                      {createdSingle.computedLinks.map((link) => (
                        <div key={link.id} className="p-3 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                              {link.label}
                            </p>
                            <p className="text-xs font-mono text-slate-600 dark:text-slate-400 truncate">
                              {link.trackedUrl}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleCopy(link.id, link.trackedUrl)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 shrink-0 cursor-pointer"
                          >
                            {copiedField === link.id ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                            {copiedField === link.id ? 'Copied' : 'Copy'}
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleCreateBatch}
            className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6 space-y-4"
          >
            <div>
              <label htmlFor="batchRecipients" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Recipients (one per line: email, optional name, optional custom subject) *
              </label>
              <textarea
                id="batchRecipients"
                rows={7}
                required
                value={batchText}
                onChange={(e) => setBatchText(e.target.value)}
                placeholder={'alex@acme.com, Alex Rivera\npriya@studio.io, Priya Nair\nsam@northstar.co'}
                className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700 dark:focus:border-blue-500"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="batchSubject" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Default subject line *
                </label>
                <input
                  id="batchSubject"
                  type="text"
                  required
                  value={batchSubject}
                  onChange={(e) => setBatchSubject(e.target.value)}
                  placeholder="Introduction — BeaconMail"
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label htmlFor="batchCampaign" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Campaign name
                </label>
                <input
                  id="batchCampaign"
                  type="text"
                  value={batchCampaign}
                  onChange={(e) => setBatchCampaign(e.target.value)}
                  placeholder="December Cold Outreach"
                  className={INPUT_CLASS}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div>
                <label htmlFor="batchLinkLabel" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Optional shared CTA label
                </label>
                <input
                  id="batchLinkLabel"
                  type="text"
                  value={batchLinkLabel}
                  onChange={(e) => setBatchLinkLabel(e.target.value)}
                  placeholder="Book a 15-min call"
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label htmlFor="batchLinkUrl" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Optional CTA destination URL
                </label>
                <input
                  id="batchLinkUrl"
                  type="url"
                  value={batchLinkUrl}
                  onChange={(e) => setBatchLinkUrl(e.target.value)}
                  placeholder="https://cal.com/your-handle"
                  className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700 dark:focus:border-blue-500"
                />
              </div>
            </div>

            <div className="flex items-center justify-end pt-2">
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 disabled:opacity-50 rounded-md transition-colors cursor-pointer"
              >
                {submitting ? 'Generating batch...' : 'Generate Batch Pixels'}
              </button>
            </div>
          </form>

          <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6">
            {!createdBatch ? (
              <div className="py-12 text-center">
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                  Batch output CSV will appear here
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                  Each recipient receives a unique pixel URL so you know exactly which individual viewed your email.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-4 pb-3 border-b border-slate-200 dark:border-slate-800">
                  <div>
                    <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">Batch created</p>
                    <h3 className="text-base font-semibold text-slate-900 dark:text-white font-mono tabular-nums">
                      {createdBatch.length} unique trackers ready
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={downloadBatchCsv}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 rounded-md transition-colors cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download CSV
                  </button>
                </div>

                <div className="max-h-80 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-md">
                  {createdBatch.map((item) => (
                    <div key={item.id} className="p-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                          {item.recipient}
                        </p>
                        <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {item.pixelUrl}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCopy(item.id, item.pixelHtml)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 shrink-0 cursor-pointer"
                      >
                        {copiedField === item.id ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        {copiedField === item.id ? 'Copied' : 'HTML'}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
