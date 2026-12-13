import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

type Line = { handle: string; variant_id: number; quantity: number; properties: Record<string, string> };
type Issue = { id?: string; setting: string; diamond: string; missingDiamond: boolean };
type Read = (path: string) => Promise<unknown>;
const source = readFileSync(new URL('../../assets/ring-checkout-guard.js', import.meta.url), 'utf8');
const mod = { exports: {} };
new Function('module', source)(mod);
const { inspect, repairUrl } = mod.exports as {
  inspect: (read: Read) => Promise<Issue[]>;
  repairUrl: (group: Issue, root: string) => string;
};
const properties = { _lm_ring_id: 'lmny-test-1', _lm_setting_handle: 'oval-setting', _lm_diamond_handle: 'nd-old', 'Ring size': '6.5' };
const setting: Line = { handle: 'oval-setting', variant_id: 1, quantity: 1, properties };
const stone: Line = { handle: 'nd-old', variant_id: 2, quantity: 1, properties: { ...properties, 'Set in': 'Oval setting' } };
const band: Line = { handle: 'wedding-band', variant_id: 3, quantity: 1, properties: { ...properties, _lm_band_handle: 'wedding-band' } };
const ordinary: Line = { handle: 'gold-chain', variant_id: 4, quantity: 1, properties: {} };
const available = (item: Line, state = true) => ({ handle: item.handle, variants: [{ id: item.variant_id, available: state }] });
function read(items: Line[], ...products: { handle: string; variants: { id: number; available: boolean }[] }[]) {
  return vi.fn(async (path: string) => path === 'cart.js' ? { items } : products.find(p => path === 'products/' + p.handle + '.js') || null);
}

describe('ring checkout preflight', () => {
  it('does not request availability for an ordinary cart', async () => {
    const api = read([ordinary]);
    expect(await inspect(api)).toEqual([]);
    expect(api.mock.calls).toEqual([['cart.js']]);
  });

  it('allows a complete, available ring without changing any cart lines', async () => {
    const api = read([setting, stone, band, ordinary], available(setting), available(stone), available(band));
    expect(await inspect(api)).toEqual([]);
    expect(api.mock.calls.map(([path]) => path)).not.toContain('products/gold-chain.js');
  });

  it('blocks a stale cart even when the archived diamond is still counted', async () => {
    const issues = await inspect(read([setting, stone, band], available(setting), available(band)));
    expect(issues).toHaveLength(1);
    expect(issues[0].missingDiamond).toBe(true);
    const url = new URL(repairUrl(issues[0], '/en/'), 'https://example.com');
    expect(url.pathname).toBe('/en/pages/ring-builder');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      setting: 'oval-setting', edit_group: 'lmny-test-1', diamond: 'nd-old', step: 'diamond',
    });
  });

  it('blocks checkout if the diamond is already absent or the selected variant is unavailable', async () => {
    expect((await inspect(read([setting, band], available(setting), available(band))))[0].missingDiamond).toBe(true);
    expect((await inspect(read([setting, stone], available(setting), available(stone, false))))[0].missingDiamond).toBe(true);
    const wrongVariant = { ...available(stone), variants: [{ id: 17, available: true }] };
    expect((await inspect(read([setting, stone], available(setting), wrongVariant)))[0].missingDiamond).toBe(true);
  });

  it('distinguishes an unavailable optional band from a missing diamond', async () => {
    const [issue] = await inspect(read([setting, stone, band], available(setting), available(stone)));
    expect(issue.missingDiamond).toBe(false);
    expect(repairUrl(issue, '/')).not.toContain('step=diamond');
  });

  it('fails closed on a network error instead of claiming a diamond is gone', async () => {
    await expect(inspect(async path => {
      if (path === 'cart.js') return { items: [setting, stone] };
      throw new Error('service unavailable');
    })).rejects.toThrow('service unavailable');
  });


  it('allows two independently sized design bands and rejects unavailable, duplicate or unrelated items', async () => {
    const group = { _lm_design_order: 'design-2', _lm_setting_handle: 'made-to-order-ring-setting', _lm_diamond_handle: stone.handle };
    const design = { ...setting, handle: group._lm_setting_handle, properties: group };
    const diamond = { ...stone, properties: { ...group, 'Set in': 'Oval solitaire' } };
    const first = { ...band, properties: { ...group, _lm_band_handle: band.handle, _lm_band_slot: '0' } };
    const partner = { ...band, variant_id: 5, handle: 'satin-band', properties: { ...group, _lm_band_handle: 'satin-band', _lm_band_slot: '1' } };
    const products = [available(design), available(diamond), available(first), available(partner)];
    const lines = [design, diamond, first];
    expect(await inspect(read(lines, ...products))).toEqual([]);
    expect(await inspect(read([...lines, partner], ...products))).toEqual([]);
    expect(await inspect(read([...lines, partner], ...products.slice(0, 3)))).toHaveLength(1);
    expect(await inspect(read([...lines, first], ...products))).toHaveLength(1);
    expect(await inspect(read([...lines, { ...ordinary, properties: group }], ...products, available(ordinary)))).toHaveLength(1);
  });

  it('checks made-to-order groups as a pair too', async () => {
    const design = { ...setting, handle: 'made-to-order-ring-setting', properties: { _lm_design_order: 'design-1' } };
    const designStone = { ...stone, properties: { _lm_design_order: 'design-1', 'Set in': 'Oval solitaire' } };
    expect(await inspect(read([design, designStone], available(design), available(designStone)))).toEqual([]);
    expect((await inspect(read([design, designStone], available(design))))[0].missingDiamond).toBe(true);
  });
});
