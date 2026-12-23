/**
 * Diamond Atelier loose lab-grown sync (rules: src/diamondAtelierStock.ts).
 *
 *   npx tsx scripts/sync-diamond-atelier.ts              # dry run: reads only
 *   npx tsx scripts/sync-diamond-atelier.ts --sample     # create five drafts for review
 *   npx tsx scripts/sync-diamond-atelier.ts --live       # list, update and withdraw
 *   ... --live --scheduled                               # same, but only once stones are live
 *   ... --max-withdrawals=N                              # reviewed backlog of sold stones
 *
 * A new stone is created as a draft and goes live only after Shopify has its
 * photo and a readback matches. Live runs start with a batch of 20 and stop
 * at the first mismatch. Sold or no longer eligible stones are archived.
 *
 * The repository is public, so logs and out/diamond-atelier-report.json are
 * too: counts, handles, titles and retail prices only, never supplier cost.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { LOOSE_DIAMOND_CHANNELS } from '../config/channels.js';
import {
  assertCompleteAtelier, atelierHash, atelierInput, normalizeAtelier, planAtelier,
  type AtelierStone, type StoreStone,
} from '../src/diamondAtelierStock.js';
import { DIAMOND_ATELIER_SUPPLIER, diamondAtelierCredentialsFromEnv, fetchDiamondAtelierCertified, loginDiamondAtelier } from '../src/feeds/diamondatelier.js';
import { mediaReady, withdrawalLimit } from '../src/lgd-color/sync.mjs';
import { ShopifyClient, exchangeClientCredentials } from '../src/shopify.js';
import { DIAMOND_ATELIER_REF_PREFIX, DIAMOND_ATELIER_TAG, isDiamondAtelierHandle } from '../src/stockV7Ownership.js';
import { dualWriteStones, markMissingStonesUnavailable, supabaseConfigured } from '../src/supabase-stones.js';

/** Fixed text and counts only: safe for public logs. */
class SafeError extends Error {}

const REPORT = 'out/diamond-atelier-report.json';
const FIRST_BATCH = 20;
const BATCH = 100;
const live = process.argv.includes('--live');
const sample = process.argv.includes('--sample');
const maxArg = process.argv.find((a) => a.startsWith('--max-withdrawals='))?.split('=')[1];
const maxWithdrawals = maxArg ? Number(maxArg) : null;

const FIELDS = `id handle status title
  shape: metafield(namespace:"custom",key:"diamond_shape"){value}
  carat: metafield(namespace:"custom",key:"carat_weight"){value}
  color: metafield(namespace:"custom",key:"color"){value}
  clarity: metafield(namespace:"custom",key:"clarity"){value}
  lab: metafield(namespace:"lmny_feed",key:"lab"){value}
  certificate: metafield(namespace:"lmny_feed",key:"cert_number"){value}
  variants(first:1){nodes{id sku price}}`;
const OWN_FIELDS = `${FIELDS} tags
  hash: metafield(namespace:"lmny_feed",key:"content_hash"){value}
  colorHash: metafield(namespace:"colored_feed",key:"content_hash"){value}
  supplier: metafield(namespace:"$app",key:"supplier"){value}
  media(first:3){nodes{status mediaContentType ... on MediaImage{image{url}}}}`;
type Value = { value: string } | null;
interface Node {
  id: string; handle: string; status: string; title: string; tags?: string[];
  shape: Value; carat: Value; color: Value; clarity: Value; lab: Value; certificate: Value;
  variants: { nodes: Array<{ id: string; sku: string | null; price: string }> };
  hash?: Value; colorHash?: Value; supplier?: Value;
  media?: { nodes: Array<{ status: string; mediaContentType: string; image?: { url: string } | null }> };
}
const storeStone = (n: Node): StoreStone => ({
  id: n.id, handle: n.handle, status: n.status,
  shape: n.shape?.value, carat: n.carat?.value, color: n.color?.value, clarity: n.clarity?.value,
  lab: n.lab?.value, certificate: n.certificate?.value,
  price: Number(n.variants.nodes[0]?.price), sku: n.variants.nodes[0]?.sku, variantId: n.variants.nodes[0]?.id,
  hash: n.colorHash?.value ?? n.hash?.value, supplier: n.supplier?.value,
  imageUrl: n.media?.nodes.find((m) => m.status === 'READY' && m.mediaContentType === 'IMAGE')?.image?.url ?? null,
});

async function products(shop: ShopifyClient, query: string, fields: string): Promise<StoreStone[]> {
  const all: StoreStone[] = [];
  for (let after: string | null = null; ;) {
    const page: { products: { nodes: Node[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } } = await shop.gql(
      `query($query:String!,$after:String){products(first:100,query:$query,after:$after){nodes{${fields}}pageInfo{hasNextPage endCursor}}}`,
      { query, after });
    all.push(...page.products.nodes.map(storeStone));
    if (!page.products.pageInfo.hasNextPage) return all;
    const next = page.products.pageInfo.endCursor;
    if (!next || next === after) throw new SafeError('Store catalog read was incomplete; no writes');
    after = next;
  }
}

const ownStones = async (shop: ShopifyClient) =>
  (await products(shop, `tag:'${DIAMOND_ATELIER_TAG}'`, OWN_FIELDS)).filter((p) => isDiamondAtelierHandle(p.handle));

async function readBack(shop: ShopifyClient, ids: string[]): Promise<Map<string, StoreStone>> {
  const found = new Map<string, StoreStone>();
  for (let i = 0; i < ids.length; i += 50) {
    const { nodes } = await shop.gql<{ nodes: Array<Node | null> }>(
      `query($ids:[ID!]!){nodes(ids:$ids){... on Product{${OWN_FIELDS}}}}`, { ids: ids.slice(i, i + 50) });
    for (const n of nodes) if (n?.id) found.set(n.id, storeStone(n));
  }
  return found;
}

/** Runs `work` over `items`, a few at a time. */
async function each<T>(items: readonly T[], width: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, async () => {
    while (next < items.length) await work(items[next++]!);
  }));
}

const matches = (p: StoreStone | undefined, s: AtelierStone) =>
  Boolean(p) && p!.handle === s.handle && p!.price === s.priced.retailUsd && p!.sku === s.item.stockRef &&
  p!.supplier === DIAMOND_ATELIER_SUPPLIER && p!.certificate === s.item.certNumber && p!.hash === atelierHash(s);

async function main(): Promise<void> {
  if (live && sample) throw new SafeError('Choose either a sample or a live run');
  if (maxWithdrawals !== null && (!Number.isInteger(maxWithdrawals) || maxWithdrawals < 1 || maxWithdrawals > 5000)) {
    throw new SafeError('max-withdrawals must be a whole number from 1 to 5000');
  }
  const domain = process.env.SHOPIFY_STORE_DOMAIN;
  if (!domain) throw new SafeError('SHOPIFY_STORE_DOMAIN is not set');
  // Tokens last a day; the supplier read takes about 50 minutes.
  const token = process.env.SHOPIFY_ADMIN_TOKEN ||
    (await exchangeClientCredentials(domain, process.env.SHOPIFY_CLIENT_ID ?? '', process.env.SHOPIFY_CLIENT_SECRET ?? '')).token;
  const shop = new ShopifyClient(domain, token);

  // The timer keeps live stones current; the first live run is started by hand.
  if (process.argv.includes('--scheduled') && !(await ownStones(shop)).some((p) => p.status === 'ACTIVE')) {
    console.log('No live stones from this supplier yet. The first live run is started by hand.');
    return;
  }

  const session = await loginDiamondAtelier(diamondAtelierCredentialsFromEnv());
  const read = async (search: 'white' | 'color') => {
    const inv = await fetchDiamondAtelierCertified(session, {
      search, retries: 3, onPage: (p) => { if (p.page % 50 === 0) console.log(`[${search}] page ${p.page}, ${p.rows.length} stones`); },
    });
    assertCompleteAtelier(inv, search);
    return inv.rows;
  };
  const color = await read('color');
  const white = await read('white');
  const { stones, holds } = normalizeAtelier(white, color);
  if (stones.length < 500) throw new SafeError(`Only ${stones.length} supplier stones are eligible; no writes`);

  const [others, own] = [await products(shop, `product_type:'Lab-Grown Diamond' status:active`, FIELDS), await ownStones(shop)];
  const outside = others.filter((p) => !isDiamondAtelierHandle(p.handle));
  // Fewer listings than this means our own catalog read failed, and every stone would look like a gap.
  if (outside.length < 10_000) throw new SafeError(`Store catalog read returned ${outside.length} stones; no writes`);
  const plan = planAtelier(stones, [...outside, ...own]);

  // Check the supplier's photo and video themselves before listing a stone.
  const dead = new Set<string>();
  await each([...plan.create, ...plan.update.map((u) => u.stone)], 8, async (s) => {
    if (!(await mediaReady({ image: s.item.imageUrls[0], video: s.item.videoUrls[0] }))) dead.add(s.handle);
  });
  const create = plan.create.filter((s) => !dead.has(s.handle));
  const update = plan.update.filter((u) => !dead.has(u.stone.handle));
  const activeOwn = own.filter((p) => p.status === 'ACTIVE').length;
  const limit = withdrawalLimit(activeOwn, maxWithdrawals);
  const count = (list: AtelierStone[], c: string) => list.filter((s) => s.collection === c).length;
  const report: Record<string, unknown> = {
    generatedAt: new Date().toISOString(), mode: live ? 'live' : sample ? 'sample' : 'dry-run',
    supplierStones: white.length + color.length, eligible: stones.length, held: holds,
    ourOtherLiveStones: outside.length, noSimilarStone: plan.noMatch, withinPriceLimit: plan.withinLimit,
    heldAgainstStore: { ...plan.holds, photo_or_video_unavailable: dead.size },
    create: { white: count(create, 'white'), color: count(create, 'color') },
    update: update.length, archive: plan.archive.length, archiveLimit: limit, unchanged: plan.unchanged,
    newListings: create.map((s) => ({ handle: s.handle, price: s.priced.retailUsd, collection: s.collection })),
    archived: plan.archive.map((p) => p.handle),
  };
  const save = async () => { await mkdir('out', { recursive: true }); await writeFile(REPORT, JSON.stringify(report, null, 2)); };
  await save();
  const { newListings: _list, archived: _archived, ...summary } = report;
  console.log(JSON.stringify(summary, null, 2));
  if (!live && !sample) return;

  const location = await shop.primaryLocationId();
  if (!location) throw new SafeError('No active Shopify location');
  const { ids: channels } = await shop.publicationIdsByName([...LOOSE_DIAMOND_CHANNELS]);
  if (!channels.has('Online Store')) throw new SafeError('Online Store channel is unavailable');
  if (live && plan.archive.length > limit) {
    throw new SafeError(`${plan.archive.length} withdrawals exceed the limit of ${limit} (${activeOwn} live); review required`);
  }

  const syncedAt = new Date().toISOString();
  const failures: string[] = [];
  let activated = 0, drafts = 0, updated = 0;

  if (live) {
    await each(plan.archive, 4, async (p) => { if ((await shop.archiveProduct(p.id, 'temporarily_unavailable')).length) failures.push(p.handle); });
    const after = await readBack(shop, plan.archive.map((p) => p.id));
    if (failures.length || plan.archive.some((p) => after.get(p.id)?.status !== 'ARCHIVED')) throw new SafeError('A withdrawal could not be verified');
  }

  type Job = { stone: AtelierStone; existing?: StoreStone; rewrite: boolean; activate: boolean };
  const creates: Job[] = create.map((stone) => ({ stone, rewrite: true, activate: true }));
  const pick = (c: string, n: number) => creates.filter((j) => j.stone.collection === c).slice(0, n);
  const jobs: Job[] = sample ? [...pick('white', 3), ...pick('color', 2)] : [...update, ...creates];

  for (let start = 0; start < jobs.length;) {
    const batch = jobs.slice(start, start + (start === 0 ? FIRST_BATCH : BATCH));
    start += batch.length;
    const ids = new Map<string, Job>();
    await each(batch, 4, async (job) => {
      if (!job.rewrite) { ids.set(job.existing!.id, job); return; }
      const result = await shop.productSet(atelierInput(job.stone, job.existing, syncedAt, location));
      if (result.errors.length || !result.id) { failures.push(job.stone.handle); return; }
      ids.set(result.id, job);
    });
    // Shopify copies the photo in the background.
    let found = await readBack(shop, [...ids.keys()]);
    for (let i = 0; i < 20 && [...found.values()].some((p) => !p.imageUrl); i++) {
      await sleep(10_000);
      found = await readBack(shop, [...ids.keys()]);
    }
    for (const [id, job] of ids) {
      if (!matches(found.get(id), job.stone)) throw new SafeError(`Readback mismatch for ${job.stone.handle}`);
    }
    const ready = [...ids].filter(([id, job]) => live && job.activate && found.get(id)!.imageUrl);
    drafts += [...ids].filter(([id, job]) => job.activate && !(live && found.get(id)!.imageUrl)).length;
    updated += [...ids.values()].filter((job) => job.existing && !job.activate).length;
    await each(ready, 4, async ([id, job]) => {
      const { productUpdate } = await shop.gql<{ productUpdate: { userErrors: unknown[] } }>(
        `mutation($product:ProductUpdateInput!){productUpdate(product:$product){userErrors{field message}}}`,
        { product: { id, status: 'ACTIVE', metafields: [{ namespace: '$app', key: 'stone_availability', type: 'single_line_text_field', value: 'confirmed' }] } });
      const errors = productUpdate.userErrors.length || (await shop.publishToChannels(id, [...channels.values()])).length;
      if (errors) { await shop.draftProduct(id); failures.push(job.stone.handle); }
    });
    const failed = new Set(failures);
    const good = ready.filter(([, job]) => !failed.has(job.stone.handle)).map(([id]) => id);
    const liveNow = await readBack(shop, good);
    const online = channels.get('Online Store')!;
    for (let i = 0; i < good.length; i += 50) {
      const { nodes } = await shop.gql<{ nodes: Array<{ id: string; publishedOnPublication: boolean } | null> }>(
        `query($ids:[ID!]!,$pub:ID!){nodes(ids:$ids){... on Product{id publishedOnPublication(publicationId:$pub)}}}`, { ids: good.slice(i, i + 50), pub: online });
      if (nodes.some((n) => !n?.publishedOnPublication)) throw new SafeError('A live stone is not on the Online Store');
    }
    if (good.some((id) => liveNow.get(id)?.status !== 'ACTIVE' || !matches(liveNow.get(id), ids.get(id)!.stone))) throw new SafeError('A live stone does not match its plan');
    activated += good.length;
    console.log(`${start} of ${jobs.length} done: ${activated} live, ${drafts} still drafts, ${updated} updated, ${failures.length} failed`);
    if (failures.length > Math.max(2, start * 0.02)) throw new SafeError(`${failures.length} writes failed in the first ${start}; stopping`);
  }
  Object.assign(report, { activated, drafts, updated, failures });
  await save();
  if (!live) return;

  // White search reads Supabase. List exactly our live white stones there.
  const sb = supabaseConfigured();
  if (!sb) throw new SafeError('Search database is not configured');
  const byHandle = new Map(stones.map((s) => [s.handle, s]));
  const shown = (await ownStones(shop)).filter((p) => p.status === 'ACTIVE' && p.imageUrl);
  const rows = shown.flatMap((p) => {
    const s = byHandle.get(p.handle);
    return s?.collection === 'white' && matches(p, s) ? [{ item: { ...s.item, imageUrls: [p.imageUrl!] }, priced: s.priced, hash: atelierHash(s) }] : [];
  });
  await dualWriteStones(rows, new Map(rows.map((r) => [r.item.stockRef, r.hash])), syncedAt, sb);
  const withdrawn = await markMissingStonesUnavailable(new Set(rows.map((r) => r.item.stockRef)),
    { ...sb, keepStockRef: (ref) => !ref.startsWith(DIAMOND_ATELIER_REF_PREFIX) });
  Object.assign(report, { liveStones: shown.length, searchable: rows.length, removedFromSearch: withdrawn });
  await save();
  console.log(JSON.stringify({ liveStones: shown.length, searchable: rows.length, removedFromSearch: withdrawn, failed: failures.length }));
  if (failures.length) process.exitCode = 1;
}

main().catch((error: unknown) => {
  // Network and API errors can carry addresses or supplier data; logs are public.
  const message = error instanceof Error ? error.message : '';
  const safe = error instanceof SafeError || /^(Diamond Atelier[ :/]|Supplier )/.test(message);
  console.error(safe ? message.replace(/https?:\/\/\S+/g, '[url]').slice(0, 300) : `Sync stopped (${error instanceof Error ? error.name : 'unknown error'}). Nothing further was written.`);
  process.exitCode = 1;
});
