import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { Liquid } from 'liquidjs';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

const customerFacing = [
  'snippets/welcome-popup.liquid',
  'snippets/welcome-offer-line.liquid',
  'sections/footer.liquid',
  'sections/newsletter.liquid',
  'sections/holiday-carousel.liquid',
  'sections/main-product.liquid',
  'layout/theme.liquid',
  'templates/index.json',
  'templates/page.creator-program.json',
  'config/settings_data.json',
  'emails/welcome.html',
  'assets/holiday-carousel.css',
];

const liquid = new Liquid({
  root: fileURLToPath(new URL('../../snippets/', import.meta.url)),
  extname: '.liquid',
});

describe('welcome discount is off the storefront', () => {
  const popup = read('snippets/welcome-popup.liquid');
  const footer = read('sections/footer.liquid');
  const newsletter = read('sections/newsletter.liquid');
  const settings = read('config/settings_data.json');
  const email = read('emails/welcome.html');
  const home = read('templates/index.json');
  const holiday = read('sections/holiday-carousel.liquid');

  it('does not name the retired code or the 10% jewelry offer', () => {
    for (const path of customerFacing) {
      const text = read(path);
      expect(text, path).not.toContain('LMNYWELCOME');
      expect(text, path).not.toMatch(/10% off jewelry/i);
      expect(text, path).not.toMatch(/Get the code/i);
      expect(text, path).not.toMatch(/Welcome offer/i);
      expect(text, path).not.toMatch(/first purchase/i);
    }
    for (const path of [
      'snippets/welcome-popup.liquid',
      'snippets/welcome-offer-line.liquid',
      'sections/footer.liquid',
      'sections/newsletter.liquid',
      'sections/holiday-carousel.liquid',
      'emails/welcome.html',
    ]) {
      expect(read(path), path).not.toMatch(/Diamond District/i);
    }
  });

  it('does not render the popup, floating tab, homepage link, or product line', () => {
    expect(read('layout/theme.liquid')).not.toContain("render 'welcome-popup'");
    expect(popup).not.toContain('LmWelcome');
    expect(popup).not.toContain('id="LmWelcomeTab"');
    expect(holiday).not.toContain('lm-holiday__offer');
    expect(holiday).not.toContain('welcome_offer');
    expect(home).not.toContain('welcome_offer');
    expect(read('assets/holiday-carousel.css')).not.toContain('lm-holiday__offer');
    expect(read('sections/main-product.liquid')).not.toContain('welcome-offer-line');
    expect(read('sections/main-product-diamond.liquid')).not.toContain('welcome-offer-line');
  });

  it('keeps the newsletter signup without promising a discount', () => {
    for (const text of [footer, newsletter]) {
      expect(text).toContain('Join the list');
      expect(text).toContain('New pieces and notes from Laura Milman New York.');
      expect(text).toContain('You are on the list.');
      expect(text).not.toMatch(/Midtown/i);
    }
    expect(settings).toContain('"signup_title": "Join the list"');
    expect(settings).toContain('New pieces and notes from Laura Milman New York.');
    expect(settings).toContain('You are on the list.');
    expect(footer).toContain("id: 'FooterSignup'");
    expect(footer).toContain('<button type="submit">Join</button>');
    expect(footer).toContain('name="contact[tags]" value="newsletter"');
    expect(footer).not.toContain('welcome10');
    expect(newsletter).toContain("default: 'Join'");
    expect(newsletter).not.toContain('welcome10');
    const signup = settings.slice(settings.indexOf('"signup_title"'), settings.indexOf('"popular-searches"'));
    expect(signup).toContain('"signup_title": "Join the list"');
    expect(signup).not.toMatch(/Midtown/i);
  });

  it('welcomes new subscribers by email without a discount code', () => {
    expect(email).toContain('You are on the list');
    expect(email).toContain('New York City');
    expect(email).toContain('https://www.lauramilman.com/collections/all');
    expect(email).not.toMatch(/Midtown/i);
    expect(email).not.toMatch(/code/i);
  });
});

describe('product-page welcome line renders nothing', () => {
  async function offerLine(product: Record<string, unknown>) {
    return liquid.renderFile('welcome-offer-line', {
      product: {
        type: 'Rings',
        title: 'Sample',
        handle: 'sample-jewel',
        vendor: 'Laura Milman New York',
        tags: [],
        collections: [{ handle: 'rings' }],
        ...product,
      },
      template: { suffix: '' },
      customer: { tags: [] },
    });
  }

  it('stays blank on jewelry, watches, and loose stones', async () => {
    for (const product of [
      { type: 'Rings', collections: [{ handle: 'rings' }] },
      { type: 'Rings', tags: ['high-jewelry'] },
      { type: 'Watch', title: 'Pre-Owned Rolex Datejust' },
      { type: 'Natural Diamond', handle: 'nd-100' },
    ]) {
      expect((await offerLine(product)).trim()).toBe('');
    }
  });
});

describe('hero images alongside the retired welcome offer', () => {
  it('keeps the holiday image settings and the other homepage, shop, and lab-grown hero images', () => {
    const home = read('templates/index.json');
    expect(home).toContain('"image_asset": "holiday-gifts-diamonds-desktop.webp"');
    expect(home).toContain('"mobile_image_asset": "holiday-gifts-diamonds-mobile.webp"');
    expect(home).toContain('"image_asset": "holiday-gifts-engagement-desktop.webp"');
    expect(home).toContain('"mobile_image_asset": "holiday-gifts-engagement-mobile.webp"');
    const hero = read('sections/lmh-split-hero.liquid');
    const meet = read('sections/lmh-meet.liquid');
    expect(hero).toContain('"id": "image"');
    expect(hero).toContain('"id": "mobile_image"');
    expect(hero).toContain('block.settings.mobile_image_asset');
    expect(meet).toContain('"id": "image"');
    expect(meet).toContain('"id": "mobile_image"');
    expect(meet).toContain("images['laura-milman-portrait.jpg']");
    expect(read('templates/page.shop.json')).toContain('"background_image": "shopify://shop_images/lmny-hero-silk-espresso-wine.png"');
    const lab = read('templates/collection.lab-grown.json');
    expect(lab).toContain('"type": "lab-grown-hero"');
    expect(lab).not.toMatch(/"image"|background_image|image_asset/);
  });
});
