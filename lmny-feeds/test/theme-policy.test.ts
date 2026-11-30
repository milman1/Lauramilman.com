import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

function themeFile(path: string): string {
  return readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
}

const storefrontPolicyFiles = [
  'templates/page.shipping-returns.json',
  'templates/page.faq.json',
  'templates/page.buying-guide.json',
  'templates/page.shop.json',
  'templates/index.json',
  'templates/page.ring-builder.json',
  'templates/product.json',
  'snippets/welcome-popup.liquid',
  'sections/trust-strip.liquid',
  'sections/main-product.liquid',
  'sections/product-education.liquid',
  'layout/theme.liquid',
  'emails/order-confirmation.html',
  'emails/shipping-confirmation.html',
  'emails/abandoned-checkout.html',
  'emails/welcome.html',
];

const eligibleWindow = /30-day returns|within 30 days|30 days of delivery/i;
const exclusion = /vintage, high jewelry, and watches are final sale/i;

describe('storefront warranty and return policy', () => {
  it('states a 1-year warranty and 30-day returns on eligible stones and jewelry', () => {
    const shipping = themeFile('templates/page.shipping-returns.json');
    const faq = themeFile('templates/page.faq.json');
    const pdp = themeFile('sections/main-product.liquid');

    expect(shipping).toContain(
      'Insured shipping. 30-day returns on eligible stones and jewelry. Vintage, high jewelry, and watches are final sale.',
    );
    expect(shipping).toContain(
      'Eligible unworn stones and jewelry in original condition and packaging may be returned or exchanged within <strong>30 days of delivery</strong>. Contact us for a prepaid, insured return label. Never ship jewelry back uninsured. Vintage, high jewelry, and watches are final sale and may not be returned.',
    );
    expect(shipping).toContain('Watches and timepieces are final sale and may not be returned or exchanged.');
    expect(shipping).toContain('Engraved pieces are final sale.');
    expect(shipping).toContain('1-year warranty against manufacturing defects');

    expect(faq).toContain('within 30 days of delivery');
    expect(faq).toContain('Vintage, high jewelry, and watches are final sale');
    expect(faq).toContain('Engraved pieces are final sale.');
    expect(faq).toContain('1-year warranty against manufacturing defects');

    expect(pdp).toContain('30-Day Returns');
    expect(pdp).toContain('Final Sale');
    expect(pdp).toContain("render 'product-is-watch'");
    expect(pdp).toContain("render 'product-is-vintage'");
    expect(pdp).toContain("render 'product-is-high-jewelry'");
    expect(pdp).toContain('1-Year Warranty');

    for (const path of ['templates/page.shop.json', 'templates/page.ring-builder.json', 'sections/trust-strip.liquid']) {
      const text = themeFile(path);
      expect(text, path).toContain('30-Day Returns');
      expect(text, path).toContain('Watches: Final Sale');
      expect(text, path).toContain('Inspected in New York');
    }

    const home = themeFile('templates/index.json');
    expect(home, 'templates/index.json').toContain('30-Day Returns');
    expect(home, 'templates/index.json').toContain('Inspected in New York');
    expect(home, 'templates/index.json').toContain('Hand-Inspected');
    expect(home, 'templates/index.json').not.toContain('Authenticity');
    expect(home, 'templates/index.json').toContain('Vintage, high jewelry, and watches are final sale');

    const footer = themeFile('sections/footer.liquid');
    const settings = themeFile('config/settings_data.json');
    expect(footer).toContain('designed in New York and crafted in Italy');
    expect(footer).toContain('Designed in New York');
    expect(footer).toContain('Crafted in Italy');
    expect(footer).not.toMatch(/crafted in New York/i);
    expect(settings).toContain('designed in New York and crafted in Italy');
    expect(settings).not.toMatch(/crafted in New York/i);
  });

  it('states the exclusion wherever the policy is spelled out', () => {
    for (const path of [
      'templates/page.shipping-returns.json',
      'templates/page.faq.json',
      'emails/order-confirmation.html',
      'emails/shipping-confirmation.html',
      'emails/abandoned-checkout.html',
      'emails/welcome.html',
      'snippets/welcome-popup.liquid',
      'sections/product-education.liquid',
    ]) {
      const text = themeFile(path);
      expect(text, path).toMatch(eligibleWindow);
      expect(text, path).toMatch(exclusion);
    }
  });

  it('does not promise a lifetime warranty or a 7-day jewelry return', () => {
    for (const path of storefrontPolicyFiles) {
      const text = themeFile(path);
      expect(text, path).not.toMatch(/lifetime warranty/i);
      expect(text, path).not.toMatch(/Lifetime Warranty/);
      expect(text, path).not.toMatch(/7-Day Jewelry Returns/);
      expect(text, path).not.toMatch(/7-day jewelry returns/);
      expect(text, path).not.toMatch(/7-day returns/);
      expect(text, path).not.toMatch(/14-Day Returns/);
      expect(text, path).not.toMatch(/14-day returns/i);
      expect(text, path).not.toMatch(/within 14 days/i);
      expect(text, path).not.toMatch(/within 7 days/i);
      expect(text, path).not.toMatch(/7 days from delivery/i);
      expect(text, path).not.toMatch(/Exchanges Only/);
      expect(text, path).not.toMatch(/exchanges only/i);
      expect(text, path).not.toMatch(/exchange-only/i);
      expect(text, path).not.toMatch(/exchange only/i);
    }
  });
});
