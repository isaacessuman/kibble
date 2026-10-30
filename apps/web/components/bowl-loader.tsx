/** The page loader (option C, Isaac 29 Oct): a bowl that fills with kibble while the next page loads.
    It fades in after a moment, so a page that arrives quickly never flashes it. */
export function BowlLoader({ label = "Filling the bowl…" }: { label?: string }) {
  return (
    <div className="kb-bowl-loader" role="status" aria-live="polite">
      <svg width="84" height="60" viewBox="0 0 84 60" aria-hidden="true">
        <clipPath id="kb-bowl-clip">
          <path d="M6 14 H78 Q74 52 42 54 Q10 52 6 14 Z" />
        </clipPath>
        <g clipPath="url(#kb-bowl-clip)">
          <rect className="kb-bowl-loader__fill" x="0" y="14" width="84" height="42" />
        </g>
        <path className="kb-bowl-loader__rim" d="M6 14 H78 Q74 52 42 54 Q10 52 6 14 Z" />
        <circle className="kb-bowl-loader__bit" cx="30" cy="10" r="3.5" />
        <circle className="kb-bowl-loader__bit" cx="42" cy="7" r="3.5" />
        <circle className="kb-bowl-loader__bit" cx="54" cy="10" r="3.5" />
      </svg>
      <span className="kb-bowl-loader__label">{label}</span>
    </div>
  );
}
