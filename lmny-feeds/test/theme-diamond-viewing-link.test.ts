import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

function themeFile(path: string): string {
  return readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
}

const page = themeFile('sections/main-product-diamond.liquid');
const service = themeFile('snippets/diamond-service-details.liquid');
const appointments = themeFile('snippets/product-appointment-links.liquid');
const inquiry = themeFile('snippets/product-inquiry.liquid');
const styles = themeFile('assets/diamond-purchase-choice.css');

// The tiles and "Meet Laura" box were built in the Shopify theme editor on
// 2026-11-26 (snippets/diamond-service-details.liquid).
describe('delivery tiles and private viewing on loose diamond pages', () => {
  it('sit between the buy buttons and the cart link, only while the stone is for sale', () => {
    const at = page.indexOf("render 'diamond-service-details'");
    expect(at).toBeGreaterThan(page.indexOf('{%- endform -%}'));
    expect(at).toBeLessThan(page.indexOf('data-diamond-view-cart'));
    expect(page.slice(page.lastIndexOf('{%- if v.available -%}', at), at)).not.toContain('endif');
  });

  it('state the merchant lead times', () => {
    expect(service).toContain('<span class="dpdp-service__value">1–2 days</span>');
    expect(service).toContain('<span class="dpdp-service__label">Free delivery</span>');
    expect(service).toContain('<span class="dpdp-service__value">+1–2 days</span>');
    expect(service).toContain('A ring built for you takes about a week.');
    expect(service).toContain('Free insured U.S. delivery.');
  });

  it('groups one private-viewing link and one product inquiry in the available stone card', () => {
    expect(service).toContain('href="#MeetLaura-{{ section.id }}"');
    expect(service).toContain('id="MeetLaura-{{ section.id }}"');
    expect(service).toContain('See this diamond up close.');
    expect(service).toContain("render 'product-appointment-links', section_id: section.id, product: product");
    expect(service).toContain("render 'product-inquiry', product: product, compact: true, question_label: question_label");
    expect(service).toContain('id="PdpInquire"');
    expect(service).not.toContain('request_diamond_viewing');
    expect(appointments).toContain('hello-lauramilman/virtual-meeting?a1=');
    expect(appointments).not.toContain('hello-lauramilman/30min');
    expect(appointments).toContain('product_appointments.private_viewing_lead');
    expect(appointments).toContain('product_appointments.private_viewing_mode');
    expect(styles).toMatch(/\.dpdp-service__meet\s*\{[^}]*grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)/);
  });

  it('shows the question as a box beside the booking button, not an underlined link', () => {
    const askRule = styles.match(/\.dpdp-service__meet \.pdp-inquire__actions > \.pdp-inquire__btn--ghost\s*\{[^}]*\}/)?.[0] ?? '';
    expect(askRule).toContain('border: 1px solid currentColor');
    expect(askRule).toContain('text-decoration: none');
    expect(styles).not.toMatch(/\.dpdp-service__meet[^{]*\{[^}]*text-decoration:\s*underline/);
    expect(inquiry).not.toContain('aria-hidden="true">→');
  });

  it('retains the original email inquiry with product details and a fallback for unavailable stones', () => {
    expect(page).toMatch(/unless v\.available -%\}\s*\{% render 'product-inquiry', product: product %\}\s*\{%- endunless/);
    expect(inquiry).toContain("form 'contact', id: 'PdpAskForm'");
    expect(inquiry).toContain('name="contact[product_url]"');
    expect(inquiry).toContain('name="contact[stock_number]"');
  });
});
