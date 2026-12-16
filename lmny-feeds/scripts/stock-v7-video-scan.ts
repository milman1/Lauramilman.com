import { fetchStockV7Rows } from '../src/feeds/stock-v7.js';

/** Prints field names and counts only. Never prints URLs, costs, or stock numbers. */
async function main(): Promise<void> {
  const rows = await fetchStockV7Rows();
  const nonempty: Record<string, number> = {};
  const videoish: Record<string, number> = {};
  for (const row of rows) {
    for (const [key, value] of Object.entries(row)) {
      const text = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
      if (!text || text === '0' || text === '-') continue;
      nonempty[key] = (nonempty[key] ?? 0) + 1;
      const probe = `${key} ${text.slice(0, 40)}`;
      if (/video|360|mp4|webm|v360|movie|viewer|htmlfile/i.test(probe)) videoish[key] = (videoish[key] ?? 0) + 1;
    }
  }
  console.log(JSON.stringify({ rows: rows.length, keys: Object.keys(nonempty).sort(), videoish }));
}

main().catch(() => {
  console.error('Video field scan failed.');
  process.exitCode = 1;
});
