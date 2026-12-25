import { certKey } from './certDedup.js';
import { buildProductSetInput, COLORED_NATURAL_TAG, FEED_TAG, handleFor } from './product.js';
import { isStockV7Ref, STOCK_V7_COLORED_TAG, STOCK_V7_PILOT_MAX, STOCK_V7_PILOT_TAG } from './stockV7Ownership.js';
import type { Publishable, StoneItem } from './types.js';

export type PilotCandidate = Publishable & { item: StoneItem; collection: 'white' | 'fancy'; memo: boolean };
export type PilotProduct = {
  id: string; handle: string; status: string; tags: string[]; updatedAt?: string;
  supplier: { value: string } | null;
  lab: { value: string } | null;
  report: { value: string } | null;
  media: { nodes: { status: string; mediaContentType: string; image?: { url: string } | null }[] };
  variants: { nodes: { id: string; sku: string; inventoryPolicy: string; inventoryQuantity: number;
    price: string; inventoryItem: { tracked: boolean; unitCost?: {amount:string;currencyCode:string}|null } }[] };
};

export function pilotAllowlist(raw: string): Map<string, string> {
  const result = new Map<string, string>();
  const certs = new Set<string>();
  for (const entry of raw.split(/[,\n]/).map(s => s.trim()).filter(Boolean)) {
    const match = /^(VA7-[A-Z0-9][A-Z0-9_-]{0,49})=(IGI|GIA):(\d{7,12})$/.exec(entry);
    if (!match || result.has(match[1]!)) throw new Error('Invalid or duplicate stock v7 pilot identity');
    const key = `${match[2]}:${match[3]}`;
    if (certs.has(key)) throw new Error('Duplicate grading report in pilot configuration');
    result.set(match[1]!, key);
    certs.add(key);
  }
  if (result.size < 1 || result.size > STOCK_V7_PILOT_MAX) throw new Error('Pilot must name 1–16 exact stock/report pairs');
  return result;
}

/** Full intake uses the complete validated snapshot; retain owned identities even
 * when absent, held, or changed at source so they can be withdrawn safely. */
export function fullStockScope(candidates: readonly PilotCandidate[], current: readonly PilotProduct[]): Map<string,string> {
  const target = new Map<string,string>();
  for (const candidate of candidates) {
    const ref = candidate.item.stockRef;
    const report = certKey(candidate.item);
    if (!isStockV7Ref(ref) || !report || target.has(ref)) throw new Error('Invalid or duplicate full stock identity');
    target.set(ref, report);
  }
  const owned = new Set<string>();
  for (const product of current) {
    const ref = product.variants.nodes[0]?.sku;
    const report = pilotReport(product);
    if (!ref || !isStockV7Ref(ref) || !report || owned.has(ref)) throw new Error('Invalid or duplicate owned stock identity');
    owned.add(ref);
    target.set(ref, report);
  }
  return target;
}

/** In full mode require explicit acknowledgement even when exclusions are empty. */
export function protectedReportKeys(raw: string, full: boolean): string[] {
  if (full && raw.trim() === 'NONE') return [];
  const keys = raw.split(/[,\n]/).map(x=>x.trim()).filter(Boolean);
  if (full && !keys.length) throw new Error('Full stock protected reports not confirmed');
  if (keys.some(key=>!/^(?:IGI|GIA):\d{7,12}$/.test(key))) throw new Error('Invalid protected report configuration');
  return keys;
}

export const pilotHandle = (c: PilotCandidate) => c.collection === 'fancy'
  ? handleFor(c.item).replace(/^lg-/, 'lg-color-') : handleFor(c.item);
export const pilotReport = (p: PilotProduct) => certKey({ lab: p.lab?.value ?? '', certNumber: p.report?.value });
export const ownedPilot = (p: PilotProduct, supplier: string) =>
  p.tags.includes(STOCK_V7_PILOT_TAG) && p.supplier?.value === supplier &&
  p.variants.nodes.length === 1 && isStockV7Ref(p.variants.nodes[0]?.sku ?? '');
export const readyPilotImage = (p: PilotProduct) =>
  p.media.nodes.some(m => m.status === 'READY' && m.mediaContentType === 'IMAGE');

export function pilotDraft(c: PilotCandidate, supplier: string, location: string): Record<string, unknown> {
  const input = buildProductSetInput({ ...c.item, supplier }, c.priced, new Date().toISOString(), undefined, location);
  const variant = (input.variants as Record<string, unknown>[])[0]!;
  variant.inventoryPolicy = 'DENY';
  variant.inventoryQuantities = [{ locationId: location, name: 'available', quantity: 1 }];
  input.handle = pilotHandle(c);
  input.status = 'DRAFT';
  const tags = input.tags as string[];
  input.tags = [
    ...tags.filter(tag => tag !== COLORED_NATURAL_TAG && tag !== FEED_TAG),
    STOCK_V7_PILOT_TAG,
    ...(c.collection === 'fancy' ? ['colored-stone-feed', STOCK_V7_COLORED_TAG, 'Colored Lab-Grown Diamond'] : [FEED_TAG]),
  ];
  return input;
}

export function pilotAction(c: PilotCandidate | undefined, p: PilotProduct | undefined,
  expected: string, supplier: string, blocked: boolean): 'draft' | 'activate' | 'archive' | 'maintain' | 'hold' {
  if (!p) return !blocked && c && certKey(c.item) === expected ? 'draft' : 'hold';
  if (!ownedPilot(p, supplier) || pilotReport(p) !== expected || p.status === 'ARCHIVED') return 'hold';
  const variant = p.variants.nodes[0]!;
  const valid = !blocked && c && certKey(c.item) === expected && pilotHandle(c) === p.handle &&
    variant.inventoryItem.tracked && variant.inventoryPolicy === 'DENY' &&
    variant.inventoryQuantity === 1 && Number(variant.price) === c.priced.retailUsd && readyPilotImage(p);
  if (p.status === 'ACTIVE') return valid ? 'maintain' : 'archive';
  return p.status === 'DRAFT' && valid ? 'activate' : 'hold';
}

export type StockAction = ReturnType<typeof pilotAction> | 'reprice' | 'restore';
/** Cost and retail can change without changing the tracked unit or publication. */
export function fullStockAction(c: PilotCandidate | undefined,p: PilotProduct | undefined,
  expected:string,supplier:string,blocked:boolean):StockAction {
  const action=pilotAction(c,p,expected,supplier,blocked);
  if(!c||!p||blocked||!ownedPilot(p,supplier))return action;
  const v=p.variants.nodes[0]!;
  if(!['DRAFT','ACTIVE'].includes(p.status))return action;
  const updated={...p,variants:{nodes:[{...v,price:String(c.priced.retailUsd)}]}};
  const hypothetical=pilotAction(c,updated,expected,supplier,false);
  const cost=v.inventoryItem.unitCost;
  if((hypothetical==='activate'||hypothetical==='maintain')&&
      (Number(v.price)!==c.priced.retailUsd || !cost || cost.currencyCode!=='USD' || Number(cost.amount)!==Number(c.item.costUsd.toFixed(2)))) return 'reprice';
  return action;
}
/** Stones must be on the Online Store. Shopify adds every product to Point of
 * Sale by itself (2026-12-25), so that channel is allowed beside it; any other is not. */
export function stockChannelsOk(published: readonly string[], online: string, pointOfSale: string | undefined): boolean {
  return published.includes(online) && published.every(id => id === online || (!!pointOfSale && id === pointOfSale));
}

/** A few stones on a wrong channel are stock problems; many at once are a store
 * setting, and archiving them would take the whole feed down. */
export const STOCK_V7_MAX_CHANNEL_WITHDRAWALS = 25;

/** Merchant approval 2026-12-25: put back the 3,633 in-stock stones this feed
 * archived that morning because Shopify had added Point of Sale. The window
 * names exactly those products. Any later write moves a product out of it, so a
 * stone archived again, or archived before, is never revived by this. */
export const STOCK_V7_RESTORE = {
  from: '2026-12-25T13:36:00Z', to: '2026-12-25T14:44:00Z',
  until: '2026-12-29T00:00:00Z', maxPerRun: 1200,
} as const;
export function restorable(p: PilotProduct | undefined, now: Date): boolean {
  if (!p || p.status !== 'ARCHIVED' || !p.updatedAt || now >= new Date(STOCK_V7_RESTORE.until)) return false;
  const at = Date.parse(p.updatedAt);
  return at >= Date.parse(STOCK_V7_RESTORE.from) && at <= Date.parse(STOCK_V7_RESTORE.to);
}
/** A stone comes back only if it would pass every check for a new activation. */
export function restoreAction(c: PilotCandidate | undefined, p: PilotProduct | undefined,
  expected: string, supplier: string, blocked: boolean, now: Date): 'activate' | 'reprice' | 'hold' {
  if (!restorable(p, now)) return 'hold';
  const action = fullStockAction(c, { ...p!, status: 'DRAFT' }, expected, supplier, blocked);
  return action === 'activate' || action === 'reprice' ? action : 'hold';
}
export function repriceVariant(c:PilotCandidate,p:PilotProduct){
  return {id:p.variants.nodes[0]!.id,price:c.priced.retailUsd.toFixed(2),inventoryItem:{cost:c.item.costUsd.toFixed(2)}};
}

/** Merchant decision 2026-12-15: a missing order scope skips the conflict read.
 * Inventory quantity still withdraws a stone that is no longer in stock. */
export function orderConflictCheck(scopes: readonly string[]): 'read' | 'skip' {
  const orders = scopes.includes('read_orders') || scopes.includes('write_orders');
  const drafts = scopes.includes('read_draft_orders') || scopes.includes('write_draft_orders');
  return orders && drafts ? 'read' : 'skip';
}

export type PilotMode = 'draft' | 'activate' | 'maintain';
export type FullMode = PilotMode | 'cycle';
export function fullModeAllows(mode:FullMode,action:StockAction):boolean{
  if(action==='reprice')return true;
  if(mode==='cycle')return action!=='hold';
  if(action==='restore')return false;
  return pilotModeAllows(mode,action);
}
export function pilotModeAllows(mode: PilotMode, action: ReturnType<typeof pilotAction>): boolean {
  if (action === 'draft') return mode === 'draft';
  if (action === 'activate') return mode === 'activate';
  return action === 'archive' || action === 'maintain';
}
