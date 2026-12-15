export const STOCK_V7_PILOT_TAG = 'stock-v7-pilot';
export const STOCK_V7_COLORED_TAG = 'colored-stone-feed-v7';
export const STOCK_V7_REF = /^VA7-[A-Z0-9][A-Z0-9_-]{0,49}$/;
export const STOCK_V7_PILOT_MAX = 16;

export function isStockV7Ref(ref: string): boolean {
  return STOCK_V7_REF.test(ref);
}
export function isStockV7Handle(handle: string): boolean {
  return handle.startsWith('lg-va7-') || handle.startsWith('lg-color-va7-');
}
