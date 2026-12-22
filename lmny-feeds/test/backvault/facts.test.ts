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
