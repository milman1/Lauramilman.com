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

/** The collection search accepts these filters and the original-handle marker. */
export function archiveRedirectTarget(kind: Kind, handle: string, specs?: DiamondRedirectSpecs): string {
  const base = TARGETS[kind];
  if (kind === 'watch' || !specs) return base;

  const params = new URLSearchParams();
  const shape = specs.shape?.trim();
  if (shape && !shape.includes(',')) params.set('shape', shape);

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
): Promise<{ ensured: number; pending: number; errors: string[] }> {
  const candidates = catalog.filter(p => {
    if (p.status !== 'ARCHIVED') return false;
    if (merchantUnavailable(p.handle)) return true;
    const kind = kindForHandle(p.handle);
    return kind !== null && fetchedKinds.has(kind) && !present.has(p.handle);
  });
  if (!candidates.length) return { ensured: 0, pending: 0, errors: [] };
  let existing: Set<string>;
  try {
    existing = await client.redirectPaths();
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
