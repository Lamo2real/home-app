/**
 * The mark (PRODUCT.md "The mark"): an L drawn as a wall and a floor meeting in a corner,
 * with a warm lamp resting in that corner. Same geometry as web/public/icons/icon.svg.
 */
export function BrandMark({ className = 'brand-mark' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <linearGradient id="bm-lit" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffe2b0" />
          <stop offset="1" stopColor="#f2b35c" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="16" fill="#1e1813" />
      <rect x="0.5" y="0.5" width="63" height="63" rx="15.5" fill="none" stroke="#ffecd6" strokeOpacity="0.12" />
      <path d="M18 16a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v22h20a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H24a6 6 0 0 1-6-6z" fill="#f4ede3" />
      <circle cx="38" cy="26" r="8" fill="url(#bm-lit)" />
    </svg>
  );
}
