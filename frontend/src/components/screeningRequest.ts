import type { IntlShape } from 'react-intl';

/**
 * One of the signed-in person's own DV screening requests, as
 * GET /api/v1/dv-referrals/mine returns it. It carries no shelter address
 * and nothing about the client; the intake phone arrives only once accepted.
 */
export interface ScreeningRequest {
  id: string;
  shelterId: string;
  /** Snapshotted when the request was made: survives a shelter rename. */
  shelterName?: string;
  status: string;
  urgency: string;
  householdSize: number;
  populationType: string;
  createdAt: string;
  expiresAt: string;
  remainingSeconds: number | null;
  rejectionReason: string | null;
  shelterPhone: string | null;
}

export function screeningStatusLabel(status: string, intl: IntlShape): string {
  switch (status) {
    case 'ACCEPTED': return intl.formatMessage({ id: 'referral.statusAccepted' });
    case 'REJECTED': return intl.formatMessage({ id: 'referral.statusRejected' });
    case 'PENDING': return intl.formatMessage({ id: 'referral.statusPending' });
    case 'EXPIRED': return intl.formatMessage({ id: 'referral.expired' });
    case 'SHELTER_CLOSED': return intl.formatMessage({ id: 'referral.statusShelterClosed' });
    default: return status;
  }
}

export function screeningShelterName(request: ScreeningRequest, intl: IntlShape): string {
  return (request.shelterName && request.shelterName.trim())
    ? request.shelterName.trim()
    : intl.formatMessage({ id: 'referral.shelterUnknown' });
}
