import { kindForHandle } from './diff.js';
import type { CatalogEntry, Kind } from './types.js';

const TARGETS: Record<Kind, string> = {
  natural: '/collections/natural-diamonds',
  lab: '/collections/lab-grown-diamonds',
  watch: '/collections/time-pieces',
};

export interface DiamondRedirectSpecs {
  shape: string | null;
  carat: string | null;
  color?: string;
  clarity?: string;
  retail?: string;
}

// Shopify normalizes query spaces to "+", which the storefront's crawl
// rules block on collections. Keep single-word shapes in their existing form.
const MULTIWORD_SHAPE = /^(?=.{1,36}$)[a-z][a-z-]*(?: [a-z][a-z-]*)+$/i;
function setRedirectShape(params: URLSearchParams, shape: string): void {
  if (MULTIWORD_SHAPE.test(shape)) params.set('shape_key', shape.replaceAll(' ', '_'));
  else params.set('shape', shape);
}

const COLLECTION_PARAMS = new Set([
  'shape', 'min_carat', 'max_carat', 'lmny_redirect',
  'original_carat', 'original_color', 'original_clarity', 'original_price',
]);

function encodeLegacyCollectionShape(target: string): string | undefined {
  const [base, query] = target.split('?');
  if (!query || target.includes('#')) return;
  const params = new URLSearchParams(query);
  const keys = [...params.keys()];
  if (new Set(keys).size !== keys.length || !keys.every(key => COLLECTION_PARAMS.has(key))) return;
  const shape = params.get('shape');
  if (!shape || !MULTIWORD_SHAPE.test(shape)) return;
  params.delete('shape');
  setRedirectShape(params, shape);
  return `${base}?${params}`;
}

function retainEncodedShapeFilters(previous: string | undefined, target: string): string {
  if (!previous) return target;
  const [base, query] = previous.split('?');
  if (base !== target.split('?')[0]) return target;
  const params = new URLSearchParams(query);
  if (!params.has('shape_key')) return target;
  const fresh = new URLSearchParams(target.split('?')[1]);
  for (const key of ['original_carat', 'original_color', 'original_clarity', 'original_price']) {
    const value = fresh.get(key);
    if (value !== null) params.set(key, value);
  }
  return `${base}?${params}`;
}

/** The collection search accepts these filters and the original-handle marker. */
export function archiveRedirectTarget(kind: Kind, handle: string, specs?: DiamondRedirectSpecs): string {
  const base = TARGETS[kind];
  if (kind === 'watch' || !specs) return base;

  const params = new URLSearchParams();
  const shape = specs.shape?.trim();
  if (shape && !shape.includes(',')) setRedirectShape(params, shape);

  const carat = Number(specs.carat);
  if (Number.isFinite(carat) && carat > 0) {
    const spread = Math.max(0.25, carat * 0.15);
    params.set('min_carat', String(Math.max(0.3, Math.round((carat - spread) * 100) / 100)));
    params.set('max_carat', String(Math.max(0.3, Math.round((carat + spread) * 100) / 100)));
  }
  if (!params.size) return base;
  params.set('lmny_redirect', handle);
  if (carat > 0 && carat <= 100 && (specs.color || specs.clarity || specs.retail)) params.set('original_carat', String(carat));
  if (specs.color?.trim()) params.set('original_color', specs.color.trim());
  if (specs.clarity?.trim()) params.set('original_clarity', specs.clarity.trim());
  if (Number.isFinite(Number(specs.retail)) && Number(specs.retail) > 0) params.set('original_price', String(Number(specs.retail)));
  return `${base}?${params}`;
}

interface RedirectClient {
  redirectPaths(): Promise<Set<string>>;
  archivedDiamondRedirectSpecs(ids: string[]): Promise<Map<string, DiamondRedirectSpecs>>;
  redirectProductUrl(handle: string, target: string): Promise<string[]>;
}

/** Revisit retained archives each run so an earlier failed redirect is not lost.
 * Held and desired products, failed feed segments, and failed archives are
 * excluded. Existing redirects are preserved, including merchant overrides.
 * Archiving happens before this pass: navigation failures cannot keep stock live.
 */
export async function reconcileArchiveRedirects(
  client: RedirectClient,
  catalog: Pick<CatalogEntry, 'id' | 'handle' | 'status'>[],
  fetchedKinds: Set<Kind>,
  present: Set<string>,
  merchantUnavailable: (handle: string) => boolean,
  budget = 500,
  knownPaths?: Set<string>,
  fetchedSeparately: (handle: string) => boolean = () => false,
): Promise<{ ensured: number; pending: number; errors: string[] }> {
  const candidates = catalog.filter(p => {
    if (p.status !== 'ARCHIVED') return false;
    if (merchantUnavailable(p.handle)) return true;
    const kind = kindForHandle(p.handle);
    return kind !== null && (fetchedKinds.has(kind) || fetchedSeparately(p.handle)) && !present.has(p.handle);
  });
  if (!candidates.length) return { ensured: 0, pending: 0, errors: [] };
  let existing: Set<string>;
  try {
    existing = knownPaths ?? await client.redirectPaths();
  } catch (err) {
    return { ensured: 0, pending: candidates.length, errors: [
      `redirect lookup failed: ${String(err)}; verify read_online_store_navigation / write_online_store_navigation`,
    ] };
  }
  const missing = candidates.filter(p => !existing.has(`/products/${p.handle}`));
  const errors: string[] = [];
  let ensured = 0;
  const batch = missing.slice(0, budget).map(product => ({
    product,
    kind: merchantUnavailable(product.handle) ? 'watch' as const : kindForHandle(product.handle)!,
  }));
  const diamondIds = batch.filter(({ kind }) => kind !== 'watch').map(({ product }) => product.id);
  let specs = new Map<string, DiamondRedirectSpecs>();
  try {
    if (diamondIds.length) specs = await client.archivedDiamondRedirectSpecs(diamondIds);
  } catch (err) {
    errors.push(`Archived diamond redirect specs: ${String(err)}`);
  }
  for (const { product: p, kind } of batch) {
    // Also handles a product that returned to ACTIVE between catalog read and redirect creation.
    const match = specs.get(p.id);
    if (kind !== 'watch' && !match) continue;
    const target = archiveRedirectTarget(kind, p.handle, match);
    try {
      const failures = await client.redirectProductUrl(p.handle, target);
      if (!failures.length) ensured++;
      errors.push(...failures.map(e => `redirect ${p.handle}: ${e}`));
    } catch (err) {
      errors.push(`redirect ${p.handle}: ${String(err)}; verify write_online_store_navigation`);
      // Auth/outage errors often affect every path. Keep the rest pending.
      break;
    }
  }
  return { ensured, pending: missing.length - ensured, errors };
}

type RedirectRecord = { id: string; target: string };

interface ExactRedirectClient extends RedirectClient {
  onlineDiamondHandles(ids: string[]): Promise<Set<string>>;
  updateProductRedirect(id: string, path: string, target: string): Promise<string[]>;
  redirectProductUrl(handle: string, target: string, allowExisting?: boolean): Promise<string[]>;
}

/** The marker identifies redirects owned by the feed and permits a later fallback. */
const EXACT_MARKER = 'lmny_exact_redirect';

export async function reconcileStoneRedirects(
  client: ExactRedirectClient,
  catalog: CatalogEntry[],
  aliases: ReadonlyMap<string, CatalogEntry>,
  redirects: Map<string, RedirectRecord>,
  dryRun: boolean,
  budget = 100,
): Promise<{ plan: Array<{ handle: string; target: string }>; updated: number; errors: string[] }> {
  const changes: Array<{ handle: string; target: string; existing?: RedirectRecord }> = [];
  const errors: string[] = [];
  // Cap candidate reads as well as writes. Already-correct redirects are
  // skipped before the cap so subsequent runs work through the backlog.
  const candidates: Array<{ source: CatalogEntry; destination?: CatalogEntry; existing?: RedirectRecord; encodedTarget?: string }> = [];
  const encodings: typeof candidates = [];
  const upgrades: typeof candidates = [];
  const catalogByHandle = new Map(catalog.map(entry => [entry.handle, entry]));
  for (const entry of catalog) {
    const kind = kindForHandle(entry.handle);
    if (entry.status !== 'ARCHIVED' || !kind || kind === 'watch' || entry.handle.startsWith('lg-color-')) continue;
    const existing = redirects.get(`/products/${entry.handle}`);
    const target = existing?.target ?? '';
    const managedExact = target.startsWith(kind === 'lab' ? '/products/lg-' : '/products/nd-') &&
      new URLSearchParams(target.split('?')[1]).get(EXACT_MARKER) === entry.handle;
    // Early feed redirects used the bare same-origin collection. Keep merchant filters intact.
    const managedCollection = target === TARGETS[kind] || target.startsWith(`${TARGETS[kind]}?`) &&
      new URLSearchParams(target.split('?')[1]).get('lmny_redirect') === entry.handle;
    if (existing && !managedExact && !managedCollection) continue;
    const destination = aliases.get(entry.handle);
    if (destination && kindForHandle(destination.handle) !== kind) continue;
    const encodedTarget = managedCollection ? encodeLegacyCollectionShape(target) : undefined;
    if (destination) {
      const desired = `/products/${destination.handle}?${EXACT_MARKER}=${entry.handle}`;
      if (desired !== target) candidates.push({ source: entry, destination, existing });
    } else if (existing && encodedTarget) {
      encodings.push({ source: entry, existing, encodedTarget });
    } else if (managedCollection && entry.shape && Number(entry.carat) > 0 && entry.color && entry.clarity) {
      // Only migrate the known feed format. Preserve custom destinations and filters.
      const params = new URLSearchParams(target.split('?')[1]);
      const allowed = new Set(['lmny_redirect', 'shape', 'shape_key', 'min_carat', 'max_carat']);
      if ([...params.keys()].every(key => allowed.has(key))) upgrades.push({ source: entry, existing });
    } else if (managedExact) {
      const currentTarget = target.split('?')[0]!.slice('/products/'.length);
      // A supplier outage can withhold the offer from this run's eligible
      // set while Shopify still has an active, protected product.
      if (!catalogByHandle.get(currentTarget) || catalogByHandle.get(currentTarget)?.status !== 'ACTIVE') {
        candidates.push({ source: entry, existing });
      }
    }
  }

  const batch = candidates.concat(encodings, upgrades).slice(0, budget);
  if (!batch.length) return { plan: [], updated: 0, errors };
  const sourceSpecs = await client.archivedDiamondRedirectSpecs(batch.map(row => row.source.id));
  const destinations = batch.flatMap(row => row.destination ? [row.destination.id] : []);
  const online = destinations.length ? await client.onlineDiamondHandles([...new Set(destinations)]) : new Set<string>();
  for (const { source, destination, existing, encodedTarget } of batch) {
    const specs = sourceSpecs.get(source.id);
    if (!specs || (destination && !online.has(destination.handle))) continue;
    const target = destination
      ? `/products/${destination.handle}?${EXACT_MARKER}=${source.handle}`
      : encodedTarget ?? retainEncodedShapeFilters(existing?.target, archiveRedirectTarget(kindForHandle(source.handle)!, source.handle, specs));
    if (target === existing?.target) continue;
    changes.push({ handle: source.handle, target, existing });
  }

  let updated = 0;
  for (const { handle, target, existing } of dryRun ? [] : changes) {
    const path = `/products/${handle}`;
    const failures = existing
      ? await client.updateProductRedirect(existing.id, path, target)
      : await client.redirectProductUrl(handle, target, false);
    if (failures.length) errors.push(...failures.map(error => `exact redirect ${handle}: ${error}`));
    else {
      redirects.set(path, { id: existing?.id ?? '', target });
      updated++;
    }
  }
  return { plan: changes.map(({ handle, target }) => ({ handle, target })), updated, errors };
}
