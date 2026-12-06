import { readFileSync } from 'node:fs';
import { Liquid } from 'liquidjs';
import { describe, expect, it } from 'vitest';

const snippet = readFileSync(new URL('../../snippets/product-is-vintage.liquid', import.meta.url), 'utf8');
const liquid = new Liquid();
const isVintage = async (tags: string[], title = 'Ring', type = 'Rings') =>
  (await liquid.parseAndRender(snippet, { product: { tags, title, type, collections: [] } })).trim();

describe('product-is-vintage', () => {
  it('does not treat an antique cut name as the age of a new ring', async () => {
    expect(await isVintage(['antique cushion', 'engagement rings', 'lab-grown', 'solitaire'],
      'Antique Cushion Lab-Grown Diamond Ring – 5.1 CT, 14K White Gold')).toBe('false');
    expect(await isVintage(['antique-oval', 'lab-grown'])).toBe('false');
    expect(await isVintage(['Antique Style'])).toBe('false');
  });

  it('still treats genuinely old and pre-owned pieces as vintage', async () => {
    for (const tags of [['antique'], ['antique jewelry'], ['antique cushion', 'antique'], ['estate'], ['pre-owned'], ['vintage'], ['designer-jewelry']]) {
      expect(await isVintage(tags)).toBe('true');
    }
  });
});
