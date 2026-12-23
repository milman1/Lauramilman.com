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

/**
 * Diamond Atelier stones (src/diamondAtelierStock.ts). Neutral on purpose:
 * tags, SKUs and handles are public, so none of them names the supplier.
 */
export const DIAMOND_ATELIER_TAG = 'stone-feed-q';
export const DIAMOND_ATELIER_REF_PREFIX = 'QX-';
export const DIAMOND_ATELIER_COLOR_PREFIX = 'lg-color-qx-';
export function isDiamondAtelierHandle(handle: string): boolean {
  return handle.startsWith('lg-qx-') || handle.startsWith(DIAMOND_ATELIER_COLOR_PREFIX);
}

/** Loose lab stones a separate sync owns: the main sync never writes or archives them. */
export function isSeparatelyOwnedHandle(handle: string): boolean {
  return isStockV7Handle(handle) || isDiamondAtelierHandle(handle);
}
