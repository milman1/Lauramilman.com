import { describe, expect, it, vi } from 'vitest';
import { archiveStockV7Product, StockArchiveInventoryException } from '../src/stockV7Archive.js';
import type { ShopifyClient } from '../src/shopify.js';

const target={id:'gid://shopify/Product/10',handle:'lg-va7-example',variantId:'gid://shopify/ProductVariant/11',sku:'VA7-EXAMPLE',report:'IGI:123456789'};
const stockItem='gid://shopify/InventoryItem/12', location='gid://shopify/Location/13', supplier='Stock supplier';
const fixture=()=>({
  id:target.id,handle:target.handle,status:'ACTIVE',productType:'Lab-Grown Diamond',tags:['stock-v7-pilot'],
  supplier:{value:supplier},lab:{value:'IGI'},report:{value:'123456789'},
  variants:{nodes:[{id:target.variantId,sku:target.sku,inventoryPolicy:'DENY',inventoryQuantity:1,availableForSale:true,
    inventoryItem:{id:stockItem,tracked:true,inventoryLevels:{nodes:[{location:{id:location},
      quantities:[{name:'available',quantity:1},{name:'on_hand',quantity:1},{name:'committed',quantity:0},{name:'reserved',quantity:0}]}],pageInfo:{hasNextPage:false}}}}],
    pageInfo:{hasNextPage:false}}
});
type Product=ReturnType<typeof fixture>;
function mock(p=fixture(),mutate=true) {
  const archiveProduct=vi.fn(async()=>{p.status='ARCHIVED';return [];});
  const gql=vi.fn(async(query:string,vars:unknown)=>{
    if(query.includes('inventorySetQuantities')){
      expect(p.status).toBe('ARCHIVED');
      expect(vars).toEqual({input:{name:'available',reason:'correction',ignoreCompareQuantity:false,
        quantities:[{inventoryItemId:stockItem,locationId:location,quantity:0,compareQuantity:1}]}});
      if(mutate){
        const v=p.variants.nodes[0]!;
        v.inventoryQuantity=0;v.availableForSale=false;
        for(const q of v.inventoryItem.inventoryLevels.nodes[0]!.quantities) if(q.name==='available'||q.name==='on_hand')q.quantity=0;
      }
      return {inventorySetQuantities:{userErrors:[]}};
    }
    return {product:structuredClone(p)};
  });
  return {gql,archiveProduct,shop:{gql,archiveProduct} as unknown as Pick<ShopifyClient,'gql'|'archiveProduct'>};
}
const qty=(p:Product,name:string,value:number)=>{p.variants.nodes[0]!.inventoryItem.inventoryLevels.nodes[0]!.quantities.find(q=>q.name===name)!.quantity=value;};

describe('Stock V7 archive withdrawal',()=>{
  it('archives the exact source-owned product, CAS-clears its unallocated virtual unit, then reads availability back',async()=>{
    const m=mock();
    await expect(archiveStockV7Product(m.shop,target,supplier,location)).resolves.toBe('cleared');
    expect(m.archiveProduct).toHaveBeenCalledWith(target.id,'temporarily_unavailable');
    expect(m.gql).toHaveBeenCalledTimes(4);
  });
  it('does not replenish or modify an already unavailable zero-stock variant even when committed',async()=>{
    const p=fixture(), v=p.variants.nodes[0]!;
    v.inventoryQuantity=0; v.availableForSale=false;qty(p,'available',0);qty(p,'committed',1);
    const m=mock(p);
    await expect(archiveStockV7Product(m.shop,target,supplier,location)).resolves.toBe('already-unavailable');
    expect(m.gql).toHaveBeenCalledTimes(2);
  });
  it.each([
    (p:Product)=>qty(p,'committed',1), (p:Product)=>qty(p,'reserved',1),
    (p:Product)=>{p.variants.nodes[0]!.inventoryQuantity=2;},
    (p:Product)=>{p.variants.nodes[0]!.inventoryPolicy='CONTINUE';},
    (p:Product)=>{p.variants.nodes[0]!.inventoryItem.tracked=false;},
    (p:Product)=>{p.variants.nodes[0]!.inventoryItem.inventoryLevels.pageInfo.hasNextPage=true;},
    (p:Product)=>{p.variants.nodes[0]!.inventoryItem.inventoryLevels.nodes[0]!.location.id='other';},
  ])('reports ambiguous stock without changing it',async(change)=>{
    const p=fixture();change(p);const m=mock(p);
    await expect(archiveStockV7Product(m.shop,target,supplier,location)).rejects.toBeInstanceOf(StockArchiveInventoryException);
    expect(m.archiveProduct).toHaveBeenCalledTimes(1);
    expect(m.gql).toHaveBeenCalledTimes(2);
  });
  it.each([
    (p:Product)=>{p.status='ARCHIVED';}, (p:Product)=>{p.status='DRAFT';},
    (p:Product)=>{p.supplier.value='other';},(p:Product)=>{p.report.value='999999999';},
    (p:Product)=>{p.variants.nodes[0]!.id='changed';},(p:Product)=>{p.tags=[];},
  ])('does not touch uncertain identity or a changed archive status',async(change)=>{
    const p=fixture();change(p);const m=mock(p);
    await expect(archiveStockV7Product(m.shop,target,supplier,location)).rejects.toThrow();
    expect(m.archiveProduct).not.toHaveBeenCalled();expect(m.gql).toHaveBeenCalledTimes(1);
  });
  it('fails verification if the write leaves the variant available',async()=>{
    const m=mock(fixture(),false);
    await expect(archiveStockV7Product(m.shop,target,supplier,location)).rejects.toBeInstanceOf(StockArchiveInventoryException);
    expect(m.gql).toHaveBeenCalledTimes(4);
  });
});
