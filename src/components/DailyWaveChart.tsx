import { useId, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { DailySeriesPoint } from '../types';

interface DailyWaveChartProps {
  dailySeries: DailySeriesPoint[];
}

type WaveMode = 'all' | 'day' | 'night' | 'engagement';

interface Point {
  x: number;
  y: number;
}

/**
 * Generates a smooth monotone cubic Bézier path through points so liquid wave curves
 * never dip below the baseline or overshoot unnaturally between sparse days.
 */
function buildSmoothSplinePath(points: Point[]): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;

  const n = points.length;
  const dx: number[] = [];
  const dy: number[] = [];
  const slopes: number[] = [];

  for (let i = 0; i < n - 1; i++) {
    const dxi = points[i + 1].x - points[i].x;
    const dyi = points[i + 1].y - points[i].y;
    dx.push(dxi);
    dy.push(dyi);
    slopes.push(dxi !== 0 ? dyi / dxi : 0);
  }

  const tangents: number[] = new Array(n).fill(0);
  tangents[0] = slopes[0];
  tangents[n - 1] = slopes[n - 2];

  for (let i = 1; i < n - 1; i++) {
    if (slopes[i - 1] * slopes[i] <= 0) {
      tangents[i] = 0;
    } else {
      tangents[i] = (slopes[i - 1] + slopes[i]) * 0.5;
    }
  }

  // Fritsch-Carlson monotonicity clamp
  for (let i = 0; i < n - 1; i++) {
    if (Math.abs(slopes[i]) < 1e-6) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
    } else {
      const a = tangents[i] / slopes[i];
      const b = tangents[i + 1] / slopes[i];
      const h = Math.hypot(a, b);
      if (h > 2.6) {
        const scale = 2.6 / h;
        tangents[i] = scale * a * slopes[i];
        tangents[i + 1] = scale * b * slopes[i];
      }
    }
  }

  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) {
    const seg = dx[i] / 3;
    const cp1x = points[i].x + seg;
    const cp1y = points[i].y + tangents[i] * seg;
    const cp2x = points[i + 1].x - seg;
    const cp2y = points[i + 1].y - tangents[i + 1] * seg;
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${points[i + 1].x.toFixed(1)} ${points[i + 1].y.toFixed(1)}`;
  }
  return d;
}

function buildClosedAreaPath(points: Point[], baselineY: number): string {
  if (points.length === 0) return '';
  const line = buildSmoothSplinePath(points);
  const last = points[points.length - 1];
  const first = points[0];
  return `${line} L ${last.x.toFixed(1)} ${baselineY.toFixed(1)} L ${first.x.toFixed(1)} ${baselineY.toFixed(1)} Z`;
}

export function DailyWaveChart({ dailySeries }: DailyWaveChartProps) {
  const uid = useId().replace(/:/g, '');
  const [mode, setMode] = useState<WaveMode>('all');
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const showSent = mode === 'all' || mode === 'day' || mode === 'night';
  const showEngagement = mode === 'all' || mode === 'engagement';

  const maxDayValue = useMemo(() => {
    const vals = dailySeries.map((d) => {
      if (mode === 'day') return d.daySent;
      if (mode === 'night') return d.nightSent;
      if (mode === 'engagement') return Math.max(d.opens, d.clicks);
      return Math.max(d.sent, d.opens, d.clicks);
    });
    return Math.max(4, ...vals);
  }, [dailySeries, mode]);

  const totalSent14d = useMemo(
    () =>
      dailySeries.reduce((sum, d) => {
        if (mode === 'day') return sum + d.daySent;
        if (mode === 'night') return sum + d.nightSent;
        return sum + d.sent;
      }, 0),
    [dailySeries, mode]
  );

  // Coordinate space for crisp responsive SVG
  const W = 840;
  const H = 204;
  const padLeft = 18;
  const padRight = 18;
  const padTop = 20;
  const baselineY = 176;
  const usableW = W - padLeft - padRight;
  const usableH = baselineY - padTop;

  const count = Math.max(2, dailySeries.length);
  const stepX = usableW / (count - 1);

  // Exact data anchor points + memoized smooth spline paths (zero per-frame React re-renders;
  // all liquid motion runs on pure GPU-composited CSS layers at 60/120fps)
  const {
    exactPoints,
    sentFrontArea,
    sentFrontLine,
    sentGhostArea,
    opensArea,
    opensLine,
    clicksLine,
  } = useMemo(() => {
    const mapY = (val: number) => {
      if (val <= 0) return baselineY - 2.5;
      const ratio = val / maxDayValue;
      return baselineY - Math.max(10, ratio * usableH);
    };

    const getSent = (d: DailySeriesPoint) => {
      if (mode === 'day') return d.daySent;
      if (mode === 'night') return d.nightSent;
      return d.sent;
    };

    const anchors = dailySeries.map((d, i) => {
      const x = padLeft + i * stepX;
      return {
        x,
        sentY: mapY(getSent(d)),
        opensY: mapY(d.opens),
        clicksY: mapY(d.clicks),
      };
    });

    const sentPts: Point[] = anchors.map((a) => ({ x: a.x, y: a.sentY }));
    const ghostPts: Point[] = dailySeries.map((d, i) => ({
      x: padLeft + i * stepX,
      y: mapY(getSent(d) * 0.88),
    }));
    const opensPts: Point[] = anchors.map((a) => ({ x: a.x, y: a.opensY }));
    const clicksPts: Point[] = anchors.map((a) => ({ x: a.x, y: a.clicksY }));

    return {
      exactPoints: anchors,
      sentFrontArea: showSent && sentPts.length > 0 ? buildClosedAreaPath(sentPts, baselineY) : '',
      sentFrontLine: showSent && sentPts.length > 0 ? buildSmoothSplinePath(sentPts) : '',
      sentGhostArea: showSent && ghostPts.length > 0 ? buildClosedAreaPath(ghostPts, baselineY) : '',
      opensArea: showEngagement && opensPts.length > 0 ? buildClosedAreaPath(opensPts, baselineY) : '',
      opensLine: showEngagement && opensPts.length > 0 ? buildSmoothSplinePath(opensPts) : '',
      clicksLine: showEngagement && clicksPts.length > 0 ? buildSmoothSplinePath(clicksPts) : '',
    };
  }, [dailySeries, maxDayValue, mode, showEngagement, showSent, stepX, usableH]);

  // Seamless 280px repeating liquid ribbon path (spans -280..1120 so translate3d(-280px -> 0) loops invisibly)
  const buildFlowRibbon = (yMid: number, amp: number, thickness: number): string => {
    const period = 280;
    const half = period / 2;
    let top = `M -280 ${yMid}`;
    for (let x = -280; x < 1120; x += period) {
      top += ` Q ${x + half * 0.5} ${yMid - amp}, ${x + half} ${yMid} T ${x + period} ${yMid}`;
    }
    let bottom = ` L 1120 ${yMid + thickness}`;
    for (let x = 1120; x > -280; x -= period) {
      bottom += ` Q ${x - half * 0.5} ${yMid + thickness + amp * 0.75}, ${x - half} ${yMid + thickness} T ${x - period} ${yMid + thickness}`;
    }
    return `${top}${bottom} Z`;
  };

  const liquidRibbonUpper = useMemo(() => buildFlowRibbon(76, 12, 26), []);
  const liquidRibbonMid = useMemo(() => buildFlowRibbon(116, 10, 28), []);
  const liquidRibbonLower = useMemo(() => buildFlowRibbon(148, 8, 22), []);
  const opensRibbon = useMemo(() => buildFlowRibbon(132, 9, 24), []);

  const activeDay = hoveredIndex !== null ? dailySeries[hoveredIndex] : null;
  const activeAnchor = hoveredIndex !== null ? exactPoints[hoveredIndex] : null;

  // Percentage X clamped cleanly inside [12%, 88%] for the floating tooltip
  const tooltipLeftPct = activeAnchor
    ? Math.max(12, Math.min(88, (activeAnchor.x / W) * 100))
    : 50;

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || dailySeries.length === 0) return;
    const relX = ((e.clientX - rect.left) / rect.width) * W;
    const idx = Math.round((relX - padLeft) / stepX);
    const clamped = Math.max(0, Math.min(dailySeries.length - 1, idx));
    if (clamped !== hoveredIndex) {
      setHoveredIndex(clamped);
    }
  };

  return (
    <motion.section
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, delay: 0.05, ease: [0.22, 1, 0.36, 1] }}
      className="surface-card rounded-2xl p-5 sm:p-6"
    >
      {/* Header & Interactive Wave Mode Controls */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-4 border-b border-slate-200/80 dark:border-slate-800/80">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            14-day sending &amp; engagement flow
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Flowing daily wave of tracked emails sent, recipient opens, and link clicks
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Mode Segmented Filter */}
          <div
            role="group"
            aria-label="Chart wave filter"
            className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800/90 rounded-lg overflow-x-auto max-w-full"
          >
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'day', label: 'Day 3–6 PM' },
                { id: 'night', label: 'Night 11–2 AM' },
                { id: 'engagement', label: 'Opens' },
              ] as const
            ).map((opt) => {
              const active = mode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setMode(opt.id)}
                  className={`relative px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'text-slate-900 dark:text-white'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="waveChartModeActive"
                      transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                      className="absolute inset-0 bg-white dark:bg-slate-900 rounded-md shadow-xs pointer-events-none"
                    />
                  )}
                  <span className="relative z-10">{opt.label}</span>
                </button>
              );
            })}
          </div>

          {/* Live Readout */}
          <span className="text-xs font-mono tabular-nums text-slate-700 dark:text-slate-200 border-l border-slate-200 dark:border-slate-700 pl-3 min-w-[205px] text-right">
            {activeDay
              ? mode === 'day'
                ? `${activeDay.label} Day: ${activeDay.daySent} sent`
                : mode === 'night'
                  ? `${activeDay.label} Night: ${activeDay.nightSent} sent`
                  : `${activeDay.label}: ${activeDay.sent} sent · ${activeDay.opens} opens`
              : `${totalSent14d} ${mode === 'day' ? 'Day' : mode === 'night' ? 'Night' : ''} sent in 14d · Peak ${maxDayValue}/day`}
          </span>
        </div>
      </div>

      {/* Legend Row */}
      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
        <div className="flex flex-wrap items-center gap-4">
          {showSent && (
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-1.5 rounded-full bg-gradient-to-r from-blue-600 to-sky-400 inline-block" aria-hidden="true" />
              {mode === 'day'
                ? 'Day Shift (3–6 PM WAT)'
                : mode === 'night'
                  ? 'Night Shift (11 PM–2 AM WAT)'
                  : 'Emails sent'}
            </span>
          )}
          {showEngagement && (
            <>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-1.5 rounded-full bg-emerald-500 inline-block" aria-hidden="true" />
                Opens
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-1.5 rounded-full bg-violet-500 inline-block" aria-hidden="true" />
                Clicks
              </span>
            </>
          )}
        </div>
        {totalSent14d === 0 && (
          <span className="text-[11px] text-slate-400 dark:text-slate-500">
            Wave rises automatically as tracked emails are sent
          </span>
        )}
      </div>

      {/* Interactive Flowing Wave SVG */}
      <div className="mt-2 relative select-none">
        {/* Crisp Floating Hover Tooltip */}
        <AnimatePresence>
          {activeDay && activeAnchor && (
            <motion.div
              key="wave-tooltip"
              initial={{ opacity: 0, y: 4, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 2, scale: 0.97 }}
              transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
              style={{ left: `${tooltipLeftPct}%` }}
              className="pointer-events-none absolute top-0 z-20 -translate-x-1/2 rounded-xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200/90 dark:border-slate-700/90 shadow-lg px-3 py-2 text-[11px] whitespace-nowrap transition-[left] duration-150 ease-out"
            >
              <div className="font-semibold text-slate-900 dark:text-white flex items-center justify-between gap-3">
                <span>{activeDay.label}</span>
                {activeDay.sent > 0 && (
                  <span className="font-mono tabular-nums text-[10px] text-slate-400 dark:text-slate-500">
                    {activeDay.daySent}d / {activeDay.nightSent}n
                  </span>
                )}
              </div>
              <div className="mt-1 flex items-center gap-2.5 font-mono tabular-nums">
                {showSent && (
                  <span className="text-blue-700 dark:text-sky-400 font-semibold">
                    {mode === 'day'
                      ? activeDay.daySent
                      : mode === 'night'
                        ? activeDay.nightSent
                        : activeDay.sent}{' '}
                    sent
                  </span>
                )}
                {showEngagement && (
                  <>
                    <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                      {activeDay.opens} open{activeDay.opens === 1 ? '' : 's'}
                    </span>
                    {activeDay.clicks > 0 && (
                      <span className="text-violet-700 dark:text-violet-400 font-medium">
                        {activeDay.clicks} click{activeDay.clicks === 1 ? '' : 's'}
                      </span>
                    )}
                  </>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          onPointerMove={handlePointerMove}
          onPointerLeave={() => setHoveredIndex(null)}
          className="w-full h-48 sm:h-52 overflow-visible cursor-crosshair touch-pan-y"
          role="img"
          aria-label="14-day flowing wave chart of emails sent, opens, and link clicks"
        >
          <defs>
            {/* Electric-blue primary sent wave fill */}
            <linearGradient id={`sent-fill-${uid}`} x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.48" />
              <stop offset="48%" stopColor="#2563EB" stopOpacity="0.26" />
              <stop offset="100%" stopColor="#1D4ED8" stopOpacity="0.04" />
            </linearGradient>

            {/* Deeper ghost harmonic sent wave fill */}
            <linearGradient id={`sent-ghost-${uid}`} x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#60A5FA" stopOpacity="0.26" />
              <stop offset="100%" stopColor="#1D4ED8" stopOpacity="0.02" />
            </linearGradient>

            {/* Electric-blue crest stroke gradient */}
            <linearGradient id={`sent-stroke-${uid}`} x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#2563EB" />
              <stop offset="50%" stopColor="#38BDF8" />
              <stop offset="100%" stopColor="#2563EB" />
            </linearGradient>

            {/* Running luminous sheen sweeping across the liquid */}
            <linearGradient id={`liquid-sheen-${uid}`} x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#7DD3FC" stopOpacity="0" />
              <stop offset="50%" stopColor="#E0F2FE" stopOpacity="0.34" />
              <stop offset="100%" stopColor="#7DD3FC" stopOpacity="0" />
            </linearGradient>

            {/* Emerald opens wave fill */}
            <linearGradient id={`opens-fill-${uid}`} x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#10B981" stopOpacity="0.34" />
              <stop offset="100%" stopColor="#10B981" stopOpacity="0.03" />
            </linearGradient>

            {/* Clip paths to keep running liquid currents neatly inside each wave */}
            <clipPath id={`sent-clip-${uid}`}>
              {sentFrontArea && <path d={sentFrontArea} />}
            </clipPath>
            <clipPath id={`opens-clip-${uid}`}>
              {opensArea && <path d={opensArea} />}
            </clipPath>

            {/* Subtle luminous wave glow */}
            <filter id={`wave-glow-${uid}`} x="-10%" y="-25%" width="120%" height="150%">
              <feGaussianBlur stdDeviation="2.5" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* Subtle horizontal grid hairlines */}
          {[0.25, 0.5, 0.75, 1].map((frac) => {
            const y = baselineY - usableH * frac;
            return (
              <line
                key={frac}
                x1={padLeft}
                y1={y}
                x2={W - padRight}
                y2={y}
                className="stroke-slate-200/75 dark:stroke-slate-800/80"
                strokeWidth="1"
                strokeDasharray="3 4"
              />
            );
          })}
          {/* Crisp baseline */}
          <line
            x1={padLeft}
            y1={baselineY}
            x2={W - padRight}
            y2={baselineY}
            className="stroke-slate-200 dark:stroke-slate-800"
            strokeWidth="1"
          />

          {/* Secondary Ghost Harmonic Wave (GPU-composited gentle liquid swell) */}
          {showSent && sentGhostArea && (
            <motion.path
              key={`ghost-${mode}`}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
              d={sentGhostArea}
              fill={`url(#sent-ghost-${uid})`}
              className="chart-ghost-breath"
            />
          )}

          {/* Primary Running Liquid Wave (Emails Sent) */}
          {showSent && sentFrontArea && (
            <motion.g
              key={`sent-${mode}`}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
            >
              <path d={sentFrontArea} fill={`url(#sent-fill-${uid})`} />

              {/* Pure GPU-composited internal liquid currents, sheen sweep & drifting bubbles */}
              <g clipPath={`url(#sent-clip-${uid})`} pointerEvents="none">
                <path
                  d={liquidRibbonUpper}
                  fill="#7DD3FC"
                  opacity="0.24"
                  className="chart-liquid-fast"
                />
                <path
                  d={liquidRibbonMid}
                  fill="#38BDF8"
                  opacity="0.19"
                  className="chart-liquid-back"
                />
                <path
                  d={liquidRibbonLower}
                  fill="#93C5FD"
                  opacity="0.16"
                  className="chart-liquid-slow"
                />
                <rect
                  x="0"
                  y={padTop}
                  width="240"
                  height={usableH + 10}
                  fill={`url(#liquid-sheen-${uid})`}
                  className="chart-liquid-sheen"
                />
                {/* Subtle micro-bubbles drifting forward inside the liquid */}
                <circle cx="140" cy="154" r="2.2" fill="#E0F2FE" className="chart-bubble-a" />
                <circle cx="340" cy="148" r="1.8" fill="#BAE6FD" className="chart-bubble-b" />
                <circle cx="540" cy="158" r="2.4" fill="#E0F2FE" className="chart-bubble-c" />
                <circle cx="710" cy="150" r="1.9" fill="#BAE6FD" className="chart-bubble-a" />
              </g>

              {/* Base crest line */}
              <path
                d={sentFrontLine}
                fill="none"
                stroke={`url(#sent-stroke-${uid})`}
                strokeWidth="2.5"
                strokeLinecap="round"
                filter={`url(#wave-glow-${uid})`}
              />
              {/* Flowing liquid specular highlight gliding continuously along the top surface */}
              <path
                d={sentFrontLine}
                fill="none"
                stroke="#E0F2FE"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeDasharray="64 256"
                opacity="0.85"
                className="chart-crest-run"
              />
            </motion.g>
          )}

          {/* Opens Running Liquid Layer */}
          {showEngagement && opensArea && (
            <motion.g
              key={`opens-${mode}`}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
            >
              <path d={opensArea} fill={`url(#opens-fill-${uid})`} />
              <g clipPath={`url(#opens-clip-${uid})`} pointerEvents="none">
                <path
                  d={opensRibbon}
                  fill="#6EE7B7"
                  opacity="0.22"
                  className="chart-liquid-fast"
                />
              </g>
              <path
                d={opensLine}
                fill="none"
                stroke="#10B981"
                strokeWidth="2"
                strokeLinecap="round"
              />
              <path
                d={opensLine}
                fill="none"
                stroke="#A7F3D0"
                strokeWidth="1.35"
                strokeLinecap="round"
                strokeDasharray="48 272"
                opacity="0.75"
                className="chart-crest-run"
              />
            </motion.g>
          )}

          {/* Clicks Delicate Wave Line */}
          {showEngagement && clicksLine && (
            <path
              d={clicksLine}
              fill="none"
              stroke="#8B5CF6"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeDasharray="4 3"
              opacity="0.9"
            />
          )}

          {/* Smooth Spring-Gliding Hover Scrubber & Luminous Anchor Dots */}
          {activeAnchor && activeDay && (
            <motion.g
              initial={false}
              animate={{ x: activeAnchor.x }}
              transition={{ type: 'spring', stiffness: 520, damping: 38, mass: 0.6 }}
            >
              <line
                x1={0}
                y1={padTop - 4}
                x2={0}
                y2={baselineY}
                className="stroke-blue-500/50 dark:stroke-sky-400/50"
                strokeWidth="1.25"
                strokeDasharray="3 3"
              />
              {showSent && (
                <motion.g
                  initial={false}
                  animate={{ y: activeAnchor.sentY }}
                  transition={{ type: 'spring', stiffness: 520, damping: 38, mass: 0.6 }}
                >
                  <circle cx={0} cy={0} r="8" fill="#38BDF8" opacity="0.24" />
                  <circle
                    cx={0}
                    cy={0}
                    r="4"
                    fill="#2563EB"
                    stroke="#FFFFFF"
                    strokeWidth="1.75"
                  />
                </motion.g>
              )}
              {showEngagement && (
                <>
                  <motion.circle
                    initial={false}
                    animate={{ cy: activeAnchor.opensY }}
                    transition={{ type: 'spring', stiffness: 520, damping: 38, mass: 0.6 }}
                    cx={0}
                    r="3.5"
                    fill="#10B981"
                    stroke="#FFFFFF"
                    strokeWidth="1.5"
                  />
                  {activeDay.clicks > 0 && (
                    <motion.circle
                      initial={false}
                      animate={{ cy: activeAnchor.clicksY }}
                      transition={{ type: 'spring', stiffness: 520, damping: 38, mass: 0.6 }}
                      cx={0}
                      r="3"
                      fill="#8B5CF6"
                      stroke="#FFFFFF"
                      strokeWidth="1.4"
                    />
                  )}
                </>
              )}
            </motion.g>
          )}

          {/* X-Axis Day Labels */}
          {dailySeries.map((day, idx) => {
            const showLabel = idx % 2 === 0 || idx === dailySeries.length - 1;
            if (!showLabel) return null;
            const x = padLeft + idx * stepX;
            const isActive = hoveredIndex === idx;
            return (
              <text
                key={day.date}
                x={x}
                y={H - 6}
                textAnchor={idx === 0 ? 'start' : idx === dailySeries.length - 1 ? 'end' : 'middle'}
                className={`text-[10.5px] font-mono tabular-nums transition-colors duration-150 ${
                  isActive
                    ? 'fill-blue-700 dark:fill-sky-400 font-semibold'
                    : 'fill-slate-500 dark:fill-slate-400'
                }`}
              >
                {day.label}
              </text>
            );
          })}
        </svg>
      </div>
    </motion.section>
  );
}
