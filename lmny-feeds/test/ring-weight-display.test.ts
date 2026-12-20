import { readFileSync } from 'node:fs';
import { Liquid } from 'liquidjs';
import { expect, it } from 'vitest';
const theme = readFileSync(new URL('../../sections/main-product.liquid', import.meta.url), 'utf8');
const block = theme.slice(theme.indexOf('  assign spec_defs ='), theme.indexOf('  if measurement_notes != blank'));
const liquid = new Liquid();
function render(title: string, fields: Record<string,string>, options=['Size']) {
  const custom = Object.fromEntries(Object.entries(fields).map(([k,value])=>[k,{value}]));
  return liquid.parseAndRenderSync('{% liquid\n'+block+'\n%}{{ spec_rows }}', {
    product:{metafields:{custom},options}, finished_ring_title:title.toLowerCase(), finished_ring_layout:true,
    is_watch:'false', is_vintage:'false', compact_purchase_layout:true,
  });
}
it('never turns CTW or an ambiguous legacy number into a center diamond', () => {
  const total = render('Ring 4.08 CTW',{carat_weight:'4.08'});
  expect(total).toContain('Total Carat Weight');
  expect(total).not.toContain('Center Diamond');
  expect(render('Ring',{carat_weight:'1.8'})).not.toContain('Center Diamond');
  expect(render('Ring',{carat_weight:'1.8',carat_weight_basis:'center'})).toContain('Center Diamond');
});
it('keeps individual and combined weights separate and hides fixed weights on carat options', () => {
  const fields={carat_weight:'4.08',carat_weight_basis:'total',center_diamond_weight:'1.20',side_diamond_weight:'2.88'};
  expect(render('Ring',fields).replace(/<[^>]+>/g,' ')).toMatch(/Total Carat Weight\s+4.08 ct\s+Center Diamond\s+1.20 ct\s+Side Diamonds \(total\)\s+2.88 ct/);
  expect(render('Ring',fields,['Carat'])).not.toContain(' ct');
});
