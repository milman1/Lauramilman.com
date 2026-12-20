import { settingOnlyRetailFromCost } from '../config/pricing.js';
import type { Snapshot } from './jewelryGate.js';

// Private companion input for jewelry:gate. Never copy cost evidence to storefront fields.
export interface SettingSource {
  source: 'skylab';
  sku: string;
  centerCostCents: number;
  confirmedCenterCost: boolean;
  comparable?: { shape: string; handles: string[]; wholesaleCents: number[] };
  madeToOrderConfirmed: boolean;
  singleCenter: boolean;
  evidence: string;
}

export function settingDraft(snapshot: Snapshot, source: SettingSource) {
  const p = snapshot.product;
  const variant = p.variants.nodes[0];
  const cost = variant?.inventoryItem.unitCost;
  const fields = Object.fromEntries(p.metafields.nodes.filter(m => m.namespace === 'custom').map(m => [m.key, m.value.trim()]));
  const { diamond_shape: shape, metal, setting_style: style } = fields;
  const id = p.id.match(/^gid:\/\/shopify\/Product\/(\d+)$/)?.[1];
  const sample = source.comparable;
  if (source.confirmedCenterCost !== true) {
    if (!sample || sample.shape !== shape || !Array.isArray(sample.handles) || !Array.isArray(sample.wholesaleCents) ||
        sample.handles.length < 3 || sample.handles.length !== sample.wholesaleCents.length ||
        new Set(sample.handles).size !== sample.handles.length || sample.handles.some(h => !/^lg-[a-z0-9-]+$/.test(h)) ||
        sample.wholesaleCents.some(c => !Number.isSafeInteger(c) || c <= 0)) throw new Error('Missing comparable evidence');
    const values = [...sample.wholesaleCents].sort((a, b) => a - b);
    const mid = Math.floor(values.length / 2);
    const median = Math.round((values[mid]! + values[Math.floor((values.length - 1) / 2)]!) / 2);
    if (source.centerCostCents !== median) throw new Error('Comparable median mismatch');
  }
  if (!id || !p.category || !/ring/i.test(p.category.fullName) || !['DRAFT', 'ACTIVE'].includes(p.status) ||
      !p.tags.some(t => /^engagement rings?$/i.test(t)) || /estate|pre.?owned|vintage|ring-setting|eternity/i.test([p.title, ...p.tags].join(' ')) ||
      p.variants.pageInfo.hasNextPage || p.variants.nodes.length !== 1 || p.metafields.pageInfo.hasNextPage ||
      source.source !== 'skylab' || !source.sku || source.sku !== variant?.sku ||
      source.madeToOrderConfirmed !== true || source.singleCenter !== true ||
      !source.evidence?.trim() || snapshot.currencyCode !== 'USD' || cost?.currencyCode !== 'USD' ||
      !shape || !style || !metal || /mixed|unknown|[<>&]/i.test([shape, style, metal].join(' '))) {
    throw new Error('Review ring identity, manufacturing, specifications and supplier evidence');
  }
  const full = Math.round(Number(cost.amount) * 100);
  const center = source.centerCostCents;
  if (!Number.isSafeInteger(full) || !Number.isSafeInteger(center) || center <= 0 || center >= full) {
    throw new Error('Invalid center cost');
  }
  const net = (full - center) / 100;
  const retail = settingOnlyRetailFromCost(net);
  if (!(retail > 0 && retail < Number(variant.price))) throw new Error('Review standalone retail');
  const sizes = Array.from({ length: 41 }, (_, i) => String(3 + i / 4));
  const title = `${shape} ${style} Engagement Ring Setting in ${metal}`;
  return {
    handle: 'setting-for-' + id, status: 'DRAFT', title, category: p.category.id,
    productType: 'Rings', vendor: 'Laura Milman New York',
    tags: ['source-sku:' + source.sku, 'ring-setting', 'center-stone-excluded', 'made-to-order', shape, style],
    descriptionHtml: `<p>This ${metal} ${style} ring setting is made for a ${shape} center stone. The pictured center stone is not included. Accent stones shown are included. We confirm your stone’s measurements before making your ring.</p>`,
    seo: { title: `${shape} ${style} Ring Setting in ${metal}`,
      description: `${shape} ring setting in ${metal}, made to order without a center stone. Free insured shipping and 30-day returns.` },
    metafields: [
      { namespace: 'custom', key: 'finished_ring', type: 'product_reference', value: p.id },
      ...['diamond_shape', 'metal', 'setting_style'].map(key => ({ namespace: 'custom', key, type: 'single_line_text_field', value: fields[key]! })),
    ],
    productOptions: [{ name: 'Ring size', values: sizes.map(name => ({ name })) }],
    variants: sizes.map(name => ({
      sku: 'LMNY-MOUNT-' + id + '-' + name, price: retail.toFixed(2),
      inventoryItem: { tracked: false, cost: net.toFixed(2) },
      optionValues: [{ optionName: 'Ring size', name }],
    })),
  };
}
