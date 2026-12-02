import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Eye,
  Link2,
  Mail,
  Menu,
  Moon,
  MousePointerClick,
  Plug,
  Plus,
  RefreshCw,
  Sun,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { ActivityItem, DashboardPayload } from './types';
import { deleteTracker, fetchDashboard, triggerTestOpen } from './lib/api';
import { playNotificationChime } from './lib/sound';
import { OverviewView } from './components/OverviewView';
import { TrackedEmailsView } from './components/TrackedEmailsView';
import { CreateTrackerView } from './components/CreateTrackerView';
import { MuseConnectView } from './components/MuseConnectView';
import { LinksAnalyticsView } from './components/LinksAnalyticsView';
import { EmailDetailDrawer } from './components/EmailDetailDrawer';

type NavTab = 'overview' | 'emails' | 'create' | 'muse' | 'links';

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: typeof BarChart3 }> = [
  { id: 'overview', label: 'Overview', icon: BarChart3 },
  { id: 'emails', label: 'Tracked Emails', icon: Mail },
  { id: 'create', label: 'Create Tracker', icon: Plus },
  { id: 'muse', label: 'Muse AI Connect', icon: Plug },
  { id: 'links', label: 'Link Analytics', icon: Link2 },
];

function getInitialDarkMode(): boolean {
  if (typeof document !== 'undefined') {
    return document.documentElement.classList.contains('dark');
  }
  return false;
}

function getInitialSoundEnabled(): boolean {
  try {
    const saved = localStorage.getItem('beaconmail-sound');
    return saved === null ? true : saved === 'on';
  } catch {
    return true;
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedEmailId, setSelectedEmailId] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [isDark, setIsDark] = useState<boolean>(getInitialDarkMode);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(getInitialSoundEnabled);
  const [liveToast, setLiveToast] = useState<ActivityItem | null>(null);

  const seenActivityIdsRef = useRef<Set<string> | null>(null);
  const soundEnabledRef = useRef<boolean>(soundEnabled);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
    try {
      localStorage.setItem('beaconmail-sound', soundEnabled ? 'on' : 'off');
    } catch {
      // Ignore storage failures
    }
  }, [soundEnabled]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    try {
      localStorage.setItem('beaconmail-theme', isDark ? 'dark' : 'light');
    } catch {
      // Ignore storage failures
    }
  }, [isDark]);

  const showLiveAlert = useCallback((event: ActivityItem) => {
    setLiveToast(event);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setLiveToast(null);
    }, 7000);

    if (soundEnabledRef.current) {
      playNotificationChime(event.type);
    }
  }, []);

  const loadDashboard = useCallback(
    async (isManual = false) => {
      if (isManual) setRefreshing(true);
      try {
        const payload = await fetchDashboard();
        const incomingIds = new Set(payload.recentActivity.map((a) => a.id));

        if (seenActivityIdsRef.current === null) {
          seenActivityIdsRef.current = incomingIds;
        } else {
          const newestUnseen = payload.recentActivity.find(
            (item) => !seenActivityIdsRef.current!.has(item.id)
          );
          for (const id of incomingIds) {
            seenActivityIdsRef.current.add(id);
          }
          if (newestUnseen) {
            showLiveAlert(newestUnseen);
          }
        }

        setData(payload);
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to reach tracking server.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [showLiveAlert]
  );

  useEffect(() => {
    void loadDashboard();
    const timer = window.setInterval(() => {
      void loadDashboard(false);
    }, 10000);
    return () => {
      window.clearInterval(timer);
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, [loadDashboard]);

  const selectedEmail = useMemo(() => {
    if (!selectedEmailId || !data) return null;
    return data.emails.find((e) => e.id === selectedEmailId) || null;
  }, [selectedEmailId, data]);

  async function handleTestOpen(token: string) {
    await triggerTestOpen(token);
    await loadDashboard(false);
  }

  async function handleDeleteEmail(id: string) {
    await deleteTracker(id);
    await loadDashboard(false);
  }

  function handleToggleSound() {
    const next = !soundEnabled;
    setSoundEnabled(next);
    if (next) {
      playNotificationChime('open');
    }
  }

  const activeNavLabel = NAV_ITEMS.find((n) => n.id === activeTab)?.label || 'Overview';

  function handleNavigate(tab: NavTab) {
    setActiveTab(tab);
    setMobileMenuOpen(false);
  }

  const SidebarPreferences = (
    <div className="px-4 py-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setIsDark((prev) => !prev)}
          aria-pressed={isDark}
          className="flex-1 inline-flex items-center justify-between px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700/80 rounded-md transition-colors whitespace-nowrap cursor-pointer"
        >
          <span className="inline-flex items-center gap-2">
            {isDark ? <Moon className="w-3.5 h-3.5 text-blue-400" /> : <Sun className="w-3.5 h-3.5 text-amber-600" />}
            {isDark ? 'Dark mode' : 'Light mode'}
          </span>
          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
            {isDark ? 'On' : 'Off'}
          </span>
        </button>
      </div>

      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={handleToggleSound}
          aria-pressed={soundEnabled}
          className="flex-1 inline-flex items-center justify-between px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700/80 rounded-md transition-colors whitespace-nowrap cursor-pointer"
        >
          <span className="inline-flex items-center gap-2">
            {soundEnabled ? (
              <Volume2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <VolumeX className="w-3.5 h-3.5 text-slate-400" />
            )}
            View chime
          </span>
          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
            {soundEnabled ? 'On' : 'Off'}
          </span>
        </button>
        <button
          type="button"
          onClick={() => playNotificationChime('open')}
          title="Play sample view chime"
          aria-label="Play sample view chime"
          className="px-2.5 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700/80 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          Test
        </button>
      </div>

      <div className="pt-1 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
        <span>Auto-sync 10s</span>
        <button
          type="button"
          onClick={() => loadDashboard(true)}
          disabled={refreshing}
          className="inline-flex items-center gap-1 font-medium text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
        >
          <RefreshCw className={`w-3 h-3 ${refreshing ? 'animate-spin' : ''}`} />
          {refreshing ? 'Syncing' : 'Refresh'}
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] dark:bg-[#0B1120] text-slate-900 dark:text-slate-100 transition-colors duration-150">
      {/* Desktop Sidebar (248px) */}
      <aside className="hidden lg:flex lg:flex-col lg:w-62 lg:fixed lg:inset-y-0 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800">
        <div className="h-14 px-5 flex items-center border-b border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => handleNavigate('overview')}
            className="inline-flex items-center gap-2.5 font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
              className="text-blue-700 dark:text-blue-500 shrink-0"
            >
              <rect x="2" y="4" width="20" height="16" rx="3" stroke="currentColor" strokeWidth="2" />
              <path d="M3.5 6.5L12 13L20.5 6.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            BeaconMail
          </button>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1" aria-label="Primary workspace navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavigate(item.id)}
                className={`w-full flex items-center justify-between px-3 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-400'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  <Icon className="w-4 h-4 shrink-0" />
                  {item.label}
                </span>
                {item.id === 'emails' && data && data.metrics.totalTracked > 0 && (
                  <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {data.metrics.totalTracked}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {SidebarPreferences}
      </aside>

      {/* Mobile Sidebar Overlay */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 lg:hidden bg-slate-950/50 backdrop-blur-[1px]"
          onClick={() => setMobileMenuOpen(false)}
        >
          <aside
            className="w-68 bg-white dark:bg-slate-900 h-full border-r border-slate-200 dark:border-slate-800 flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="h-14 px-5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
              <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
                BeaconMail
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav className="flex-1 px-3 py-4 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavigate(item.id)}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium rounded-md whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-400'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    {item.label}
                  </button>
                );
              })}
            </nav>
            {SidebarPreferences}
          </aside>
        </div>
      )}

      {/* Main Viewport */}
      <div className="flex-1 lg:pl-62 flex flex-col min-w-0">
        {/* Top Bar Contract: Breadcrumb trail left, 1 primary CTA right */}
        <header className="h-14 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-6 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 -ml-2 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap hidden sm:inline">
                BeaconMail
              </span>
              <span className="text-slate-300 dark:text-slate-700 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <h1 className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                {activeNavLabel}
              </h1>
            </nav>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => handleNavigate('create')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              New Tracker
            </button>
          </div>
        </header>

        {/* Main Content */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {error && (
            <div
              role="alert"
              className="mb-6 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/70 rounded-md px-4 py-3 text-xs font-medium text-red-800 dark:text-red-300 flex items-center justify-between gap-4"
            >
              <span>{error}</span>
              <button
                type="button"
                onClick={() => loadDashboard(true)}
                className="underline font-semibold whitespace-nowrap cursor-pointer"
              >
                Retry
              </button>
            </div>
          )}

          {loading && !data ? (
            <div className="space-y-6" aria-label="Loading dashboard">
              <div className="h-28 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg animate-pulse" />
              <div className="h-64 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg animate-pulse" />
            </div>
          ) : data ? (
            <>
              {activeTab === 'overview' && (
                <OverviewView
                  data={data}
                  onNavigate={handleNavigate}
                  onSelectEmail={(id) => setSelectedEmailId(id)}
                />
              )}
              {activeTab === 'emails' && (
                <TrackedEmailsView
                  emails={data.emails}
                  campaigns={data.campaigns}
                  onSelectEmail={(id) => setSelectedEmailId(id)}
                  onNavigateCreate={() => handleNavigate('create')}
                  onTestOpen={handleTestOpen}
                />
              )}
              {activeTab === 'create' && (
                <CreateTrackerView
                  onCreated={() => loadDashboard(false)}
                  onTestOpen={handleTestOpen}
                  onOpenDetail={(id) => setSelectedEmailId(id)}
                />
              )}
              {activeTab === 'muse' && (
                <MuseConnectView
                  config={data.config}
                  onConfigUpdated={() => loadDashboard(false)}
                />
              )}
              {activeTab === 'links' && (
                <LinksAnalyticsView
                  emails={data.emails}
                  onSelectEmail={(id) => setSelectedEmailId(id)}
                  onNavigateCreate={() => handleNavigate('create')}
                />
              )}
            </>
          ) : null}
        </main>
      </div>

      {/* Live New View / Click Toast */}
      {liveToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 max-w-sm w-[calc(100vw-2.5rem)] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-lg p-4 flex items-start gap-3"
        >
          <div className="mt-0.5 shrink-0">
            {liveToast.type === 'click' ? (
              <MousePointerClick className="w-4 h-4 text-blue-700 dark:text-blue-400" />
            ) : (
              <Eye className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              setSelectedEmailId(liveToast.emailId);
              setLiveToast(null);
            }}
            className="flex-1 text-left min-w-0 cursor-pointer"
          >
            <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              {liveToast.type === 'click' ? 'New link click' : 'New email view'}
            </p>
            <p className="mt-0.5 text-xs text-slate-700 dark:text-slate-300 truncate">
              {liveToast.recipient} · {liveToast.subject}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              {liveToast.client} · Click to inspect
            </p>
          </button>
          <button
            type="button"
            onClick={() => setLiveToast(null)}
            aria-label="Dismiss notification"
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 shrink-0 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Email Inspection Drawer */}
      <EmailDetailDrawer
        email={selectedEmail}
        onClose={() => setSelectedEmailId(null)}
        onTestOpen={handleTestOpen}
        onDelete={handleDeleteEmail}
      />
    </div>
  );
}
