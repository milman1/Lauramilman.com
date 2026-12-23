import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

function themeFile(path: string): string {
  return readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
}

describe('December 22 storefront audit fixes', () => {
  it('keeps customer-facing FaceTime wording off the theme', () => {
    const files = [
      'locales/en.default.json',
      'layout/theme.liquid',
      'config/settings_data.json',
      'sections/header.liquid',
      'sections/main-product.liquid',
      'sections/private-client.liquid',
      'templates/page.private-clients.json',
      'snippets/diamond-service-details.liquid',
    ];
    for (const path of files) {
      expect(themeFile(path), path).not.toContain('FaceTime');
    }
    expect(themeFile('templates/page.private-clients.json')).toContain('by video call');
    expect(themeFile('sections/private-client.liquid')).toContain('value="Video call"');
    expect(themeFile('sections/main-product.liquid')).toContain('by video call');
  });

  it('spells out the holiday diamond offer in the announcement bar', () => {
    const header = themeFile('sections/header.liquid');
    expect(header).toContain('10 percent off loose diamonds with');
    expect(header).toContain('HOLIDAY10');
    expect(header).not.toContain('10% off loose diamonds');
  });

  it('aligns delivery timing copy with the shipping page', () => {
    const locale = themeFile('locales/en.default.json');
    expect(locale).toContain('Every U.S. order ships free, fully insured, tracked, and signature-required');
    expect(locale).not.toContain('Ask us to confirm availability and delivery timing');
  });

  it('adds a cart reassurance note that matches the live return policy', () => {
    const cart = themeFile('templates/cart.liquid');
    expect(cart).toContain('Free insured shipping within the U.S., with a signature required on delivery.');
    expect(cart).toContain('more than 30 years of experience');
    expect(cart).toContain('Watches, high jewelry, bespoke and engraved pieces, and specially sourced stones are final sale.');
    expect(cart).toContain('a 5 percent restocking fee applies');
  });

  it('compacts the Shopify cookie banner on phones and desktop', () => {
    const css = themeFile('assets/theme.css');
    expect(css).toContain('#shopify-pc__banner');
    expect(css).toContain('@media (max-width: 749px)');
    expect(css).toContain('body:has(#shopify-pc__banner) shopify-chat');
    expect(css).toContain('translateX(-50%)');
  });
});
