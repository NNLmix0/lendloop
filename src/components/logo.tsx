/** The LendLoop mark: two arrows chasing each other, a tool going out and coming back. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={className}>
      <rect width="32" height="32" rx="8" className="fill-brand-700" />
      <g fill="none" stroke="white" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M9 16a7 7 0 0 1 12.1-4.8" />
        <path d="M21.6 7.2v4.4h-4.4" />
        <path d="M23 16a7 7 0 0 1-12.1 4.8" />
        <path d="M10.4 24.8v-4.4h4.4" />
      </g>
    </svg>
  );
}
