import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { settingPlatinumRetailFrom14kRetail } from '../config/pricing.js';

it('only upgrades eligible 14K references and agrees with provisioned platinum checkout prices', () => {
  expect(settingPlatinumRetailFrom14kRetail(1500, true)).toBeNull();
  expect(settingPlatinumRetailFrom14kRetail(1500, false)).toBe(2000);
  expect(() => settingPlatinumRetailFrom14kRetail(0, false)).toThrow();
  const flow = readFileSync(new URL('../../assets/ring-builder-flow.js', import.meta.url), 'utf8');
  const base = JSON.parse(flow.match(/const supplierDesigns = (\[[\s\S]*?\]);/)![1]) as Array<{metal:string; reference:string; price:number; image:string}>;
  const prices = JSON.parse(flow.match(/const platinumPrices = (\{[\s\S]*?\});/)![1]);
  const photo = (image:string) => image.split('?')[0]!.replace(/_[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}(?=\.[a-z]+$)/i, '');
  for (const [ref, cents] of Object.entries(prices)) {
    const design = base.find(d => d.reference === ref)!;
    expect(design.metal).toMatch(/^14K/);
    const included = base.some(d => photo(d.image) === photo(design.image) && /platinum/i.test(d.metal));
    expect(settingPlatinumRetailFrom14kRetail(design.price / 100, included)).toBe(Number(cents) / 100);
  }
});
