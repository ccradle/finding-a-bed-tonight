import { renderToStaticMarkup } from 'react-dom/server';
import { IntlProvider } from 'react-intl';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import en from '../i18n/en.json';
import { ShelterForm, type ShelterInitialData } from './ShelterForm';

vi.mock('../auth/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1', roles: ['COORDINATOR'], dvAccess: true } }) }));
vi.mock('../hooks/useOnlineStatus', () => ({ useOnlineStatus: () => ({ isOnline: true }) }));
vi.mock('../hooks/useActiveCounties', () => ({ useActiveCounties: () => ({ counties: [], loading: false }) }));

const shelter: ShelterInitialData = {
  id: 's1', name: 'Safe House', addressStreet: '', addressCity: '', addressState: '', addressZip: '',
  phone: '919-555-0100', latitude: null, longitude: null, dvShelter: true,
  shelterType: 'DV', county: 'Wake', requiresVerificationCall: false,
  capacities: [{ populationType: 'DV_SURVIVOR', bedsTotal: 5 }],
};

function render(data: ShelterInitialData) {
  return renderToStaticMarkup(
    <IntlProvider locale="en" messages={en}>
      <MemoryRouter>
        <ShelterForm initialData={data} />
      </MemoryRouter>
    </IntlProvider>,
  );
}

describe('shelter form when the server withheld the location (OpenSpec location-and-map, shelter-coordinates)', () => {
  it('shows no address or coordinate fields, and says so', () => {
    const html = render({ ...shelter, locationWithheld: true });
    expect(html).toContain('data-testid="shelter-location-withheld"');
    expect(html).not.toContain('data-testid="shelter-address-street"');
    expect(html).not.toContain('data-testid="shelter-address-city"');
    expect(html).not.toContain('id="latitude"');
    expect(html).not.toContain('id="longitude"');
    expect(html).toContain('data-testid="shelter-phone"');
  });

  it('shows the fields when the location was sent', () => {
    const html = render({ ...shelter, addressStreet: '1 Main St', addressCity: 'Raleigh', latitude: 35.78, longitude: -78.64 });
    expect(html).not.toContain('shelter-location-withheld');
    expect(html).toContain('data-testid="shelter-address-street"');
    expect(html).toContain('id="latitude"');
  });
});
