import { ApiError } from '../../../services/api';
import type { DvPolicyErrorParse } from './DvPolicySettings';

export function parseDvPolicyError(err: unknown): DvPolicyErrorParse {
  if (!(err instanceof ApiError)) {
    return { kind: 'generic' };
  }
  const errorCode = err.context?.errorCode as string | undefined;
  const remainingRaw = err.context?.remaining_dv_shelter_count;
  if (errorCode === 'tenant.dvPolicy.cannotDisableWhileDvSheltersExist'
      && typeof remainingRaw === 'number') {
    return { kind: 'structured', remainingDvShelters: remainingRaw };
  }
  return { kind: 'generic', message: err.message };
}
