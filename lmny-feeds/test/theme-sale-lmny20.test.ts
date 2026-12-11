import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

function themeFile(path: string): string {
  return readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
}

describe('LMNY20 sale messaging', () => {
  const window = themeFile('snippets/sale-window.liquid');
  const header = themeFile('sections/header.liquid');
  const product = themeFile('sections/main-product.liquid');
  const diamondProduct = themeFile('sections/main-product-diamond.liquid');
  const ringBuilder = themeFile('sections/ring-builder-flow.liquid');
  const popup = themeFile('snippets/welcome-popup.liquid');

  it('hides the Black Friday theme display now', () => {
    expect(window).toContain('var END = 0;');
    expect(window).not.toContain('1796187599000');
    expect(window).toContain('if (Date.now() < END) return;');
    expect(popup).not.toContain('PAUSED_UNTIL');
    expect(popup).not.toContain('LMNYWELCOME');
  });

  it('decides in the browser: live elements hide and over elements show after the end', () => {
    expect(window).toContain('if (Date.now() < END) return;');
    expect(window).toContain("querySelectorAll('[data-sale-live]')");
    expect(window).toContain("querySelectorAll('[data-sale-over]')");
    expect(window).not.toMatch(/'now'\s*\|\s*date/);
  });

  it('shows the normal announcement without the expired Black Friday promotion', () => {
    expect(header).toContain('{{ section.settings.announce_text | escape }}');
    expect(header).not.toContain('data-sale-live');
    expect(header).not.toContain('/discount/LMNY20');
  });

  it('omits the retired offer from product pages and the ring builder', () => {
    for (const template of [product, diamondProduct, ringBuilder]) {
      expect(template).not.toMatch(/LMNY20|data-sale-live|sale-offer-line/);
    }
    expect(product).not.toContain('welcome-offer-line');
  });

  it('applies the code from every banner button', () => {
    const home = JSON.parse(themeFile('templates/index.json').replace(/\/\*[\s\S]*?\*\//g, '')) as {
      sections: { holiday: { block_order: string[]; blocks: Record<string, { settings: { button_link: string } }> } };
    };
    const links = home.sections.holiday.block_order.map((id) => home.sections.holiday.blocks[id].settings.button_link);
    expect(links).toHaveLength(11);
    for (const link of links) expect(link).toMatch(/^\/discount\/LMNY20\?redirect=\/collections\/[a-z0-9-]+$/);
    const preset = themeFile('sections/holiday-carousel.liquid');
    expect(preset.match(/"button_link": "\/discount\/LMNY20\?redirect=\/collections\//g)).toHaveLength(11);
  });
});
