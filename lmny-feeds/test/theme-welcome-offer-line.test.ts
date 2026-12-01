import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { Liquid } from 'liquidjs';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

const WELCOME_RESUME_MS = Date.UTC(2026, 11, 2, 5, 0, 0);

type Product = {
  type?: string;
  title?: string;
  handle?: string;
  vendor?: string;
  tags?: string[];
  collections?: Array<{ handle: string }>;
};

const liquid = new Liquid({
  root: fileURLToPath(new URL('../../snippets/', import.meta.url)),
  extname: '.liquid',
});
liquid.registerTag('doc', {
  parse(_tag: unknown, remain: { shift: () => { name?: string } | undefined }) {
    let token: { name?: string } | undefined;
    while ((token = remain.shift())) if (token.name === 'enddoc') break;
  },
  render() {
    return '';
  },
});

async function offerLine(product: Product, extra: { suffix?: string; customerTags?: string[] } = {}) {
  return liquid.renderFile('welcome-offer-line', {
    product: {
      type: '',
      title: 'Sample',
      handle: 'sample-jewel',
      vendor: 'Laura Milman New York',
      tags: [],
      collections: [],
      ...product,
    },
    template: { suffix: extra.suffix ?? '' },
    customer: { tags: extra.customerTags ?? [] },
  });
}

function showsOffer(html: string) {
  expect(html).toContain('data-welcome-line');
  expect(html).toContain('hidden');
  expect(html).toContain('10% off jewelry');
  expect(html).toContain('LMNYWELCOME');
  expect(html).toContain('Excludes watches and loose stones.');
  expect(html).toContain('High jewelry and vintage included.');
}

function hidesOffer(html: string) {
  expect(html).not.toContain('lm-offer-line');
  expect(html).not.toContain('LMNYWELCOME');
  expect(html).not.toContain('10% off jewelry');
}

describe('welcome offer resumes after Black Friday', () => {
  const popup = read('snippets/welcome-popup.liquid');
  const footer = read('sections/footer.liquid');
  const newsletter = read('sections/newsletter.liquid');
  const settings = read('config/settings_data.json');
  const email = read('emails/welcome.html');

  it('resumes at 12:00 AM New York time on 2 December 2026, one second after LMNY20 ends', () => {
    expect(new Date(WELCOME_RESUME_MS).toISOString()).toBe('2026-12-02T05:00:00.000Z');
    expect(WELCOME_RESUME_MS).toBe(Date.UTC(2026, 11, 2, 4, 59, 59) + 1000);
    expect(popup).toContain('var PAUSED_UNTIL = Date.UTC(2026, 11, 2, 5, 0, 0);');
    expect(popup).not.toContain('WELCOME_OFFER_ENABLED');
    const pause = popup.indexOf('if (Date.now() < PAUSED_UNTIL) return;');
    expect(pause).toBeGreaterThan(-1);
    for (const later of [
      'el.hidden = false',
      'function open()',
      'setTimeout(function () { whenNavClosed(open); }, 20000);',
      'showTab(true);',
    ]) {
      expect(popup.indexOf(later)).toBeGreaterThan(pause);
    }
    expect(popup.indexOf("querySelectorAll('[data-welcome-pending]')")).toBeGreaterThan(pause);
  });

  it('states 10% off jewelry with LMNYWELCOME and the exclusions', () => {
    for (const text of [popup, footer, newsletter, settings, email]) {
      expect(text).toContain('10% off jewelry');
      expect(text).toContain('LMNYWELCOME');
      expect(text).toContain('Excludes watches and loose stones.');
      expect(text).toContain('High jewelry and vintage included.');
      expect(text).not.toMatch(/Diamond District/i);
    }
    for (const text of [popup, footer, newsletter, email]) {
      expect(text).not.toMatch(/Midtown/i);
    }
    const signup = settings.slice(settings.indexOf('"signup_title"'), settings.indexOf('"popular-searches"'));
    expect(signup).not.toMatch(/Midtown/i);
    expect(signup).toContain('Code LMNYWELCOME at checkout.');
    expect(popup).toContain('id="LmWelcomeTab"');
    expect(popup).toContain('10% off jewelry</button>');
    expect(email).toContain('30-day returns on eligible jewelry');
    expect(footer).toContain('data-welcome-pending');
    expect(footer).toContain('data-welcome-line hidden');
    expect(newsletter).toContain('data-welcome-pending');
  });
});

describe('product-page welcome offer eligibility', () => {
  it('shows on jewelry, high jewelry, and vintage, still hidden until the schedule', async () => {
    showsOffer(await offerLine({ type: 'Rings', collections: [{ handle: 'rings' }] }));
    showsOffer(await offerLine({ type: 'Rings', tags: ['high-jewelry'] }));
    showsOffer(await offerLine({ type: 'High Jewelry', title: 'Important necklace' }));
    showsOffer(await offerLine({ type: 'Rings', tags: ['vintage'] }));
    showsOffer(await offerLine({ type: 'Jewelry', collections: [{ handle: 'estate-jewelry' }] }));
    showsOffer(await offerLine({ type: 'Necklaces', collections: [{ handle: 'high-jewelry-necklaces' }] }));
    showsOffer(await offerLine({ type: 'Bracelets', collections: [{ handle: 'chains' }] }));
  });

  it('hides watches, including vintage and high-jewelry watches', async () => {
    hidesOffer(await offerLine({ type: 'Watch', title: 'Pre-Owned Rolex Datejust', tags: ['pre-owned', 'vintage'], collections: [{ handle: 'estate-jewelry' }] }));
    hidesOffer(await offerLine({ type: 'Jewelry', vendor: 'Rolex', title: 'Datejust', collections: [{ handle: 'rings' }] }));
    hidesOffer(await offerLine({ type: 'Rings', handle: 'w-1001', collections: [{ handle: 'rings' }] }));
    hidesOffer(await offerLine({ type: 'Jewelry', collections: [{ handle: 'time-pieces' }, { handle: 'rings' }] }));
  });

  it('hides loose stones even when a jewelry collection is also present', async () => {
    hidesOffer(await offerLine({ type: 'Natural Diamond', handle: 'nd-100', collections: [{ handle: 'rings' }] }));
    hidesOffer(await offerLine({ type: 'Lab-Grown Diamond', handle: 'lg-100', tags: ['lmny-feed'], collections: [{ handle: 'lab-grown-diamond-jewelry' }] }));
    hidesOffer(await offerLine({ type: 'Lab-Grown Diamond', handle: 'lg-color-bd-100', tags: ['colored-stone-feed'], collections: [{ handle: 'fancy-pink-diamonds' }] }));
    hidesOffer(await offerLine({ type: 'Gemstone', handle: 'loose-emerald', title: 'Loose emerald' }));
    hidesOffer(await offerLine({ type: 'Loose Gemstone', handle: 'sapphire-stone' }));
    hidesOffer(await offerLine({ type: 'Rings', collections: [{ handle: 'natural-diamonds' }] }));
    hidesOffer(await offerLine({ type: 'Rings', collections: [{ handle: 'lab-grown-diamonds' }] }));
    hidesOffer(await offerLine({ type: 'Rings', collections: [{ handle: 'colored-lab-grown-diamonds' }] }));
    hidesOffer(await offerLine({ type: 'Rings', handle: 'sample-ring' }, { suffix: 'diamond' }));
    hidesOffer(await offerLine({ type: 'Rings', collections: [{ handle: 'rings' }] }, { customerTags: ['welcome10'] }));
  });

  it('is rendered on jewelry product pages only, not loose-stone pages', () => {
    expect(read('sections/main-product.liquid')).toContain("render 'welcome-offer-line', product: product");
    expect(read('sections/main-product-diamond.liquid')).not.toContain('welcome-offer-line');
  });
});

describe('hero images stay as they are', () => {
  it('does not change homepage, shop, or lab-grown hero images', () => {
    const home = read('templates/index.json');
    expect(home).toContain('"image_asset": "home-hero-ring.webp"');
    expect(home).toContain('"image_alt": "Woman in an ivory blazer wearing a diamond tennis necklace and solitaire ring"');
    expect(read('templates/page.shop.json')).toContain('"background_image": "shopify://shop_images/lmny-hero-silk-espresso-wine.png"');
    const lab = read('templates/collection.lab-grown.json');
    expect(lab).toContain('"type": "lab-grown-hero"');
    expect(lab).not.toMatch(/"image"|background_image|image_asset/);
  });
});
