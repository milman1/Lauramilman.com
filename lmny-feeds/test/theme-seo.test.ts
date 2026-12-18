import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Liquid } from 'liquidjs';
import { describe, expect, it } from 'vitest';

function themeFile(path: string): string {
  return readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
}

describe('theme SEO integration', () => {
  it.each([
    ['Vintage-Style Ring', undefined, [], undefined],
    ['Vintage—Inspired Brooch', undefined, [], undefined],
    ['Vintage-Inspired Pendant', 'New ', [], 'NewCondition'],
    ['Vintage Style Brooch', 'Used - Excellent', [], 'UsedCondition'],
    ['Vintage Style Brooch', 'Pre Owned', [], 'UsedCondition'],
    ['Vintage Style Brooch', 'Unused', [], undefined],
    ['Vintage Style Brooch', undefined, ['Pre-Owned'], 'UsedCondition'],
    ['Pre-Owned Vintage Style Ring', undefined, [], 'UsedCondition'],
    ['Signed Estate Brooch', 'Pre-Owned', [], 'UsedCondition'],
    ['Gold Band', 'New', [], 'NewCondition'],
  ])('renders condition based on the product record for %s', async (title, condition, tags, expected) => {
    const liquid = new Liquid({
      root: fileURLToPath(new URL('../../snippets/', import.meta.url)),
      extname: '.liquid',
    });
    liquid.registerFilter('json', (value) => JSON.stringify(value ?? null));
    const variant = { sku: 'TEST-1', url: '/products/sample?variant=1', price: 50000, available: true };
    const template = themeFile('snippets/structured-data-product.liquid').replace(/{% doc %}[\s\S]*?{% enddoc %}/, '');
    const html = await liquid.parseAndRender(template, {
      canonical_url: 'https://example.com/products/sample',
      shop: { url: 'https://example.com', name: 'LMNY', currency: 'USD' },
      current_variant: variant,
      product: {
        title, description: 'Test piece', images: [], type: 'Jewelry', tags,
        collections: [], variants: [variant], metafields: { custom: { condition: { value: condition } } },
      },
    });
    const productBlock = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    const product = JSON.parse(productBlock?.[1] ?? '');
    const schemaCondition = expected && `https://schema.org/${expected}`;
    expect(product.itemCondition).toBe(schemaCondition);
    expect(product.offers[0].itemCondition).toBe(schemaCondition);
    expect(product.offers[0].price).toBe(500);
  });

  it('renders shared Product and BreadcrumbList schema on every PDP', () => {
    const standard = themeFile('sections/main-product.liquid');
    const diamond = themeFile('sections/main-product-diamond.liquid');
    const schema = themeFile('snippets/structured-data-product.liquid');

    expect(standard).toContain("render 'structured-data-product'");
    expect(diamond).toContain("render 'structured-data-product'");
    expect(schema).toContain('"@type": "Product"');
    expect(schema).toContain('"@type": "BreadcrumbList"');
    expect(schema).toContain('product.vendor');
    expect(schema).toContain('"itemCondition"');
    expect(schema).toContain('https://schema.org/UsedCondition');
  });

  it('links only published diamond guides on relevant collections', async () => {
    const liquid = new Liquid();
    const source = themeFile('snippets/lm-shopping-guides.liquid').split('{% stylesheet %}')[0];
    const pages = {
      'lab-grown-vs-natural-diamonds': { published_at: '2026-12-18', url: '/pages/lab-grown-vs-natural-diamonds', title: 'Lab & natural' },
      'vs1-vs-vs2-diamond-clarity': { url: '/pages/draft', title: 'Draft' },
    };
    const render = (handle: string) => liquid.parseAndRender(source, { collection: { handle }, pages });
    const html = await render('lab-grown-diamonds');
    expect(html).toContain('href="/pages/lab-grown-vs-natural-diamonds"');
    expect(html).toContain('Lab &amp; natural');
    expect(html).not.toContain('/pages/draft');
    expect((await render('estate-jewelry')).trim()).toBe('');
  });

  it('propagates optimized homepage metadata to social tags', () => {
    const layout = themeFile('layout/theme.liquid');
    const meta = themeFile('snippets/meta-tags.liquid');

    expect(layout).toContain('Diamonds & Custom Engagement Rings | Laura Milman New York');
    expect(layout).toContain('Compare lab-grown and natural diamonds, design an engagement ring or explore vintage jewelry.');
    expect(layout).toContain('suppress_shop_suffix');
    expect(layout).toContain("when 'david-webb'");
    expect(layout).toContain('Lab-Grown Jewelry | Laura Milman');
    expect(layout).toContain("request.page_type == 'collection' and seo_meta_description == blank");
    expect(layout).toContain("request.page_type == 'article' and seo_meta_description.size > 180");
    expect(layout).toContain("render 'meta-tags', meta_title: seo_social_title, meta_description: seo_meta_description");
    expect(meta).toContain('meta_description | default: page_description');
    expect(meta).toContain('twitter:description');
  });

  it('adds collection, website, organization, and article entity signals', () => {
    const layout = themeFile('layout/theme.liquid');
    const collection = themeFile('sections/main-collection.liquid');
    const diamondCollection = themeFile('sections/diamond-filter.liquid');
    const article = themeFile('sections/main-article.liquid');
    const collectionSchema = themeFile('snippets/structured-data-collection.liquid');

    expect(layout).toContain('"@type": "WebSite"');
    expect(layout).toContain('"@type": "SearchAction"');
    expect(layout).toContain('"sameAs"');
    expect(layout).toContain('settings.social_tiktok');
    expect(themeFile('config/settings_data.json')).toContain('https://www.instagram.com/laurasgemsnyc');
    expect(themeFile('config/settings_data.json')).toContain('https://www.facebook.com/laurasgemsnyc');
    expect(themeFile('config/settings_data.json')).toContain('https://www.tiktok.com/@laurasgemsnyc');
    expect(themeFile('config/settings_data.json')).toContain('https://www.pinterest.com/laurasgemsny/');
    expect(themeFile('snippets/house-social.liquid')).toContain('aria-label="Pinterest"');
    expect(themeFile('sections/footer.liquid')).toContain("render 'house-social'");
    expect(themeFile('sections/header.liquid')).toContain("render 'house-social'");
    expect(themeFile('snippets/house-social.liquid')).toContain('aria-label="TikTok"');
    expect(collection).toContain("render 'structured-data-collection'");
    expect(diamondCollection).toContain("render 'structured-data-collection'");
    expect(collectionSchema).toContain('"@type": "CollectionPage"');
    expect(collectionSchema).toContain('"@type": "ItemList"');
    expect(article).toContain('"dateModified"');
    expect(article).toContain('"@id": {{ canonical_url | json }}');
    expect(layout).toContain("render 'breadcrumbs'");
    expect(themeFile('snippets/breadcrumbs.liquid')).toContain('"@type": "BreadcrumbList"');
    expect(themeFile('sections/faq.liquid')).toContain('"@type": "FAQPage"');
    expect(themeFile('templates/page.google-reviews.liquid')).toContain('published on Google');
    expect(themeFile('templates/page.google-reviews.liquid')).toContain('data-embed-id="25717519"');
    expect(layout).toContain('AggregateRating');
    expect(diamondCollection).not.toContain('include_products: false');
    expect(diamondCollection).toContain('data-server-stones');
    expect(diamondCollection).toContain("render 'product-card'");
    expect(collection).toContain("render 'collection-guide'");
    expect(themeFile('sections/header.liquid')).toContain('navigation_simple.all_jewelry');
    expect(themeFile('sections/header.liquid')).toContain('href="/collections/all"');
    expect(themeFile('sections/header.liquid')).not.toContain('All Fine Jewelry');
    const labBlock = themeFile('sections/lab-grown-diamonds-feature.liquid');
    expect(labBlock).toContain('var(--wine, #4A1428)');
    expect(labBlock).toContain('var(--gold, #C9A050)');
    expect(labBlock).not.toContain('--pd-blue');
    expect(themeFile('assets/theme.css')).toContain('color: var(--wine, #4A1428)');
  });

  it('lists Chains in the gold menu and keeps the chains collection linked', () => {
    const header = themeFile('sections/header.liquid');
    const footer = themeFile('sections/footer.liquid');
    const collection = themeFile('sections/main-collection.liquid');

    expect(header).not.toContain('nav__dropdown--fine');
    expect(header).not.toContain('All Chains');
    expect(header).toContain('href="/collections/chain-necklaces"');
    expect(header).not.toContain('Chains by style');
    for (const handle of ['necklaces', 'rings', 'all-pendants']) {
      expect(header).toContain(`href="/collections/${handle}"`);
    }
    expect(header).toContain('navigation_simple.chains');
    expect(footer).toContain('href="/collections/chains"');
    expect(collection).toContain('href="/collections/chains"');
  });

  it('does not show the lab-grown price comparison on the search page', () => {
    const filter = themeFile('sections/diamond-filter.liquid');
    const lab = themeFile('templates/collection.diamonds-lab.json');

    expect(filter).not.toContain("render 'price-comparison-note'");
    expect(lab).not.toContain('price_note');
    expect(lab).not.toContain('Checked October 8, 2026');
    expect(lab).not.toMatch(/rare ?carat|blue ?nile|michael gabriels|j\.?r\.? dunn/i);
  });
});
