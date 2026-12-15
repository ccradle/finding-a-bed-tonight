import { describe, it, expect, vi } from 'vitest';

vi.mock('../services/api', () => ({ api: { post: vi.fn() } }));
import { api } from '../services/api';
import { reportTurn, toTurnReport, CHAT_METRICS_PATH } from './telemetry';

describe('turn telemetry (D8): counters only, never text', () => {
  it('posts exactly {intent, outcome}', async () => {
    (api.post as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
    await reportTurn(toTurnReport({ type: 'metric', intent: 'search_beds', outcome: 'matched' }));
    expect(api.post).toHaveBeenCalledWith(CHAT_METRICS_PATH, { intent: 'search_beds', outcome: 'matched' });
    const body = (api.post as ReturnType<typeof vi.fn>).mock.calls[0][1] as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['intent', 'outcome']);
  });
  it('swallows failures', async () => {
    (api.post as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('403'));
    await expect(reportTurn({ intent: 'none', outcome: 'miss' })).resolves.toBeUndefined();
  });
});
