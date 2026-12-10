/** The mark: a lit window in a dark wall, a single warm pool below. */
export function BrandMark({ className = 'brand-mark' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <radialGradient id="bm-pool" cx="50%" cy="78%" r="60%">
          <stop offset="0" stopColor="#ffcf8a" stopOpacity="0.95" />
          <stop offset="0.55" stopColor="#f2b35c" stopOpacity="0.35" />
          <stop offset="1" stopColor="#f2b35c" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="64" height="64" rx="16" fill="#1e1813" />
      <rect x="0.5" y="0.5" width="63" height="63" rx="15.5" fill="none" stroke="#ffecd6" strokeOpacity="0.12" />
      <ellipse cx="32" cy="48" rx="22" ry="10" fill="url(#bm-pool)" />
      <path d="M20 44V25.5L32 17l12 8.5V44" fill="none" stroke="#f4ede3" strokeWidth="3.2" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx="32" cy="33" r="4.2" fill="#ffd596" />
    </svg>
  );
}
