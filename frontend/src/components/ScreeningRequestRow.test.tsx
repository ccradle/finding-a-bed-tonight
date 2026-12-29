import { renderToStaticMarkup } from 'react-dom/server';
import { IntlProvider } from 'react-intl';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import en from '../i18n/en.json';
import es from '../i18n/es.json';
import { ScreeningRequestRow } from './ScreeningRequestRow';
import type { ScreeningRequest } from './screeningRequest';

const base: ScreeningRequest = {
  id: 'r1', shelterId: 's1', shelterName: 'Harbor House', status: 'PENDING', urgency: 'STANDARD',
  householdSize: 2, populationType: 'DV_SURVIVOR', createdAt: '2026-12-28T22:53:46Z',
  expiresAt: '2026-12-29T02:53:46Z', remainingSeconds: 600, rejectionReason: null, shelterPhone: null,
};

function render(request: ScreeningRequest, locale: 'en' | 'es' = 'en', highlighted = false) {
  return renderToStaticMarkup(
    <IntlProvider locale={locale} messages={locale === 'en' ? en : es}>
      <MemoryRouter><ScreeningRequestRow request={request} highlighted={highlighted} /></MemoryRouter>
    </IntlProvider>,
  );
}

describe('one of my screening requests (OpenSpec my-requests-page)', () => {
  it('pending: says it is waiting and how long is left, in the reader\'s language', () => {
    expect(render(base)).toContain('10 min remaining');
    expect(render(base, 'es')).toContain('quedan 10 min');
    expect(render(base, 'es')).not.toContain('remaining');
  });

  it('accepted: the intake phone is a link to call, and only then', () => {
    const accepted = render({ ...base, status: 'ACCEPTED', shelterPhone: '919-555-0099' });
    expect(accepted).toContain('href="tel:919-555-0099"');
    expect(accepted).toContain('data-testid="referral-call-r1"');
    expect(render({ ...base, shelterPhone: '919-555-0099' })).not.toContain('tel:');
  });

  it('declined, expired or closed: the reason where there is one, and a way back to the search', () => {
    const declined = render({ ...base, status: 'REJECTED', rejectionReason: 'No capacity for pets' });
    expect(declined).toContain('No capacity for pets');
    expect(declined).toContain('data-testid="referral-search-again-r1"');
    expect(render({ ...base, status: 'EXPIRED' })).toContain('data-testid="referral-search-again-r1"');
    expect(render({ ...base, status: 'SHELTER_CLOSED' })).toContain('data-testid="referral-shelter-closed-r1"');
    expect(render(base)).not.toContain('referral-search-again');
  });

  it('never renders an address, whatever the server sends with the request', () => {
    const leaky = { ...base, status: 'ACCEPTED', shelterPhone: '919-555-0099', addressStreet: '123 Test St', addressCity: 'Raleigh', latitude: 35.78, shelterAddress: '123 Test St' } as ScreeningRequest;
    const html = render(leaky);
    expect(html).not.toContain('123 Test St');
    expect(html).not.toContain('Raleigh');
    expect(html).not.toContain('35.78');
  });

  it('a highlighted row can take focus; others stay out of the tab order', () => {
    expect(render(base, 'en', true)).toContain('tabindex="-1"');
    expect(render(base)).not.toContain('tabindex');
  });

  it('an unnamed shelter and an unknown status do not leave blanks', () => {
    const html = render({ ...base, shelterName: ' ', status: 'SOMETHING_NEW' });
    expect(html).toContain('Unknown shelter');
    expect(html).toContain('SOMETHING_NEW');
  });
});
