import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

function themeFile(path: string): string {
  return readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
}

function themeJson(path: string): { sections: Record<string, { type?: string; disabled?: boolean; settings?: Record<string, unknown>; block_order?: string[]; blocks?: Record<string, { settings?: Record<string, string> }> }>; order: string[] } {
  const text = themeFile(path).replace(/\/\*[\s\S]*?\*\//g, '');
  return JSON.parse(text);
}

describe('homepage chain carousel', () => {
  it('preserves the optional chain carousel without duplicating the home gold edit', () => {
    const home = themeJson('templates/index.json');
    expect(home.order.filter(id => home.sections[id]?.type === 'lmh-catalog-carousel' && !home.sections[id]?.disabled)).toEqual([]);
    expect(home.sections.edit.type).toBe('lmn-edit');
    expect(home.sections.edit.settings?.right_link).toBe('/collections/gold-jewelry');
    const liquid = themeFile('sections/lmh-catalog-carousel.liquid');
    const css = themeFile('assets/lmny-home.css');
    expect(liquid).toContain("'collection,collection_2' | split: ','");
    expect(liquid).toContain('section.settings[field].products');
    expect(liquid).toContain('data-lmh-carousel');
    expect(liquid).toContain("render 'lmh-card'");
    expect(css).toContain('.lmh-carousel { background: var(--lmh-sand);');
    expect(liquid + JSON.stringify(home.sections.edit)).not.toMatch(/royal chain|midas|back vault/i);
  });
});
