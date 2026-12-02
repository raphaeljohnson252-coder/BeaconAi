import { useId } from 'react';

interface BrandLogoProps {
  size?: 'sm' | 'md' | 'lg';
  showWordmark?: boolean;
}

const ICON_SIZES = {
  sm: 24,
  md: 28,
  lg: 34,
} as const;

const TEXT_SIZES = {
  sm: 'text-base',
  md: 'text-lg',
  lg: 'text-xl',
} as const;

export function BrandLogo({ size = 'md', showWordmark = true }: BrandLogoProps) {
  const gradId = useId();
  const px = ICON_SIZES[size];

  return (
    <span className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 select-none">
      <svg
        width={px}
        height={px}
        viewBox="0 0 32 32"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <defs>
          <linearGradient id={gradId} x1="2" y1="2" x2="30" y2="30" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#2563EB" />
            <stop offset="100%" stopColor="#1E3A8A" />
          </linearGradient>
        </defs>
        <rect x="1" y="1" width="30" height="30" rx="8" fill={`url(#${gradId})`} />
        <rect x="1.5" y="1.5" width="29" height="29" rx="7.5" stroke="#FFFFFF" strokeOpacity="0.16" />
        <path
          d="M11.84 7.8A4.8 4.8 0 0 1 20.16 7.8"
          stroke="#6EE7B7"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
        <circle cx="16" cy="10.2" r="2.05" fill="#34D399" />
        <rect
          x="6.5"
          y="13.8"
          width="19"
          height="12.2"
          rx="2.5"
          fill="#FFFFFF"
          fillOpacity="0.14"
          stroke="#FFFFFF"
          strokeWidth="1.9"
        />
        <path
          d="M7.5 15.1L16 20.8L24.5 15.1"
          stroke="#FFFFFF"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>

      {showWordmark && (
        <span className={`font-display font-bold tracking-tight ${TEXT_SIZES[size]}`}>
          <span className="text-slate-900 dark:text-white">Beacon</span>
          <span className="text-blue-700 dark:text-blue-400">Mail</span>
        </span>
      )}
    </span>
  );
}
