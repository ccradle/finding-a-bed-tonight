import type { Variant } from './ConfirmActionModal';

/**
 * Round 9 #7 — extracted predicate so the empty-slug refusal contract
 * can be unit-tested without rendering JSX (no RTL/jsdom in this tree).
 * Returns true iff the modal must early-return rather than mount.
 *
 * The contract: a destructive variant with a falsy `expectedSlug` would
 * make the typed-confirm match logic vacuous (`'' === ''` enables the
 * confirm button on first paint), so the modal refuses to render. The
 * caller is misconfigured; surfacing as a no-render + console.error is
 * loud enough to catch in dev without leaking destructive UX in prod.
 */
export function shouldRefuseDestructiveRender(variant: Variant): boolean {
  return variant.kind === 'destructive' && !variant.expectedSlug;
}
