import React from 'react';

interface SmartAccountingLogoProps {
  variant?: 'light' | 'dark';
  size?: 'sm' | 'md' | 'lg';
  showWordmark?: boolean;
  showEdition?: boolean;
  className?: string;
}

const SIZE_MAP = {
  sm: { icon: 28, title: 'text-[13px]', sub: 'text-[10px]' },
  md: { icon: 32, title: 'text-[15px]', sub: 'text-[10.5px]' },
  lg: { icon: 44, title: 'text-xl', sub: 'text-xs' },
};

export default function SmartAccountingLogo({
  variant = 'light',
  size = 'md',
  showWordmark = true,
  showEdition = false,
  className = '',
}: SmartAccountingLogoProps) {
  const s = SIZE_MAP[size];
  const isDark = variant === 'dark';

  return (
    <span className={`inline-flex items-center gap-2.5 select-none shrink-0 ${className}`}>
      <svg
        width={s.icon}
        height={s.icon}
        viewBox="0 0 40 40"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-label="Smart Accounting Emblem"
        className="shrink-0"
      >
        <rect
          width="40"
          height="40"
          rx="10"
          fill={isDark ? '#14b8a6' : '#0c2038'}
          fillOpacity={isDark ? 0.16 : 1}
        />
        {isDark && (
          <rect
            x="0.75"
            y="0.75"
            width="38.5"
            height="38.5"
            rx="9.25"
            stroke="#2dd4bf"
            strokeOpacity="0.45"
            strokeWidth="1.5"
          />
        )}
        {/* Original balanced ledger-bars & ascending check-prism emblem */}
        <rect x="8.5" y="21.5" width="5.5" height="9.5" rx="2" fill={isDark ? '#cbd5e1' : '#94a3b8'} />
        <rect x="17.25" y="15.5" width="5.5" height="15.5" rx="2" fill={isDark ? '#5eead4' : '#14b8a6'} />
        <rect x="26" y="9.5" width="5.5" height="21.5" rx="2" fill={isDark ? '#ffffff' : '#ffffff'} />
        <path
          d="M9.5 16.5L19.5 10L24.5 12.5"
          stroke={isDark ? '#2dd4bf' : '#2dd4bf'}
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="9.5" cy="16.5" r="2" fill="#2dd4bf" />
      </svg>

      {showWordmark && (
        <span className="flex flex-col leading-none min-w-0">
          <span
            className={`${s.title} font-extrabold tracking-tight whitespace-nowrap ${
              isDark ? 'text-white' : 'text-[#0c2038] dark:text-white'
            }`}
          >
            SMART{' '}
            <span className={isDark ? 'text-teal-300' : 'text-teal-700 dark:text-teal-400'}>
              ACCOUNTING
            </span>
          </span>
          {showEdition && (
            <span
              className={`${s.sub} font-semibold tracking-wider uppercase mt-0.5 whitespace-nowrap ${
                isDark ? 'text-slate-400' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              Cloud · AI Edition
            </span>
          )}
        </span>
      )}
    </span>
  );
}
