import { Link } from '../router';

export function BrandMark({ size = 36 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" className="brand-mark">
      <rect width="64" height="64" rx="18" fill="currentColor" />
      <circle cx="21" cy="21" r="4.5" fill="#fffdf8" />
      <rect x="30" y="17.5" width="19" height="7" rx="3.5" fill="#fffdf8" />
      <circle cx="21" cy="32" r="4.5" fill="#fffdf8" />
      <rect x="30" y="28.5" width="19" height="7" rx="3.5" fill="#fffdf8" />
      <circle cx="21" cy="43" r="4.5" fill="#fffdf8" />
      <rect x="30" y="39.5" width="12" height="7" rx="3.5" fill="#fffdf8" />
    </svg>
  );
}

export function Brand({ light = false }: { light?: boolean }) {
  return (
    <Link to="/" className={`brand ${light ? 'brand-light' : ''}`} aria-label="Rollcall home">
      <BrandMark />
      <span>rollcall</span>
    </Link>
  );
}
