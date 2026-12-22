import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

function themeFile(path: string): string {
  return readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
}

function themeJson(path: string): { sections: Record<string, { type?: string; settings?: Record<string, unknown>; block_order?: string[]; blocks?: Record<string, { settings?: Record<string, unknown> }> }>; order: string[] } {
  const text = themeFile(path).replace(/\/\*[\s\S]*?\*\//g, '');
  return JSON.parse(text);
}

describe('collection filter drawer', () => {
  it('hides the chat launcher while the drawer is open and treats designer collections as estate', () => {
    const drawer = themeFile('snippets/filter-drawer.liquid');
    const collection = themeFile('sections/main-collection.liquid');

    expect(drawer).toContain('fd_is_designer');
    expect(drawer).toContain("jf_drawer_handle == 'cartier'");
    expect(drawer).toContain('Jewelry Type');
    expect(drawer).toContain('body.refine-open shopify-chat');
    expect(drawer).toContain("replace: '.00', ''");
    expect(collection).toContain("document.body.classList.add('refine-open')");
    expect(collection).toContain("document.body.classList.remove('refine-open')");
  });
});

describe('lab-grown jewelry merchandising', () => {
  it('slides the lab-grown still and sends the collection hero to loose diamonds', () => {
    const block = themeFile('sections/lab-grown-diamonds-feature.liquid');
    const hero = themeFile('sections/lab-grown-hero.liquid');
    const labGrown = themeJson('templates/collection.lab-grown.json');

    expect(block).toContain('data-pd-slider');
    expect(block).toContain('data-pd-prev');
    expect(block).toContain('data-pd-next');
    expect(hero).toContain("/collections/lab-grown-diamonds");
    expect(hero).not.toContain('/collections/lab-grown-rings');
    expect(labGrown.sections.hero.settings?.primary_label).toBe('Shop Lab-Grown Jewelry');
    expect(labGrown.sections.hero.settings?.secondary_label).toBe('Shop Lab-Grown Diamonds');
    expect(labGrown.sections.hero.settings?.secondary_url).toBe('/collections/lab-grown-diamonds');
  });

  it('keeps lab-grown jewelry in the new homepage shopping edit', () => {
    const home = themeJson('templates/index.json');
    expect(home.sections.edit.type).toBe('lmn-edit');
    expect(home.sections.edit.settings?.left_link).toBe('/collections/lab-grown-diamond-jewelry');
    expect(home.sections.edit.settings?.left_eyebrow).toBe('Lab-grown diamond jewelry');
    expect(home.order.indexOf('edit')).toBeGreaterThan(home.order.indexOf('house'));
    expect(home.order.indexOf('edit')).toBeGreaterThan(home.order.indexOf('signed'));
  });
});

describe('homepage consultation and reviews', () => {
  it('offers private viewings and ends with curated review excerpts linked to Google reviews', () => {
    const home = themeJson('templates/index.json');
    expect(home.sections.laura.type).toBe('lmn-private');
    expect(home.sections.laura.settings).toMatchObject({
      book_text: 'Book a private viewing',
      book_link: 'https://calendly.com/hello-lauramilman/virtual-meeting',
      source_link: '/pages/private-clients?interest=diamond#LmConsultContact',
    });
    expect(home.order.indexOf('laura')).toBeGreaterThan(home.order.indexOf('house'));
    expect(home.order.at(-1)).toBe('reviews');
    expect(home.sections.reviews.type).toBe('lmn-quotes');
    expect(home.sections.reviews.settings?.link).toBe('/pages/google-reviews');
    expect(home.sections.reviews.block_order?.length).toBeGreaterThan(0);
    for (const id of home.sections.reviews.block_order || []) {
      expect(home.sections.reviews.blocks?.[id]?.settings?.quote).toBeTruthy();
      expect(home.sections.reviews.blocks?.[id]?.settings?.name).toBeTruthy();
    }
    expect(themeFile('sections/lmn-quotes.liquid')).toContain('block.settings.quote | escape');
    expect(themeFile('sections/lmh-reviews.liquid')).toContain('sk-ww-google-reviews');
  });
});
