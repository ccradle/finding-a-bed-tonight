import { describe, expect, it, vi } from 'vitest';
import { confirmCounts, sameCounts, type CountRow, type ServerCountRow } from './confirmCounts';

const row = (populationType: string, bedsOccupied: number, extra: Partial<ServerCountRow> = {}): ServerCountRow => ({
  populationType, bedsTotal: 20, bedsOccupied, bedsOnHold: 1, overflowBeds: 0, acceptingNewGuests: true, ...extra,
});
const screenOf = (rows: ServerCountRow[]): CountRow[] => [
  ...rows.map(({ populationType, bedsTotal, bedsOccupied, bedsOnHold, overflowBeds }) => ({ populationType, bedsTotal, bedsOccupied, bedsOnHold, overflowBeds })),
  // The dashboard holds a zero row for every group the shelter does not serve.
  { populationType: 'VETERAN', bedsTotal: 0, bedsOccupied: 0, bedsOnHold: 0, overflowBeds: 0 },
];

describe('confirmCounts', () => {
  it('sends the same numbers for each group when nothing changed', async () => {
    const server = [row('SINGLE_ADULT', 12), row('WOMEN_ONLY', 5, { acceptingNewGuests: false })];
    const send = vi.fn().mockResolvedValue(undefined);
    const out = await confirmCounts({ online: () => true, read: async () => server, send }, screenOf(server));
    expect(out).toEqual({ kind: 'done', confirmed: ['SINGLE_ADULT', 'WOMEN_ONLY'], failed: [] });
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenNthCalledWith(1, server[0]);
    // The intake setting goes back as the server holds it: confirming does not reopen intake.
    expect(send.mock.calls[1][0].acceptingNewGuests).toBe(false);
  });

  it('sends nothing when a guest arrived meanwhile, and returns the new numbers', async () => {
    const opened = [row('SINGLE_ADULT', 12)];
    const now = [row('SINGLE_ADULT', 13)];
    const send = vi.fn();
    const out = await confirmCounts({ online: () => true, read: async () => now, send }, screenOf(opened));
    expect(out).toEqual({ kind: 'changed', fresh: now });
    expect(send).not.toHaveBeenCalled();
  });

  it('sends nothing when a hold was placed meanwhile', async () => {
    const opened = [row('SINGLE_ADULT', 12)];
    const send = vi.fn();
    const out = await confirmCounts(
      { online: () => true, read: async () => [row('SINGLE_ADULT', 12, { bedsOnHold: 2 })], send }, screenOf(opened));
    expect(out.kind).toBe('changed');
    expect(send).not.toHaveBeenCalled();
  });

  it('sends nothing when a group appeared or disappeared on the server', async () => {
    const opened = [row('SINGLE_ADULT', 12)];
    const send = vi.fn();
    const added = await confirmCounts(
      { online: () => true, read: async () => [...opened, row('WOMEN_ONLY', 3)], send }, screenOf(opened));
    const removed = await confirmCounts({ online: () => true, read: async () => [], send }, screenOf(opened));
    expect(added.kind).toBe('changed');
    expect(removed.kind).toBe('changed');
    expect(send).not.toHaveBeenCalled();
  });

  it('reads and sends nothing offline', async () => {
    const read = vi.fn();
    const send = vi.fn();
    const out = await confirmCounts({ online: () => false, read, send }, screenOf([row('SINGLE_ADULT', 12)]));
    expect(out).toEqual({ kind: 'offline' });
    expect(read).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('sends nothing when the counts cannot be read', async () => {
    const send = vi.fn();
    const out = await confirmCounts(
      { online: () => true, read: async () => { throw new Error('503'); }, send }, screenOf([row('SINGLE_ADULT', 12)]));
    expect(out).toEqual({ kind: 'readFailed' });
    expect(send).not.toHaveBeenCalled();
  });

  it('names the group that was confirmed and the one that was refused, and still tries the rest', async () => {
    const server = [row('SINGLE_ADULT', 12), row('WOMEN_ONLY', 5), row('FAMILY_WITH_CHILDREN', 2)];
    const send = vi.fn(async (r: ServerCountRow) => { if (r.populationType === 'WOMEN_ONLY') throw new Error('409'); });
    const out = await confirmCounts({ online: () => true, read: async () => server, send }, screenOf(server));
    expect(out).toEqual({ kind: 'done', confirmed: ['SINGLE_ADULT', 'FAMILY_WITH_CHILDREN'], failed: ['WOMEN_ONLY'] });
    expect(send).toHaveBeenCalledTimes(3);
  });
});

describe('sameCounts', () => {
  it('treats a group with no server row as all zeros', () => {
    expect(sameCounts([{ populationType: 'VETERAN', bedsTotal: 0, bedsOccupied: 0, bedsOnHold: 0, overflowBeds: 0 }], [])).toBe(true);
    expect(sameCounts([], [row('VETERAN', 0, { bedsTotal: 0, bedsOnHold: 0 })])).toBe(true);
  });
  it('sees a change in temporary beds', () => {
    const a = [row('SINGLE_ADULT', 12)];
    expect(sameCounts(screenOf(a), [row('SINGLE_ADULT', 12, { overflowBeds: 4 })])).toBe(false);
  });
});
