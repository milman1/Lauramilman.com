/**
 * Read-only probe of the Diamond Atelier certified-stone API.
 *
 * Logs in with the DIAMOND_ATELIER_USERNAME / DIAMOND_ATELIER_PASSWORD
 * secrets, reads the stock, and writes out/diamond-atelier-probe.json:
 * row count, pages, page 1's `Table1` summary block, every field with its
 * fill rate and (for small sets) its values, and a few sample rows. That
 * file is what the feed mapping and the pricing row are built from. Never
 * writes to Shopify. Never prints the login or the token. This repository is
 * public, so its workflow artifacts are too: the report is written without
 * cost, discount, seller or memo fields (withoutPrivateFields).
 *
 * The report is saved after page 1, every 10 pages after that, when the run
 * is stopped (SIGINT/SIGTERM, as a cancelled or timed-out workflow is), and
 * when --minutes runs out. A cut-off run therefore still leaves a report,
 * marked `complete: false`.
 *
 * It runs two certified searches in turn, white then color (fancy-color
 * certified stones), sharing one time limit; --pages applies to each. The
 * report has a section per search. Non-certified stock is never read.
 *
 * Every stone read is also appended to out/diamond-atelier-stones.jsonl
 * (one stone per line, all fields plus `_search`: white or color) after
 * each page, de-duplicated by PACKET_NO across both searches, for a
 * stone-by-stone comparison with the store. It holds supplier
 * cost: it stays on the machine that ran the probe, and is never uploaded
 * as an artifact or committed.
 *
 *   npx tsx scripts/diamond-atelier-probe.ts                 # all pages
 *   npx tsx scripts/diamond-atelier-probe.ts --pages=1       # first page only
 *   npx tsx scripts/diamond-atelier-probe.ts --minutes=80    # stop reading after 80 min
 *   npx tsx scripts/diamond-atelier-probe.ts --search=color  # one search only (both, white, color)
 */
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import {
  diamondAtelierCredentialsFromEnv,
  fetchDiamondAtelierCertified,
  loginDiamondAtelier,
  profileRows,
  withoutPrivateFields,
  type DiamondAtelierInventory,
  type DiamondAtelierProgress,
  type DiamondAtelierRow,
  type DiamondAtelierSearch,
} from '../src/feeds/diamondatelier.js';

const REPORT = 'out/diamond-atelier-probe.json';
/** Every stone read, one JSON object per line, appended page by page. */
const STONES = 'out/diamond-atelier-stones.jsonl';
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
const searchArg = process.argv.find((x) => x.startsWith('--search='))?.split('=')[1] ?? 'both';
if (!['both', 'white', 'color'].includes(searchArg)) throw new Error(`--search must be both, white or color`);
const SEARCHES: DiamondAtelierSearch[] = searchArg === 'both' ? ['white', 'color'] : [searchArg as DiamondAtelierSearch];

interface SearchState {
  last?: DiamondAtelierProgress;
  inv?: DiamondAtelierInventory;
  /** not_started, in_progress, a fetch stop reason, time_limit, error or signal_*. */
  status: string;
  /** Rows of this search already passed to the stones file. */
  seenRows: number;
  /** Stones this search found that an earlier search had already written. */
  alreadyListed: number;
}
const state: Record<DiamondAtelierSearch, SearchState> = {
  white: { status: 'not_started', seenRows: 0, alreadyListed: 0 },
  color: { status: 'not_started', seenRows: 0, alreadyListed: 0 },
};

mkdirSync('out', { recursive: true });
writeFileSync(STONES, '');
let stonesWritten = 0;
const written = new Set<string>();
const stoneKey = (r: DiamondAtelierRow) =>
  r.PACKET_NO != null && r.PACKET_NO !== '' ? `p:${String(r.PACKET_NO)}` : `r:${JSON.stringify(r)}`;

/** Appends this search's new rows, skipping stones another search already wrote. */
function appendStones(search: DiamondAtelierSearch, rows: readonly DiamondAtelierRow[]) {
  const st = state[search];
  if (rows.length <= st.seenRows) return;
  const lines: string[] = [];
  for (const r of rows.slice(st.seenRows)) {
    const k = stoneKey(r);
    if (written.has(k)) {
      st.alreadyListed++;
      continue;
    }
    written.add(k);
    lines.push(JSON.stringify({ ...r, _search: search }));
  }
  st.seenRows = rows.length;
  if (lines.length) appendFileSync(STONES, lines.join('\n') + '\n');
  stonesWritten += lines.length;
}

const reachedEnd = (status: string) => status === 'empty_page' || status === 'repeated_page';

function searchSection(search: DiamondAtelierSearch) {
  const st = state[search];
  // This report is uploaded from a public repository: no cost, seller or memo fields.
  const rows = withoutPrivateFields(st.inv?.rows ?? st.last?.rows ?? []);
  const summary = st.inv?.summary ?? st.last?.summary;
  return {
    status: st.status,
    complete: reachedEnd(st.status),
    rows: rows.length,
    pages: st.inv?.pages ?? st.last?.page ?? 0,
    duplicateRows: st.inv?.duplicateRows ?? st.last?.duplicateRows ?? 0,
    alreadyListedByEarlierSearch: st.alreadyListed,
    summary: Array.isArray(summary) ? withoutPrivateFields(summary as DiamondAtelierRow[]) : null,
    ...(st.inv
      ? { responseKeys: st.inv.responseKeys, ...(st.inv.unexpected ? { unexpected: st.inv.unexpected } : {}) }
      : {}),
    fields: profileRows(rows),
    sampleRows: rows.slice(0, 5),
  };
}

function writeReport(stoppedBecause: string) {
  const searches = { white: searchSection('white'), color: searchSection('color') };
  const report = {
    generatedAt: new Date().toISOString(),
    // Complete: every search this run was asked to do reached the end of the stock.
    complete: SEARCHES.every((x) => searches[x].complete),
    searchesRun: SEARCHES,
    stoppedBecause,
    elapsedSeconds: Math.round((Date.now() - started) / 1000),
    stones: stonesWritten,
    stonesFile: STONES,
    searches,
  };
  writeFileSync(REPORT, JSON.stringify(report, null, 2));
  return report;
}

let current: DiamondAtelierSearch = 'white';
let stopping = false;
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    if (stopping) return;
    stopping = true;
    state[current].status = `signal_${sig}`;
    const r = writeReport(`signal_${sig}`);
    console.log(`Stopped by ${sig} during the ${current} search, ${r.stones} stones. Partial report: ${REPORT}`);
    process.exit(130);
  });
}

class OutOfTime extends Error {}

const session = await loginDiamondAtelier(diamondAtelierCredentialsFromEnv());
console.log(`Logged in (role ${session.partyRole || 'unknown'}).`);

for (const search of SEARCHES) {
  current = search;
  const st = state[search];
  st.status = 'in_progress';
  try {
    st.inv = await fetchDiamondAtelierCertified(session, {
      maxPages,
      search,
      onPage: (p) => {
        st.last = p;
        appendStones(search, p.rows);
        if (p.page === 1) {
          console.log(
            `[${search}] Page 1: ${p.pageRows} rows. Summary block (Table1): ${p.summary === undefined ? 'none' : 'present'}.`,
          );
        }
        if (p.page === 1 || p.page % SAVE_EVERY === 0) {
          writeReport('in_progress');
          const secs = Math.round((Date.now() - started) / 1000);
          console.log(`[${search}] Page ${p.page}: ${p.rows.length} stones so far, ${secs}s elapsed.`);
        }
        if (Date.now() > deadline) throw new OutOfTime();
      },
    });
    st.status = st.inv.stoppedBecause;
    if (st.inv.unexpected) console.log(`[${search}] Unexpected reply shape (described in the report).`);
    console.log(`[${search}] Read ${st.inv.rows.length} stones over ${st.inv.pages} page(s), stopped: ${st.status}.`);
  } catch (e) {
    if (!(e instanceof OutOfTime)) {
      // Save what was read before rethrowing, so an API error mid-run still leaves a report.
      st.status = 'error';
      writeReport('error');
      throw e;
    }
    st.status = 'time_limit';
    const r = writeReport('time_limit');
    console.log(`Time limit reached during the ${search} search, ${r.stones} stones. Partial report: ${REPORT}`);
    process.exit(0);
  }
}

const report = writeReport(SEARCHES.every((x) => reachedEnd(state[x].status)) ? 'end_of_stock' : 'page_limit');
console.log(
  `Done in ${report.elapsedSeconds}s: ${report.searches.white.rows} white, ${report.searches.color.rows} color ` +
    `(${report.searches.color.alreadyListedByEarlierSearch} also in white), ${report.stones} stones written. ` +
    `Complete: ${report.complete}. Report: ${REPORT}`,
);
