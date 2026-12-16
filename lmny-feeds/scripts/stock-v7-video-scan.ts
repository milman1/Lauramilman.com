import { fetchStockV7Rows } from '../src/feeds/stock-v7.js';

function videoShape(value: string): string {
  const text = value.trim();
  if (!text || text === '0' || text === '-') return 'empty';
  if (/^https:\/\//i.test(text)) return /\s/.test(text) ? 'https-space' : 'https';
  if (/^http:\/\//i.test(text)) return 'http';
  if (text.startsWith('//')) return 'protocol-relative';
  if (/<iframe|src\s*=/i.test(text)) return 'html-embed';
  if (/^[\w.-]+\.[a-z]{2,}\//i.test(text)) return 'bare-host';
  if (text.length < 12) return 'short';
  return 'other';
}

/** Prints field names and video-link shape counts only. Never prints URLs, costs, or stock numbers. */
async function main(): Promise<void> {
  const rows = await fetchStockV7Rows();
  const nonempty: Record<string, number> = {};
  const videoish: Record<string, number> = {};
  const videoShapes: Record<string, number> = {};
  const flagByShape: Record<string, number> = {};
  for (const row of rows) {
    const video = typeof row.Video_url === 'string' || typeof row.Video_url === 'number' ? String(row.Video_url) : '';
    const shape = videoShape(video);
    videoShapes[shape] = (videoShapes[shape] ?? 0) + 1;
    const flag = typeof row.Is_VedioExist === 'string' || typeof row.Is_VedioExist === 'number' || typeof row.Is_VedioExist === 'boolean'
      ? String(row.Is_VedioExist).trim().toLowerCase()
      : 'missing';
    const pair = `${flag}:${shape}`;
    flagByShape[pair] = (flagByShape[pair] ?? 0) + 1;
    for (const [key, value] of Object.entries(row)) {
      const text = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
      if (!text || text === '0' || text === '-') continue;
      nonempty[key] = (nonempty[key] ?? 0) + 1;
      const probe = `${key} ${text.slice(0, 40)}`;
      if (/video|360|mp4|webm|v360|movie|viewer|htmlfile/i.test(probe)) videoish[key] = (videoish[key] ?? 0) + 1;
    }
  }
  console.log(JSON.stringify({ rows: rows.length, videoShapes, flagByShape, videoish }));
}

main().catch(() => {
  console.error('Video field scan failed.');
  process.exitCode = 1;
});
