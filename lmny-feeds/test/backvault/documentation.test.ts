import { describe, expect, it } from 'vitest';
import { extractEstateDocumentation, mergeEstateDocumentation, replaceEstateDocumentation } from '../../src/backvault/documentation.js';

const read = (title: string, body: string) => extractEstateDocumentation(title, body).fields;
describe('estate documentation from source descriptions', () => {
  it('reads original packaging and papers from prose, not only title', () => {
    const fields = read('Cartier Love 4 Diamonds', '<p>Accompanied by its original Cartier box and papers, this bracelet is a classic.</p>');
    expect(fields.box?.value).toBe('Original Cartier box included');
    expect(fields.papers?.value).toBe('Original Cartier papers included');
  });
  it('preserves service papers, pouch and screwdriver without implying original papers', () => {
    const fields = read('Cartier LOVE', '<p>Comes complete with its Cartier pouch, service papers, and screwdriver.</p>');
    expect(fields.papers?.value).toBe('Service papers included');
    expect(fields.accessories?.value).toBe('Cartier pouch included. Screwdriver included');
    expect(fields.box).toBeUndefined();
  });
  it('records absence separately from service records', () => {
    const fields = read('Cartier LOVE', '<p>Includes its official service papers. Although the original red certificate card is not included, this piece is authentic.</p>');
    expect(fields.papers?.value).toBe('Official service papers included');
    expect(fields.authentication_document?.value).toBe('Original red certificate card not included');
  });
  it('attributes the certificate only to an identified issuer', () => {
    expect(read('Cartier with cert', '<p>Accompanied by its original Cartier certificate.</p>').authentication_document?.value).toBe('Original Cartier certificate included');
    expect(read('Van Cleef', '<p>Certificate of authenticity from VCA Heritage Department included.</p>').authentication_document?.value).toBe('Van Cleef & Arpels Heritage Department certificate of authenticity included');
    expect(read('Diamond ring', '<p>GIA report included.</p>').grading_report?.value).toBe('GIA grading report included');
  });
  it('handles title-only inclusion and conflicting description', () => {
    expect(read('Cartier Box & Papers Bracelet', '').papers?.value).toBe('Papers included');
    expect(read('Cartier Box & Papers Bracelet', '<p>Original box not included.</p>').box?.value).toBe('Original box not included');
  });
  it('handles source wording discovered in the live dry run', () => {
    expect(read('Ring','<p>Perfectly preserved in their original vintage Tiffany box.</p>').box?.value).toBe('Original Tiffany box included');
    expect(read('Bracelet','<p>Recently serviced by Cartier, it includes official service paperwork and is presented in a red Cartier pouch.</p>').papers?.value).toBe('Official Cartier service papers included');
    expect(read('Brooch','<p>Brooches come in one David Webb box.</p>').box?.value).toBe('David Webb box included');
    expect(read('Ring','<p>With receipt of purchase.</p>').papers?.value).toBe('Purchase receipt included');
    expect(read('Ring','<p>Includes copy of valuation report.</p>').papers?.value).toBe('Copy of valuation report included');
    expect(read('Ring','<p>With no box or papers.</p>').box?.value).toBe('Box not included');
    expect(read('Necklace','<p>Box and papers not included.</p>').box?.value).toBe('Box not included');
  });
  it('does not infer physical papers from authenticity or generic/conditional details', () => {
    expect(read('Gold box chain', '<p>Box clasp. All our pieces are authenticated. Original papers may be available. Certificate of authenticity available upon request.</p>')).toEqual({});
    expect(read('Ring', '<p>With no box or papers.</p>').papers?.value).toBe('Papers not included');
  });
  it('does not drop prior verified fields on a silent source; explicit source facts prevail', () => {
    const prior = { box: { type:'single_line_text_field', value:'Original box included' } };
    expect(mergeEstateDocumentation({}, prior)).toEqual(prior);
    expect(mergeEstateDocumentation(read('Bracelet','<p>Original box not included.</p>'), prior).box?.value).toBe('Original box not included');
  });
  it('changes only documentation section and escapes HTML', () => {
    const old = '<p><strong>Authenticity</strong> Authenticated.</p> <p>One-of-one ring, 18K gold.</p> <p><strong>Packaging and documentation</strong> Please ask us to confirm.</p>';
    const updated = replaceEstateDocumentation(old, {authentication_document:{type:'single_line_text_field',value:'Van Cleef & Arpels certificate included'}});
    expect(updated).toContain('<p>One-of-one ring, 18K gold.</p>');
    expect(updated).toContain('Van Cleef &amp; Arpels certificate included.');
    expect(updated).not.toContain('Please ask us');
    expect(replaceEstateDocumentation(updated, {authentication_document:{type:'single_line_text_field',value:'Van Cleef & Arpels certificate included'}})).toBe(updated);
  });
});
