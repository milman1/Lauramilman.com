import { channelsFor } from '../config/channels.js';
import { STOCK_V7_PILOT_TAG } from './stockV7Ownership.js';
import { PRODUCT_TYPES } from './product.js';
import type { ShopifyClient } from './shopify.js';

/**
 * Loose-diamond channel catch-up.
 *
 * The main sync publishes a stone to its channels only when it creates or
 * rewrites the listing. When `LOOSE_DIAMOND_CHANNELS` gains a channel, every
 * unchanged ACTIVE stone stays off it, and so do stones written by the colored
 * syncs, which publish to Online Store and Shop themselves. Each run finds
 * ACTIVE loose diamonds missing any configured channel and publishes them to
 * the whole list, at most `CHANNEL_CATCH_UP_PER_RUN` per run.
 *
 * Merchant decision 2026-12-12: loose diamonds go to Google & YouTube and
 * Microsoft Channel as well as Online Store and Shop.
 */
export const CHANNEL_CATCH_UP_PER_RUN = 5000;

const LOOSE_TYPES = `(product_type:'${PRODUCT_TYPES.lab}' OR product_type:'${PRODUCT_TYPES.natural}')`;

/** Product search for ACTIVE loose diamonds not on one publication. */
export function missingChannelQuery(publicationId: string): string {
  const numeric = publicationId.split('/').pop() ?? publicationId;
  if (!/^\d+$/.test(numeric)) throw new Error(`Unexpected publication id: ${publicationId}`);
  return `status:active ${LOOSE_TYPES} -tag:'${STOCK_V7_PILOT_TAG}' -publication_ids:${numeric}`;
}

const IDS_QUERY = `query MissingChannel($query: String!, $after: String) {
  products(first: 250, query: $query, after: $after) {
    nodes { id }
    pageInfo { hasNextPage endCursor }
  }
}`;

const COUNT_QUERY = `query MissingChannelCount($query: String!) {
  productsCount(query: $query, limit: null) { count }
}`;

interface IdsPage {
  products: { nodes: Array<{ id: string }>; pageInfo: { hasNextPage: boolean; endCursor: string | null } };
}

async function idsMissing(shopify: ShopifyClient, publicationId: string, limit: number): Promise<string[]> {
  const out: string[] = [];
  let after: string | null = null;
  do {
    const data: IdsPage = await shopify.gql<IdsPage>(IDS_QUERY, { query: missingChannelQuery(publicationId), after });
    out.push(...data.products.nodes.map((n) => n.id));
    after = data.products.pageInfo.hasNextPage ? data.products.pageInfo.endCursor : null;
  } while (after && out.length < limit);
  return out.slice(0, limit);
}

async function countMissing(shopify: ShopifyClient, publicationId: string): Promise<number> {
  const data = await shopify.gql<{ productsCount: { count: number } }>(COUNT_QUERY, {
    query: missingChannelQuery(publicationId),
  });
  return data.productsCount.count;
}

export interface ChannelCatchUpResult {
  note: string;
  published: number;
  errors: string[];
  /** Stones still missing a channel after this run, per channel. */
  remaining: Record<string, number>;
}

export async function catchUpLooseDiamondChannels(
  shopify: ShopifyClient,
  options: { dryRun: boolean; limit?: number },
): Promise<ChannelCatchUpResult> {
  const limit = options.limit ?? CHANNEL_CATCH_UP_PER_RUN;
  const channels = [...channelsFor('diamond')];
  const { ids } = await shopify.publicationIdsByName(channels);
  const unresolved = channels.filter((name) => !ids.has(name));
  if (unresolved.length > 0) {
    return {
      note: `loose-diamond channel catch-up skipped: ${unresolved.join(', ')} not installed`,
      published: 0,
      errors: unresolved.map((name) => `loose-diamond channel not resolved: '${name}'`),
      remaining: {},
    };
  }
  const publicationIds = channels.map((name) => ids.get(name)!);

  const before: Record<string, number> = {};
  for (const name of channels) before[name] = await countMissing(shopify, ids.get(name)!);
  const totalBefore = Math.max(...Object.values(before));
  if (totalBefore === 0) {
    return { note: 'loose-diamond channels: every ACTIVE stone is on all channels', published: 0, errors: [], remaining: before };
  }
  if (options.dryRun) {
    return {
      note: `loose-diamond channel catch-up (dry run — not written): missing ${JSON.stringify(before)}; up to ${limit} would publish this run`,
      published: 0,
      errors: [],
      remaining: before,
    };
  }

  const targets = new Set<string>();
  for (const name of channels) {
    if (targets.size >= limit) break;
    for (const id of await idsMissing(shopify, ids.get(name)!, limit - targets.size)) targets.add(id);
  }

  const errors: string[] = [];
  let published = 0;
  for (const id of targets) {
    try {
      const failures = await shopify.publishToChannels(id, publicationIds);
      if (failures.length === 0) published += 1;
      errors.push(...failures.map((e) => `channel catch-up ${id}: ${e}`));
    } catch (err) {
      errors.push(`channel catch-up ${id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // Independent read after the writes: a write response is not channel state.
  const remaining: Record<string, number> = {};
  for (const name of channels) remaining[name] = await countMissing(shopify, ids.get(name)!);
  return {
    note:
      `loose-diamond channel catch-up: published ${published} of ${targets.size} stone(s) to ${channels.join(', ')}; ` +
      `still missing ${JSON.stringify(remaining)}` +
      (errors.length > 0 ? `; ${errors.length} error(s)` : ''),
    published,
    errors,
    remaining,
  };
}
