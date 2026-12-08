import { useCallback, useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Check,
  Copy,
  Download,
  Globe,
  RefreshCw,
  Search,
  Shield,
  ShieldOff,
  Users,
} from 'lucide-react';
import type { AdminOverviewPayload, AdminUserSummary } from '../types';
import type { StorageBackend } from '../lib/api';
import { fetchAdminOverview, updateAdminRole } from '../lib/api';
import { loadFirestoreAdminOverview, toggleFirestoreAdminRole } from '../lib/firestoreAdmin';
import { formatExactTimestamp, formatRelativeTime } from '../lib/format';
import { AnimatedCounter } from './AnimatedCounter';

interface AdminAnalyticsViewProps {
  user: User;
  storageBackend: StorageBackend;
}

type BreakdownTab = 'pages' | 'referrers' | 'devices' | 'browsers' | 'countries';
type UserSortKey = 'active' | 'emails' | 'newest';

const SUPABASE_TRAFFIC_SQL = `CREATE TABLE IF NOT EXISTS public.site_visits (
  id TEXT PRIMARY KEY,
  visitor_id TEXT NOT NULL,
  path TEXT NOT NULL DEFAULT '/',
  referrer_host TEXT NOT NULL DEFAULT '',
  device TEXT NOT NULL DEFAULT 'Unknown' CHECK (device IN ('Desktop', 'Mobile', 'Tablet', 'Bot', 'Unknown')),
  browser TEXT NOT NULL DEFAULT 'Other',
  country TEXT NOT NULL DEFAULT '',
  ip_hash TEXT NOT NULL DEFAULT '',
  user_uid TEXT NOT NULL DEFAULT '',
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_site_visits_ts ON public.site_visits (timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_site_visits_visitor_ts ON public.site_visits (visitor_id, timestamp DESC);

CREATE TABLE IF NOT EXISTS public.admin_users (
  uid TEXT PRIMARY KEY,
  email TEXT NOT NULL DEFAULT '',
  granted_by TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.site_visits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_users ENABLE ROW LEVEL SECURITY;`;

function exportAdminUsersCsv(users: AdminUserSummary[]): void {
  const escapeCell = (v: string | number): string => {
    const str = String(v ?? '');
    const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
    return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const headers = [
    'Display Name',
    'Email',
    'Role',
    'Tracked Emails',
    'Opens',
    'Clicks',
    'Active API Keys',
    'Joined At',
    'Last Active At',
  ];
  const rows = users.map((u) =>
    [
      u.displayName,
      u.email,
      u.isBootstrapAdmin ? 'Owner Admin' : u.isAdmin ? 'Admin' : 'Member',
      u.trackedEmails,
      u.opens,
      u.clicks,
      u.activeApiKeys,
      u.createdAt,
      u.lastActiveAt,
    ]
      .map(escapeCell)
      .join(',')
  );
  const blob = new Blob([[headers.join(','), ...rows].join('\r\n')], {
    type: 'text/csv;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'beaconmail-users-report.csv';
  a.click();
  URL.revokeObjectURL(url);
}

export function AdminAnalyticsView({ user, storageBackend }: AdminAnalyticsViewProps) {
  const [days, setDays] = useState<7 | 14 | 30>(14);
  const [data, setData] = useState<AdminOverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [breakdownTab, setBreakdownTab] = useState<BreakdownTab>('pages');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [userSearch, setUserSearch] = useState('');
  const [userSort, setUserSort] = useState<UserSortKey>('active');
  const [roleUpdatingUid, setRoleUpdatingUid] = useState<string | null>(null);
  const [roleError, setRoleError] = useState<string | null>(null);
  const [copiedSql, setCopiedSql] = useState(false);
  const [showSqlSnippet, setShowSqlSnippet] = useState(false);

  const loadData = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const result =
          storageBackend === 'supabase'
            ? await fetchAdminOverview(user, days)
            : await loadFirestoreAdminOverview(days);
        setData(result);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load traffic and user analytics.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [days, storageBackend, user]
  );

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  const handleToggleRole = async (target: AdminUserSummary) => {
    setRoleUpdatingUid(target.uid);
    setRoleError(null);
    try {
      const nextGrant = !target.isAdmin;
      if (storageBackend === 'supabase') {
        await updateAdminRole(user, target.uid, nextGrant);
      } else {
        await toggleFirestoreAdminRole(user, target.uid, target.email, nextGrant);
      }
      await loadData(true);
    } catch (err) {
      setRoleError(err instanceof Error ? err.message : 'Unable to update admin role.');
    } finally {
      setRoleUpdatingUid(null);
    }
  };

  const filteredUsers = useMemo(() => {
    if (!data) return [];
    const q = userSearch.trim().toLowerCase();
    const list = q
      ? data.users.filter(
          (u) =>
            u.email.toLowerCase().includes(q) ||
            u.displayName.toLowerCase().includes(q) ||
            u.uid.toLowerCase().includes(q)
        )
      : [...data.users];

    if (userSort === 'emails') {
      list.sort((a, b) => b.trackedEmails - a.trackedEmails);
    } else if (userSort === 'newest') {
      list.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    } else {
      list.sort((a, b) => Date.parse(b.lastActiveAt) - Date.parse(a.lastActiveAt));
    }
    return list;
  }, [data, userSearch, userSort]);

  const activeBreakdownRows = useMemo(() => {
    if (!data) return [];
    if (breakdownTab === 'pages') {
      return data.topPages.map((p) => ({
        label: p.label,
        count: p.count,
        secondary: `${p.uniqueVisitors} unique`,
      }));
    }
    if (breakdownTab === 'referrers') {
      return data.topReferrers.map((r) => ({ label: r.label, count: r.count, secondary: '' }));
    }
    if (breakdownTab === 'devices') {
      return data.devices.map((d) => ({ label: d.label, count: d.count, secondary: '' }));
    }
    if (breakdownTab === 'browsers') {
      return data.browsers.map((b) => ({ label: b.label, count: b.count, secondary: '' }));
    }
    return data.countries.map((c) => ({ label: c.label, count: c.count, secondary: '' }));
  }, [breakdownTab, data]);

  const maxBreakdown = useMemo(
    () => Math.max(1, ...activeBreakdownRows.map((r) => r.count)),
    [activeBreakdownRows]
  );

  // Chart geometry
  const chartModel = useMemo(() => {
    const pts = data?.dailyTraffic || [];
    const W = 840;
    const H = 200;
    const padL = 36;
    const padR = 16;
    const padT = 16;
    const padB = 28;
    const innerW = W - padL - padR;
    const innerH = H - padT - padB;
    const maxVal = Math.max(4, ...pts.map((p) => Math.max(p.visits, p.uniqueVisitors)));

    const coords = pts.map((p, idx) => {
      const x = pts.length <= 1 ? padL + innerW / 2 : padL + (idx / (pts.length - 1)) * innerW;
      const yVisits = padT + innerH - (p.visits / maxVal) * innerH;
      const yUnique = padT + innerH - (p.uniqueVisitors / maxVal) * innerH;
      return { ...p, x, yVisits, yUnique };
    });

    const visitsLine = coords
      .map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.yVisits.toFixed(1)}`)
      .join(' ');
    const visitsArea =
      coords.length > 0
        ? `${visitsLine} L${coords[coords.length - 1].x.toFixed(1)},${(padT + innerH).toFixed(1)} L${coords[0].x.toFixed(1)},${(padT + innerH).toFixed(1)} Z`
        : '';
    const uniqueLine = coords
      .map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.yUnique.toFixed(1)}`)
      .join(' ');

    return { W, H, padL, padT, innerW, innerH, maxVal, coords, visitsLine, visitsArea, uniqueLine };
  }, [data]);

  if (loading && !data) {
    return (
      <div className="space-y-6" aria-label="Loading site traffic and users">
        <div className="h-12 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-px bg-slate-200 dark:bg-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="bg-white dark:bg-slate-900 p-6 space-y-3">
              <div className="h-3 w-24 bg-slate-100 dark:bg-slate-800 rounded-xs animate-pulse" />
              <div className="h-8 w-20 bg-slate-100 dark:bg-slate-800 rounded-xs animate-pulse" />
              <div className="h-2.5 w-32 bg-slate-100 dark:bg-slate-800 rounded-xs animate-pulse" />
            </div>
          ))}
        </div>
        <div className="h-64 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse" />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="surface-card rounded-xl p-8 text-center space-y-3">
        <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Could not load site traffic and user analytics
        </p>
        <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">{error}</p>
        <button
          type="button"
          onClick={() => void loadData(false)}
          className="btn-primary-polish inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white rounded-lg cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Retry
        </button>
      </div>
    );
  }

  if (!data) return null;

  const { summary } = data;
  const hoveredPoint = hoveredIdx !== null ? chartModel.coords[hoveredIdx] : null;

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">
            Site Traffic & Users
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Private admin console · Last {data.days} days · Updated {formatRelativeTime(data.generatedAt)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Analytics timeframe"
            className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800/80 border border-slate-200/90 dark:border-slate-700/80 rounded-lg"
          >
            {([7, 14, 30] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDays(d)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  days === d
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {d} Days
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadData(true)}
            className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-blue-600 dark:text-blue-400' : ''}`} />
            {refreshing ? 'Refreshing' : 'Refresh'}
          </button>

          <button
            type="button"
            onClick={() => exportAdminUsersCsv(data.users)}
            disabled={data.users.length === 0}
            className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap cursor-pointer disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            Export Users CSV
          </button>
        </div>
      </div>

      {/* Optional Supabase Migration Banner (shown only if site_visits/admin_users tables aren't created yet) */}
      {data.storage === 'supabase' && (!data.trafficTableReady || !data.adminTableReady) && (
        <div className="surface-card rounded-xl p-4 sm:p-5 space-y-3 border-amber-200/80 dark:border-amber-800/60">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Optional 1-step Supabase table setup for permanent traffic history
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Registered users and email stats are already live. Run this short SQL snippet once in your Supabase SQL Editor so website visits and extra admin roles persist permanently across restarts.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowSqlSnippet((prev) => !prev)}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200/80 dark:hover:bg-slate-700 rounded-lg whitespace-nowrap cursor-pointer"
              >
                {showSqlSnippet ? 'Hide SQL' : 'View SQL'}
              </button>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(SUPABASE_TRAFFIC_SQL);
                  setCopiedSql(true);
                  window.setTimeout(() => setCopiedSql(false), 2000);
                }}
                className="btn-primary-polish inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white rounded-lg whitespace-nowrap cursor-pointer"
              >
                {copiedSql ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedSql ? 'Copied SQL' : 'Copy SQL'}
              </button>
            </div>
          </div>
          {showSqlSnippet && (
            <pre className="p-3 rounded-lg bg-slate-950 text-slate-100 text-[11px] font-mono overflow-x-auto leading-relaxed">
              {SUPABASE_TRAFFIC_SQL}
            </pre>
          )}
        </div>
      )}

      {/* 4-Column Full-Width KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-px bg-slate-200 dark:bg-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="kpi-cell bg-white dark:bg-[#0D1422] p-5 sm:p-6">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Page Views ({data.days}d)</p>
          <p className="mt-2 text-3xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            <AnimatedCounter value={summary.totalVisits} />
          </p>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {summary.visitsToday} today · {summary.activeNow15m} active now (15m)
          </p>
        </div>

        <div className="kpi-cell bg-white dark:bg-[#0D1422] p-5 sm:p-6">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Unique Visitors</p>
          <p className="mt-2 text-3xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            <AnimatedCounter value={summary.uniqueVisitors} />
          </p>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {summary.uniqueVisitorsToday} today · {summary.signedInVisits} signed-in · {summary.guestVisits} guest
          </p>
        </div>

        <div className="kpi-cell bg-white dark:bg-[#0D1422] p-5 sm:p-6">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Registered Users</p>
          <p className="mt-2 text-3xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            <AnimatedCounter value={summary.totalUsers} />
          </p>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {summary.activeUsers7d} active (7d) · +{summary.newUsersInRange} new ({data.days}d)
          </p>
        </div>

        <div className="kpi-cell bg-white dark:bg-[#0D1422] p-5 sm:p-6">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Platform Email Volume</p>
          <p className="mt-2 text-3xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            <AnimatedCounter value={summary.totalTrackedEmails} />
          </p>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {summary.totalOpens} opens · {summary.totalClicks} clicks · {summary.activeApiKeys} keys
          </p>
        </div>
      </div>

      {/* Daily Traffic & Unique Visitors Trend */}
      <section className="surface-card rounded-xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Daily Website Traffic
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Page views and unique visitors over the last {data.days} days
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs text-slate-600 dark:text-slate-300">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-0.5 bg-blue-600 dark:bg-blue-400 inline-block" />
              Page views
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-0.5 bg-emerald-600 dark:bg-emerald-400 inline-block" />
              Unique visitors
            </span>
          </div>
        </div>

        <div className="relative">
          <svg
            viewBox={`0 0 ${chartModel.W} ${chartModel.H}`}
            className="w-full h-52 overflow-visible select-none"
            role="img"
            aria-label={`Daily traffic chart for the last ${data.days} days`}
            onMouseLeave={() => setHoveredIdx(null)}
          >
            <defs>
              <linearGradient id="adminVisitsFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#2563eb" stopOpacity="0.24" />
                <stop offset="100%" stopColor="#2563eb" stopOpacity="0.01" />
              </linearGradient>
            </defs>

            {/* Horizontal grid lines */}
            {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
              const y = chartModel.padT + chartModel.innerH * (1 - ratio);
              const val = Math.round(chartModel.maxVal * ratio);
              return (
                <g key={ratio}>
                  <line
                    x1={chartModel.padL}
                    x2={chartModel.W - 16}
                    y1={y}
                    y2={y}
                    stroke="currentColor"
                    className="text-slate-200 dark:text-slate-800"
                    strokeWidth="1"
                  />
                  <text
                    x={chartModel.padL - 8}
                    y={y + 3}
                    textAnchor="end"
                    className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono tabular-nums"
                  >
                    {val}
                  </text>
                </g>
              );
            })}

            {/* Area & lines */}
            {chartModel.visitsArea && <path d={chartModel.visitsArea} fill="url(#adminVisitsFill)" />}
            {chartModel.visitsLine && (
              <path
                d={chartModel.visitsLine}
                fill="none"
                stroke="#2563eb"
                strokeWidth="2.2"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            )}
            {chartModel.uniqueLine && (
              <path
                d={chartModel.uniqueLine}
                fill="none"
                stroke="#10b981"
                strokeWidth="2"
                strokeDasharray="4 3"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            )}

            {/* Hover crosshair & hit targets */}
            {hoveredPoint && (
              <g>
                <line
                  x1={hoveredPoint.x}
                  x2={hoveredPoint.x}
                  y1={chartModel.padT}
                  y2={chartModel.padT + chartModel.innerH}
                  stroke="currentColor"
                  className="text-slate-300 dark:text-slate-700"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                />
                <circle cx={hoveredPoint.x} cy={hoveredPoint.yVisits} r="4" fill="#2563eb" stroke="#fff" strokeWidth="1.5" />
                <circle cx={hoveredPoint.x} cy={hoveredPoint.yUnique} r="3.5" fill="#10b981" stroke="#fff" strokeWidth="1.5" />
              </g>
            )}

            {chartModel.coords.map((pt, idx) => {
              const showLabel =
                data.days <= 14
                  ? idx % 2 === 0 || idx === chartModel.coords.length - 1
                  : idx % 5 === 0 || idx === chartModel.coords.length - 1;
              const colW = chartModel.coords.length > 1 ? chartModel.innerW / (chartModel.coords.length - 1) : chartModel.innerW;
              return (
                <g key={pt.date}>
                  {showLabel && (
                    <text
                      x={pt.x}
                      y={chartModel.H - 6}
                      textAnchor="middle"
                      className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono"
                    >
                      {pt.label}
                    </text>
                  )}
                  <rect
                    x={pt.x - colW / 2}
                    y={chartModel.padT}
                    width={colW}
                    height={chartModel.innerH}
                    fill="transparent"
                    onMouseEnter={() => setHoveredIdx(idx)}
                  />
                </g>
              );
            })}
          </svg>

          {hoveredPoint && (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-3 pt-2.5 border-t border-slate-100 dark:border-slate-800/80 text-xs">
              <span className="font-semibold text-slate-900 dark:text-slate-100 font-mono">
                {hoveredPoint.label} ({hoveredPoint.date})
              </span>
              <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                {hoveredPoint.visits} page views · {hoveredPoint.uniqueVisitors} unique visitors · {hoveredPoint.signups} new signups
              </span>
            </div>
          )}
        </div>
      </section>

      {/* 2-Column Traffic Breakdown & Live Visits Stream */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Traffic Breakdown */}
        <section className="lg:col-span-5 surface-card rounded-xl p-5 sm:p-6 flex flex-col">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Traffic Sources & Audience
            </h3>
            <Globe className="w-4 h-4 text-slate-400 shrink-0" />
          </div>

          <div
            role="tablist"
            aria-label="Traffic breakdown category"
            className="mt-3 flex flex-wrap gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg"
          >
            {(
              [
                { id: 'pages', label: 'Pages' },
                { id: 'referrers', label: 'Referrers' },
                { id: 'devices', label: 'Devices' },
                { id: 'browsers', label: 'Browsers' },
                { id: 'countries', label: 'Countries' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={breakdownTab === tab.id}
                onClick={() => setBreakdownTab(tab.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  breakdownTab === tab.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="mt-4 flex-1 space-y-3">
            {activeBreakdownRows.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                No {breakdownTab} data recorded in this period yet.
              </div>
            ) : (
              activeBreakdownRows.map((row) => {
                const pct = Math.max(4, Math.round((row.count / maxBreakdown) * 100));
                return (
                  <div key={row.label} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-slate-800 dark:text-slate-200 truncate font-mono">
                        {row.label}
                      </span>
                      <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
                        {row.count}
                        {row.secondary ? ` · ${row.secondary}` : ''}
                      </span>
                    </div>
                    <div className="h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-blue-600/80 dark:bg-blue-500/80 rounded-full"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Recent Site Visits */}
        <section className="lg:col-span-7 surface-card rounded-xl overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Recent Visits
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Latest page loads across guests and signed-in accounts
              </p>
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-400 dark:text-slate-500">
              {data.recentVisits.length} shown
            </span>
          </div>

          {data.recentVisits.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500 dark:text-slate-400">
              Visits will appear here automatically as people open the website.
            </div>
          ) : (
            <div className="overflow-x-auto max-h-88 overflow-y-auto">
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900/95 border-b border-slate-200 dark:border-slate-800">
                  <tr className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 px-4">Visitor</th>
                    <th className="py-2.5 px-3">Page</th>
                    <th className="py-2.5 px-3">Source</th>
                    <th className="py-2.5 px-3">Client</th>
                    <th className="py-2.5 px-4 text-right">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                  {data.recentVisits.map((v) => (
                    <tr key={v.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-4 max-w-44 truncate">
                        {v.userEmail ? (
                          <span className="font-medium text-slate-900 dark:text-slate-100" title={v.userEmail}>
                            {v.userEmail}
                          </span>
                        ) : (
                          <span className="text-slate-500 dark:text-slate-400 font-mono">
                            Guest {v.visitorId.slice(-6)}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-700 dark:text-slate-300 max-w-36 truncate">
                        {v.path}
                      </td>
                      <td className="py-2.5 px-3 text-slate-500 dark:text-slate-400 max-w-32 truncate">
                        {v.referrerHost}
                      </td>
                      <td className="py-2.5 px-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {v.device} · {v.browser}
                        {v.country ? ` · ${v.country}` : ''}
                      </td>
                      <td
                        className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap"
                        title={formatExactTimestamp(v.timestamp)}
                      >
                        {formatRelativeTime(v.timestamp)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* Registered Users Directory */}
      <section className="surface-card rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200/80 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Users className="w-4 h-4 text-slate-400 shrink-0" />
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Registered Users ({data.users.length})
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Every signed-up workspace account, their tracking activity, and admin permissions
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Search name or email..."
                aria-label="Search registered users"
                className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 w-52"
              />
            </div>

            <select
              value={userSort}
              onChange={(e) => setUserSort(e.target.value as UserSortKey)}
              aria-label="Sort users"
              className="px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 focus:outline-none focus:border-blue-500 cursor-pointer"
            >
              <option value="active">Sort: Most Active</option>
              <option value="emails">Sort: Most Emails</option>
              <option value="newest">Sort: Newest Joined</option>
            </select>
          </div>
        </div>

        {roleError && (
          <div
            role="alert"
            className="px-5 py-2.5 bg-red-50 dark:bg-red-950/40 border-b border-red-200 dark:border-red-900/70 text-xs text-red-700 dark:text-red-300"
          >
            {roleError}
          </div>
        )}

        {filteredUsers.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500 dark:text-slate-400">
            No registered users match your search.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-slate-50 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800">
                <tr className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-5">User</th>
                  <th className="py-2.5 px-3">Access</th>
                  <th className="py-2.5 px-3 text-right">Emails</th>
                  <th className="py-2.5 px-3 text-right">Opens</th>
                  <th className="py-2.5 px-3 text-right">Clicks</th>
                  <th className="py-2.5 px-3 text-right">API Keys</th>
                  <th className="py-2.5 px-3 text-right">Joined</th>
                  <th className="py-2.5 px-3 text-right">Last Active</th>
                  <th className="py-2.5 px-5 text-right">Admin Control</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                {filteredUsers.map((u) => {
                  const isSelf = u.uid === user.uid;
                  const canModify = !u.isBootstrapAdmin && !isSelf;
                  const updating = roleUpdatingUid === u.uid;
                  return (
                    <tr key={u.uid} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-5">
                        <p className="font-medium text-slate-900 dark:text-slate-100 truncate max-w-56">
                          {u.displayName}
                          {isSelf ? ' (You)' : ''}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-56">
                          {u.email || u.uid}
                        </p>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span
                          className={`text-xs font-medium ${
                            u.isAdmin
                              ? 'text-blue-700 dark:text-blue-400'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {u.isBootstrapAdmin ? 'Owner · Admin' : u.isAdmin ? 'Admin' : 'Member'}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                        {u.trackedEmails}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {u.opens}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {u.clicks}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {u.activeApiKeys}
                      </td>
                      <td
                        className="py-3 px-3 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap"
                        title={formatExactTimestamp(u.createdAt)}
                      >
                        {formatRelativeTime(u.createdAt)}
                      </td>
                      <td
                        className="py-3 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap"
                        title={formatExactTimestamp(u.lastActiveAt)}
                      >
                        {formatRelativeTime(u.lastActiveAt)}
                      </td>
                      <td className="py-3 px-5 text-right whitespace-nowrap">
                        {canModify ? (
                          <button
                            type="button"
                            disabled={updating}
                            onClick={() => void handleToggleRole(u)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors cursor-pointer disabled:opacity-50 ${
                              u.isAdmin
                                ? 'text-red-700 dark:text-red-400 border-red-200 dark:border-red-900/60 hover:bg-red-50 dark:hover:bg-red-950/40'
                                : 'text-blue-700 dark:text-blue-400 border-blue-200 dark:border-blue-800/60 hover:bg-blue-50 dark:hover:bg-blue-950/40'
                            }`}
                          >
                            {u.isAdmin ? (
                              <>
                                <ShieldOff className="w-3 h-3" />
                                {updating ? 'Updating...' : 'Revoke Admin'}
                              </>
                            ) : (
                              <>
                                <Shield className="w-3 h-3" />
                                {updating ? 'Updating...' : 'Make Admin'}
                              </>
                            )}
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-400 dark:text-slate-500">
                            {u.isBootstrapAdmin ? 'Primary' : 'Active'}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
