import { describe, expect, it } from 'vitest';
import { extractSpecs } from '../../src/backvault/specs.js';
import { estateFactLines, sourceConflicts, explicitDiamondWeight } from '../../src/backvault/facts.js';
import { extractEstateDocumentation } from '../../src/backvault/documentation.js';
import { buildJewelryListing } from '../../src/backvault/listing.js';
import { estateCopy } from '../../src/backvault/product.js';
import type { BackVaultItem } from '../../src/backvault/types.js';

const title='Tiffany & Co. 18K Yellow Gold Sapphire And Diamond Channel Set Bracelet';
const body='<p>Hinged bangle bracelet crafted in 18K yellow gold, channel-set with 16 princess-cut blue sapphires totaling approximately 2.40 carats and 12 princess-cut diamonds totaling approximately 1.44 carats. Total gemstone weight of approximately 3.84 carats.</p><strong>Measurements:</strong> Wrist size 6.5 inches<br><strong>Metal Type:</strong> 18K Yellow Gold<br><strong>Metal Weight:</strong> 37.4 gr.<br><strong>Signed:</strong> Tiffany & Co';
describe('estate source facts',()=>{
  it('keeps the two stone weights, counts, cut and combined weight distinct',()=>{
    const s=extractSpecs(title,body);
    expect(s.diamondWeight).toBe('1.44ct');
    expect(s.gemstones).toContain('Sapphire');
    expect(s.measurements).toBe('Wrist size 6.5 inches');
    expect(s.metalWeight).toBe('37.4g');
    expect(estateFactLines(title,body).join(' ')).toContain('16 princess-cut blue sapphires');
    expect(estateFactLines(title,body).join(' ')).toContain('12 princess-cut diamonds');
    expect(estateFactLines(title,body).join(' ')).toContain('3.84 carats');
    const item:BackVaultItem={sourceHandle:'tiffany-bracelet',title,vendor:'Tiffany & Co.',vendorRaw:'Tiffany & Co.',productType:'Bracelets',descriptionHtml:body,priceUsd:1,costUsd:1,listedPriceUsd:1,available:true,imageUrls:[],specs:s};
    const copy=estateCopy(buildJewelryListing(item),{},s);
    expect(copy.descriptionHtml).toContain('1.44ct of diamonds');
    expect(copy.descriptionHtml).toContain('2.40 carats');
    expect(copy.descriptionHtml).toContain('3.84 carats');
    expect(copy.descriptionHtml).toContain('Measurements: Wrist size 6.5 inches.');
    expect(copy.descriptionHtml).toContain('Metal weight: 37.4g.');
    expect(copy.descriptionHtml).toContain('authenticated before');
    expect(copy.seo.description.length).toBeLessThanOrEqual(160);
  });
  it('does not call a colored stone or combined weight a diamond weight',()=>{
    expect(explicitDiamondWeight('<p>Oval emerald weighing 26 carats.</p>')).toBeUndefined();
    expect(explicitDiamondWeight('<p>Oval citrine weighing approximately 17.95cts and accented by round diamonds weighing approximately 0.15ct.</p>')).toBe('0.15ct');
    expect(explicitDiamondWeight('<p>Total gemstone weight of approximately 3.84 carats.</p>')).toBeUndefined();
    expect(explicitDiamondWeight('<p>Diamonds weighing 1.50ct and diamonds weighing 0.75ct.</p>')).toBeUndefined();
  });
  it('flags conflicting item identity, weights and metal type',()=>{
    expect(sourceConflicts('Tiffany Sagittarius pendant','<p>Scorpio pendant.</p>')).toContain('Zodiac identity disagrees with source description');
    expect(sourceConflicts('Diamond ring','<p>48 diamonds, 1.92 carats.</p><strong>Center Diamond Weight:</strong> 1.30')).toContain('Diamond weight claims disagree');
    expect(sourceConflicts('Sapphire bangle','<p>Weighing 37.5 grams.</p><strong>Metal Weight:</strong> 38.4 gr.')).toContain('Metal weight claims disagree');
    expect(sourceConflicts('18K Yellow Gold bracelet','<p>18K yellow gold.</p><strong>Metal:</strong> 18K White Gold')).toContain('Metal type claims disagree');
  });
  it('keeps wrist fit and service receipt without asserting original box',()=>{
    expect(extractSpecs('Bangle','<p>Fits a 6-inch wrist.</p>').measurements).toBe('Wrist size 6 inches');
    const d=extractEstateDocumentation('Cartier Trinity','<p>With Cartier servicereceipt.</p>').fields;
    expect(d.papers?.value).toBe('Cartier service receipt included');
    expect(d.box).toBeUndefined();
  });
  it('never carries supplier policies, raw markup, or retail price into technical facts',()=>{
    const details=estateFactLines('Cartier bracelet','<script>40 diamonds</script><p>18K yellow gold with 14 round diamonds.</p><p>Original retail price $8,500.</p><p>Buy from The Back Vault.</p><p>Free shipping and returns.</p>').join(' ');
    expect(details).toContain('14 round diamonds');
    expect(details).not.toMatch(/script|40 diamonds|8,500|Back Vault|shipping/i);
  });
});

describe('source-confirmed carat weights from estate feed audit', () => {
  // Short synthetic descriptions preserve the documented syntax and values,
  // without copying supplier marketing prose or identifying a live SKU.
  const centerZero = '<br>Center Diamond Weight: 0.00';
  it.each([
    ['Round diamonds (G-H color, VS clarity, approximately 0.30 carat total weight).', '0.30ct'],
    ['Round-cut diamonds totaling 6.50 carats. Each diamond is individually set.', '6.50ct'],
    ['Red enamel and approx. 1.40ctw in diamonds.', '1.40ct'],
    ['Old-cut diamonds weighing in total approximately 0.45 carats.', '0.45ct'],
    ['Diamonds, shimmering with a collective weight of approximately 2.25 carats.', '2.25ct'],
    ['A total of 0.36 carats of VVS-VS clarity and G color diamonds.', '0.36ct'],
    ['Diamond Weight: 4.00cttw (approx.)', '4.00ct'],
    ['40 full cut diamonds [F-G/VS] weighing approximately 2.00 carats.', '2.00ct'],
    ['22 round diamonds approximately .60 ct.', '0.60ct'],
    ['Blue enamel and approx. 0.42ctw in diamonds.', '0.42ct'],
    ['Estimated total diamond weight approximately 0.30-0.40 carats.', '0.30–0.40ct'],
    ['Diamond Weight: 0.20cttw approx.', '0.20ct'],
    ['Pavé-set with 1.53 carats of sparkling diamonds.', '1.53ct'],
    ['Diamond Weight: 1.25cts (approx.)', '1.25ct'],
    ['16 round cut diamonds in total weigh approx. 0.25cts.', '0.25ct'],
    ['Round diamonds (F-G color, VS clarity, total weight approximately 0.55 carat).', '0.55ct'],
    ['Cut diamonds with an approximate total weight of .50ct,', '0.50ct'],
    ['Three diamond-set platinum stripes approximately 0.80cts, and emerald eyes.', '0.80ct'],
    ['Diamonds weighing a total of approximately 3.50 - 4.00 carats.', '3.50–4.00ct'],
    ['24 round brilliant diamonds, which total approximately 0.80 carats in total diamond weight.', '0.80ct'],
    ['Diamond Weight: approx. 16 carat total', '16ct'],
    ['Approximately 0.48ctw of H/VS diamonds.', '0.48ct'],
    ['Stone: 0.80 ct rubies and 0.16 ct round brilliant cut diamonds.', '0.16ct'],
    ['Approximately 0.60ctw in G/VS diamonds.', '0.60ct'],
  ])('extracts %s as %s without treating a zero center placeholder as real weight', (description, expected) => {
    expect(extractSpecs('Estate jewelry', '<p>'+description+'</p>'+centerZero).diamondWeight).toBe(expected);
  });

  it('retains a weight specifically qualified per elephant, not an invented set total', () => {
    const html='<p>Each elephant is pavé-set with approximately 1.70 carats of round brilliant-cut diamonds.</p><br>Center Diamond Weight: 1.70';
    const specs=extractSpecs('Cartier dress set',html);
    expect(specs.diamondWeight).toBe('Approx. 1.70 ct per elephant');
    const item:BackVaultItem={sourceHandle:'dress-set',title:'Cartier Diamond Elephant Cuff Links',vendor:'Cartier',vendorRaw:'Cartier',productType:'Cufflinks',descriptionHtml:html,priceUsd:1,costUsd:1,listedPriceUsd:1,available:true,imageUrls:[],specs};
    const copy=estateCopy(buildJewelryListing(item),{},specs);
    expect(copy.descriptionHtml).toContain('1.70 ct of diamonds per elephant');
    expect(copy.seo.description).not.toContain('per elephant of diamonds');
    expect(sourceConflicts(item.title,html)).toEqual([]);
    expect(explicitDiamondWeight('<p>Diamond Weight: .50 ct per earring</p>')).toBe('0.50 ct per earring');
  });

  it('separates a stated total from average per-diamond weight', () => {
    const html='<p>The average weight of the diamonds is 0.08ct diamonds w/VS clarity & F-G color with a total weight of approximately 7.2ctw.</p><br>Center Diamond Weight: 7.00';
    expect(extractSpecs('Diamond earrings',html).diamondWeight).toBe('7.00ct');
    expect(sourceConflicts('Diamond earrings',html)).toEqual([]);
  });

  it('keeps range endpoints and named colored stones, without treating a combined weight as diamond', () => {
    const html='<p>Aquamarine weighing approximately 175-180 carats. Round diamonds totaling 5.00–5.25 carats.</p><br>Center Diamond Weight: 5.00';
    const specs=extractSpecs('Aquamarine diamond bracelet',html);
    expect(specs.diamondWeight).toBe('5.00–5.25ct');
    expect(specs.gemstones).toContain('Aquamarine (approx. 175–180 ct)');
    const emerald=extractSpecs('Emerald diamond ring', '<p>Oval cabochon emerald, boasting an impressive approximate weight of 26 carats.</p><p>Round diamonds totaling approximately 6 carats.</p>');
    expect(emerald.gemstones).toContain('Emerald (approx. 26 ct)');
    expect(emerald.diamondWeight).toBe('6ct');
    const mixed=extractSpecs('Spinel tanzanite earrings','<p>Spinels totaling approximately 1.50 carats, oval tanzanites weighing around 12.00 carats.</p>');
    expect(mixed.gemstones).toBe('Spinel (approx. 1.50 ct), Tanzanite (approx. 12.00 ct)');
    expect(mixed.diamondWeight).toBeUndefined();
    const dimensions=estateFactLines('Earrings and brooch', '<div>Brooch is 75mm x 37mm,</div><div>Earrings measure 38mm x 25mm.</div>').join(' ');
    expect(dimensions).toContain('75mm x 37mm');
    expect(dimensions).toContain('38mm x 25mm');
    expect(extractSpecs('Gemstone ring','<p>0.80 ct rubies and 0.16 ct round diamonds; total gemstone weight 0.96 ct.</p>').gemstones).toContain('Ruby (approx. 0.80 ct)');
    expect(explicitDiamondWeight('<p>18 ct yellow gold with emeralds.</p>')).toBeUndefined();
    expect(explicitDiamondWeight('<p>Diamonds weighing more than 2 ct.</p>')).toBeUndefined();
    expect(explicitDiamondWeight('<p>Diamonds and sapphires totaling 3.84ct.</p>')).toBeUndefined();
    expect(explicitDiamondWeight('<p>0.80 ct of diamonds and sapphires.</p>')).toBeUndefined();
    expect(explicitDiamondWeight('<p>Diamond Weight: 0.50ct, approx. each</p>')).toBe('Approx. 0.50 ct per diamond');
  });

  it('associates respective weights by named stone and holds conflicting source claims', () => {
    const html='<p>Diamonds and sapphires together weighing approximately 39.00 carats and 52.00 carats respectively.</p>';
    expect(extractSpecs('Diamond sapphire earrings',html).diamondWeight).toBe('39.00ct');
    expect(extractSpecs('Diamond sapphire earrings',html).gemstones).toContain('Sapphire (approx. 52.00 ct)');
    expect(sourceConflicts('Diamond sapphire earrings',html+'<br>Diamond Weight: 86.76')).toContain('Diamond weight claims disagree');
    expect(extractSpecs('Diamond sapphire earrings',html+'<br>Diamond Weight: 86.76').diamondWeight).toBeUndefined();
    expect(sourceConflicts('Diamond ring','<p>Diamond Weight: 4.00ct</p><p>Center Diamond Weight: 4.50</p>')).toContain('Diamond weight claims disagree');
    expect(sourceConflicts('Diamond ring','<p>Diamond Weight: 4.00ct</p><p>Center Diamond Weight: 1.50</p>')).toEqual([]);
  });

  it('retains diamond grading written on a labeled weight line', () => {
    const html='<p>Total Diamond Weight: 0.55cts F-G color, VS1-VS2 clarity.</p>';
    expect(extractSpecs('Diamond earrings',html).diamondWeight).toBe('0.55ct');
    expect(estateFactLines('Diamond earrings',html).join(' ')).toContain('F-G color, VS1-VS2 clarity');
  });

  it('keeps compact SEO titles readable after paired-metal removal, including brand ampersands', () => {
    for(const vendor of ['David Webb','Van Cleef & Arpels']) {
      const title=vendor+' Platinum & 18K Yellow Gold Black Enamel Diamond Flower Cocktail Ring';
      const item:BackVaultItem={sourceHandle:'diamond-ring',title,vendor,vendorRaw:vendor,productType:'Rings',descriptionHtml:'<p>Diamond flower ring in platinum and gold.</p>',priceUsd:1,costUsd:1,listedPriceUsd:1,available:true,imageUrls:[],specs:{}};
      const {seo}=estateCopy(buildJewelryListing(item),{},item.specs);
      expect(seo.title.length).toBeLessThanOrEqual(60);
      expect(seo.title).toContain(vendor);
      expect(seo.title).toContain('Ring');
      expect(seo.title).not.toContain(vendor+' & ');
    }
  });
});
