/**
 * Read-only probe of the Diamond Atelier certified-stone API.
 *
 * Logs in with the DIAMOND_ATELIER_USERNAME / DIAMOND_ATELIER_PASSWORD
 * secrets, reads the stock, and writes out/diamond-atelier-probe.json:
 * row count, pages, page 1's `Table1` summary block, every field with its
 * fill rate and (for small sets) its values, and a few sample rows. That
 * file is what the feed mapping and the pricing row are built from. Never
 * writes to Shopify. Never prints the login or the token. The report holds
 * supplier cost, so it stays a private workflow artifact and is never
 * committed.
 *
 * The report is saved after page 1, every 10 pages after that, when the run
 * is stopped (SIGINT/SIGTERM, as a cancelled or timed-out workflow is), and
 * when --minutes runs out. A cut-off run therefore still leaves a report,
 * marked `complete: false`.
 *
 *   npx tsx scripts/diamond-atelier-probe.ts                 # all pages
 *   npx tsx scripts/diamond-atelier-probe.ts --pages=1       # first page only
 *   npx tsx scripts/diamond-atelier-probe.ts --minutes=80    # stop reading after 80 min
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import {
  diamondAtelierCredentialsFromEnv,
  fetchDiamondAtelierCertified,
  loginDiamondAtelier,
  profileRows,
  type DiamondAtelierInventory,
  type DiamondAtelierProgress,
} from '../src/feeds/diamondatelier.js';

const REPORT = 'out/diamond-atelier-probe.json';
const SAVE_EVERY = 10;

function numArg(name: string): number | undefined {
  const a = process.argv.find((x) => x.startsWith(`--${name}=`));
  if (!a) return undefined;
  const n = Number(a.split('=')[1]);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

const maxPages = numArg('pages');
const minutes = numArg('minutes');
const started = Date.now();
const deadline = minutes ? started + minutes * 60_000 : Infinity;

let last: DiamondAtelierProgress | undefined;

function writeReport(extra: {
  complete: boolean;
  stoppedBecause: string;
  inv?: DiamondAtelierInventory;
}) {
  const rows = extra.inv?.rows ?? last?.rows ?? [];
  const report = {
    generatedAt: new Date().toISOString(),
    complete: extra.complete,
    stoppedBecause: extra.stoppedBecause,
    elapsedSeconds: Math.round((Date.now() - started) / 1000),
    rows: rows.length,
    pages: extra.inv?.pages ?? last?.page ?? 0,
    duplicateRows: extra.inv?.duplicateRows ?? last?.duplicateRows ?? 0,
    summary: extra.inv?.summary ?? last?.summary ?? null,
    ...(extra.inv
      ? { responseKeys: extra.inv.responseKeys, ...(extra.inv.unexpected ? { unexpected: extra.inv.unexpected } : {}) }
      : {}),
    fields: profileRows(rows),
    sampleRows: rows.slice(0, 5),
  };
  mkdirSync('out', { recursive: true });
  writeFileSync(REPORT, JSON.stringify(report, null, 2));
  return report;
}

let stopping = false;
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    if (stopping) return;
    stopping = true;
    const r = writeReport({ complete: false, stoppedBecause: `signal_${sig}` });
    console.log(`Stopped by ${sig} after ${r.pages} page(s), ${r.rows} rows. Partial report: ${REPORT}`);
    process.exit(130);
  });
}

class OutOfTime extends Error {}

const session = await loginDiamondAtelier(diamondAtelierCredentialsFromEnv());
console.log(`Logged in (role ${session.partyRole || 'unknown'}).`);

let inv: DiamondAtelierInventory | undefined;
try {
  inv = await fetchDiamondAtelierCertified(session, {
    maxPages,
    onPage: (p) => {
      last = p;
      if (p.page === 1) {
        console.log(`Page 1: ${p.pageRows} rows. Summary block (Table1): ${p.summary === undefined ? 'none' : 'present'}.`);
      }
      if (p.page === 1 || p.page % SAVE_EVERY === 0) {
        writeReport({ complete: false, stoppedBecause: 'in_progress' });
        const secs = Math.round((Date.now() - started) / 1000);
        console.log(`Page ${p.page}: ${p.rows.length} stones so far, ${secs}s elapsed.`);
      }
      if (Date.now() > deadline) throw new OutOfTime();
    },
  });
} catch (e) {
  if (!(e instanceof OutOfTime)) {
    // Save what was read before rethrowing, so an API error mid-run still leaves a report.
    if (last) writeReport({ complete: false, stoppedBecause: 'error' });
    throw e;
  }
  const r = writeReport({ complete: false, stoppedBecause: 'time_limit' });
  console.log(`Time limit reached after ${r.pages} page(s), ${r.rows} stones. Partial report: ${REPORT}`);
  process.exit(0);
}

// Complete means the end of the stock was reached, not just the requested page count.
const reachedEnd = inv.stoppedBecause === 'empty_page' || inv.stoppedBecause === 'repeated_page';
const report = writeReport({ complete: reachedEnd, stoppedBecause: inv.stoppedBecause, inv });
if (inv.unexpected) console.log(`Unexpected reply shape (described in the report).`);
console.log(
  `Read ${report.rows} stones over ${report.pages} page(s) in ${report.elapsedSeconds}s, ` +
    `stopped: ${report.stoppedBecause}. ${report.fields.length} fields. Report: ${REPORT}`,
);
