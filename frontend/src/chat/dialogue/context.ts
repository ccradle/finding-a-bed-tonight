/**
 * What chat remembers about shelters (chat-dv-guardrails). A hold is sent only for a
 * shelter known not to be a DV shelter, whichever list or earlier search it came from.
 */
import type { Context, ShelterOption } from './types';

/** true: some list says it is a DV shelter. false: every list that has it says it is not. undefined: unknown. */
export function knownDv(ctx: Context, shelterId?: string): boolean | undefined {
  if (!shelterId) return undefined;
  const flags = [ctx.dvFlags?.[shelterId], ...[...ctx.lastResults, ...ctx.myShelters].filter((s) => s.id === shelterId).map((s) => s.dvShelter)];
  if (flags.includes(true)) return true;
  return flags.includes(false) ? false : undefined;
}

export function rememberDv(flags: Record<string, boolean> | undefined, shelters: readonly ShelterOption[]): Record<string, boolean> {
  const out = { ...flags };
  for (const s of shelters) if (typeof s.dvShelter === 'boolean') out[s.id] = out[s.id] === true || s.dvShelter;
  return out;
}

const sameRoles = (a: readonly string[], b: readonly string[]) => [...a].sort().join() === [...b].sort().join();

/** Apply a context change. A different user, role or DV access forgets everything loaded before it. */
export function mergeContext(ctx: Context, patch: Partial<Context>): Context {
  const changed = (patch.userId !== undefined && patch.userId !== ctx.userId)
    || (patch.dvAccess !== undefined && patch.dvAccess !== ctx.dvAccess)
    || (patch.roles !== undefined && !sameRoles(patch.roles, ctx.roles));
  const kept: Context = changed ? { ...ctx, lastResults: [], myHolds: [], myShelters: [], snapshots: {}, dvFlags: {} } : ctx;
  return { ...kept, ...patch, dvFlags: rememberDv(kept.dvFlags, [...(patch.lastResults ?? []), ...(patch.myShelters ?? [])]) };
}
