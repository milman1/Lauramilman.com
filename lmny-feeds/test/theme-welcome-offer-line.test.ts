import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

const customerCopy = [
  'snippets/welcome-popup.liquid',
  'snippets/welcome-offer-line.liquid',
  'sections/footer.liquid',
  'sections/newsletter.liquid',
  'config/settings_data.json',
  'emails/welcome.html',
];

describe('welcome offer stays off after Black Friday', () => {
  const line = read('snippets/welcome-offer-line.liquid');
  const popup = read('snippets/welcome-popup.liquid');

  it('does not render a product-page signup offer', () => {
    expect(line).not.toContain('lm-offer-line');
    expect(line).not.toContain('data-welcome-line');
    expect(line).not.toContain('sign up for');
    expect(line).not.toContain('LMNYWELCOME');
    expect(line).not.toMatch(/10\s*%/);
    expect(line).toContain('renders nothing');
  });

  it('is still included from jewelry product pages and absent from loose-stone pages', () => {
    expect(read('sections/main-product.liquid')).toContain("render 'welcome-offer-line', product: product");
    expect(read('sections/main-product-diamond.liquid')).not.toContain('welcome-offer-line');
  });

  it('keeps the popup, the tab, and any product-page line hidden with no date unpause', () => {
    expect(popup).toContain('var WELCOME_OFFER_ENABLED = false;');
    expect(popup).not.toContain('PAUSED_UNTIL');
    expect(popup).not.toContain('Date.UTC(2026, 11, 2, 4, 59, 59)');
    const gate = popup.indexOf('if (!WELCOME_OFFER_ENABLED) return;');
    expect(gate).toBeGreaterThan(popup.indexOf("document.getElementById('LmWelcome')"));
    for (const later of [
      'el.hidden = false',
      'function open()',
      'setTimeout(function () { whenNavClosed(open); }, 20000);',
      'showTab(true);',
    ]) {
      expect(popup.indexOf(later)).toBeGreaterThan(gate);
    }
  });

  it('does not promise a welcome code in signup copy', () => {
    for (const path of customerCopy) {
      const text = read(path);
      expect(text, path).not.toContain('LMNYWELCOME');
      expect(text, path).not.toMatch(/10\s*%/);
      expect(text, path).not.toMatch(/Diamond District/i);
      expect(text, path).not.toMatch(/\bpercent off\b/i);
    }
    expect(read('sections/footer.liquid')).toContain('Welcome to the inner circle.');
    expect(read('sections/footer.liquid')).toContain('Join the Inner Circle');
    expect(read('sections/footer.liquid')).not.toContain('Send My Code');
    expect(read('config/settings_data.json')).toContain('Welcome to the inner circle.');
    expect(read('sections/newsletter.liquid')).toContain('New arrivals and private appointments, sent to your inbox.');
    expect(read('sections/newsletter.liquid')).toContain('Welcome to the inner circle.');
    expect(read('emails/welcome.html')).toContain('Welcome to the inner circle');
    expect(read('emails/welcome.html')).toContain('New arrivals and private appointments will come to this inbox.');
    expect(read('emails/welcome.html')).toContain('30-day returns on eligible jewelry');
  });
});

describe('welcome popup reopen tab', () => {
  const popup = read('snippets/welcome-popup.liquid');

  it('keeps the tab markup, which the permanent gate never reveals', () => {
    expect(popup).toContain('id="LmWelcomeTab"');
    expect(popup).toMatch(/lm-welcome-tab__open"[^>]*data-welcome-open/);
    expect(popup).toMatch(/function close\(\)[\s\S]*?showTab\(true\)/);
    const gate = popup.indexOf('if (!WELCOME_OFFER_ENABLED) return;');
    expect(popup.indexOf('id="LmWelcomeTab"')).toBeGreaterThan(-1);
    expect(popup.indexOf('function showTab')).toBeGreaterThan(gate);
  });

  it('keeps the tab inside the guard that skips signed-up customers and the ring builder', () => {
    const start = popup.indexOf("unless customer.tags contains 'welcome10'");
    const end = popup.indexOf('endunless');
    const tab = popup.indexOf('id="LmWelcomeTab"');
    expect(start).toBeGreaterThan(-1);
    expect(tab).toBeGreaterThan(start);
    expect(tab).toBeLessThan(end);
  });

  it('stops showing the tab after signup and lets it be hidden for the visit', () => {
    expect(popup).toContain('set(localStorage, joinedKey)');
    expect(popup).toContain('set(sessionStorage, tabKey)');
  });
});
