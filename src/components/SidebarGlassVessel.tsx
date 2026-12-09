import { useEffect, useId, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';

interface SidebarGlassVesselProps {
  totalTracked: number;
  openedEmails: number;
  totalViews: number;
  onInspectEmails: () => void;
}

interface ActiveDrop {
  id: number;
  electric: boolean;
}

function computeVesselMilestone(count: number): { fillRatio: number; target: number } {
  if (count <= 0) return { fillRatio: 0.08, target: 25 };
  const tiers = [10, 25, 50, 100, 250, 500, 1000, 2500, 5000];
  const target = tiers.find((t) => count < t) ?? Math.ceil(count / 1000) * 1000 + 1000;
  // Keep fill visually rich between 18% and 88% so the liquid surface & waves always stay framed inside the pot
  const raw = count / target;
  const fillRatio = Math.min(0.88, Math.max(0.18, 0.14 + raw * 0.74));
  return { fillRatio, target };
}

export function SidebarGlassVessel({
  totalTracked,
  openedEmails,
  totalViews,
  onInspectEmails,
}: SidebarGlassVesselProps) {
  const uid = useId().replace(/:/g, '');
  const { fillRatio, target } = computeVesselMilestone(totalTracked);

  const [drops, setDrops] = useState<ActiveDrop[]>([]);
  const [rippleKey, setRippleKey] = useState(0);
  const [sparkActive, setSparkActive] = useState(false);

  const nextDropIdRef = useRef(1);
  const prevSignalRef = useRef({ tracked: totalTracked, views: totalViews });
  const timersRef = useRef<number[]>([]);

  const scheduleDrop = (electric: boolean) => {
    const id = nextDropIdRef.current++;
    setDrops((prev) => [...prev.slice(-3), { id, electric }]);

    // Trigger splash ripple right as the droplet meets the liquid surface (~540ms)
    const impactTimer = window.setTimeout(() => {
      setRippleKey((k) => k + 1);
      if (electric) {
        setSparkActive(true);
        const sparkOff = window.setTimeout(() => setSparkActive(false), 520);
        timersRef.current.push(sparkOff);
      }
    }, 520);

    const cleanupTimer = window.setTimeout(() => {
      setDrops((prev) => prev.filter((d) => d.id !== id));
    }, 980);

    timersRef.current.push(impactTimer, cleanupTimer);
  };

  // Cleanup pending timers on unmount
  useEffect(() => {
    return () => {
      for (const t of timersRef.current) {
        window.clearTimeout(t);
      }
    };
  }, []);

  // Drop a luminous electric-water droplet immediately whenever a new email is tracked or viewed
  useEffect(() => {
    const prev = prevSignalRef.current;
    if (totalTracked > prev.tracked || totalViews > prev.views) {
      scheduleDrop(true);
    }
    prevSignalRef.current = { tracked: totalTracked, views: totalViews };
  }, [totalTracked, totalViews]);

  // Ambient rhythmic droplet synced gently to volume (faster when active, calm trickle when quiet)
  useEffect(() => {
    const intervalMs = totalTracked > 40 ? 2800 : totalTracked > 0 ? 3800 : 5400;
    const initialTimer = window.setTimeout(() => {
      scheduleDrop(totalTracked > 0);
    }, 1100);
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        scheduleDrop(totalTracked > 0);
      }
    }, intervalMs);
    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(interval);
    };
  }, [totalTracked]);

  // Interior liquid bounds inside SVG viewBox 0 0 180 144
  // Vessel cavity runs from y = 32 (neck) to y = 128 (base)
  const cavityTop = 34;
  const cavityBottom = 126;
  const surfaceY = Math.round(cavityBottom - (cavityBottom - cavityTop) * fillRatio);
  const dropStartY = 12;
  const dropTravelY = Math.max(24, surfaceY - dropStartY + 2);

  return (
    <div className="sidebar-vessel-wrap px-3 pt-1.5 pb-2.5">
      <button
        type="button"
        onClick={() => {
          scheduleDrop(true);
          onInspectEmails();
        }}
        title="Tracked email reservoir — click to view all tracked emails"
        className="sidebar-vessel-card group w-full text-left rounded-xl border border-slate-200/85 dark:border-slate-800/90 bg-slate-50/75 dark:bg-slate-900/60 hover:bg-white dark:hover:bg-slate-900 hover:border-blue-300/80 dark:hover:border-blue-500/40 transition-all duration-200 p-2.5 cursor-pointer focus:outline-none"
      >
        <div className="flex items-center justify-between gap-2 mb-1">
          <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap">
            Tracker pulse
          </span>
          <span className="text-[11px] font-mono tabular-nums text-blue-700 dark:text-sky-400 font-medium whitespace-nowrap">
            {totalTracked} / {target}
          </span>
        </div>

        {/* Translucent Glass Pot with Electric-Water Droplets */}
        <div className="relative flex items-center justify-center">
          <svg
            viewBox="0 0 180 140"
            className="sidebar-vessel-svg w-full overflow-visible select-none"
            aria-hidden="true"
          >
            <defs>
              {/* Interior cavity clip path (rounded glass pot silhouette) */}
              <clipPath id={`pot-clip-${uid}`}>
                <path d="M 60 28 L 120 28 L 120 35 C 120 43 142 52 142 82 C 142 112 124 128 90 128 C 56 128 38 112 38 82 C 38 52 60 43 60 35 Z" />
              </clipPath>

              {/* Luminous electric-blue liquid vertical gradient */}
              <linearGradient id={`liquid-main-${uid}`} x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.92" />
                <stop offset="42%" stopColor="#2563EB" stopOpacity="0.92" />
                <stop offset="100%" stopColor="#1E3A8A" stopOpacity="0.96" />
              </linearGradient>

              {/* Secondary translucent wave layer */}
              <linearGradient id={`liquid-back-${uid}`} x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#7DD3FC" stopOpacity="0.55" />
                <stop offset="100%" stopColor="#1D4ED8" stopOpacity="0.55" />
              </linearGradient>

              {/* Glass wall reflection gradient */}
              <linearGradient id={`glass-shine-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.55" />
                <stop offset="45%" stopColor="#FFFFFF" stopOpacity="0.06" />
                <stop offset="100%" stopColor="#38BDF8" stopOpacity="0.16" />
              </linearGradient>

              {/* Droplet gradient */}
              <linearGradient id={`drop-grad-${uid}`} x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#BAE6FD" />
                <stop offset="60%" stopColor="#38BDF8" />
                <stop offset="100%" stopColor="#2563EB" />
              </linearGradient>

              {/* Subtle electric glow filter */}
              <filter id={`electric-glow-${uid}`} x="-35%" y="-35%" width="170%" height="170%">
                <feGaussianBlur stdDeviation="2.4" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>

              {/* Ambient glow beneath glass base */}
              <radialGradient id={`base-glow-${uid}`} cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.34" />
                <stop offset="100%" stopColor="#38BDF8" stopOpacity="0" />
              </radialGradient>
            </defs>

            {/* Soft luminous pool underneath the glass base */}
            <ellipse
              cx="90"
              cy="131"
              rx="46"
              ry="7"
              fill={`url(#base-glow-${uid})`}
              className="transition-opacity duration-300 opacity-70 group-hover:opacity-100"
            />

            {/* Minimalist emitter nozzle at top center */}
            <path
              d="M 85 2 L 95 2 L 92.5 9 C 92 10.5 88 10.5 87.5 9 Z"
              className="fill-slate-300 dark:fill-slate-700"
            />
            <circle
              cx="90"
              cy="10"
              r="2.2"
              fill="#38BDF8"
              filter={`url(#electric-glow-${uid})`}
              className="opacity-85"
            />

            {/* Back glass tint */}
            <path
              d="M 60 28 L 120 28 L 120 35 C 120 43 142 52 142 82 C 142 112 124 128 90 128 C 56 128 38 112 38 82 C 38 52 60 43 60 35 Z"
              className="fill-sky-100/35 dark:fill-slate-950/70"
            />

            {/* Clipped Liquid Interior */}
            <g clipPath={`url(#pot-clip-${uid})`}>
              {/* Smooth vertical fill transition */}
              <motion.g
                initial={false}
                animate={{ y: surfaceY }}
                transition={{ type: 'spring', stiffness: 70, damping: 16 }}
              >
                {/* Back harmonic wave (slower, translucent) */}
                <g className="vessel-wave-back">
                  <path
                    d="M -140 2 Q -105 -5 -70 2 T 0 2 T 70 2 T 140 2 T 210 2 T 280 2 L 280 140 L -140 140 Z"
                    fill={`url(#liquid-back-${uid})`}
                  />
                </g>

                {/* Front primary luminous electric-water wave */}
                <g className="vessel-wave-front">
                  <path
                    d="M -140 0 Q -105 6 -70 0 T 0 0 T 70 0 T 140 0 T 210 0 T 280 0 L 280 140 L -140 140 Z"
                    fill={`url(#liquid-main-${uid})`}
                  />
                  {/* Glowing meniscus edge */}
                  <path
                    d="M -140 0 Q -105 6 -70 0 T 0 0 T 70 0 T 140 0 T 210 0 T 280 0"
                    fill="none"
                    stroke="#BAE6FD"
                    strokeWidth="1.8"
                    strokeOpacity="0.9"
                    filter={`url(#electric-glow-${uid})`}
                  />
                </g>

                {/* Subtle rising micro-bubbles inside the fluid */}
                <circle cx="72" cy="36" r="1.8" fill="#BAE6FD" className="vessel-bubble-1" />
                <circle cx="96" cy="48" r="1.4" fill="#E0F2FE" className="vessel-bubble-2" />
                <circle cx="110" cy="32" r="2.1" fill="#7DD3FC" className="vessel-bubble-3" />

                {/* Impact Surface Ripple + Electric Shimmer on droplet landing */}
                <AnimatePresence>
                  {rippleKey > 0 && (
                    <motion.ellipse
                      key={rippleKey}
                      cx="90"
                      cy="1"
                      rx="6"
                      ry="2"
                      fill="none"
                      stroke="#E0F2FE"
                      strokeWidth="1.6"
                      initial={{ scale: 0.4, opacity: 0.95 }}
                      animate={{ scale: 4.8, opacity: 0 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.65, ease: [0.16, 1, 0.3, 1] }}
                      style={{ transformOrigin: '90px 1px' }}
                    />
                  )}
                </AnimatePresence>

                {/* Brief electric arc dance across meniscus when a droplet lands */}
                <AnimatePresence>
                  {sparkActive && (
                    <motion.path
                      key={`spark-${rippleKey}`}
                      d="M 62 0 L 72 -4 L 81 2 L 90 -5 L 99 2 L 108 -3 L 118 0"
                      fill="none"
                      stroke="#E0F2FE"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      filter={`url(#electric-glow-${uid})`}
                      initial={{ opacity: 0, pathLength: 0.2 }}
                      animate={{ opacity: [0, 1, 0.7, 0], pathLength: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.48, ease: 'easeOut' }}
                    />
                  )}
                </AnimatePresence>
              </motion.g>
            </g>

            {/* Falling Luminous Droplets */}
            <AnimatePresence>
              {drops.map((drop) => (
                <motion.g
                  key={drop.id}
                  initial={{ y: dropStartY, opacity: 0, scale: 0.7 }}
                  animate={{
                    y: [dropStartY, dropStartY + dropTravelY],
                    opacity: [0.95, 1, 0.95],
                    scaleY: [0.9, 1.28, 0.85],
                    scaleX: [0.95, 0.84, 1.1],
                  }}
                  exit={{ opacity: 0 }}
                  transition={{
                    duration: 0.54,
                    ease: [0.45, 0.02, 0.88, 0.55],
                  }}
                >
                  <path
                    d="M 90 -6 C 90 -6 94.2 -0.2 94.2 2.4 C 94.2 4.8 92.3 6.6 90 6.6 C 87.7 6.6 85.8 4.8 85.8 2.4 C 85.8 -0.2 90 -6 90 -6 Z"
                    fill={`url(#drop-grad-${uid})`}
                    filter={drop.electric ? `url(#electric-glow-${uid})` : undefined}
                  />
                  <ellipse cx="88.7" cy="1.8" rx="0.9" ry="1.6" fill="#FFFFFF" opacity="0.75" />
                </motion.g>
              ))}
            </AnimatePresence>

            {/* Glass Pot Outer Wall & Specular Reflections */}
            <path
              d="M 57 26 C 57 24.5 58.2 23.5 60 23.5 L 120 23.5 C 121.8 23.5 123 24.5 123 26 C 123 27.5 121.8 28.5 120 28.5 L 120 35 C 120 43 142 52 142 82 C 142 112 124 128 90 128 C 56 128 38 112 38 82 C 38 52 60 43 60 35 L 60 28.5 C 58.2 28.5 57 27.5 57 26 Z"
              fill={`url(#glass-shine-${uid})`}
              className="stroke-slate-300/95 dark:stroke-slate-600/85 group-hover:stroke-blue-400/80 dark:group-hover:stroke-sky-400/70 transition-colors duration-200"
              strokeWidth="1.6"
            />

            {/* Crisp Glass Rim Elliptical Lip */}
            <ellipse
              cx="90"
              cy="25.5"
              rx="31"
              ry="3.2"
              fill="none"
              className="stroke-white/80 dark:stroke-sky-200/35"
              strokeWidth="1.1"
            />

            {/* Left curved specular glass highlight */}
            <path
              d="M 50 62 C 45 73 45 94 52 108"
              fill="none"
              stroke="#FFFFFF"
              strokeOpacity="0.52"
              strokeWidth="2.4"
              strokeLinecap="round"
            />
            <path
              d="M 55 54 C 53 56 52 57.5 51.5 59"
              fill="none"
              stroke="#FFFFFF"
              strokeOpacity="0.45"
              strokeWidth="2"
              strokeLinecap="round"
            />

            {/* Subtle laboratory volume ticks on right glass wall */}
            <g className="stroke-slate-400/45 dark:stroke-slate-500/45" strokeWidth="1" strokeLinecap="round">
              <line x1="128" y1="68" x2="134" y2="68" />
              <line x1="130" y1="84" x2="136" y2="84" />
              <line x1="127" y1="100" x2="133" y2="100" />
            </g>
          </svg>
        </div>

        {/* Clean Unboxed Tabular Metadata */}
        <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
          <span>{openedEmails} opened</span>
          <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
            ·
          </span>
          <span>{totalViews} views</span>
        </div>
      </button>
    </div>
  );
}
