import { expect, test, type Page } from '@playwright/test';

/** Skip unless run by scripts/ci/visual-compare.sh, which gives every machine the same browser and fonts. */
export function onlyInTheVisualRun(): void {
  test.skip(process.env.VISUAL !== '1' || process.platform !== 'linux', 'run scripts/ci/visual-compare.sh');
}

/**
 * The notification stream is live data: on connect it replays up to 50 unread notifications. Give the page a
 * stream that connects, delivers nothing and stays open. (A routed response cannot stay open: it ends, the app
 * reconnects, and the "reconnecting" strip flickers into the pictures.)
 */
export async function quietNotificationStream(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const realFetch = window.fetch.bind(window);
    window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (!url.includes('/api/v1/notifications/stream')) return realFetch(input, init);
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          const send = (text: string) => controller.enqueue(new TextEncoder().encode(text));
          send('event: connected\ndata: {}\n\n');
          window.addEventListener('test:stream-event', (e) => send((e as CustomEvent<string>).detail));
        },
      });
      return Promise.resolve(new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }));
    };
  });
}

/** Deliver bed updates, all at once, on a stream made by quietNotificationStream. */
export async function sendBedUpdates(page: Page, count: number): Promise<void> {
  await page.evaluate((n) => {
    for (let i = 0; i < n; i++) {
      const data = JSON.stringify({ shelterId: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, shelterName: 'Test', populationType: 'SINGLE_ADULT', bedsAvailable: i });
      window.dispatchEvent(new CustomEvent('test:stream-event', { detail: `id: ${i + 1}\nevent: availability.updated\ndata: ${data}\n\n` }));
    }
  }, count);
}

/** Compare the page with its approved picture. Few pixels, small steps: shadows and thin marks count. */
export async function expectPicture(page: Page, name: string): Promise<void> {
  await expect(page).toHaveScreenshot(name, {
    // A count, not a ratio: 0.2% of a desktop picture is 2,000 pixels, and adding the mark to the
    // header changed fewer than that, so the search screen still "matched".
    maxDiffPixels: 40,
    // Per-pixel tolerance well under the default 0.2, which let a 10% darker overlay and every
    // shadow change through unnoticed.
    threshold: 0.02,
    animations: 'disabled',
    mask: [page.getByTestId('app-version'), page.getByTestId('bed-maintenance-generated-at')],
  });
}
