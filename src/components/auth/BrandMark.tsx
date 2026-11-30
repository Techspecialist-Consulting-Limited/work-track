import Link from "next/link";

/**
 * The logo in an app screen's top bar: it leads to the home page. A client-side link, so
 * unfinished work on the screen being left is still there on the way back.
 */
export function BrandLink({ className, size }: { className: string; size: number }) {
  return (
    <Link href="/login" className={`${className} wt-home`} aria-label="WorkTrack home">
      <BrandMark size={size} />
      <span>WorkTrack</span>
    </Link>
  );
}

/** The WorkTrack bolt tile, drawn from the same artwork as `app/icon.svg`. */
export function BrandMark({ size = 36 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="wt-brand-mark" x1="10" y1="8" x2="54" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#9A83FF" />
          <stop offset="0.46" stopColor="#7257FF" />
          <stop offset="1" stopColor="#5A3DF0" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="16" fill="url(#wt-brand-mark)" />
      <path d="M35.8 9.5 19.4 36.2h10.1L27.4 54.5 44.6 27.1H34.2l1.6-17.6Z" fill="#FFFFFF" />
    </svg>
  );
}
