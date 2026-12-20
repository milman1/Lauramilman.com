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

  it('keeps the holiday carousel in the theme, off the shorter homepage', () => {
    expect(home.order[0]).toBe('split-hero');
    expect(home.sections['split-hero'].type).toBe('lmh-split-hero');
    expect(home.order).not.toContain('holiday');
    expect(themeFile('sections/holiday-carousel.liquid')).toContain('holiday-carousel');
  });

  it('keeps the offer copy inside the house rules', () => {
    const copy = themeFile('sections/holiday-carousel.liquid');
    expect(copy).toContain('Black Friday Sale');
    expect(copy).toContain('20% off all jewelry, now through December 1. Use code LMNY20.');
    expect(copy).toContain('20% off finished rings and settings with code LMNY20.');
    expect(copy).toContain('/collections/rings');
    expect(copy).toContain('home-bracelets.webp');
    expect(copy).not.toMatch(/Diamond District|Midtown|showroom/i);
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
