import { ApiError } from '../../../services/api';
import type { ContactEmailErrorParse } from './ContactSettings';

export function parseContactEmailError(err: unknown): ContactEmailErrorParse {
    if (!(err instanceof ApiError)) {
        return { kind: 'generic' };
    }
    const errorCode = err.context?.errorCode as string | undefined;
    if (errorCode === 'tenant.contactEmail.dvPolicyForbidden') {
        return { kind: 'dvPolicyForbidden' };
    }
    const detail = err.context?.detail;
    if (typeof detail === 'string' && detail.length > 0) {
        return { kind: 'beanValidation', detail };
    }
    return { kind: 'generic', message: err.message };
}
