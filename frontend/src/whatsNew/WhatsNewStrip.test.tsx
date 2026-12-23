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
  it('a CoC admin sees the Bed Maintenance entry with its link, and not the chat entry', () => {
    const html = render(['COC_ADMIN']);
    expect(html).toContain('data-testid="whats-new-entry-bed-maintenance"');
    expect(html).toContain('data-testid="whats-new-link-bed-maintenance"');
    expect(html).not.toContain('whats-new-entry-chat-plain-questions');
  });

  it('an outreach worker sees the chat entry and nothing about Bed Maintenance', () => {
    const html = render(['OUTREACH_WORKER']);
    expect(html).toContain('data-testid="whats-new-entry-chat-plain-questions"');
    expect(html).not.toContain('bed-maintenance');
    expect(html).not.toContain('Bed Maintenance');
  });

  it('renders nothing for a role with no entries, and nothing once dismissed', () => {
    expect(render(['PLATFORM_OPERATOR'])).toBe('');
    expect(render(['COC_ADMIN'], { dismissed: ['bed-maintenance', 'chat-capacity', 'chat-surge', 'accepting-new-guests'] })).toBe('');
  });

  it('the "What\'s new" link shows dismissed entries again, and says so when there are none', () => {
    expect(render(['COC_ADMIN'], { showAll: true, dismissed: ['bed-maintenance'] }))
      .toContain('whats-new-entry-bed-maintenance');
    const none = render(['PLATFORM_OPERATOR'], { showAll: true });
    expect(none).toContain('data-testid="whats-new-empty"');
  });

  it('is not a dialog: no modal roles, text in a polite status region, buttons outside it', () => {
    const html = render(['COC_ADMIN']);
    expect(html).not.toMatch(/role="(dialog|alertdialog|alert)"/);
    expect(html).not.toContain('aria-modal');
    expect(html).not.toContain('autofocus');
    // the status region closes before the first button opens
    const status = html.slice(html.indexOf('role="status"'), html.indexOf('<button'));
    expect(status).toContain('whats-new-entry-bed-maintenance');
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
    expect(html).toContain((es as Record<string, string>)['whatsNew.chat.title']);
    expect(html).not.toContain("What's new");
    expect(html).not.toContain('Ask in plain words');
  });
});
