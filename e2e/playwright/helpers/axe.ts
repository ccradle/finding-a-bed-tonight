import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';

/**
 * The one way a test starts an accessibility scan (#370).
 *
 * By default the scanner opens a second, blank page in the test's browser context to put its
 * results together, and closes it again. In CI the test's own page sometimes drew no more frames
 * after that, and the next click then waited until the test ran out of time: a click waits for
 * its target to hold still, which is measured in frames. "Legacy mode" runs the whole scan inside
 * the page under test and opens nothing.
 *
 * Legacy mode cannot look inside a frame from another origin. The application has no frames.
 * Measured on the admin page, both modes take the same time.
 *
 * `npm run typecheck` fails if a test builds its own scanner instead of calling this.
 */
export function axeScan(page: Page): AxeBuilder {
  return new AxeBuilder({ page }).setLegacyMode(true);
}
