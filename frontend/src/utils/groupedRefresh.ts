/**
 * Turns many "something changed" signals into few refreshes.
 *
 * The first signal starts a wait; signals during the wait are covered by the same refresh, and
 * do not extend it, so a steady flow of updates cannot postpone the refresh forever. The wait has
 * a random part, so that all the open pages do not ask the server at the same moment. Only one
 * refresh runs at a time: signals during a refresh cause one more after it.
 */
export function groupedRefresh(
  refresh: () => Promise<unknown>,
  { waitMs = 1_000, spreadMs = 2_000 }: { waitMs?: number; spreadMs?: number } = {},
): { signal: () => void; cancel: () => void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let again = false;
  let cancelled = false;

  const start = () => {
    timer = setTimeout(async () => {
      timer = undefined;
      running = true;
      try {
        await refresh();
      } catch {
        // the refresh reports its own failure; the next signal tries again
      } finally {
        running = false;
      }
      if (again && !cancelled) {
        again = false;
        start();
      }
    }, waitMs + Math.random() * spreadMs);
  };

  return {
    signal: () => {
      if (cancelled || timer !== undefined) return;
      if (running) again = true;
      else start();
    },
    cancel: () => {
      cancelled = true;
      clearTimeout(timer);
      timer = undefined;
    },
  };
}
