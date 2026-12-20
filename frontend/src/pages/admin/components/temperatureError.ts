import type { IntlShape } from 'react-intl';
import { ApiError } from '../../../services/api';
import type { TemperatureErrorParse } from './SurgeTemperatureSettings';

export function parseTemperatureError(err: unknown, intl: IntlShape): TemperatureErrorParse {
  if (!(err instanceof ApiError)) {
    return { kind: 'generic' };
  }
  const errorCode = err.context?.errorCode as string | undefined;
  if (errorCode === 'tenant.surgeThreshold.outOfRange') {
    return {
      kind: 'out-of-range',
      message: intl.formatMessage({ id: 'admin.observability.thresholdError' }),
    };
  }
  return { kind: 'generic', message: err.message };
}
