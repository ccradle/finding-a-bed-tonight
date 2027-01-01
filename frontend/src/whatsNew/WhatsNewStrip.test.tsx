import { renderToStaticMarkup } from 'react-dom/server';
import { IntlProvider } from 'react-intl';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import en from '../i18n/en.json';
import es from '../i18n/es.json';
import { WhatsNewStrip } from './WhatsNewStrip';

function store(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => { data.set(k, v); },
  };
}
function render(roles: string[], opts: { showAll?: boolean; dismissed?: string[]; locale?: 'en' | 'es' } = {}) {
  // the unit tests run without a DOM; dismissal reads window.localStorage
  vi.stubGlobal('window', { localStorage: store(
    opts.dismissed ? { 'fabt.whatsNew.dismissed.u1': JSON.stringify(opts.dismissed) } : {},
  ) });
  const locale = opts.locale ?? 'en';
  return renderToStaticMarkup(
    <IntlProvider locale={locale} messages={locale === 'en' ? en : es}>
      <MemoryRouter>
        <WhatsNewStrip userId="u1" roles={roles} showAll={opts.showAll ?? false} onClose={() => {}} />
      </MemoryRouter>
    </IntlProvider>,
  );
}
afterEach(() => vi.unstubAllGlobals());

describe("what's-new strip (OpenSpec brand-refresh, whats-new-notice)", () => {
  it('an outreach worker sees the map and My Requests with its link, and nothing about the address lookup', () => {
    const html = render(['OUTREACH_WORKER']);
    expect(html).toContain('data-testid="whats-new-entry-results-on-a-map"');
    expect(html).toContain('data-testid="whats-new-entry-my-requests"');
    expect(html).toContain('data-testid="whats-new-link-my-requests"');
    expect(html).not.toContain('find-coordinates');
  });

  it('by itself the strip shows the newest three; the "What\'s new" link lists them all', () => {
    const alone = render(['OUTREACH_WORKER']);
    expect(alone.match(/data-testid="whats-new-entry-/g)).toHaveLength(3);
    expect(alone).toContain('whats-new-entry-search-near-a-place');
    expect(alone).not.toContain('whats-new-entry-result-rules-on-cards');
    const all = render(['OUTREACH_WORKER'], { showAll: true });
    expect(all.match(/data-testid="whats-new-entry-/g)).toHaveLength(6);
  });

  it('a CoC admin sees the address lookup and nothing meant for outreach', () => {
    const html = render(['COC_ADMIN']);
    expect(html).toContain('data-testid="whats-new-entry-find-coordinates"');
    expect(html).not.toContain('results-on-a-map');
    expect(html).not.toContain('whats-new-entry-my-requests');
  });

  it('renders nothing for a role with no entries, and nothing once dismissed', () => {
    expect(render(['PLATFORM_OPERATOR'])).toBe('');
    expect(render(['COC_ADMIN'], { dismissed: ['find-coordinates', 'chat-capacity', 'chat-surge', 'accepting-new-guests'] })).toBe('');
  });

  it('the "What\'s new" link shows dismissed entries again, and says so when there are none', () => {
    expect(render(['COC_ADMIN'], { showAll: true, dismissed: ['find-coordinates'] }))
      .toContain('whats-new-entry-find-coordinates');
    const none = render(['PLATFORM_OPERATOR'], { showAll: true });
    expect(none).toContain('data-testid="whats-new-empty"');
  });

  it('is not a dialog: no modal roles, text in a polite status region, buttons outside it', () => {
    const html = render(['OUTREACH_WORKER']);
    expect(html).not.toMatch(/role="(dialog|alertdialog|alert)"/);
    expect(html).not.toContain('aria-modal');
    expect(html).not.toContain('autofocus');
    // the status region closes before the first button opens
    const status = html.slice(html.indexOf('role="status"'), html.indexOf('<button'));
    expect(status).toContain('whats-new-entry-my-requests');
    expect(status.endsWith('</p></div>')).toBe(true);
  });

  it('has exactly one dismiss control, with an accessible name, 44 by 44', () => {
    const html = render(['COC_ADMIN']);
    expect(html.match(/data-testid="whats-new-dismiss"/g)).toHaveLength(1);
    expect(html).toContain('aria-label="Dismiss what&#x27;s new"');
    expect(html).toMatch(/whats-new-dismiss"[^>]*width:44px;height:44px/);
  });

  it('renders in Spanish with no English left over', () => {
    const html = render(['OUTREACH_WORKER'], { locale: 'es' });
    expect(html).toContain((es as Record<string, string>)['whatsNew.map.title']);
    expect(html).not.toContain("What's new");
    expect(html).not.toContain('See the results on a map');
  });
});
