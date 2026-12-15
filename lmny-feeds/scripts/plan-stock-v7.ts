import { readFileSync } from 'node:fs';
import { certKey } from '../src/certDedup.js';
import { fetchStockV7Rows, parseStockV7Snapshot, planStockV7 } from '../src/feeds/stock-v7.js';

type Report = { lab: string; certNumber: string };
function readReports(path: string): Report[] {
  const value: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (!Array.isArray(value) || !value.every((row: Report | null) => row && typeof row.lab === 'string' &&
      typeof row.certNumber === 'string' && certKey(row))) throw new Error('Invalid grading report input');
  return value;
}

async function main(): Promise<void> {
  const [catalogPath, protectedPath, snapshotPath] = process.argv.slice(2);
  if (!catalogPath || !protectedPath) throw new Error('Provide the catalog and paid/reserved report snapshots');
  const catalog = readReports(catalogPath);
  if (!catalog.length) throw new Error('An empty catalog cannot be used for duplicate detection');
  const protectedReports = readReports(protectedPath);
  const imageHosts = new Set((process.env.STOCK_V7_MEDIA_HOSTS ?? '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean));
  if (!imageHosts.size) throw new Error('Configure the reviewed media hosts');
  const rows = snapshotPath ? parseStockV7Snapshot(JSON.parse(readFileSync(snapshotPath, 'utf8'))) : await fetchStockV7Rows();
  const plan = planStockV7(rows, catalog, protectedReports, imageHosts);
  const holdCounts: Record<string, number> = {};
  for (const hold of plan.holds) holdCounts[hold.reason] = (holdCounts[hold.reason] ?? 0) + 1;
  console.log(JSON.stringify({
    mode: 'read-only',
    fetched: rows.length,
    catalogReportRows: catalog.length,
    paidOrReservedReportRows: protectedReports.length,
    whiteCandidates: plan.candidates.filter(row => row.collection === 'white').length,
    fancyCandidates: plan.candidates.filter(row => row.collection === 'fancy').length,
    memoCandidates: plan.candidates.filter(row => row.memo).length,
    holds: holdCounts,
    warning: 'Candidates are not cleared for publication. Verify snapshot coverage, fresh stock, and each image.',
  }, null, 2));
}
main().catch(() => { console.error('New lab feed preflight failed. Check configuration and input formats.'); process.exitCode = 1; });
