import { AnimatePresence, motion } from 'motion/react';
import { CheckCircle2, Download, ShieldCheck, X } from 'lucide-react';
import { downloadSelfViewBlockerExtension } from '../lib/blockerExtensionZip';

interface SelfViewBlockerModalProps {
  open: boolean;
  onClose: () => void;
  effectiveBaseUrl: string;
  muteRemainingSec: number;
  onToggleMute: () => void;
}

export function SelfViewBlockerModal({
  open,
  onClose,
  effectiveBaseUrl,
  muteRemainingSec,
  onToggleMute,
}: SelfViewBlockerModalProps) {
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="self-view-blocker-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/55 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label="Self-View Blocker setup"
          onClick={onClose}
        >
          <motion.div
            key="self-view-blocker-panel"
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 6 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="w-full max-w-lg bg-white dark:bg-[#0F1624] border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="w-5 h-5 text-blue-700 dark:text-blue-400 shrink-0" />
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  Permanent Self-View Blocker
                </h2>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close modal"
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              <p>
                When you open a Sent email in Gmail, Google&apos;s image proxy loads the pixel from Google&apos;s own
                servers without telling any tracker whether it was you or the recipient. Install the lightweight
                BeaconMail Chrome/Edge blocker below once, and your own browser will{' '}
                <strong className="font-semibold text-slate-900 dark:text-white">never trigger your own pixels</strong>{' '}
                again.
              </p>

              {/* 1. Permanent Chrome / Edge Extension */}
              <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold text-slate-900 dark:text-white">
                      1. Chrome / Edge / Brave Blocker (Recommended)
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      Blocks <span className="font-mono">/i/*.png</span> &amp; <span className="font-mono">/t/*.gif</span> on{' '}
                      <span className="font-mono">{effectiveBaseUrl}</span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => downloadSelfViewBlockerExtension(effectiveBaseUrl)}
                    className="btn-press inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download Blocker (.zip)
                  </button>
                </div>

                <ol className="space-y-1.5 text-[11px] text-slate-600 dark:text-slate-400 list-decimal list-inside pt-2 border-t border-slate-200 dark:border-slate-800">
                  <li>Unzip the downloaded <span className="font-mono text-slate-800 dark:text-slate-200">beaconmail-self-view-blocker.zip</span> file.</li>
                  <li>Open <span className="font-mono text-slate-800 dark:text-slate-200">chrome://extensions</span> (or <span className="font-mono text-slate-800 dark:text-slate-200">edge://extensions</span>) and turn on <strong className="text-slate-800 dark:text-slate-200">Developer mode</strong>.</li>
                  <li>Click <strong className="text-slate-800 dark:text-slate-200">Load unpacked</strong>, pick the unzipped folder, and refresh Gmail.</li>
                </ol>
              </div>

              {/* 2. Built-in Automatic Protections */}
              <div className="space-y-2.5">
                <div className="flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-slate-100">
                      Automatic browser cookie &amp; IP shield active
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Non-proxy views from your own browser, Outlook, Apple Mail, and Muse previews are automatically blocked on the server.
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-slate-100">
                      Read Sent emails safely inside BeaconMail
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Click any tracked email to read the Gmail thread &amp; replies inside BeaconMail with all tracking pixels stripped.
                    </p>
                  </div>
                </div>
              </div>

              {/* 3. Temporary 2-minute mute for mobile/other devices */}
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
                <div>
                  <p className="text-xs font-medium text-slate-900 dark:text-slate-100">
                    Checking Gmail on your phone?
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Temporarily ignore all incoming opens for 2 minutes.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onToggleMute}
                  className={`btn-press px-3 py-1.5 text-xs font-medium rounded-md border whitespace-nowrap shrink-0 cursor-pointer ${
                    muteRemainingSec > 0
                      ? 'bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-700'
                      : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
                  }`}
                >
                  {muteRemainingSec > 0
                    ? `Muting (${Math.floor(muteRemainingSec / 60)}:${String(muteRemainingSec % 60).padStart(2, '0')})`
                    : 'Mute 2 min'}
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
