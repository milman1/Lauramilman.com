import { existsSync, readFileSync } from 'node:fs';
import { Liquid } from 'liquidjs';
import { chromium } from 'playwright';
import { expect, it } from 'vitest';

const theme = (path: string) => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');

it.skipIf(!existsSync(chromium.executablePath()))('shows all six uncommon cut images at desktop and phone widths', async () => {
  const liquid = new Liquid();
  liquid.registerFilter('asset_url', name => 'https://theme.test/assets/' + name);
  const html = liquid.parseAndRenderSync(theme('snippets/uncommon-diamonds.liquid'), {
    routes: { root_url: '/', collections_url: '/collections' }
  });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route('https://theme.test/assets/*', route => route.fulfill({
      contentType: 'image/svg+xml',
      body: theme(new URL(route.request().url()).pathname.slice(1))
    }));
    for (const [width, columns] of [[1440, 6], [768, 3], [390, 2], [320, 2]] as const) {
      await page.setViewportSize({ width, height: 1400 });
      await page.setContent('<style>body{margin:0}' + theme('assets/lmny-home.css') + '</style>' + html);
      const tiles = page.locator('.lm-uncommon__cuts img');
      expect(await tiles.count()).toBe(6);
      const positions = await tiles.evaluateAll(async images => Promise.all(images.map(async el => {
        const img = el as HTMLImageElement;
        await img.decode();
        const rect = img.getBoundingClientRect();
        return { x: rect.x, width: rect.width, height: rect.height, src: img.src };
      })));
      expect(new Set(positions.map(p => p.src)).size).toBe(6);
      expect(new Set(positions.map(p => p.x)).size).toBe(columns);
      expect(positions.every(p => p.width > 100 && Math.abs(p.height - p.width) < 1)).toBe(true);
      expect(await page.evaluate(() => document.body.scrollWidth)).toBe(width);
    }
  } finally {
    await browser.close();
  }
}, 30000);
