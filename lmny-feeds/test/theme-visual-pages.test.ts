import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

function themeFile(path: string): string {
  return readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
}

describe('homepage: where to begin is picture-led', () => {
  const start = themeFile('sections/ring-builder-start.liquid');

  it('uses the homepage tile pattern: one picture per path, serif title, gold links', () => {
    expect(start).toContain('class="lmh lmh-split rbs"');
    expect(start).toContain('class="lmh-split__media rbs__case"');
    expect(start).toContain('data-rbs-stones');
    expect(start).toContain('class="lmh-split__label">Start with a diamond<');
    expect(start).toContain('class="lmh-split__label">Start with a setting<');
    for (const removed of ['rbs__note', 'rbs__count', 'rbs__pill', 'rbs__card', 'Certified, priced stone by stone', 'Choose a stone, then set it in a ring']) {
      expect(start).not.toContain(removed);
    }
    // Links, not sentences: lab-grown, natural, by shape, and See all.
    expect(start).toContain('>Lab-grown {% render \'lmh-arrow\' %}</a>');
    expect(start).toContain('>Natural {% render \'lmh-arrow\' %}</a>');
    expect(start).toContain('>By shape {% render \'lmh-arrow\' %}</a>');
    expect(start).toContain('See all {{ total }} setting');
  });

  it('shows the stones small and uncropped on navy, never a stand-in picture', () => {
    // The stone cells are live inventory photos; until they load, a shape icon.
    expect(start).not.toContain("render 'lmh-img'");
    expect(start).not.toMatch(/\.webp|\.jpg|'[a-z-]+\.(png|svg)' \| asset_url/);
    expect(start).toContain("render 'diamond-shape-icon'");
    expect(start).toContain("'Round,Oval,Pear' | split: ','");
    expect(start).toContain('background: var(--lmh-navy)');
    expect(start).toContain('.rbs .rbs__stone { flex: 0 0 27%;');
    // One in-stock lab-grown stone per shape, linking to that stone's own page.
    expect(start).toContain('kind=lab&shapes=');
    expect(start).toContain("cell.setAttribute('href', '/products/' + handle)");
    expect(start).toContain("/^https:/.test(list[i].image_urls[0]");
  });

  it('uses the approved diamonds-first gallery only on the homepage', () => {
    const home = themeFile('templates/index.json');
    expect(home).toContain('"type": "home-ring-gallery"');
    expect(home).toContain('"title": "Make it yours."');
    expect(home).toContain('"subtitle": "Start with the stone or the ring."');
    expect(home).toMatch(/"booking_note": "(?:In person in New York City or by FaceTime|Private viewings in New York City or by video call)\."/);
    expect(home).toContain('"booking_label": "Book a Private Viewing"');
    expect(home).toContain('"booking_url": "https://calendly.com/hello-lauramilman/virtual-meeting"');
    expect(home).not.toContain('30min');
    const gallery = themeFile('sections/home-ring-gallery.liquid');
    expect(gallery).toContain('target="_blank" rel="noopener"');
    expect(gallery).toContain('https://calendly.com/hello-lauramilman/virtual-meeting');
    expect(gallery).not.toContain('30min');
    expect(gallery).toContain('Book a Private Viewing');
    expect(gallery).not.toMatch(/Diamond District|showroom/i);
  });

  it('leads with diamond search and keeps the redesigned shopping journeys accessible', () => {
    const home = JSON.parse(themeFile('templates/index.json').replace(/\/\*[\s\S]*?\*\//g, ''));
    const sequence = ['hero', 'trust-strip', 'ring-builder', 'prices', 'cuts', 'studio', 'house', 'laura', 'signed', 'begin', 'edit', 'selects', 'reviews'];
    expect(home.order.filter((id: string) => sequence.includes(id))).toEqual(sequence);
    expect(new Set(home.order).size).toBe(home.order.length);
    for (const id of home.order) expect(home.sections[id]?.type).toBeTruthy();
    const house = home.sections.house;
    const tiles = house.block_order.map((id: string) => house.blocks[id].settings);
    expect(tiles.map((t: {link: string}) => t.link)).toEqual([
      '/#find-a-diamond', '/collections/finished-engagement-rings', '/collections/ring-settings',
      '/collections/wedding-bands', '/collections/lab-grown-diamond-jewelry', '/collections/everyday-jewelry',
      '/collections/estate-jewelry', '/collections/time-pieces',
    ]);
    for (const tile of tiles) expect(tile.image_asset || tile.image || tile.product).toBeTruthy();
    expect(home.sections.studio.settings.link).toBe('/pages/ring-builder?view=ring-studio&from=home');
    expect(JSON.stringify(home)).not.toContain('/#home-diamond-edit');
    const carousel = themeFile('sections/holiday-carousel.liquid');
    expect(carousel).toContain('data-home-hero-action="loose_diamonds"');
    expect(carousel).toContain('data-home-hero-action="build_ring"');
  });
});

describe('lab-grown diamond pages: pictures first, text on request', () => {
  const guide = themeFile('snippets/diamond-visual-guide.liquid');
  const longform = themeFile('snippets/collection-longform.liquid');
  const filter = themeFile('sections/diamond-filter.liquid');

  it('draws the four Cs and states only what the written guide already says', () => {
    for (const caption of ['IGI or GIA graded', 'Live price on every stone', 'Photos, most with video', 'Free insured US shipping']) {
      expect(guide).toContain(caption);
    }
    for (const c of ['Cut', 'Color', 'Clarity', 'Carat']) expect(guide).toContain(`<h3>${c}</h3>`);
    expect(guide).toContain('Excellent or Ideal on rounds');
    expect(guide).toContain('D&ndash;F icy white, G&ndash;H white once set');
    expect(guide).toContain('VS1&ndash;VS2 usually clean to the eye');
    expect(guide).toContain('Weight, not size. Compare mm');
    // Nothing the guide does not say: no prices, no supplier, no hype.
    expect(guide).not.toMatch(/\$\d|dnalinks|belgium|royal ?chain|stunning|breathtaking/i);
  });

  it('shows the pictures above the written guide, on the same pages as before', () => {
    const block = filter.slice(filter.indexOf("collection.handle == 'lab-grown-diamonds' or is_landing"));
    expect(block.indexOf("render 'diamond-visual-guide'")).toBeGreaterThan(-1);
    expect(block.indexOf("render 'diamond-visual-guide'")).toBeLessThan(block.indexOf("render 'collection-longform'"));
    expect(block).toContain("render 'collection-longform', collection: collection, accordion: true");
  });

  it('turns each guide heading into a closed section but keeps it a real heading', () => {
    expect(longform).toContain("guide_html | split: '<h2>'");
    expect(longform).toContain('<details class="lm-longform__sec">');
    expect(longform).toContain('<summary><h2 class="lm-longform__sec-title">{{ pair[0] }}</h2></summary>');
    // The section body is rendered, not dropped, so the words stay in the page.
    expect(longform).toContain('{{ section_body }}');
  });

  it('leaves the guide as it was everywhere that does not ask for accordions', () => {
    expect(longform).toContain("{% if forloop.first and accordion == blank %} open{% endif %}");
    expect(longform).toContain('<div class="lm-longform__body">{{ guide_html }}</div>');
    expect(longform).toContain('"@type": "FAQPage"');
  });

  it('keeps the popular searches on one swipeable row on phones', () => {
    const links = themeFile('snippets/lab-landing-links.liquid');
    expect(links).toContain('flex-wrap: nowrap; overflow-x: auto');
  });
});

describe('private-client consultation form', () => {
  const section = themeFile('sections/private-client.liquid');

  it('keeps the native inquiry and optional phone separate from marketing signup', () => {
    const form = section.match(/{%- form 'contact'[^\n]+id: 'LmConsultContact'[^\n]*-%}([\s\S]*?){%- endform -%}/)?.[1];
    expect(form).toBeDefined();
    expect(form).toContain('name="contact[email]"');
    expect(form).toMatch(/<input[^>]+name="contact\[phone\]"[^>]*>/);
    expect(form?.match(/<input[^>]+name="contact\[phone\]"[^>]*>/)?.[0]).not.toMatch(/\brequired\b/);
    expect(form).toContain('name="contact[viewing]"');
    expect(form).toContain('name="contact[body]"');
    expect(section).not.toMatch(/form\s+'customer'|LmConsultCustomer|contact\[accepts_marketing\]/);
  });

  it('records only the analytics marker on submit without taking over native delivery', () => {
    const onSubmit = section.match(/contact\.addEventListener\('submit', function \(\) \{([\s\S]*?)\n    \}\);/)?.[1];
    expect(onSubmit).toBeDefined();
    expect(onSubmit).toContain('analyticsProcessingAllowed');
    expect(onSubmit).toContain('sessionStorage.setItem');
    expect(onSubmit).not.toMatch(/fetch\(|FormData|requestSubmit|preventDefault|\.submit\(/);
    expect(section).toContain("track('private_viewing_submitted')");
  });
});

describe('homepage bridal and gift thumbnails', () => {
  it('keeps bridal settings curated and distinct from finished-ring shopping', () => {
    const home = JSON.parse(themeFile('templates/index.json').replace(/\/\*[\s\S]*?\*\//g, ''));
    const gallery = home.sections['ring-builder'];
    const rings: string[] = [...gallery.settings.rings, ...gallery.settings.additional_rings];
    expect(rings.length).toBeGreaterThanOrEqual(8);
    expect(new Set(rings).size).toBe(rings.length);
    expect(rings.every(handle => handle.includes('engagement-ring-setting'))).toBe(true);
    expect(JSON.stringify(gallery)).not.toMatch(/alyce|skylab/i);
    const begin = home.sections.begin;
    const paths = begin.block_order.map((id: string) => begin.blocks[id].settings);
    expect(paths.map((p: {link: string}) => p.link)).toEqual([
      '/pages/ring-builder?start=diamond',
      '/pages/ring-builder?start=setting',
      '/collections/finished-engagement-rings',
    ]);
    for (const path of paths) expect(path.image || path.image_asset || path.product).toBeTruthy();
    expect(paths[2].text).toContain('Center diamond included');
  });

  it('uses the white-background photo only for the sapphire band in the women’s carousel', () => {
    const carousel = themeFile('sections/lmh-catalog-carousel.liquid');
    const card = themeFile('snippets/lmh-card.liquid');
    expect(carousel).toContain("section.id contains '__womens-wedding-bands' and block.settings.product.handle == 'channel-set-sapphire-in-diamond-stackable-band'");
    expect(carousel).toContain("assign card_image_asset = 'lmny-sapphire-band-white.webp'");
    expect(card).toContain('card_image_asset | asset_url');
    expect(card).toContain('card_product.featured_image | image_url');
  });

  it('shows the full Push Gifts image on mobile without changing other gift tiles', () => {
    expect(themeFile('sections/lmh-split-tiles.liquid')).toContain("section.id contains '__gifts-by-occasion' and tile_collection.handle == 'lab-grown-pendants'");
    expect(themeFile('assets/lmny-home.css')).toMatch(/\.lmh-split__media--show-whole-mobile img\s*\{\s*object-fit:\s*contain;/);
  });
});

describe('finished jewelry discovery', () => {
  it('surfaces the occasion edit and places complementary pieces before reviews', () => {
    const header = themeFile('sections/header.liquid');
    expect(header).toContain("collections['gifts-by-occasion'].url");
    const main = themeFile('sections/main-product.liquid');
    const cards = main.indexOf("render 'jewelry-pairings'");
    expect(cards).toBeGreaterThan(main.indexOf('<!-- /product-page -->'));
    expect(cards).toBeLessThan(main.indexOf("render 'store-reviews', mode: 'section'"));
    const fallback = themeFile('sections/product-recommendations.liquid');
    expect(fallback).toContain('has_pairings == blank');
  });
});
