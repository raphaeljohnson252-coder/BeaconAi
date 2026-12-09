import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowRight, Check, Copy, Moon, Sun } from 'lucide-react';
import type { DailyShiftRow, ShiftSummaryTotals, WorkShift } from '../types';
import { copyToClipboard } from '../lib/format';
import { getCurrentLagosShiftInfo } from '../lib/shifts';
import { AnimatedCounter } from './AnimatedCounter';

interface ShiftAnalyticsCardProps {
  shiftTotals: ShiftSummaryTotals;
  dailyShiftBreakdown: DailyShiftRow[];
  onInspectShift: (shift: WorkShift) => void;
}

type ShiftRange = 'today' | '7d' | '14d' | 'all';

export function ShiftAnalyticsCard({
  shiftTotals,
  dailyShiftBreakdown,
  onInspectShift,
}: ShiftAnalyticsCardProps) {
  const [range, setRange] = useState<ShiftRange>('today');
  const [copiedReport, setCopiedReport] = useState(false);
  const lagosNow = useMemo(() => getCurrentLagosShiftInfo(), []);

  const rangeRows = useMemo(() => {
    if (range === 'today') {
      const todayRow =
        dailyShiftBreakdown.find((r) => r.date === lagosNow.todayShiftDate) ||
        dailyShiftBreakdown[0];
      return todayRow ? [todayRow] : [];
    }
    if (range === '7d') return dailyShiftBreakdown.slice(0, 7);
    return dailyShiftBreakdown;
  }, [dailyShiftBreakdown, lagosNow.todayShiftDate, range]);

  const summary = useMemo(() => {
    if (range === 'all') return shiftTotals;
    const acc: ShiftSummaryTotals = {
      day: { sent: 0, opened: 0, bounced: 0, replied: 0 },
      night: { sent: 0, opened: 0, bounced: 0, replied: 0 },
      off: { sent: 0, opened: 0, bounced: 0, replied: 0 },
    };
    for (const r of rangeRows) {
      for (const k of ['day', 'night', 'off'] as const) {
        acc[k].sent += r[k].sent;
        acc[k].opened += r[k].opened;
        acc[k].bounced += r[k].bounced;
        acc[k].replied += r[k].replied;
      }
    }
    return acc;
  }, [range, rangeRows, shiftTotals]);

  const activeDailyRows = useMemo(() => {
    const withData = rangeRows.filter((r) => r.totalSent > 0);
    if (withData.length > 0) return withData.slice(0, 7);
    return rangeRows.slice(0, 3);
  }, [rangeRows]);

  const totalDayNight = summary.day.sent + summary.night.sent;
  const dayShare = totalDayNight > 0 ? Math.round((summary.day.sent / totalDayNight) * 100) : 0;
  const nightShare = totalDayNight > 0 ? 100 - dayShare : 0;

  async function handleCopyShiftReport() {
    const label =
      range === 'today'
        ? `Today (${lagosNow.todayShiftDate}, Lagos WAT)`
        : range === '7d'
          ? 'Last 7 Days (Lagos WAT)'
          : range === '14d'
            ? 'Last 14 Days (Lagos WAT)'
            : 'All Time (Lagos WAT)';
    const totalAll = summary.day.sent + summary.night.sent + summary.off.sent;
    const totalOpens = summary.day.opened + summary.night.opened + summary.off.opened;
    const totalReplies = summary.day.replied + summary.night.replied + summary.off.replied;
    const totalBounced = summary.day.bounced + summary.night.bounced + summary.off.bounced;

    const lines = [
      `BeaconMail Shift Report — ${label}`,
      `• Day Shift (3–6 PM): ${summary.day.sent} sent | ${summary.day.opened} opened | ${summary.day.replied} replied${summary.day.bounced > 0 ? ` | ${summary.day.bounced} bounced` : ''}`,
      `• Night Shift (11 PM–2 AM): ${summary.night.sent} sent | ${summary.night.opened} opened | ${summary.night.replied} replied${summary.night.bounced > 0 ? ` | ${summary.night.bounced} bounced` : ''}`,
      ...(summary.off.sent > 0 ? [`• Off-Hours: ${summary.off.sent} sent`] : []),
      `• Total: ${totalAll} sent | ${totalOpens} opened | ${totalReplies} replied${totalBounced > 0 ? ` | ${totalBounced} bounced` : ''}`,
    ];
    const ok = await copyToClipboard(lines.join('\n'));
    if (ok) {
      setCopiedReport(true);
      window.setTimeout(() => setCopiedReport(false), 1800);
    }
  }

  return (
    <motion.section
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, delay: 0.07, ease: [0.22, 1, 0.36, 1] }}
      className="surface-card rounded-2xl overflow-hidden"
    >
      {/* Header */}
      <div className="px-5 py-4 border-b border-slate-200/80 dark:border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Work shifts (Lagos · WAT)
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Day 3–6 PM and Night 11 PM–2 AM tracked separately · {lagosNow.lagosTimeLabel} ({lagosNow.shiftLabel})
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <div
            role="group"
            aria-label="Shift summary timeframe"
            className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800/90 rounded-lg"
          >
            {(
              [
                { id: 'today', label: 'Today' },
                { id: '7d', label: '7d' },
                { id: '14d', label: '14d' },
                { id: 'all', label: 'All' },
              ] as const
            ).map((opt) => {
              const active = range === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setRange(opt.id)}
                  className={`relative px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'text-slate-900 dark:text-white'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="shiftRangeActive"
                      transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                      className="absolute inset-0 bg-white dark:bg-slate-900 rounded-md shadow-xs pointer-events-none"
                    />
                  )}
                  <span className="relative z-10">{opt.label}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => void handleCopyShiftReport()}
            title="Copy Day & Night shift summary for WhatsApp or Slack"
            className="btn-press inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copiedReport ? (
              <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
            )}
            {copiedReport ? 'Copied report' : 'Copy report'}
          </button>
        </div>
      </div>

      {/* Proportional Day vs. Night Split Rail */}
      {totalDayNight > 0 && (
        <div
          aria-hidden="true"
          className="h-1 w-full bg-slate-100 dark:bg-slate-800/90 flex overflow-hidden"
        >
          <motion.div
            initial={false}
            animate={{ width: `${dayShare}%` }}
            transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
            className="h-full bg-gradient-to-r from-amber-400 to-amber-500"
          />
          <motion.div
            initial={false}
            animate={{ width: `${nightShare}%` }}
            transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
            className="h-full bg-gradient-to-r from-indigo-500 to-blue-600"
          />
        </div>
      )}

      {/* Side-by-Side Day vs. Night Shift Comparison (Never Mixed) */}
      <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-200/80 dark:divide-slate-800/80">
        {/* Day Shift (3:00 PM - 6:00 PM WAT) */}
        <button
          type="button"
          onClick={() => onInspectShift('day')}
          className="group flex flex-col justify-between p-5 sm:p-6 text-left hover:bg-amber-50/35 dark:hover:bg-amber-500/[0.04] transition-colors duration-200 cursor-pointer"
        >
          <div className="w-full">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                <Sun className="w-4 h-4 text-amber-500 shrink-0" />
                Day Shift · 3:00 PM – 6:00 PM
              </span>
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 dark:text-blue-400 opacity-80 group-hover:opacity-100 transition-opacity">
                Filter
                <ArrowRight className="w-3 h-3 transition-transform duration-150 group-hover:translate-x-0.5" />
              </span>
            </div>

            <div className="mt-2.5 flex items-baseline gap-2.5">
              <span className="text-3xl font-semibold tracking-tight text-slate-900 dark:text-white font-mono tabular-nums">
                <AnimatedCounter value={summary.day.sent} />
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400">emails sent</span>
              {totalDayNight > 0 && (
                <span className="ml-auto text-xs font-mono tabular-nums text-amber-700 dark:text-amber-400 font-medium">
                  {dayShare}%
                </span>
              )}
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-x-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              <span className="text-emerald-700 dark:text-emerald-400">{summary.day.opened} opened</span>
              <span aria-hidden="true">·</span>
              <span className="text-violet-700 dark:text-violet-400">{summary.day.replied} replied</span>
              {summary.day.bounced > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-red-600 dark:text-red-400">{summary.day.bounced} bounced</span>
                </>
              )}
            </div>
          </div>

          <p className="mt-2 text-[11px] text-slate-400 dark:text-slate-500">
            Afternoon outreach window in West Africa Time (Lagos WAT)
          </p>
        </button>

        {/* Night Shift (11:00 PM - 2:00 AM WAT, midnight-grouped) */}
        <button
          type="button"
          onClick={() => onInspectShift('night')}
          className="group flex flex-col justify-between p-5 sm:p-6 text-left hover:bg-indigo-50/40 dark:hover:bg-indigo-500/[0.05] transition-colors duration-200 cursor-pointer"
        >
          <div className="w-full">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                <Moon className="w-4 h-4 text-indigo-500 dark:text-indigo-400 shrink-0" />
                Night Shift · 11:00 PM – 2:00 AM
              </span>
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 dark:text-blue-400 opacity-80 group-hover:opacity-100 transition-opacity">
                Filter
                <ArrowRight className="w-3 h-3 transition-transform duration-150 group-hover:translate-x-0.5" />
              </span>
            </div>

            <div className="mt-2.5 flex items-baseline gap-2.5">
              <span className="text-3xl font-semibold tracking-tight text-slate-900 dark:text-white font-mono tabular-nums">
                <AnimatedCounter value={summary.night.sent} />
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400">emails sent</span>
              {totalDayNight > 0 && (
                <span className="ml-auto text-xs font-mono tabular-nums text-indigo-700 dark:text-indigo-400 font-medium">
                  {nightShare}%
                </span>
              )}
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-x-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              <span className="text-emerald-700 dark:text-emerald-400">{summary.night.opened} opened</span>
              <span aria-hidden="true">·</span>
              <span className="text-violet-700 dark:text-violet-400">{summary.night.replied} replied</span>
              {summary.night.bounced > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-red-600 dark:text-red-400">{summary.night.bounced} bounced</span>
                </>
              )}
            </div>
          </div>

          <p className="mt-2 text-[11px] text-slate-400 dark:text-slate-500">
            12:00–2:00 AM sends are grouped with the 11:00 PM night shift that started them
          </p>
        </button>
      </div>

      {/* Off-Hours Footnote (only when emails exist outside both shifts) */}
      {summary.off.sent > 0 && (
        <div className="px-5 py-2.5 border-t border-slate-200/80 dark:border-slate-800/80 bg-slate-50/60 dark:bg-slate-950/40 flex items-center justify-between gap-3 text-xs">
          <span className="text-slate-600 dark:text-slate-400">
            <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
              {summary.off.sent}
            </span>{' '}
            off-hours {summary.off.sent === 1 ? 'email' : 'emails'} sent outside 3–6 PM and 11 PM–2 AM WAT
          </span>
          <button
            type="button"
            onClick={() => onInspectShift('off')}
            className="text-blue-700 dark:text-blue-400 hover:underline font-medium whitespace-nowrap cursor-pointer"
          >
            View off-hours
          </button>
        </div>
      )}

      {/* Daily Shift Log (smoothly glides open when viewing 7d / 14d / All) */}
      <AnimatePresence initial={false}>
        {range !== 'today' && activeDailyRows.length > 0 && (
          <motion.div
            key="shift-daily-log"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            className="border-t border-slate-200/80 dark:border-slate-800/80 overflow-hidden"
          >
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50/70 dark:bg-slate-950/50 border-b border-slate-200/80 dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    <th className="py-2 px-5">Shift date (Lagos)</th>
                    <th className="py-2 px-4 text-right">Day (3–6 PM)</th>
                    <th className="py-2 px-4 text-right">Night (11 PM–2 AM)</th>
                    <th className="py-2 px-4 text-right">Off-hours</th>
                    <th className="py-2 px-5 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70 font-mono tabular-nums">
                  {activeDailyRows.map((row) => (
                    <tr
                      key={row.date}
                      className="interactive-row hover:bg-slate-50/60 dark:hover:bg-slate-800/30"
                    >
                      <td className="py-2 px-5 font-sans font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {row.label}
                        {row.date === lagosNow.todayShiftDate && (
                          <span className="ml-1.5 text-[11px] text-blue-700 dark:text-blue-400 font-normal">
                            Today
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-4 text-right text-slate-900 dark:text-slate-100">
                        {row.day.sent}
                        {row.day.opened > 0 && (
                          <span className="text-[11px] text-emerald-700 dark:text-emerald-400 ml-1">
                            ({row.day.opened} open)
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-4 text-right text-slate-900 dark:text-slate-100">
                        {row.night.sent}
                        {row.night.opened > 0 && (
                          <span className="text-[11px] text-emerald-700 dark:text-emerald-400 ml-1">
                            ({row.night.opened} open)
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-4 text-right text-slate-500 dark:text-slate-400">
                        {row.off.sent}
                      </td>
                      <td className="py-2 px-5 text-right font-semibold text-slate-900 dark:text-white">
                        {row.totalSent}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.section>
  );
}
