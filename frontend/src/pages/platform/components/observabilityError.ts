import type { ObsErrorParse } from './ObservabilityActionCard';

/**
 * Pure helper extracted for Vitest coverage. Maps a backend error response
 * (already parsed JSON) to a typed ObsErrorParse. Caller renders a
 * localized message based on `kind`.
 *
 * Codes pinned to ErrorCodes.java (PLATFORM_OBSERVABILITY_*,
 * 'missing_justification') so a backend rename surfaces in tests.
 */
export function parseObservabilityError(
  status: number,
  body: { error?: string; message?: string; context?: { errorCode?: string } } | null,
): ObsErrorParse {
  const code = body?.context?.errorCode;
  if (code === 'platform.observability.intervalOutOfRange') {
    return { kind: 'out-of-range', message: body?.message ?? 'Value is out of range.' };
  }
  if (code === 'platform.observability.tracingEndpointMalformed') {
    return { kind: 'malformed-endpoint', message: body?.message ?? 'URL is malformed.' };
  }
  if (code === 'platform.observability.fieldTypeMismatch') {
    return { kind: 'type-mismatch', message: body?.message ?? 'Value has the wrong type.' };
  }
  if (code === 'platform.observability.unknownField') {
    return { kind: 'unknown-field', message: body?.message ?? 'Unknown field.' };
  }
  if (code === 'missing_justification') {
    return { kind: 'missing-justification', message: 'Justification is required.' };
  }
  if (status === 403) {
    return { kind: 'forbidden', message: 'You do not have permission for this action.' };
  }
  return { kind: 'generic', message: body?.message };
}
