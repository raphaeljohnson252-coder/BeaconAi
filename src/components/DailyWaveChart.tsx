import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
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
  const [phase, setPhase] = useState(0);
  const svgRef = useRef<SVGSVGElement | null>(null);

  // Smooth, low-overhead traveling liquid wave phase (pauses automatically for reduced motion or hidden tab)
  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (media.matches) return;

    let rafId = 0;
    let lastTime = performance.now();

    const tick = (now: number) => {
      if (document.visibilityState === 'visible') {
        const dt = Math.min(0.05, (now - lastTime) / 1000);
        setPhase((prev) => (prev + dt * 1.45) % (Math.PI * 200));
      }
      lastTime = now;
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  const showSent = mode === 'all' || mode === 'day' || mode === 'night';
  const showEngagement = mode === 'all' || mode === 'engagement';

  const getSentMetric = (d: DailySeriesPoint) => {
    if (mode === 'day') return d.daySent;
    if (mode === 'night') return d.nightSent;
    return d.sent;
  };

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

  const mapY = (val: number) => {
    if (val <= 0) return baselineY - 2;
    const ratio = val / maxDayValue;
    return baselineY - Math.max(10, ratio * usableH);
  };

  // Exact data anchor points (used for hover dots & crisp alignment)
  const exactPoints = useMemo(() => {
    return dailySeries.map((d, i) => {
      const x = padLeft + i * stepX;
      return {
        x,
        sentY: mapY(getSentMetric(d)),
        opensY: mapY(d.opens),
        clicksY: mapY(d.clicks),
      };
    });
  }, [dailySeries, maxDayValue, stepX, mode]);

  // Sub-sampled flowing wave paths with gentle liquid undulation
  const sampleWavePoints = (
    getter: (d: DailySeriesPoint) => number,
    phaseOffset: number,
    ampScale: number
  ): Point[] => {
    if (dailySeries.length === 0) return [];
    const subSteps = 4; // 4 interpolated points per day for silky liquid ripple
    const pts: Point[] = [];
    const totalSegs = dailySeries.length - 1;

    for (let i = 0; i <= totalSegs * subSteps; i++) {
      const t = i / subSteps;
      const idx = Math.min(totalSegs - 1, Math.floor(t));
      const frac = t - idx;

      // Cosine interpolation between neighboring days for natural fluid slope
      const smoothFrac = (1 - Math.cos(frac * Math.PI)) * 0.5;
      const v0 = getter(dailySeries[idx]);
      const v1 = getter(dailySeries[Math.min(totalSegs, idx + 1)]);
      const interpVal = v0 + (v1 - v0) * smoothFrac;

      const x = padLeft + t * stepX;
      const baseY = interpVal <= 0 ? baselineY - 3 : baselineY - Math.max(10, (interpVal / maxDayValue) * usableH);

      // Gentle traveling fluid ripple (stronger on crests, calm near zero)
      const energy = interpVal > 0 ? 1 : 0.45;
      const ripple =
        Math.sin(t * 1.15 - phase + phaseOffset) * 2.4 * ampScale * energy +
        Math.cos(t * 2.1 + phase * 0.65 + phaseOffset) * 0.9 * ampScale * energy;

      const y = Math.min(baselineY - 1.5, Math.max(padTop - 4, baseY + ripple));
      pts.push({ x, y });
    }
    return pts;
  };

  const sentFrontPts = showSent ? sampleWavePoints(getSentMetric, 0, 1.0) : [];
  const sentGhostPts = showSent ? sampleWavePoints((d) => getSentMetric(d) * 0.86, 1.45, 1.35) : [];
  const opensPts = showEngagement ? sampleWavePoints((d) => d.opens, 2.2, 0.85) : [];
  const clicksPts = showEngagement ? sampleWavePoints((d) => d.clicks, 3.6, 0.65) : [];

  const activeDay = hoveredIndex !== null ? dailySeries[hoveredIndex] : null;
  const activeAnchor = hoveredIndex !== null ? exactPoints[hoveredIndex] : null;

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || dailySeries.length === 0) return;
    const relX = ((e.clientX - rect.left) / rect.width) * W;
    const idx = Math.round((relX - padLeft) / stepX);
    const clamped = Math.max(0, Math.min(dailySeries.length - 1, idx));
    setHoveredIndex(clamped);
  };

  return (
    <motion.section
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, delay: 0.05, ease: [0.16, 1, 0.3, 1] }}
      className="surface-card rounded-xl p-5 sm:p-6"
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
          <span className="text-xs font-mono tabular-nums text-slate-700 dark:text-slate-200 border-l border-slate-200 dark:border-slate-700 pl-3 min-w-[210px] text-right">
            {activeDay
              ? mode === 'day'
                ? `${activeDay.label} Day: ${activeDay.daySent} sent`
                : mode === 'night'
                  ? `${activeDay.label} Night: ${activeDay.nightSent} sent`
                  : `${activeDay.label}: ${activeDay.sent} sent (${activeDay.daySent}d/${activeDay.nightSent}n) · ${activeDay.opens} opens`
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
              <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.42" />
              <stop offset="45%" stopColor="#2563EB" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#2563EB" stopOpacity="0.01" />
            </linearGradient>

            {/* Deeper ghost harmonic sent wave fill */}
            <linearGradient id={`sent-ghost-${uid}`} x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#60A5FA" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#1D4ED8" stopOpacity="0.0" />
            </linearGradient>

            {/* Electric-blue crest stroke gradient */}
            <linearGradient id={`sent-stroke-${uid}`} x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#2563EB" />
              <stop offset="50%" stopColor="#38BDF8" />
              <stop offset="100%" stopColor="#2563EB" />
            </linearGradient>

            {/* Emerald opens wave fill */}
            <linearGradient id={`opens-fill-${uid}`} x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#10B981" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#10B981" stopOpacity="0.01" />
            </linearGradient>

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

          {/* Secondary Ghost Harmonic Wave (Emails Sent Depth Layer) */}
          {showSent && sentGhostPts.length > 0 && (
            <path
              d={buildClosedAreaPath(sentGhostPts, baselineY)}
              fill={`url(#sent-ghost-${uid})`}
            />
          )}

          {/* Primary Flowing Liquid Wave (Emails Sent) */}
          {showSent && sentFrontPts.length > 0 && (
            <>
              <path
                d={buildClosedAreaPath(sentFrontPts, baselineY)}
                fill={`url(#sent-fill-${uid})`}
              />
              <path
                d={buildSmoothSplinePath(sentFrontPts)}
                fill="none"
                stroke={`url(#sent-stroke-${uid})`}
                strokeWidth="2.4"
                strokeLinecap="round"
                filter={`url(#wave-glow-${uid})`}
              />
            </>
          )}

          {/* Opens Wave Layer */}
          {showEngagement && opensPts.length > 0 && (
            <>
              <path
                d={buildClosedAreaPath(opensPts, baselineY)}
                fill={`url(#opens-fill-${uid})`}
              />
              <path
                d={buildSmoothSplinePath(opensPts)}
                fill="none"
                stroke="#10B981"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </>
          )}

          {/* Clicks Delicate Wave Line */}
          {showEngagement && clicksPts.length > 0 && (
            <path
              d={buildSmoothSplinePath(clicksPts)}
              fill="none"
              stroke="#8B5CF6"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeDasharray="4 3"
              opacity="0.9"
            />
          )}

          {/* Hover Vertical Scrubber & Luminous Anchor Dots */}
          {activeAnchor && activeDay && (
            <g>
              <line
                x1={activeAnchor.x}
                y1={padTop - 4}
                x2={activeAnchor.x}
                y2={baselineY}
                className="stroke-blue-500/45 dark:stroke-sky-400/45"
                strokeWidth="1.25"
                strokeDasharray="3 3"
              />
              {showSent && (
                <>
                  <circle
                    cx={activeAnchor.x}
                    cy={activeAnchor.sentY}
                    r="7"
                    fill="#38BDF8"
                    opacity="0.22"
                  />
                  <circle
                    cx={activeAnchor.x}
                    cy={activeAnchor.sentY}
                    r="3.8"
                    fill="#2563EB"
                    stroke="#FFFFFF"
                    strokeWidth="1.6"
                  />
                </>
              )}
              {showEngagement && (
                <>
                  <circle
                    cx={activeAnchor.x}
                    cy={activeAnchor.opensY}
                    r="3.4"
                    fill="#10B981"
                    stroke="#FFFFFF"
                    strokeWidth="1.5"
                  />
                  {activeDay.clicks > 0 && (
                    <circle
                      cx={activeAnchor.x}
                      cy={activeAnchor.clicksY}
                      r="3"
                      fill="#8B5CF6"
                      stroke="#FFFFFF"
                      strokeWidth="1.4"
                    />
                  )}
                </>
              )}
            </g>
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
                className={`text-[10.5px] font-mono tabular-nums transition-colors ${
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
