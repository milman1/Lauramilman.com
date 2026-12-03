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
];

describe('storefront warranty and return policy', () => {
  it('uses the Shopify refund policy on Shipping & Returns and links to it from FAQ', () => {
    const shipping = themeFile('templates/page.shipping-returns.json');
    const editorial = themeFile('sections/page-editorial.liquid');

    expect(editorial).toContain('shop.refund_policy.body');
    expect(editorial).toContain('id="finished-ring-returns"');
    expect(shipping).toContain('1-year warranty against manufacturing defects');
    expect(themeFile('templates/page.faq.json')).toContain('/pages/shipping-returns');
  });

  it('discloses the vintage window and fee separately from standard and final-sale terms', () => {
    const pdp = themeFile('sections/main-product.liquid');
    expect(pdp).toContain("if is_watch == 'true' or final_sale");
    expect(pdp).toContain("elsif is_vintage == 'true'");
    expect(pdp).toContain('7-Day Returns · 5% Restocking Fee');
    expect(pdp).toContain('30-Day Returns on Eligible Pieces');
    expect(pdp).toContain('Final Sale');
    const education = themeFile('sections/product-education.liquid');
    expect(education).not.toContain("or edu_is_vintage == 'true' or");
    expect(education).toMatch(/elsif edu_is_vintage == 'true'[\s\S]*within 7 days[\s\S]*5% restocking fee/);
    expect(themeFile('sections/main-product-diamond.liquid')).toContain('30-day returns on eligible diamonds');
    expect(themeFile('sections/footer.liquid')).toContain('designed in New York and crafted in Italy');
  });

  it('keeps out outdated vintage exclusions and lifetime warranties', () => {
    for (const path of storefrontPolicyFiles) {
      const text = themeFile(path);
      expect(text, path).not.toMatch(/lifetime warranty/i);
      expect(text, path).not.toMatch(/vintage, high jewelry, and watches are final sale/i);
    }
  });
});
