/**
 * The product mark: a map pin with a moon inside ("found, tonight"). OpenSpec brand-refresh,
 * direction C, chosen by the operator on 2026-12-21.
 *
 * mark.svg is the source; a unit test fails if this path drifts from it. The mark takes the
 * current text colour, so it follows the header and page tokens in light and dark.
 */
export const MARK_VIEWBOX = '0 0 64 64';
export const MARK_PATH =
  'M32 5C19.3 5 9.5 14.6 9.5 27 9.5 42.8 32 59 32 59s22.5-16.2 22.5-32C54.5 14.6 44.7 5 32 5zM41.31 30.84A11 11 0 1 1 30.52 16.01A9.2 9.2 0 0 0 41.31 30.84z';

export function Mark({ size = 24 }: { size?: number }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={MARK_VIEWBOX}
      width={size}
      height={size}
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
      data-testid="brand-mark"
      style={{ flexShrink: 0, display: 'block' }}
    >
      <path fillRule="evenodd" d={MARK_PATH} />
    </svg>
  );
}
