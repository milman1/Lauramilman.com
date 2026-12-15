import { chromium } from 'playwright';
import { Liquid } from 'liquidjs';
import fs from 'node:fs';
import assert from 'node:assert/strict';

const root = new URL('../../../', import.meta.url).pathname;
const read = p => fs.readFileSync(root + p, 'utf8');
const copy = JSON.parse(read('locales/en.default.json').replace(/^\s*\/\*[\s\S]*?\*\//, ''));
const liquid = new Liquid({ root: root + 'snippets', extname: '.liquid' });
for (const tag of ['doc', 'schema']) {
  liquid.registerTag(tag, {
    parse(token, tokens) { while (tokens.length && tokens.shift().name !== 'end' + tag) {} },
    render() { return ''; }
  });
}
liquid.registerTag('stylesheet', {
  parse(token, tokens) {
    this.css = [];
    while (tokens.length) {
      const next = tokens.shift();
      if (next.name === 'endstylesheet') break;
      this.css.push(next.getText());
    }
  },
  render() { return '<style>' + this.css.join('') + '</style>'; }
});
liquid.registerTag('form', {
  parse(token, tokens) {
    this.formId = token.args.match(/\bid:\s*'([^']+)'/)?.[1] || '';
    this.templates = [];
    const stream = this.liquid.parser.parseStream(tokens).on('tag:endform', () => stream.stop()).on('template', t => this.templates.push(t));
    stream.start();
  },
  *render(ctx, emitter) {
    emitter.write('<form id="' + this.formId + '" action="/contact" method="post">');
    yield this.liquid.renderer.renderTemplates(this.templates, ctx, emitter);
    emitter.write('</form>');
  }
});
liquid.registerFilter('t', (key, ...args) => {
  let s = key.split('.').reduce((o, k) => o?.[k], copy) || key;
  for (const [k, v] of args) s = s.replaceAll('{{ ' + k + ' }}', v);
  return s;
});
liquid.registerFilter('json', v => JSON.stringify(v));

const sectionCss = read('sections/main-product.liquid');
const cssStart = sectionCss.indexOf('.pdp-client-help {');
const cssEnd = sectionCss.indexOf('.product-info--compact-purchase .product-specs');
assert.ok(cssStart > 0 && cssEnd > cssStart, 'product page button CSS is present');
const clientCss = sectionCss.slice(cssStart, cssEnd);

const ring = {
  id: 42,
  handle: 'oval-solitaire-ring',
  url: '/products/oval-solitaire-ring',
  title: 'Oval Solitaire Diamond Ring',
  type: 'Rings',
  vendor: 'Laura Milman New York',
  available: true,
  tags: ['lab-grown'],
  variants: [{ id: 420, available: true, sku: 'RING-1', price: 240000 }]
};
ring.selected_or_first_available_variant = ring.variants[0];

const ctx = { product: ring, section: { id: 'jewelry' }, shop: { url: 'https://lmny.test' }, settings: {} };
const booking = await liquid.parseAndRender(read('snippets/product-appointment-links.liquid'), ctx);
const ask = await liquid.parseAndRender(read('snippets/product-inquiry.liquid'), { ...ctx, compact: true });
assert.match(booking, /hello-lauramilman\/virtual-meeting\?a1=/);
assert.doesNotMatch(booking + ask, /FaceTime|30min/);
const html = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0;font-family:Georgia,serif;background:#faf6f0;color:#2c1810}main{max-width:520px;margin:0 auto;padding:24px 16px}' + clientCss + '</style></head><body><main><section class="pdp-client-help"><h2>Meet Laura</h2><p>See this piece up close.</p><div class="pdp-client-actions" id="PdpInquire">' + booking + ask + '</div></section></main><script src="/assets/theme.js"></script></body></html>';

const browser = await chromium.launch({ executablePath: process.env.LMNY_TEST_CHROMIUM || undefined, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const out = process.env.LMNY_DIAMOND_PREVIEW;
for (const width of [1440, 390, 320]) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  page.on('pageerror', e => { throw e; });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/assets/theme.js') return route.fulfill({ contentType: 'text/javascript', body: read('assets/theme.js') });
    if (url.hostname === 'calendly.com') return route.fulfill({ contentType: 'text/html', body: '<h1>Calendly booking</h1>' });
    return route.fulfill({ contentType: 'text/html', body: html });
  });
  await page.goto('https://lmny.test/products/oval-solitaire-ring');
  const bookingLink = page.locator('.product-appointment-links a');
  const askLink = page.getByRole('link', { name: 'Ask about this piece' });
  assert.equal(await bookingLink.count(), 1);
  assert.equal(await askLink.count(), 1);
  const fit = await bookingLink.evaluate(link => ({
    text: link.innerText.replace(/\s+/g, ' ').trim(),
    href: link.href,
    overflows: link.scrollWidth > link.clientWidth + 1
  }));
  assert.equal(fit.text, 'Book an Appointment: In Person or Virtual');
  assert.equal(fit.overflows, false, 'booking label is clipped at ' + width);
  const href = new URL(fit.href);
  assert.equal(href.origin + href.pathname, 'https://calendly.com/hello-lauramilman/virtual-meeting');
  assert.match(href.searchParams.get('a1'), /Oval Solitaire Diamond Ring/);
  assert.equal(await askLink.isVisible(), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  const bookingBox = await bookingLink.boundingBox();
  const askBox = await askLink.boundingBox();
  if (width >= 750) assert.ok(Math.abs(bookingBox.y - askBox.y) < 2, 'booking and ask sit on one row');
  else assert.ok(askBox.y > bookingBox.y + 20, 'booking and ask stack on a narrow screen');
  if (out) await page.locator('.pdp-client-help').screenshot({ path: out + '/jewelry-' + width + '.png' });
  await bookingLink.click();
  const dialog = page.locator('.pdp-dialog--booking');
  assert.equal((await dialog.getByRole('heading').innerText()).replace(/\s+/g, ' ').trim(), 'Book an Appointment: In Person or Virtual');
  const frame = new URL(await dialog.locator('iframe').getAttribute('src'));
  assert.equal(frame.searchParams.get('embed_type'), 'Inline');
  assert.match(frame.searchParams.get('a1'), /Oval Solitaire Diamond Ring/);
  await page.close();
}
await browser.close();
console.log('PASS jewelry product page shows the appointment and Ask about this piece at 1440, 390, and 320.');
