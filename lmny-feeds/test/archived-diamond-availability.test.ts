import { describe, expect, it, vi } from 'vitest';
import { parseArchivedDiamondRows, planArchivedDiamondAvailability, repairArchivedDiamondAvailability,
  type ArchiveDiamond } from '../src/archivedDiamondAvailability.js';
import type { ShopifyClient } from '../src/shopify.js';

const archived = (n: number, status = 'ARCHIVED'): ArchiveDiamond => ({ id:`gid://shopify/Product/${n}`,
  handle:`lg-${n}`, productType:'Lab-Grown Diamond', status, variants:[{ id:`gid://shopify/ProductVariant/${n}`,
    inventoryQuantity:0, inventoryPolicy:'CONTINUE', availableForSale:true, inventoryItem:{tracked:true} }] });

const target = (p: ArchiveDiamond) => ({ id:p.id, handle:p.handle, variantId:p.variants[0]!.id });
const returned = (p: ArchiveDiamond) => ({ ...p, variants:{nodes:p.variants,pageInfo:{hasNextPage:false}} });

describe('archived loose diamond availability', () => {
  it('checks true archive status and loose type, handles both origins, and bounds repairs', () => {
    const lab = archived(1);
    const natural = {...archived(2),handle:'nd-2',productType:'Natural Diamond'};
    const correct = archived(3); Object.assign(correct.variants[0]!, {inventoryPolicy:'DENY',availableForSale:false});
    const stock = archived(4); stock.variants[0]!.inventoryQuantity = 1;
    const untracked = archived(5); untracked.variants[0]!.inventoryItem = {tracked:false};
    const ambiguous = archived(6); ambiguous.variants.push({...ambiguous.variants[0]!,id:'other'});
    const input = [lab,natural,correct,stock,untracked,ambiguous,archived(7,'ACTIVE'),archived(8,'DRAFT'),
      {...archived(9),productType:'Watch'}, {...archived(10),handle:'ring-10'}];
    const plan = planArchivedDiamondAvailability(input,1);
    expect(plan).toMatchObject({correct:1,eligible:2,targets:[target(lab)]});
    expect(plan.exceptions.map(p=>p.id)).toEqual([stock.id,untracked.id,ambiguous.id]);
  });

  it('parses bulk child variants and excludes active or unrelated products even if the search filter misbehaves', () => {
    const lab = archived(1), live = archived(2,'ACTIVE'), watch = {...archived(3),productType:'Watch'};
    const rows = [lab,live,watch].flatMap(p=>[p,...p.variants.map(v=>({...v,__parentId:p.id}))]);
    expect(parseArchivedDiamondRows(rows)).toEqual([lab]);
  });

  it('writes only DENY, verifies independently, and is idempotent', async () => {
    const lab = archived(1);
    const gql = vi.fn(async (query: string, vars: Record<string,unknown>) => {
      if (query.includes('productVariantsBulkUpdate')) {
        expect(vars).toEqual({id:lab.id,variants:[{id:lab.variants[0]!.id,inventoryPolicy:'DENY'}]});
        Object.assign(lab.variants[0]!,{inventoryPolicy:'DENY',availableForSale:false});
        return {productVariantsBulkUpdate:{userErrors:[]}};
      }
      return {nodes:[returned(lab)]};
    });
    const shop = {gql} as unknown as Pick<ShopifyClient,'gql'>;
    expect(await repairArchivedDiamondAvailability(shop,[target(lab)])).toEqual({verified:1,alreadyCorrect:0,skipped:0,errors:[]});
    expect(gql).toHaveBeenCalledTimes(3);
    expect(await repairArchivedDiamondAvailability(shop,[target(lab)])).toEqual({verified:0,alreadyCorrect:1,skipped:0,errors:[]});
    expect(gql).toHaveBeenCalledTimes(4);
  });

  it('does not touch a returned active stone, changed variant, or positive inventory', async () => {
    const returnedStone = archived(1,'ACTIVE'), changed = archived(2), positive = archived(3);
    positive.variants[0]!.inventoryQuantity = 1;
    const gql = vi.fn(async ()=>({nodes:[returned(returnedStone),returned(changed),returned(positive)]}));
    const result = await repairArchivedDiamondAvailability({gql} as unknown as Pick<ShopifyClient,'gql'>,
      [target(returnedStone),{...target(changed),variantId:'old'},target(positive)]);
    expect(result).toMatchObject({verified:0,skipped:1});
    expect(result.errors).toHaveLength(2);
    expect(gql).toHaveBeenCalledTimes(1);
  });

  it('refuses a truncated or newly untracked variant list after the archive scan', async () => {
    const truncated = archived(10);
    const untracked = archived(11);
    const plan = planArchivedDiamondAvailability([truncated, untracked]);
    expect(plan.targets).toHaveLength(2);
    const partial = returned(truncated);
    partial.variants.pageInfo.hasNextPage = true;
    untracked.variants[0]!.inventoryItem = {tracked:false};
    const gql = vi.fn(async () => ({nodes:[partial, returned(untracked)]}));
    const result = await repairArchivedDiamondAvailability(
      {gql} as unknown as Pick<ShopifyClient, 'gql'>, plan.targets);
    expect(result.verified).toBe(0);
    expect(result.errors).toHaveLength(2);
    expect(gql).toHaveBeenCalledTimes(1);
  });

  it('does not count an accepted mutation if fresh readback still advertises availability', async () => {
    const lab = archived(1);
    const gql = vi.fn(async (query:string)=>query.includes('productVariantsBulkUpdate') ?
      {productVariantsBulkUpdate:{userErrors:[]}} : {nodes:[returned(lab)]});
    const result = await repairArchivedDiamondAvailability({gql} as unknown as Pick<ShopifyClient,'gql'>,[target(lab)]);
    expect(result.verified).toBe(0);
    expect(result.errors[0]).toContain('readback mismatch');
  });
});
