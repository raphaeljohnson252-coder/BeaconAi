import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowRight,
  BarChart3,
  Download,
  Flame,
  Link2,
  Mail,
  Moon,
  Plug,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sun,
  Users,
  X,
} from 'lucide-react';
import type { TrackedEmailComputed, WorkShift } from '../types';
import { formatRelativeTime } from '../lib/format';

type NavTab = 'overview' | 'emails' | 'insights' | 'create' | 'muse' | 'links' | 'admin';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  emails: TrackedEmailComputed[];
  isDark: boolean;
  isAdmin?: boolean;
  gmailConnected: boolean;
  onNavigate: (tab: NavTab) => void;
  onSelectEmail: (emailId: string) => void;
  onInspectShift: (shift: WorkShift) => void;
  onToggleTheme: () => void;
  onSyncOrConnectGmail: () => void;
  onExportCsv: () => void;
  onOpenSelfViewBlocker: () => void;
}

interface PaletteItem {
  id: string;
  section: 'Quick actions' | 'Navigate' | 'Tracked emails';
  title: string;
  subtitle?: string;
  meta?: string;
  icon: typeof Search;
  keywords: string;
  onSelect: () => void;
}

export function CommandPalette({
  open,
  onClose,
  emails,
  isDark,
  isAdmin = false,
  gmailConnected,
  onNavigate,
  onSelectEmail,
  onInspectShift,
  onToggleTheme,
  onSyncOrConnectGmail,
  onExportCsv,
  onOpenSelfViewBlocker,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      const timer = window.setTimeout(() => inputRef.current?.focus(), 20);
      return () => window.clearTimeout(timer);
    }
  }, [open]);

  const baseItems = useMemo<PaletteItem[]>(() => {
    const run = (fn: () => void) => () => {
      onClose();
      fn();
    };
    return [
      {
        id: 'act-new',
        section: 'Quick actions',
        title: 'Create new email tracker',
        subtitle: 'Generate stealth 2×2 PNG pixel and tracked links',
        icon: Plus,
        keywords: 'create new tracker pixel link send',
        onSelect: run(() => onNavigate('create')),
      },
      {
        id: 'act-gmail',
        section: 'Quick actions',
        title: gmailConnected ? 'Sync Gmail delivery & replies now' : 'Connect Gmail delivery monitor',
        subtitle: gmailConnected
          ? 'Refresh sent confirmations, bounces, limits, and replies'
          : 'Verify sent status, 5.7.1 bounces, and 24-hour quota',
        icon: gmailConnected ? RefreshCw : Mail,
        keywords: 'gmail sync connect replies bounce quota delivery',
        onSelect: run(() => onSyncOrConnectGmail()),
      },
      {
        id: 'act-day-shift',
        section: 'Quick actions',
        title: 'Filter Day Shift emails (3–6 PM WAT)',
        subtitle: 'Inspect daytime outreach performance separately',
        icon: Sun,
        keywords: 'day shift afternoon 3pm 6pm lagos wat filter',
        onSelect: run(() => onInspectShift('day')),
      },
      {
        id: 'act-night-shift',
        section: 'Quick actions',
        title: 'Filter Night Shift emails (11 PM–2 AM WAT)',
        subtitle: 'Inspect overnight outreach grouped by shift start',
        icon: Moon,
        keywords: 'night shift midnight 11pm 2am lagos wat filter',
        onSelect: run(() => onInspectShift('night')),
      },
      {
        id: 'act-theme',
        section: 'Quick actions',
        title: isDark ? 'Switch to Light appearance' : 'Switch to Dark appearance',
        subtitle: 'Toggle workspace color theme',
        icon: isDark ? Sun : Moon,
        keywords: 'theme dark light mode appearance color',
        onSelect: run(() => onToggleTheme()),
      },
      {
        id: 'act-blocker',
        section: 'Quick actions',
        title: 'Open Gmail Self-View Blocker',
        subtitle: 'Prevent your own Sent folder views from counting',
        icon: ShieldCheck,
        keywords: 'self view blocker shield mute sent folder',
        onSelect: run(() => onOpenSelfViewBlocker()),
      },
      {
        id: 'act-export',
        section: 'Quick actions',
        title: 'Export tracking & delivery ledger (CSV)',
        subtitle: 'Download all tracked emails with shift, opens, and bounces',
        icon: Download,
        keywords: 'export csv download report ledger spreadsheet',
        onSelect: run(() => onExportCsv()),
      },
      {
        id: 'nav-overview',
        section: 'Navigate',
        title: 'Overview',
        subtitle: 'KPIs, 14-day liquid wave chart, shifts, and live feed',
        icon: BarChart3,
        keywords: 'overview home dashboard metrics wave chart',
        onSelect: run(() => onNavigate('overview')),
      },
      {
        id: 'nav-emails',
        section: 'Navigate',
        title: 'Tracked Emails',
        subtitle: 'Search, filter by status or shift, and inspect recipients',
        icon: Mail,
        keywords: 'tracked emails table inbox sent bounced list',
        onSelect: run(() => onNavigate('emails')),
      },
      {
        id: 'nav-insights',
        section: 'Navigate',
        title: 'Insights & Hot Leads',
        subtitle: 'Follow-up queue, best Lagos sending hours, and campaign scorecards',
        icon: Flame,
        keywords: 'insights hot leads follow up overdue best hour campaign analytics',
        onSelect: run(() => onNavigate('insights')),
      },
      {
        id: 'nav-muse',
        section: 'Navigate',
        title: 'Muse AI Connect',
        subtitle: 'API keys, OpenAPI endpoint, and custom tracking domain',
        icon: Plug,
        keywords: 'muse ai api key domain connect integration',
        onSelect: run(() => onNavigate('muse')),
      },
      {
        id: 'nav-links',
        section: 'Navigate',
        title: 'Link Analytics',
        subtitle: 'Click-through performance across wrapped destinations',
        icon: Link2,
        keywords: 'link analytics clicks ctr urls',
        onSelect: run(() => onNavigate('links')),
      },
      ...(isAdmin
        ? [
            {
              id: 'nav-admin',
              section: 'Navigate' as const,
              title: 'Traffic & Users (Admin)',
              subtitle: 'Website visitors, referrers, registered accounts, and admin roles',
              icon: Users,
              keywords: 'admin traffic visitors users analytics roles',
              onSelect: run(() => onNavigate('admin')),
            },
          ]
        : []),
    ];
  }, [
    gmailConnected,
    isAdmin,
    isDark,
    onClose,
    onExportCsv,
    onInspectShift,
    onNavigate,
    onOpenSelfViewBlocker,
    onSyncOrConnectGmail,
    onToggleTheme,
  ]);

  const filteredItems = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase();
    const matchedActions = q
      ? baseItems.filter(
          (item) =>
            item.title.toLowerCase().includes(q) ||
            (item.subtitle || '').toLowerCase().includes(q) ||
            item.keywords.includes(q)
        )
      : baseItems;

    const matchedEmails: PaletteItem[] = emails
      .filter((em) => {
        if (!q) return true;
        return (
          em.recipient.toLowerCase().includes(q) ||
          em.recipientName.toLowerCase().includes(q) ||
          em.subject.toLowerCase().includes(q) ||
          em.campaign.toLowerCase().includes(q)
        );
      })
      .slice(0, q ? 8 : 4)
      .map((em) => ({
        id: `email-${em.id}`,
        section: 'Tracked emails' as const,
        title: em.recipient,
        subtitle: `${em.subject} · ${em.campaign}`,
        meta: `${em.validOpenCount}v · ${em.totalClickCount}c · ${formatRelativeTime(em.createdAt)}`,
        icon: Mail,
        keywords: '',
        onSelect: () => {
          onClose();
          onSelectEmail(em.id);
        },
      }));

    return [...matchedActions, ...matchedEmails];
  }, [baseItems, emails, onClose, onSelectEmail, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (filteredItems.length > 0 ? (prev + 1) % filteredItems.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) =>
          filteredItems.length > 0 ? (prev - 1 + filteredItems.length) % filteredItems.length : 0
        );
      } else if (e.key === 'Enter') {
        const chosen = filteredItems[activeIndex];
        if (chosen) {
          e.preventDefault();
          chosen.onSelect();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeIndex, filteredItems, onClose, open]);

  const sections = useMemo(() => {
    const groups: Array<{ label: PaletteItem['section']; items: Array<{ item: PaletteItem; globalIndex: number }> }> = [];
    filteredItems.forEach((item, globalIndex) => {
      let group = groups.find((g) => g.label === item.section);
      if (!group) {
        group = { label: item.section, items: [] };
        groups.push(group);
      }
      group.items.push({ item, globalIndex });
    });
    return groups;
  }, [filteredItems]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="cmd-palette-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          onClick={onClose}
          className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-[3px] flex items-start justify-center pt-[10vh] px-4"
        >
          <motion.div
            key="cmd-palette-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Quick command palette"
            initial={{ opacity: 0, y: -10, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl bg-white dark:bg-[#0F1624] border border-slate-200/95 dark:border-slate-700/90 rounded-2xl shadow-2xl overflow-hidden"
          >
            {/* Search Input */}
            <div className="flex items-center gap-3 px-4 py-3.5 border-b border-slate-200/80 dark:border-slate-800">
              <Search className="w-4 h-4 text-slate-400 shrink-0" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Jump to emails, shifts, pages, or actions..."
                className="flex-1 bg-transparent text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear search"
                  className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
              <kbd className="hidden sm:inline-block text-[10px] font-mono text-slate-400 dark:text-slate-500 border border-slate-200 dark:border-slate-700 rounded px-1.5 py-0.5">
                ESC
              </kbd>
            </div>

            {/* Results */}
            <div className="max-h-[58vh] overflow-y-auto py-2">
              {sections.length === 0 ? (
                <div className="px-5 py-10 text-center">
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                    No matching emails or commands
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Try searching a recipient address, campaign name, or shift.
                  </p>
                </div>
              ) : (
                sections.map((section) => (
                  <div key={section.label} className="px-2 pb-2 last:pb-1">
                    <p className="px-3 pt-2 pb-1 text-[11px] font-medium text-slate-400 dark:text-slate-500">
                      {section.label}
                    </p>
                    <ul className="space-y-0.5">
                      {section.items.map(({ item, globalIndex }) => {
                        const Icon = item.icon;
                        const isActive = globalIndex === activeIndex;
                        return (
                          <li key={item.id}>
                            <button
                              type="button"
                              onMouseEnter={() => setActiveIndex(globalIndex)}
                              onClick={item.onSelect}
                              className={`w-full text-left px-3 py-2.5 rounded-lg flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                                isActive
                                  ? 'bg-blue-50/90 dark:bg-blue-500/15 text-blue-900 dark:text-blue-100'
                                  : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                              }`}
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <Icon
                                  className={`w-4 h-4 shrink-0 ${
                                    isActive
                                      ? 'text-blue-700 dark:text-blue-400'
                                      : 'text-slate-400 dark:text-slate-500'
                                  }`}
                                />
                                <div className="min-w-0">
                                  <p className="text-xs sm:text-sm font-medium truncate">{item.title}</p>
                                  {item.subtitle && (
                                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                      {item.subtitle}
                                    </p>
                                  )}
                                </div>
                              </div>
                              {item.meta ? (
                                <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500 whitespace-nowrap shrink-0">
                                  {item.meta}
                                </span>
                              ) : isActive ? (
                                <ArrowRight className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                              ) : null}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))
              )}
            </div>

            {/* Footer Hints */}
            <div className="px-4 py-2.5 border-t border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <div className="flex items-center gap-3">
                <span>
                  <kbd className="font-mono text-slate-700 dark:text-slate-300">↑↓</kbd> navigate
                </span>
                <span>
                  <kbd className="font-mono text-slate-700 dark:text-slate-300">↵</kbd> open
                </span>
              </div>
              <span className="font-mono tabular-nums">
                {filteredItems.length} {filteredItems.length === 1 ? 'result' : 'results'}
              </span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
