/**
 * Read-only probe of the Diamond Atelier certified-stone API.
 *
 * Logs in with the DIAMOND_ATELIER_USERNAME / DIAMOND_ATELIER_PASSWORD
 * secrets, reads the stock, and writes out/diamond-atelier-probe.json:
 * row count, pages, every field with its fill rate and (for small sets) its
 * values, and a few sample rows. That file is what the feed mapping and the
 * pricing row are built from. Never writes to Shopify. Never prints the
 * login or the token. The report holds supplier cost, so it stays a private
 * workflow artifact and is never committed.
 *
 *   npx tsx scripts/diamond-atelier-probe.ts            # full read
 *   npx tsx scripts/diamond-atelier-probe.ts --pages=1  # first page only
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import {
  diamondAtelierCredentialsFromEnv,
  fetchDiamondAtelierCertified,
  loginDiamondAtelier,
  profileRows,
} from '../src/feeds/diamondatelier.js';

const pagesArg = process.argv.find((a) => a.startsWith('--pages='));
const maxPages = pagesArg ? Math.max(1, Number(pagesArg.split('=')[1]) || 1) : undefined;

const session = await loginDiamondAtelier(diamondAtelierCredentialsFromEnv());
console.log(`Logged in (role ${session.partyRole || 'unknown'}).`);

const inv = await fetchDiamondAtelierCertified(session, { maxPages });
const report = {
  generatedAt: new Date().toISOString(),
  rows: inv.rows.length,
  pages: inv.pages,
  stoppedBecause: inv.stoppedBecause,
  responseKeys: inv.responseKeys,
  ...(inv.unexpected ? { unexpected: inv.unexpected } : {}),
  fields: profileRows(inv.rows),
  sampleRows: inv.rows.slice(0, 5),
};

mkdirSync('out', { recursive: true });
writeFileSync('out/diamond-atelier-probe.json', JSON.stringify(report, null, 2));
if (inv.unexpected) console.log(`Unexpected reply shape (${inv.unexpected.length} chars described in the report).`);
console.log(
  `Read ${report.rows} rows over ${report.pages} page(s), stopped: ${report.stoppedBecause}. ` +
    `${report.fields.length} fields. Report: out/diamond-atelier-probe.json`,
);
