import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

function themeFile(path: string): string {
  return readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
}

function themeJson(path: string): {
  sections: Record<string, { type?: string; settings?: Record<string, unknown>; block_order?: string[]; blocks?: Record<string, { settings?: Record<string, unknown> }> }>;
  order: string[];
} {
  return JSON.parse(themeFile(path).replace(/\/\*[\s\S]*?\*\//g, ''));
}

describe('homepage holiday carousel', () => {
  const section = themeFile('sections/holiday-carousel.liquid');
  const css = themeFile('assets/holiday-carousel.css');
  const script = themeFile('assets/holiday-carousel.js');
  const home = themeJson('templates/index.json');

  it('leads the redesigned homepage with one editorial hero', () => {
    expect(home.order[0]).toBe('hero');
    expect(home.sections.hero.type).toBe('holiday-carousel');
    expect(home.sections.hero.settings).toMatchObject({ sale_visibility: 'always', photo_editorial: true, autoplay: false });
    expect(home.order.filter(id => ['holiday-carousel', 'lmh-hero'].includes(home.sections[id].type || ''))).toEqual(['hero']);
    expect(home.order.indexOf('ring-builder')).toBeGreaterThan(home.order.indexOf('trust-strip'));
  });

  it('keeps the current bridal offer inside the house rules', () => {
    const hero = home.sections.hero;
    expect(hero.block_order).toEqual(['engagement']);
    const slide = hero.blocks?.engagement.settings;
    expect(slide).toMatchObject({
      heading: 'Make it a ring this holiday season.',
      subtext: '10 percent off eligible bridal styles, automatically at checkout through December 31.',
      image_asset: 'holiday-gifts-engagement-desktop.webp',
      mobile_image_asset: 'holiday-gifts-engagement-mobile.webp',
      button_label: 'Find a diamond',
      button_link: '/#find-a-diamond',
      second_button_label: 'Book a private viewing',
      second_button_link: 'https://calendly.com/hello-lauramilman/virtual-meeting',
    });
    expect(String(slide?.image_alt)).toMatch(/engagement ring.*wedding band/i);
    expect(JSON.stringify(hero)).not.toMatch(/Black Friday|LMNY20|20%|Diamond District|Midtown|showroom/i);
    expect(themeFile('sections/home-ring-gallery.liquid')).toContain('id="find-a-diamond"');
  });

  it('is an editable, accessible carousel', () => {
    expect(section).toContain('"type": "image_picker", "id": "image"');
    expect(section).toContain('"id": "mobile_image"');
    expect(section).toContain('"id": "heading"');
    expect(section).toContain('"id": "subtext"');
    expect(section).toContain('"id": "button_label"');
    expect(section).toContain('"id": "button_link"');
    expect(section).toContain('aria-roledescription="carousel"');
    expect(section).toContain('aria-roledescription="slide"');
    expect(section).toContain('data-holiday-prev');
    expect(section).toContain('data-holiday-next');
    expect(section).toContain('data-holiday-dot');
    expect(section).toContain('data-holiday-pause');
    expect(section).toContain('loading="lazy"');
    expect(section).toContain('fetchpriority="high"');
    expect(css).toContain('aspect-ratio: 1440 / 640');
    expect(css).toContain('aspect-ratio: 390 / 560');
    expect(section).toContain('lm-holiday__snow');
    expect(section).toContain('show_snow');
    expect(css).toContain('lm-holiday-snow');
    expect(css).toContain('.lm-holiday__snow');
    expect(css).toContain('pointer-events: none');
    expect(css).toContain('prefers-reduced-motion: reduce');
    expect(css).toContain('Cormorant Garamond');
    expect(script).toContain('prefers-reduced-motion');
    expect(script).toContain('mouseenter');
    expect(script).toContain('focusin');
    expect(script).toContain('pointerdown');
    expect(script).toContain("event.key === 'ArrowRight'");
  });
});
