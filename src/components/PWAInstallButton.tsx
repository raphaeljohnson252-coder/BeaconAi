import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Download, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'header' | 'sidebar';
}

export function PWAInstallButton({ variant = 'header' }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  // Automatically hide once running in standalone installed mode
  if (isInstalled) return null;

  // Show native install button when browser supports beforeinstallprompt, or iOS guide on iPhone/iPad
  if (!isInstallable && !isIOS) {
    // In sidebar, still offer a compact "Install Mobile App" helper so team members can see phone install steps
    if (variant !== 'sidebar') return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
    } else {
      setShowGuide(true);
    }
  };

  return (
    <>
      {variant === 'header' ? (
        <button
          type="button"
          onClick={() => void handleClick()}
          title="Install BeaconMail on your phone or device"
          className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400" />
          <span className="hidden sm:inline">{isIOS ? 'Install App' : 'Install App'}</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void handleClick()}
          className="btn-press w-full inline-flex items-center justify-between px-2.5 py-1.5 text-xs font-medium text-blue-700 dark:text-blue-300 bg-blue-50/75 dark:bg-blue-500/15 hover:bg-blue-100/80 dark:hover:bg-blue-500/25 border border-blue-200/80 dark:border-blue-700/60 rounded-md transition-colors whitespace-nowrap cursor-pointer"
        >
          <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
            <Smartphone className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Install Mobile App</span>
          </span>
          <Download className="w-3.5 h-3.5 shrink-0 opacity-80 ml-1.5" />
        </button>
      )}

      <AnimatePresence>
        {showGuide && (
          <motion.div
            key="pwa-guide-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-[2px] p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Install BeaconMail mobile app"
            onClick={() => setShowGuide(false)}
          >
            <motion.div
              key="pwa-guide-modal"
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              className="w-full max-w-sm bg-white dark:bg-[#0F1624] border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl p-5 space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <img
                    src="/pwa-192x192.png"
                    alt="BeaconMail app icon"
                    className="w-9 h-9 rounded-lg shadow-xs shrink-0"
                  />
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Install BeaconMail App
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Runs full-screen on Android &amp; iPhone
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowGuide(false)}
                  aria-label="Close install instructions"
                  className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-md cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {isIOS ? (
                <ol className="space-y-2.5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  <li className="flex items-start gap-2">
                    <span className="font-mono font-semibold text-blue-700 dark:text-blue-400">1.</span>
                    <span>
                      Tap the <Share className="inline w-3.5 h-3.5 mx-0.5 text-blue-600 dark:text-blue-400" />{' '}
                      <strong className="text-slate-900 dark:text-white">Share</strong> button at the bottom of Safari.
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="font-mono font-semibold text-blue-700 dark:text-blue-400">2.</span>
                    <span>
                      Scroll down and tap <strong className="text-slate-900 dark:text-white">Add to Home Screen</strong>.
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="font-mono font-semibold text-blue-700 dark:text-blue-400">3.</span>
                    <span>
                      Tap <strong className="text-slate-900 dark:text-white">Add</strong> — BeaconMail opens like a native app.
                    </span>
                  </li>
                </ol>
              ) : (
                <div className="space-y-3 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-white mb-1">On Android (Chrome):</p>
                    <p>
                      Open this link in Chrome, tap the <strong className="text-slate-900 dark:text-white">⋮ menu</strong> in the top-right, and choose{' '}
                      <strong className="text-slate-900 dark:text-white">Install app</strong> (or Add to Home screen).
                    </p>
                  </div>
                  <div className="pt-2.5 border-t border-slate-200 dark:border-slate-800">
                    <p className="font-semibold text-slate-900 dark:text-white mb-1">On iPhone / iPad (Safari):</p>
                    <p>
                      Tap <strong className="text-slate-900 dark:text-white">Share</strong> →{' '}
                      <strong className="text-slate-900 dark:text-white">Add to Home Screen</strong>.
                    </p>
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="btn-press w-full py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 rounded-lg cursor-pointer"
              >
                Got it
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
