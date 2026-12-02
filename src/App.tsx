import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Link2,
  Mail,
  Menu,
  Plug,
  Plus,
  RefreshCw,
  X,
} from 'lucide-react';
import type { DashboardPayload } from './types';
import { deleteTracker, fetchDashboard, triggerTestOpen } from './lib/api';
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

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedEmailId, setSelectedEmailId] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const loadDashboard = useCallback(async (isManual = false) => {
    if (isManual) setRefreshing(true);
    try {
      const payload = await fetchDashboard();
      setData(payload);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach tracking server.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard();
    const timer = window.setInterval(() => {
      loadDashboard(false);
    }, 10000);
    return () => window.clearInterval(timer);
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

  const activeNavLabel = NAV_ITEMS.find((n) => n.id === activeTab)?.label || 'Overview';

  function handleNavigate(tab: NavTab) {
    setActiveTab(tab);
    setMobileMenuOpen(false);
  }

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] text-slate-900">
      {/* Desktop Sidebar (248px) */}
      <aside className="hidden lg:flex lg:flex-col lg:w-62 lg:fixed lg:inset-y-0 bg-white border-r border-slate-200">
        <div className="h-14 px-6 flex items-center border-b border-slate-200">
          <button
            type="button"
            onClick={() => handleNavigate('overview')}
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
          >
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
                    ? 'bg-slate-100 text-blue-700'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  <Icon className="w-4 h-4 shrink-0" />
                  {item.label}
                </span>
                {item.id === 'emails' && data && data.metrics.totalTracked > 0 && (
                  <span className="text-xs font-mono tabular-nums text-slate-500">
                    {data.metrics.totalTracked}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="px-5 py-4 border-t border-slate-200">
          <p className="text-xs text-slate-500">Auto-refreshes every 10s</p>
          <button
            type="button"
            onClick={() => loadDashboard(true)}
            disabled={refreshing}
            className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Refreshing...' : 'Refresh now'}
          </button>
        </div>
      </aside>

      {/* Mobile Sidebar Overlay */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 lg:hidden bg-slate-900/30"
          onClick={() => setMobileMenuOpen(false)}
        >
          <aside
            className="w-64 bg-white h-full border-r border-slate-200 flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="h-14 px-5 flex items-center justify-between border-b border-slate-200">
              <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
                BeaconMail
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="p-1.5 text-slate-500 hover:text-slate-900"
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
                      active ? 'bg-slate-100 text-blue-700' : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    {item.label}
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Viewport */}
      <div className="flex-1 lg:pl-62 flex flex-col min-w-0">
        {/* Top Bar Contract: Breadcrumb trail left, 1 primary CTA right */}
        <header className="h-14 bg-white border-b border-slate-200 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-6 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-500 whitespace-nowrap hidden sm:inline">BeaconMail</span>
              <span className="text-slate-300 hidden sm:inline" aria-hidden="true">/</span>
              <h1 className="font-semibold text-slate-900 truncate">{activeNavLabel}</h1>
            </nav>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => handleNavigate('create')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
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
              className="mb-6 bg-red-50 border border-red-200 rounded-md px-4 py-3 text-xs font-medium text-red-800 flex items-center justify-between gap-4"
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
              <div className="h-28 bg-white border border-slate-200 rounded-lg animate-pulse" />
              <div className="h-64 bg-white border border-slate-200 rounded-lg animate-pulse" />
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
