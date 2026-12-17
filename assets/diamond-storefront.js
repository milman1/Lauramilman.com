/**
 * Laura Milman — API-backed diamond filter.
 * Keeps lm-dfilter visual classes; data from Supabase Edge Function
 * (or App Proxy /apps/diamonds once wired).
 */
(function () {
  'use strict';

  var root = document.getElementById('lm-diamond-api');
  if (!root) return;

  var cfg = {
    apiBase: (root.dataset.apiBase || '').replace(/\/+$/, ''),
    anonKey: root.dataset.anonKey || '',
    kind: root.dataset.kind || 'lab',
    perPage: parseInt(root.dataset.perPage || '24', 10) || 24,
    currency: root.dataset.currency || 'USD',
  };

  /**
   * Homepage mode: show only the filter. View Diamonds opens the stone search
   * (lab-grown or natural) with the choices in the link; nothing loads here.
   */
  var searchOnly = root.dataset.searchOnly === 'true';
  var searchTarget = root.dataset.searchUrl || '/collections/lab-grown-diamonds';

  var state = {
    page: 1,
    sort: 'price_asc',
    requestId: 0,
  };
  var searchCache = new Map();
  var searchCacheAge = 10 * 60 * 1000;
  var searchAbort = null;

  /**
   * Ring builder mode (collection template ring-builder, section setting
   * "Ring builder mode"). With a setting chosen (?ring=<handle> from the
   * setting page, or the one kept in sessionStorage lmBuilder), the shape is
   * fixed to the setting's, each card shows the ring total, and Choose goes
   * back to the setting with ?diamond=<stone handle>, where the pairing
   * panel checks fit and availability again before anything is added.
   */
  var builderOn = root.dataset.ringBuilder === 'true' && !searchOnly;
  var builderView = root.dataset.builderView || 'ring-builder';
  var builder = null;
  var HANDLE = /^[a-z0-9][a-z0-9-]{0,99}$/;

  /* Any shape button on the filter, including Ashoka and the other stocked cuts. */
  function acceptedShape(name) {
    var want = String(name || '').trim().toLowerCase();
    if (!want || !form) return '';
    var inputs = form.querySelectorAll('.lm-shape input');
    for (var i = 0; i < inputs.length; i++) {
      var label = inputs[i].closest('.lm-shape');
      var shown = label && label.querySelector('.lm-shape__name');
      var text = shown ? shown.textContent.trim() : '';
      var values = String(inputs[i].value).toLowerCase().split(',');
      if (text.toLowerCase() === want || values.indexOf(want) !== -1) return text || name;
    }
    return '';
  }

  var form = document.getElementById('DiamondFilterForm');
  var resultsEl = document.getElementById('lm-diamond-results');
  var countEl = document.getElementById('lm-diamond-count');

  /* The server-rendered stones (for crawlers) are the collection's first,
     unfiltered page. A visit that arrives already filtered, sorted or paged
     (a shared search, the homepage filter, a sold-stone redirect) must not
     show them as if they matched: show the loading line instead. */
  (function () {
    var serverStones = resultsEl && resultsEl.querySelector && resultsEl.querySelector('[data-server-stones]');
    if (!serverStones) return;
    var params;
    try { params = new URLSearchParams(window.location.search); } catch (e) { return; }
    var arrivedFiltered = ['shape_key', 'shape', 'shapes', 'filter.p.m.custom.diamond_shape', 'color', 'colors', 'clarity', 'clarities',
      'cut', 'cuts', 'min_carat', 'max_carat', 'min_price', 'max_price', 'page', 'sort', 'lmny_redirect', 'ring']
      .some(function (key) { return params.has(key); });
    if (arrivedFiltered) serverStones.outerHTML = '<p>Loading diamonds matching your selection\u2026</p>';
  })();
  var pagerEl = document.getElementById('lm-diamond-pager');
  var sortEl = document.getElementById('lm-diamond-sort');

  function money(n, currency) {
    try {
      return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: currency || cfg.currency,
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(Number(n) || 0);
    } catch (e) {
      return '$' + Math.round(Number(n) || 0).toLocaleString('en-US');
    }
  }

  function headers() {
    var h = { Accept: 'application/json' };
    if (cfg.anonKey) {
      h.apikey = cfg.anonKey;
      h.Authorization = 'Bearer ' + cfg.anonKey;
    }
    return h;
  }

  /* A shape from the search URL that has no button yet still filters the API. */
  var pinnedShapes = null;

  function checkedShapes() {
    return Array.prototype.map
      .call(form.querySelectorAll('.lm-shape input:checked'), function (el) {
        return el.value;
      })
      .filter(Boolean);
  }

  function selectedShapes() {
    var checked = checkedShapes();
    if (checked.length) return checked;
    return pinnedShapes ? pinnedShapes.slice() : [];
  }

  /** Grade scale: the grades the shopper ticked, each picked on its own. */
  function selectedGrades(name) {
    return Array.prototype.map
      .call(form.querySelectorAll('[data-scale="' + name + '"] input:checked'), function (el) {
        return el.value;
      })
      .filter(Boolean);
  }

  function rangePair(key) {
    var wrap = form.querySelector('[data-range-key="' + key + '"]');
    if (!wrap) return { min: null, max: null };
    var minEl = wrap.querySelector('[data-range-min]');
    var maxEl = wrap.querySelector('[data-range-max]');
    var min = minEl && minEl.value !== '' ? Number(minEl.value) : null;
    var max = maxEl && maxEl.value !== '' ? Number(maxEl.value) : null;
    return {
      min: Number.isFinite(min) ? min : null,
      max: Number.isFinite(max) ? max : null,
    };
  }

  function buildQuery() {
    var params = new URLSearchParams();
    params.set('kind', cfg.kind);
    params.set('page', String(state.page));
    params.set('per_page', String(cfg.perPage));
    params.set('sort', state.sort);

    var shapes = selectedShapes();
    if (shapes.length) params.set('shapes', shapes.join(','));

    var colors = selectedGrades('color');
    if (colors.length) params.set('colors', colors.join(','));

    var clarities = selectedGrades('clarity');
    if (clarities.length) params.set('clarities', clarities.join(','));

    var cuts = selectedGrades('cut');
    if (cuts.length) params.set('cuts', cuts.join(','));

    var carat = rangePair('carat');
    if (carat.min !== null) params.set('min_carat', String(carat.min));
    if (carat.max !== null) params.set('max_carat', String(carat.max));

    var price = rangePair('price');
    if (price.min !== null) params.set('min_price', String(price.min));
    if (price.max !== null) params.set('max_price', String(price.max));

    return params;
  }

  function shapeFilterKey(value) {
    return value.toLowerCase().split(',').map(function (shape) { return shape.trim(); })
      .filter(Boolean).sort().join(',');
  }

  function archiveShapeFilterKey(shape) {
    if (!shape) return '';
    var lower = shape.toLowerCase();
    var inputs = Array.prototype.filter.call(form ? form.querySelectorAll('.lm-shape input') : [], function (input) {
      return shapeFilterKey(input.value).split(',').indexOf(lower) !== -1;
    });
    var aliases = inputs.length
      ? inputs.map(function (input) { return input.value; })
      : window.LMNYDiamondQuery ? window.LMNYDiamondQuery.queryShapes([lower]) : [shape];
    return shapeFilterKey(aliases.join(','));
  }

  function syncURL() {
    var params = new URLSearchParams(window.location.search);
    var alternatives = window.LMNYDiamondAlternatives;
    var archivedShape = alternatives && alternatives.redirectShape ? alternatives.redirectShape(params) : '';
    if (archivedShape && !params.has('original_carat')) {
      var criteria = alternatives.archivedCriteria(cfg.kind, params);
      // Older redirects only store a size range. Keep its inferred original
      // weight when the shopper removes or changes that browse filter.
      if (criteria && criteria.comparable) params.set('original_carat', String(criteria.weight));
    }
    ['shape', 'shapes', 'filter.p.m.custom.diamond_shape', 'color', 'colors', 'clarity', 'clarities', 'cut', 'cuts', 'min_carat', 'max_carat', 'min_price', 'max_price', 'page', 'sort'].forEach(function (key) { params.delete(key); });
    var filters = buildQuery();
    filters.delete('kind');
    filters.delete('per_page');
    // An empty shapes value records that the shopper cleared the filter;
    // shape_key still carries the archived stone's original shape.
    if (archivedShape && !filters.has('shapes')) params.set('shapes', '');
    var archiveFilter = archiveShapeFilterKey(archivedShape);
    filters.forEach(function (value, key) {
      // Keep the original crawl-safe representation when the redirect shape
      // is still the only selected shape.
      if (key === 'shapes' && archiveFilter === shapeFilterKey(value)) return;
      params.set(key, value);
    });
    if (state.page === 1) params.delete('page');
    if (state.sort === 'price_asc') params.delete('sort');
    var query = params.toString();
    window.history.replaceState(null, '', window.location.pathname + (query ? '?' + query : ''));
  }

  function productHandle(stone) {
    var prefix = stone.kind === 'natural' ? 'nd' : 'lg';
    var ref = String(stone.stock_ref || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    return prefix + '-' + ref;
  }

  // Keep the shopper's picks across result redraws, but never cache a sale price.
  var picks = new Map();
  var compareBar, comparison;

  function compareControl(stone, title) {
    var handle = productHandle(stone);
    var checked = picks.has(handle);
    var specs = [stone.kind || cfg.kind, stone.carat, stone.shape, stone.color,
      stone.clarity, stone.cut, stone.measurements, stone.lab, stone.cert_number, stone.stock_ref];
    return '<label class="lm-pick"><input type="checkbox" data-pick="' + escapeAttr(handle) +
      '" data-specs="' + escapeAttr(JSON.stringify(specs)) + '" aria-label="Compare ' +
      escapeAttr(title + ', ' + handle) + '"' + (checked ? ' checked' : picks.size >= 3 ? ' disabled' : '') +
      '> Compare</label>';
  }

  function syncPicks() {
    resultsEl.querySelectorAll('[data-pick]').forEach(function (box) {
      box.checked = picks.has(box.dataset.pick);
      box.disabled = !box.checked && picks.size >= 3;
    });
    compareBar.hidden = !picks.size;
    compareBar.querySelector('span').textContent = picks.size === 1 ? 'Select one more' :
      picks.size === 3 ? '3 of 3 selected' : '2 of 3 selected';
    compareBar.querySelector('[data-compare]').disabled = picks.size < 2;
  }

  async function currentVariant(handle) {
    var res = await fetch('/products/' + handle + '.js', {
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000),
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error();
    var product = await res.json();
    if (product.handle !== handle || !Array.isArray(product.variants)) throw new Error();
    var variant = product.variants.find(function (v) { return v.available === true; });
    if (!variant) return null;
    if (!Number.isFinite(variant.price) || variant.price <= 0 || !Number.isSafeInteger(variant.id)) throw new Error();
    return variant;
  }

  async function checkPick(handle, cell) {
    try {
      var variant = await currentVariant(handle);
      if (!variant) { cell.textContent = 'Unavailable'; return; }
      var link = document.createElement('a');
      link.href = '/products/' + handle + '?variant=' + variant.id;
      link.textContent = 'View diamond';
      link.setAttribute('aria-label', 'View diamond ' + handle);
      cell.textContent = money(variant.price / 100, window.Shopify?.currency?.active || cfg.currency);
      cell.append(document.createElement('br'), link);
    } catch (_) {
      cell.textContent = 'Unable to verify';
    }
  }

  function showComparison() {
    var handles = Array.from(picks.keys());
    var table = comparison.querySelector('table');
    table.replaceChildren();
    var head = table.createTHead().insertRow();
    head.innerHTML = '<th scope="col">Diamond</th>';
    handles.forEach(function (handle, i) {
      var header = document.createElement('th');
      header.scope = 'col';
      header.textContent = String.fromCharCode(65 + i);
      head.append(header);
    });
    var body = table.createTBody();
    function row(label) {
      var tr = body.insertRow();
      var th = document.createElement('th');
      th.scope = 'row';
      th.textContent = label;
      tr.append(th);
      return tr;
    }
    ['Origin', 'Carat', 'Shape', 'Color', 'Clarity', 'Cut', 'Size (mm)', 'Lab', 'Report no.'].forEach(function (label, i) {
      var values = handles.map(function (handle) { return picks.get(handle)[i]; });
      if (!values.some(Boolean)) return;
      var tr = row(label);
      values.forEach(function (value) {
        tr.insertCell().textContent = i === 0 ? ({ lab: 'Lab-grown', natural: 'Natural' }[value] || '—') : value || '—';
      });
    });
    var prices = row('Price');
    var remove = row('Edit');
    handles.forEach(function (handle, i) {
      var cell = prices.insertCell();
      cell.setAttribute('aria-live', 'polite');
      cell.textContent = 'Checking…';
      checkPick(handle, cell);
      var button = document.createElement('button');
      button.type = 'button';
      button.textContent = 'Remove';
      button.setAttribute('aria-label', 'Remove diamond ' + String.fromCharCode(65 + i));
      button.onclick = function () {
        picks.delete(handle);
        comparison.close();
        syncPicks();
        compareBar.querySelector('[data-clear]').focus({ preventScroll: true });
      };
      remove.insertCell().append(button);
    });
    var review = comparison.querySelector('[data-review-picks]');
    review.hidden = !document.querySelector('#DiamondReserveDialog [data-reserve-product]');
    review.dataset.reserveTitle = handles.length + ' selected diamonds';
    review.dataset.reserveStock = handles.map(function (handle) { return picks.get(handle)[9]; }).join(', ');
    review.dataset.reserveUrl = handles.map(function (handle) {
      return location.origin + '/products/' + handle;
    }).join('\n');
    review.dataset.reviewPicks = handles.map(function (handle, i) {
      var s = picks.get(handle);
      return [String.fromCharCode(65 + i), s[0] === 'lab' ? 'Lab-grown' : 'Natural',
        s[1] + ' ct', s[2], s[3], s[4], s[7], s[8], handle].filter(Boolean).join(' · ');
    }).join('\n');
    comparison.showModal();
  }

  function initComparison() {
    compareBar = document.createElement('div');
    compareBar.className = 'lm-picks';
    compareBar.innerHTML = '<span role="status"></span><button type="button" data-compare>Compare</button>' +
      '<button type="button" data-clear>Clear</button>';
    resultsEl.after(compareBar);
    comparison = document.createElement('dialog');
    comparison.className = 'lm-compare';
    comparison.setAttribute('aria-label', 'Compare diamonds');
    comparison.innerHTML = '<form method="dialog"><h2>Compare diamonds</h2><button autofocus>Close</button></form>' +
      '<table aria-label="Selected diamonds"></table>' +
      '<button type="button" data-reserve-stone data-review-picks aria-haspopup="dialog">Ask Laura to review these diamonds</button>';
    comparison.querySelector('[data-review-picks]').onclick = function () { comparison.close(); };
    document.body.append(comparison);
    compareBar.querySelector('[data-compare]').onclick = showComparison;
    compareBar.querySelector('[data-clear]').onclick = function () {
      picks.clear();
      syncPicks();
      resultsEl.querySelector('[data-pick]')?.focus({ preventScroll: true });
    };
  }

  if (resultsEl) resultsEl.addEventListener('change', function (event) {
    var box = event.target.closest('[data-pick]');
    if (!box) return;
    if (!compareBar) initComparison();
    if (!box.checked) picks.delete(box.dataset.pick);
    else if (picks.size < 3) picks.set(box.dataset.pick, JSON.parse(box.dataset.specs));
    syncPicks();
  });

  function cardHtml(stone, extraHtml, viewOnly, currency) {
    var img = (stone.image_urls && stone.image_urls[0]) || '';
    var img2 = (stone.image_urls && stone.image_urls[1]) || '';
    var title =
      stone.carat +
      'ct ' +
      stone.shape +
      ', ' +
      stone.color +
      ' ' +
      stone.clarity +
      (stone.lab ? ' — ' + stone.lab : '');
    var href = '/products/' + productHandle(stone);
    var images =
      (img
        ? '<img class="product-card__image product-card__image--primary" src="' +
          escapeAttr(img) +
          '" alt="' +
          escapeAttr(title) +
          '" width="600" height="600" loading="lazy">'
        : '<div class="product-card__image product-card__image--placeholder" aria-hidden="true"></div>') +
      (img2
        ? '<img class="product-card__image product-card__image--hover" src="' +
          escapeAttr(img2) +
          '" alt="" width="600" height="600" loading="lazy">'
        : '');

    var origin = stone.kind || cfg.kind;
    var labTag =
      origin === 'lab' ? '<span class="lab-grown-tag">Lab Grown Diamond</span>' : '';

    return (
      '<div class="product-card" data-stock="' +
      escapeAttr(stone.stock_ref) +
      '" data-handle="' +
      escapeAttr(href.replace('/products/', '')) +
      '">' +
      '<a href="' +
      escapeAttr(href) +
      '" class="product-card__image-wrapper" aria-label="' +
      escapeAttr(title) +
      '">' +
      images +
      '</a>' +
      '<div class="product-card__content">' +
      labTag +
      '<h3 class="product-card__title"><a href="' +
      escapeAttr(href) +
      '">' +
      escapeHtml(title) +
      '</a></h3>' +
      '<div class="product-card__price"><span>' +
      money(stone.retail_usd, currency) +
      '</span></div>' +
      '<lm-diamond-offer cents="' + Math.round(Number(stone.retail_usd) * 100) +
      '" currency="' + escapeAttr(currency || cfg.currency) + '"></lm-diamond-offer>' +
      '<div class="product-card__meta"><span class="product-card__type">' +
      escapeHtml(
        [stone.shape, stone.color, stone.clarity, stone.cut].filter(Boolean).join(' · '),
      ) +
      '</span></div>' +
      (viewOnly ? '' : compareControl(stone, title)) +
      (typeof extraHtml === 'string' ? extraHtml : '') +
      (viewOnly ? '' : builder ? builderActions(stone, href.replace('/products/', '')) :
      '<div class="lm-stone-card__actions">' +
      '<button type="button" class="lm-stone-card__atc" data-add-handle="' +
      escapeAttr(href.replace('/products/', '')) +
      '">Add to cart</button>' +
      '<button type="button" class="lm-stone-card__buy" data-buy-handle="' +
      escapeAttr(href.replace('/products/', '')) +
      '">Buy now</button>' +
      '<button type="button" class="lm-stone-card__reserve" data-reserve-stone' +
      ' data-reserve-title="' +
      escapeAttr(title) +
      '" data-reserve-url="' +
      escapeAttr(href) +
      '" data-reserve-stock="' +
      escapeAttr(stone.stock_ref || '') +
      '" data-reserve-price="' +
      escapeAttr(money(stone.retail_usd)) +
      '">Ask about this stone</button>' +
      '</div>') +
      '</div></div>'
    );
  }

  function ringPath(extra) {
    var q = '?view=' + encodeURIComponent(builderView);
    if (builder.variant) q += '&variant=' + encodeURIComponent(builder.variant);
    return '/products/' + builder.handle + q + (extra || '');
  }

  function builderActions(stone, handle) {
    var total = builder.price != null ? Number(stone.retail_usd) + builder.price / 100 : null;
    return (
      (total != null
        ? '<p class="lm-stone-card__ring">Ring total ' + money(total) + '</p>'
        : '') +
      '<div class="lm-stone-card__actions">' +
      '<a class="lm-stone-card__choose" href="' +
      escapeAttr(ringPath('&diamond=' + encodeURIComponent(handle) + '#RingPairing')) +
      '">Choose this diamond</a>' +
      '</div>'
    );
  }

  function readBuilder() {
    try {
      return JSON.parse(sessionStorage.getItem('lmBuilder') || 'null');
    } catch (e) {
      return null;
    }
  }

  /** Resolves the chosen setting from ?ring= (checked against the store) or the visit's lmBuilder. */
  function initBuilder() {
    if (!builderOn) return Promise.resolve(null);
    var params = new URLSearchParams(window.location.search);
    var stored = readBuilder();
    var storedRing = stored && stored.ring && HANDLE.test(String(stored.ring.handle || '')) ? stored.ring : null;
    var handle = String(params.get('ring') || (storedRing && storedRing.handle) || '').toLowerCase();
    if (!HANDLE.test(handle)) return Promise.resolve(null);
    var sameRing = storedRing && storedRing.handle === handle;
    var urlShapes = (params.get('shape') || '').split(',').map(acceptedShape).filter(Boolean);
    var shape = sameRing && storedRing.shape ? storedRing.shape : urlShapes.length === 1 ? urlShapes[0] : '';
    if (!shape) return Promise.resolve(null);
    var wanted = String(params.get('variant') || (sameRing && storedRing.variant) || '');
    return fetch('/products/' + handle + '.js', { headers: { Accept: 'application/json' } })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (p) {
        if (!p || (p.tags || []).indexOf('ring-setting') === -1) return null;
        var variants = (p.variants || []).filter(function (v) { return v.available; });
        var variant = variants.filter(function (v) { return String(v.id) === wanted; })[0] || variants[0];
        if (!variant) return null;
        var ring = {
          handle: p.handle,
          title: p.title,
          shape: shape,
          image: p.featured_image || '',
          path: '/products/' + p.handle + '?view=' + builderView,
          variant: variant.id,
          options: (variant.options || [])
            .filter(function (v) { return v && v !== 'Default Title'; })
            .map(function (v, i) {
              var name = (p.options || [])[i];
              name = name && name.name ? name.name : String(name || '');
              return /size/i.test(name) ? 'Size ' + v : v;
            })
            .join(' · '),
          price: variant.price,
        };
        var keep = stored && stored.diamond && sameRing ? stored.diamond : null;
        try {
          sessionStorage.setItem('lmBuilder', JSON.stringify({ ring: ring, diamond: keep }));
          document.dispatchEvent(new CustomEvent('lm:builder-change'));
        } catch (e) {}
        return ring;
      })
      .catch(function () { return null; });
  }

  function lockShape() {
    if (!builder || !form) return;
    form.querySelectorAll('.lm-shape input').forEach(function (input) {
      input.checked = input.value === builder.shape;
      input.disabled = true;
      var label = input.closest('.lm-shape');
      if (label) label.classList.toggle('is-active', input.checked);
    });
  }

  function showBuilder() {
    lockShape();
    var group = form && form.querySelector('.lm-dfilter__shapes');
    if (group && !form.querySelector('.lm-shape-lock')) {
      var lock = document.createElement('p');
      lock.className = 'lm-shape-lock';
      lock.textContent = builder.shape + ' only: your setting takes ' + builder.shape.toLowerCase() + ' center stones.';
      group.parentNode.appendChild(lock);
    }
    if (resultsEl && !root.querySelector('.lm-builder-note')) {
      var note = document.createElement('p');
      note.className = 'lm-builder-note';
      note.textContent =
        'Showing ' + builder.shape.toLowerCase() + ' diamonds that fit the ' + builder.title +
        (builder.options ? ' (' + builder.options + ')' : '') +
        '. Each stone shows your ring total.';
      var back = document.createElement('a');
      back.href = ringPath('#RingPairing');
      back.textContent = 'Back to the setting';
      note.appendChild(back);
      var toolbar = root.querySelector('.lm-dfilter__toolbar');
      (toolbar || resultsEl).parentNode.insertBefore(note, toolbar || resultsEl);
    }
    // Switching between natural and lab-grown keeps the setting.
    root.querySelectorAll('.lm-dfilter__origin-btn').forEach(function (a) {
      var u = new URL(a.getAttribute('href'), window.location.origin);
      if (!/^\/collections\/(natural|lab-grown)-diamonds$/.test(u.pathname)) {
        a.hidden = true;
        return;
      }
      u.searchParams.set('view', builderView);
      u.searchParams.set('ring', builder.handle);
      u.searchParams.set('shape', builder.shape);
      if (builder.variant) u.searchParams.set('variant', builder.variant);
      a.setAttribute('href', u.pathname + u.search);
    });
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
  function escapeAttr(s) {
    return escapeHtml(s).replace(/'/g, '&#39;');
  }

  function renderPager(totalPages) {
    if (!pagerEl) return;
    if (totalPages <= 1) {
      pagerEl.innerHTML = '';
      return;
    }
    var html = '';
    if (state.page > 1) {
      html +=
        '<button type="button" class="lm-pagination__arrow" data-page="' +
        (state.page - 1) +
        '" aria-label="Previous">‹</button>';
    }
    var start = Math.max(1, state.page - 2);
    var end = Math.min(totalPages, start + 4);
    for (var i = start; i <= end; i++) {
      html +=
        '<button type="button" class="lm-pagination__page' +
        (i === state.page ? ' lm-pagination__page--current' : '') +
        '" data-page="' +
        i +
        '">' +
        i +
        '</button>';
    }
    if (state.page < totalPages) {
      html +=
        '<button type="button" class="lm-pagination__arrow" data-page="' +
        (state.page + 1) +
        '" aria-label="Next">›</button>';
    }
    // Preserve builder state. Collection links also work with a new tab or a crawler.
    if (!builderOn && window.location.pathname.indexOf('/collections/') !== -1) {
      html = html.replace(/<button type="button" ([^>]*data-page="(\d+)"[^>]*)>([^<]*)<\/button>/g,
        function (_, attributes, number, label) {
          var url = new URL(window.location.href);
          if (number === '1') url.searchParams.delete('page');
          else url.searchParams.set('page', number);
          return '<a href="' + escapeAttr(url.pathname + url.search) + '" ' + attributes + '>' + label + '</a>';
        });
    }
    pagerEl.innerHTML = '<nav class="lm-pagination" aria-label="Results pages">' + html + '</nav>';
  }

  function narrowedRange(key) {
    var wrap = form.querySelector('[data-range-key="' + key + '"]');
    if (!wrap) return null;
    var pair = rangePair(key);
    var floor = Number(wrap.dataset.floor);
    var ceil = Number(wrap.dataset.ceil);
    if (pair.min === null || pair.max === null) return null;
    if (pair.min <= floor && pair.max >= ceil) return null;
    return pair;
  }

  function resultSummary(total) {
    var carat = narrowedRange('carat');
    var labels = selectedShapes().map(function (value) {
      return window.LMNYDiamondQuery ? window.LMNYDiamondQuery.shapeLabel(value) : value;
    });
    var hasGrades = selectedGrades('color').length || selectedGrades('clarity').length;
    if (!labels.length && !carat && !hasGrades) {
      return (total || 0).toLocaleString('en-US') + ' stone' + (total === 1 ? '' : 's');
    }
    if (!window.LMNYDiamondQuery) {
      return (total || 0).toLocaleString('en-US') + ' stone' + (total === 1 ? '' : 's');
    }
    return window.LMNYDiamondQuery.diamondResultSummary({
      total: total,
      kind: cfg.kind,
      shapes: labels,
      minCarat: carat ? carat.min : null,
      maxCarat: carat ? carat.max : null,
      colors: selectedGrades('color'),
      clarities: selectedGrades('clarity'),
    });
  }

  // Only rank the exact results on this page. Keep comparison picks and card actions intact.
  function offerShortlist(stones) {
    if (builderOn || stones.length < 3 || !resultsEl.querySelector ||
        (window.Shopify?.currency?.active || cfg.currency) !== 'USD') return;
    var grid = resultsEl.querySelector('.lm-dfilter__results');
    if (!grid || !grid.children || grid.children.length !== stones.length) return;
    var cards = Array.from(grid.children);
    var panel = document.createElement('div');
    panel.className = 'lm-shortlist';
    panel.innerHTML =
      '<label>My priority <select aria-label="My diamond priority">' +
        '<option value="unit">Lower price per carat</option>' +
        '<option value="size">Larger carat weight</option>' +
        '<option value="price">Lower total price</option>' +
      '</select></label>' +
      '<button type="button">Recommend diamonds</button>' +
      '<span role="status">Up to three from this page, based on your search.</span>';
    grid.before(panel);
    var choice = panel.querySelector('select');
    var button = panel.querySelector('button');
    var note = panel.querySelector('span');
    var hint = note.textContent;
    var showing = false;

    function restore() {
      showing = false;
      cards.forEach(function (card) {
        card.hidden = false;
        card.querySelector('.lm-shortlist-reason')?.remove();
        grid.appendChild(card);
      });
      button.textContent = 'Recommend diamonds';
      note.textContent = hint;
    }
    choice.onchange = restore;
    button.onclick = async function () {
      if (showing) return restore();
      var goal = choice.value;
      var seen = new Set();
      var ranked = [];
      stones.forEach(function (stone, index) {
        var price = Number(stone.retail_usd);
        var weight = Number(stone.carat);
        var handle = productHandle(stone);
        if (stone.kind !== cfg.kind || !stone.stock_ref || seen.has(handle) ||
            !Number.isFinite(price) || price <= 0 || !Number.isFinite(weight) || weight <= 0) return;
        seen.add(handle);
        ranked.push({ handle: handle, card: cards[index], price: price, weight: weight,
          score: goal === 'size' ? -weight : goal === 'price' ? price : price / weight });
      });
      ranked.sort(function (a, b) { return a.score - b.score || a.price - b.price; });
      button.disabled = choice.disabled = true;
      note.textContent = 'Checking current prices and availability…';
      var verified = [];
      // Bound both network traffic and fallback work if the catalog is changing.
      for (var i = 0; i < Math.min(6, ranked.length) && verified.length < 3; i += 3) {
        var batch = await Promise.all(ranked.slice(i, i + 3).map(async function (entry) {
          try {
            var variant = await currentVariant(entry.handle);
            return variant && variant.price === Math.round(entry.price * 100) ? entry : null;
          } catch (_) { return null; }
        }));
        if (!panel.isConnected) return;
        verified = verified.concat(batch.filter(Boolean)).slice(0, 3);
      }
      button.disabled = choice.disabled = false;
      if (!verified.length) {
        note.textContent = 'We couldn’t confirm these prices and availability. Try again or adjust your search.';
        return;
      }
      cards.forEach(function (card) { card.hidden = true; });
      verified.forEach(function (entry) {
        var reason = document.createElement('strong');
        reason.className = 'lm-shortlist-reason';
        reason.textContent = goal === 'size' ? entry.weight + ' ct by weight' :
          goal === 'price' ? money(entry.price) + ' total' : money(entry.price / entry.weight) + ' per carat';
        entry.card.querySelector('.product-card__content').prepend(reason);
        entry.card.hidden = false;
        grid.appendChild(entry.card);
      });
      showing = true;
      button.textContent = 'Show all results';
      note.textContent = verified.length + (verified.length === 1 ? ' recommendation' : ' recommendations') +
        ' from this page. Select Compare to review your choices.';
    };
  }

  function paintStones(data) {
    if (countEl) countEl.textContent = resultSummary(data.total || 0);
    if (resultsEl) {
      if (!data.stones || !data.stones.length) {
        resultsEl.innerHTML = alternativesWanted(data)
          ? '<div class="lm-dfilter__empty"><p class="lm-dfilter__empty-title">We don\u2019t have that exact stone right now</p>' +
            '<p class="lm-dfilter__empty-copy" role="status" data-smart-alts-status>Looking for Smart Alternatives\u2026</p></div>' +
            '<div data-smart-alts></div>'
          : '<div class="lm-dfilter__empty"><p class="lm-dfilter__empty-title">No stones match</p>' +
            '<p class="lm-dfilter__empty-copy">Widen a grade or carat range and try again.</p>' +
            sourceButton() + '</div>';
      } else {
        resultsEl.innerHTML =
          '<div class="products-grid lm-dfilter__results">' +
          data.stones.map(function (stone) { return cardHtml(stone); }).join('') +
          '</div>';
      }
    }
    renderPager(data.total_pages || 1);
  }

  /* ── Smart Alternatives (assets/diamond-alternatives.js) ──
     When the search finds nothing, or only one or two stones on the first
     page, look for the closest stones in stock and say why each is a good
     choice. Same shape, same origin; never lab for natural or back. */
  var ALT_FEW = 2;

  /* Only the ends of a range the shopper moved off the slider's limits. */
  function movedBounds(key) {
    var wrap = form.querySelector('[data-range-key="' + key + '"]');
    var pair = rangePair(key);
    var floor = wrap ? Number(wrap.dataset.floor) : NaN;
    var ceil = wrap ? Number(wrap.dataset.ceil) : NaN;
    return {
      min: pair.min !== null && pair.min > 0 && !(pair.min <= floor) ? pair.min : null,
      max: pair.max !== null && !(pair.max >= ceil) ? pair.max : null,
    };
  }

  function altCriteria() {
    var carat = movedBounds('carat');
    var price = movedBounds('price');
    return {
      kind: cfg.kind,
      shapes: selectedShapes(),
      colors: selectedGrades('color'),
      clarities: selectedGrades('clarity'),
      cuts: selectedGrades('cut'),
      minCarat: carat.min,
      maxCarat: carat.max,
      maxPrice: price.max,
    };
  }

  function alternativesWanted(data) {
    var lib = window.LMNYDiamondAlternatives;
    if (!lib || state.page !== 1 || (data.total || 0) > ALT_FEW) return false;
    return lib.plan(altCriteria()).length > 0;
  }

  function requestSummary() {
    var c = altCriteria();
    var parts = [];
    if (c.minCarat != null || c.maxCarat != null) {
      parts.push(c.minCarat != null && c.maxCarat != null
        ? c.minCarat + '–' + c.maxCarat + ' ct'
        : (c.minCarat != null ? c.minCarat + ' ct+' : 'up to ' + c.maxCarat + ' ct'));
    }
    if (c.shapes.length) {
      parts.push(c.shapes.map(function (v) {
        return window.LMNYDiamondQuery ? window.LMNYDiamondQuery.shapeLabel(v) : v;
      }).filter(function (v, i, all) { return all.indexOf(v) === i; }).join('/'));
    }
    if (c.colors.length) parts.push(c.colors.join('/') + ' color');
    if (c.clarities.length) parts.push(c.clarities.join('/'));
    if (c.cuts.length) parts.push(c.cuts.join('/') + ' cut');
    if (c.maxPrice != null) parts.push('under ' + money(c.maxPrice));
    parts.push(cfg.kind === 'natural' ? 'natural' : 'lab-grown');
    return parts.join(', ');
  }

  function sourceButton() {
    return '<p class="lm-alt__source-copy">Have something exact in mind? We can source it for you.</p>' +
      '<button type="button" class="lm-alt__source" data-reserve-stone' +
      ' data-reserve-title="' + escapeAttr('A stone like this: ' + requestSummary()) + '"' +
      ' data-reserve-url="' + escapeAttr(window.location.pathname + window.location.search) + '"' +
      '>Ask us to source your stone</button>';
  }

  function altCardExtra(match) {
    var reasons = (match.reasons || []).map(function (r) { return '<li>' + escapeHtml(r) + '</li>'; }).join('');
    var diffs = (match.differences || []).join('; ');
    return '<div class="lm-alt__why">' +
      '<p class="lm-alt__why-title">Why it’s a smart alternative</p>' +
      (reasons ? '<ul class="lm-alt__reasons">' + reasons + '</ul>' : '') +
      (diffs ? '<p class="lm-alt__diff"><span>What’s different:</span> ' + escapeHtml(diffs) + '</p>' : '') +
      '</div>';
  }

  async function fetchAlternative(params, signal) {
    var url = cfg.apiBase + '?' + new URLSearchParams(params).toString();
    var hit = searchCache.get(url);
    if (hit && Date.now() - hit.at < searchCacheAge) return hit.data;
    var data = await requestStones(url, signal, 8000);
    searchCache.set(url, { at: Date.now(), data: data });
    if (searchCache.size > 16) searchCache.delete(searchCache.keys().next().value);
    return data;
  }

  // Run independently of the ordinary collection results. Changing its
  // filters or page must neither change nor cancel the original-stone match.
  async function showArchivedAlternatives() {
    var host = root.querySelector && root.querySelector('[data-archived-alternatives]');
    var lib = window.LMNYDiamondAlternatives;
    if (!host || !lib || builderOn || searchOnly || !cfg.apiBase) return;
    var criteria = lib.archivedCriteria(cfg.kind, new URLSearchParams(window.location.search));
    var plan = lib.archivedPlan(criteria);
    if (!plan) return;
    var note = root.querySelector('[data-sold-note]');
    if (note) note.hidden = true;
    host.hidden = false;
    var sourceUrl = '/products/' + criteria.original;
    var source = '<div class="lm-alt__footer">' +
      '<button type="button" class="lm-alt__source" data-reserve-stone' +
      ' data-reserve-title="' + escapeAttr('Check availability or find a diamond like ' + criteria.original) + '"' +
      ' data-reserve-url="' + escapeAttr(sourceUrl) + '">Check availability or request a similar diamond</button></div>';
    var title = '<h2 class="lm-alt__title" id="lm-archived-title">That diamond is currently unavailable</h2>';
    var open = '<section class="lm-alt" aria-labelledby="lm-archived-title">' + title;
    host.innerHTML = open + '<p class="lm-alt__intro">Checking for comparable stones…</p>' + source + '</section>';
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, 10000);
    try {
      var data = await requestStones(cfg.apiBase + '?' + new URLSearchParams(plan).toString(), controller.signal, 7000);
      var shortlist = lib.archivedRank(criteria, data.stones, productHandle, 9);
      // Confirm each candidate on Shopify before claiming it can be bought.
      // A missing page or another redirect is not an available replacement.
      var confirmed = await Promise.all(shortlist.map(async function (m) {
        var handle = productHandle(m.stone);
        try {
          var response = await fetch('/products/' + handle + '.js', {
            cache: 'no-store', redirect: 'error',
            headers: { Accept: 'application/json' }, signal: controller.signal,
          });
          if (!response.ok) return null;
          var product = await response.json();
          if (product.handle !== handle || !Array.isArray(product.variants)) return null;
          var variant = product.variants.find(function (v) {
            return v.available === true && Number.isFinite(v.price) && v.price > 0;
          });
          return variant ? Object.assign({}, m.stone, { retail_usd: variant.price / 100 }) : null;
        } catch (err) { return null; }
      }));
      // Use Shopify's current presentment price. The old price in the link
      // is USD, so compare against it only in USD markets.
      var currency = window.Shopify && window.Shopify.currency && window.Shopify.currency.active || cfg.currency;
      var displayCriteria = currency === 'USD' ? criteria : Object.assign({}, criteria, { price: 0 });
      var matches = lib.archivedRank(displayCriteria, confirmed.filter(Boolean), productHandle, 3);
      host.innerHTML = open +
        (matches.length
          ? '<p class="lm-alt__intro">' + (matches.length === 1 ? 'One close match is' : matches.length + ' close matches are') +
            ' available in the same shape and diamond origin.' +
            (criteria.color && criteria.clarity ? '' : ' These links match shape and approximate carat weight; compare the grades on each listing.') +
            '</p><div class="products-grid lm-dfilter__results">' +
            matches.map(function (m) { return cardHtml(m.stone, altCardExtra(m), true, currency); }).join('') + '</div>'
          : '<p class="lm-alt__intro">We couldn’t verify a close match right now. You can still browse below, or ask us to find one.</p>') +
        source + '</section>';
    } catch (err) {
      host.innerHTML = open + '<p class="lm-alt__intro">We couldn’t check live matches right now. You can still browse below, or ask us to find one.</p>' + source + '</section>';
    } finally { clearTimeout(timer); }
  }

  async function showAlternatives(data, requestId, signal) {
    var lib = window.LMNYDiamondAlternatives;
    if (!resultsEl || !alternativesWanted(data)) return;
    var criteria = altCriteria();
    var shown = (data.stones || []).map(function (s) { return s.stock_ref; });
    var settled = await Promise.all(lib.plan(criteria).map(function (search) {
      return fetchAlternative(search.params, signal).then(
        function (res) { return res.stones || []; },
        function () { return []; });
    }));
    if (requestId !== state.requestId || signal.aborted) return;
    var stones = [].concat.apply([], settled);
    var matches = lib.rank(criteria, stones, { exclude: shown });
    var few = shown.length > 0;
    var status = resultsEl.querySelector('[data-smart-alts-status]');
    var host = resultsEl.querySelector('[data-smart-alts]');
    if (!host) {
      resultsEl.insertAdjacentHTML('beforeend', '<div data-smart-alts></div>');
      host = resultsEl.querySelector('[data-smart-alts]');
    }
    if (!matches.length) {
      if (status) status.textContent = 'Nothing close enough is in stock right now. Widen a grade or carat range, or let us source it.';
      if (!few) host.innerHTML = '<div class="lm-dfilter__empty">' + sourceButton() + '</div>';
      return;
    }
    if (status) {
      status.textContent = 'These are the closest stones we have in stock, with what’s different and why each one is still a strong choice.';
    }
    host.innerHTML =
      '<section class="lm-alt" aria-labelledby="lm-alt-title">' +
      '<h2 class="lm-alt__title" id="lm-alt-title">Smart Alternatives</h2>' +
      '<p class="lm-alt__intro">' + (few
        ? 'Only a few stones match exactly. These come close, in the same shape and origin, and each says what’s different.'
        : 'Same shape and the same origin you chose. Open any stone for its full grades and details.') +
      ' <a href="/blogs/journal/diamond-4cs-what-to-spend-on-first">Where to compromise, and where not to</a>.' +
      '</p>' +
      '<div class="products-grid lm-dfilter__results">' +
      matches.map(function (m) { return cardHtml(m.stone, altCardExtra(m)); }).join('') +
      '</div>' +
      '<div class="lm-alt__footer">' + sourceButton() + '</div>' +
      '</section>';
  }

  function searchFailed(timedOut) {
    if (countEl) countEl.textContent = 'Diamonds unavailable';
    if (pagerEl) pagerEl.innerHTML = '';
    if (resultsEl) {
      resultsEl.innerHTML =
        '<div class="lm-dfilter__empty"><p class="lm-dfilter__empty-title">' +
        (timedOut ? 'This is taking too long' : 'Unable to load stones') +
        '</p><p class="lm-dfilter__empty-copy">' +
        (timedOut
          ? 'The list did not come back in time. Try again, or reset the filters.'
          : 'Please try again or browse the diamond collections below.') +
        '</p><button type="button" data-diamond-retry>Try again</button></div>';
    }
  }

  async function requestStones(url, signal, timeout) {
    var controller = new AbortController();
    var cancel = function () { controller.abort(); };
    signal.addEventListener('abort', cancel, { once: true });
    var timer;
    var deadline = new Promise(function (_, reject) {
      timer = setTimeout(function () {
        var error = new Error('Diamond search timed out');
        error.name = 'TimeoutError';
        reject(error);
        controller.abort();
      }, timeout);
    });
    try {
      return await Promise.race([deadline, (async function () {
        var response = await fetch(url, { headers: headers(), signal: controller.signal });
        if (!response.ok) {
          var error = new Error('Diamond search failed');
          error.status = response.status;
          error.retryAfter = response.headers.get('Retry-After');
          throw error;
        }
        var data = await response.json();
        if (!data || !Array.isArray(data.stones)) throw new Error('Invalid diamond results');
        return data;
      })()]);
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
    }
  }

  async function searchInventory(url, signal) {
    try {
      return await requestStones(url, signal, 12000);
    } catch (error) {
      var transient = error.name === 'TimeoutError' || error.name === 'TypeError' ||
        [408, 429, 500, 502, 503, 504].indexOf(error.status) !== -1;
      if (signal.aborted || !transient) throw error;
      var retryAfter = error.retryAfter;
      var seconds = Number(retryAfter);
      var delay = retryAfter == null ? 350 :
        Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - Date.now();
      if (!Number.isFinite(delay) || delay > 2000) throw error;
      await new Promise(function (resolve) { setTimeout(resolve, Math.max(350, delay)); });
      if (signal.aborted) throw error;
      return requestStones(url, signal, 6000);
    }
  }

  async function load() {
    if (searchOnly || !cfg.apiBase) return;
    var requestId = ++state.requestId;
    if (searchAbort) searchAbort.abort();
    var controller = new AbortController();
    searchAbort = controller;
    syncURL();
    var url = cfg.apiBase + '?' + buildQuery().toString();
    var hit = searchCache.get(url);
    var cached = hit && Date.now() - hit.at < searchCacheAge ? hit.data : null;
    if (cached) {
      paintStones(cached);
      if (resultsEl) resultsEl.classList.remove('is-loading');
    } else {
      if (resultsEl) {
        resultsEl.classList.add('is-loading');
        /* Keep the server-rendered stones in place until live results arrive. */
        if (!resultsEl.querySelector('[data-server-stones]')) {
          resultsEl.innerHTML = '<p>Loading diamonds matching your selection…</p>';
        }
      }
      if (countEl) countEl.textContent = 'Loading diamonds…';
      if (pagerEl) pagerEl.innerHTML = '';
    }
    try {
      var data = await searchInventory(url, controller.signal);
      if (requestId !== state.requestId) return;
      searchCache.delete(url);
      searchCache.set(url, { at: Date.now(), data: data });
      if (searchCache.size > 8) searchCache.delete(searchCache.keys().next().value);
      paintStones(data);
      if (resultsEl && data.stones) offerShortlist(data.stones);
      showAlternatives(data, requestId, controller.signal);
    } catch (err) {
      if (requestId !== state.requestId || (err && err.name === 'AbortError')) return;
      if (cached && cached.stones.length && resultsEl) {
        resultsEl.insertAdjacentHTML('afterbegin',
          '<p class="lm-dfilter__empty-copy" role="status">Showing recently loaded diamonds while live availability is temporarily unavailable. ' +
          '<button type="button" data-diamond-retry>Try again</button></p>');
      } else {
        searchFailed(err && err.name === 'TimeoutError');
      }
    } finally {
      if (requestId === state.requestId && resultsEl) resultsEl.classList.remove('is-loading');
    }
  }

  /* ── Grade scale / shape / range paint (same UX as facet version) ── */
  // Presets use server-side filters and ordering across the entire result set.
  function wireSearchTools() {
    var tools = document.getElementById('lm-diamond-priorities');
    var views = root.querySelector('.lm-views');
    if (!tools || !views || !resultsEl || !sortEl || !form || searchOnly) return;
    var presets = {
      value: { colors: ['G', 'H'], clarities: ['VS1', 'VS2'], sort: 'price_asc',
        note: 'G–H color and VS1–VS2 clarity, lowest price first.' },
      size: { sort: 'carat_desc', note: 'Highest carat weight first. Actual dimensions vary by shape and cut.' },
      quality: { colors: ['D', 'E', 'F'], clarities: ['FL', 'IF', 'VVS1', 'VVS2'], sort: 'price_asc',
        note: 'D–F color and VVS2 or higher clarity, lowest price first. Your cut filter stays in place.' },
    };
    var note = tools.querySelector('[data-priority-note]');
    var hint = note.textContent;
    var original = null;
    var active = '';
    function mark(key) {
      active = key;
      note.textContent = key ? presets[key].note + ' Select again to undo.' : hint;
      tools.querySelectorAll('[data-priority]').forEach(function (button) {
        button.setAttribute('aria-pressed', String(button.dataset.priority === key));
      });
    }
    function custom() {
      original = null;
      mark('');
    }
    function grades(name, values) {
      var scale = form.querySelector('[data-scale="' + name + '"]');
      if (!scale) return;
      scale.querySelectorAll('input').forEach(function (box) { box.checked = values.includes(box.value); });
      if (scale.lmPaint) scale.lmPaint();
    }
    tools.querySelectorAll('[data-priority]').forEach(function (button) {
      button.onclick = function () {
        if (!form.reportValidity()) return;
        var key = button.dataset.priority === active ? '' : button.dataset.priority;
        if (!original) original = { colors: selectedGrades('color'), clarities: selectedGrades('clarity'), sort: state.sort };
        var preset = presets[key] || original;
        grades('color', preset.colors || original.colors);
        grades('clarity', preset.clarities || original.clarities);
        state.sort = sortEl.value = preset.sort;
        mark(key);
        if (!key) original = null;
        state.page = 1;
        load();
      };
    });
    form.addEventListener('click', function (event) {
      if (event.target.closest('[data-scale="color"], [data-scale="clarity"]')) custom();
    });
    form.addEventListener('reset', function () {
      custom();
      state.sort = sortEl.value = 'price_asc';
    });
    sortEl.addEventListener('change', custom);

    function layout(mode) {
      resultsEl.classList.toggle('lm-list-mode', mode === 'list');
      views.querySelectorAll('[data-layout]').forEach(function (button) {
        button.setAttribute('aria-pressed', String(button.dataset.layout === mode));
      });
    }
    var storageKey = 'lmny.diamonds.layout';
    try { if (localStorage.getItem(storageKey) === 'list') layout('list'); } catch (_) {}
    views.querySelectorAll('[data-layout]').forEach(function (button) {
      button.onclick = function () {
        layout(button.dataset.layout);
        try { localStorage.setItem(storageKey, button.dataset.layout); } catch (_) {}
      };
    });
    tools.hidden = views.hidden = false;
  }

  function wireScales() {
    form.querySelectorAll('[data-scale]').forEach(function (scale) {
      /* Reset calls this again; repaint instead of adding a second click
         handler, which would toggle each grade twice and cancel out. */
      if (scale.lmPaint) return scale.lmPaint();
      var stops = Array.prototype.slice.call(scale.querySelectorAll('[data-grade]'));
      if (!stops.length) return;
      var fill = scale.querySelector('[data-scale-fill]');
      var hint = scale.parentNode.querySelector('[data-scale-hint]');
      var noun = hint ? hint.textContent : '';

      function paint() {
        var picked = [];
        stops.forEach(function (stop) {
          var on = stop.querySelector('input').checked;
          stop.classList.toggle('is-in-range', on);
          stop.classList.toggle('is-floor', on);
          if (on) picked.push(stop.dataset.grade);
        });
        if (fill) {
          fill.style.left = '0%';
          fill.style.right = '100%';
        }
        if (hint) {
          hint.textContent = picked.length ? picked.join(', ') : noun;
        }
      }

      stops.forEach(function (stop) {
        stop.addEventListener('click', function (event) {
          event.preventDefault();
          var input = stop.querySelector('input');
          input.checked = !input.checked;
          paint();
        });
      });
      scale.lmPaint = paint;
      paint();
    });
  }

  /**
   * Links such as ?shape=Oval (or ?shape=Oval,Pear) pre-select shapes. The
   * homepage search also sends color, clarity, cut (comma lists) and
   * min_carat / max_carat / min_price / max_price.
   */
  function hydrateShapesFromURL() {
    var params;
    try {
      params = new URLSearchParams(window.location.search);
    } catch (e) {
      return;
    }
    var alternatives = window.LMNYDiamondAlternatives;
    var archivedShape = alternatives && alternatives.redirectShape ? alternatives.redirectShape(params) : '';
    if (archivedShape && !params.has('shape') && !params.has('shapes') && !params.has('filter.p.m.custom.diamond_shape')) {
      params.set('shape', archivedShape);
    }
    function list(key) {
      return params.getAll(key).join(',').split(',').map(function (v) { return v.trim().toLowerCase(); }).filter(Boolean);
    }
    // Landing pages (a collection with a preset) open already filtered to their
    // shape and size, unless the link itself carries filters.
    var urlHasFilters = ['shape', 'shapes', 'filter.p.m.custom.diamond_shape', 'color', 'colors', 'clarity', 'clarities', 'cut', 'cuts', 'min_carat', 'max_carat', 'min_price', 'max_price']
      .some(function (key) { return params.has(key); });
    if (!urlHasFilters) {
      // Preserve the sold 1.01 ct oval's tracked redirect and prefill its nearest size range.
      if (window.location.pathname.endsWith('/collections/lab-grown-diamonds') && params.get('lmny_redirect') === 'lg-924390') {
        params.set('shape', 'Oval');
        params.set('min_carat', '0.90');
        params.set('max_carat', '1.10');
      }
      var presetShape = root.dataset.presetShape || '';
      if (presetShape) params.set('shape', presetShape);
      if (root.dataset.presetMinCarat) params.set('min_carat', root.dataset.presetMinCarat);
      if (root.dataset.presetMaxCarat) params.set('max_carat', root.dataset.presetMaxCarat);
    }
    var page = Number(params.get('page'));
    if (Number.isInteger(page) && page > 0) state.page = page;
    var sort = params.get('sort');
    if (['price_asc', 'price_desc', 'carat_asc', 'carat_desc'].indexOf(sort) !== -1) {
      state.sort = sort;
      if (sortEl) sortEl.value = sort;
    }
    // Older links (ring pages) use Shopify's filter.p.m.custom.diamond_shape.
    var shapes = list('shape').concat(list('shapes'), list('filter.p.m.custom.diamond_shape'));
    var matchedShape = false;
    form.querySelectorAll('.lm-shape input').forEach(function (input) {
      var values = String(input.value).toLowerCase().split(',');
      var on = values.some(function (value) { return shapes.indexOf(value.trim()) !== -1; });
      if (on) {
        input.checked = true;
        matchedShape = true;
      }
    });
    if (!matchedShape && shapes.length && window.LMNYDiamondQuery) {
      pinnedShapes = window.LMNYDiamondQuery.queryShapes(shapes);
    }
    // A shape from the link that sits under "More shapes" opens that list.
    var moreShapes = form.querySelector('.lm-dfilter__more-shapes');
    if (moreShapes && moreShapes.querySelector('.lm-shape input:checked')) moreShapes.open = true;
    ['color', 'clarity', 'cut'].forEach(function (name) {
      var plural = { color: 'colors', clarity: 'clarities', cut: 'cuts' }[name];
      var wanted = list(name).concat(list(plural));
      if (!wanted.length) return;
      form.querySelectorAll('[data-scale="' + name + '"] input').forEach(function (input) {
        if (wanted.indexOf(String(input.value).toLowerCase()) !== -1) input.checked = true;
      });
    });
    ['carat', 'price'].forEach(function (key) {
      var wrap = form.querySelector('[data-range-key="' + key + '"]');
      if (!wrap) return;
      var min = Number(params.get('min_' + key));
      var max = Number(params.get('max_' + key));
      var minEl = wrap.querySelector('[data-range-min]');
      var maxEl = wrap.querySelector('[data-range-max]');
      if (params.get('min_' + key) && Number.isFinite(min) && minEl) minEl.value = String(min);
      if (params.get('max_' + key) && Number.isFinite(max) && maxEl) maxEl.value = String(max);
    });
  }

  function wireShapes() {
    form.querySelectorAll('.lm-shape').forEach(function (label) {
      var input = label.querySelector('input');
      if (!input) return;
      label.classList.toggle('is-active', input.checked);
      input.addEventListener('change', function () {
        pinnedShapes = null;
        label.classList.toggle('is-active', input.checked);
      });
    });
  }

  function wireRanges() {
    form.querySelectorAll('[data-range]').forEach(function (wrap) {
      var minEl = wrap.querySelector('[data-range-min]');
      var maxEl = wrap.querySelector('[data-range-max]');
      var fill = wrap.querySelector('[data-range-fill]');
      var floor = Number(wrap.dataset.floor || 0);
      var ceil = Number(wrap.dataset.ceil || 100);
      function paint() {
        if (!fill || !minEl || !maxEl) return;
        var min = Number(minEl.value);
        var max = Number(maxEl.value);
        if (!Number.isFinite(min)) min = floor;
        if (!Number.isFinite(max)) max = ceil;
        var span = ceil - floor || 1;
        var left = Math.max(0, Math.min(100, ((min - floor) / span) * 100));
        var right = Math.max(0, Math.min(100, ((max - floor) / span) * 100));
        fill.style.left = Math.min(left, right) + '%';
        fill.style.right = (100 - Math.max(left, right)) + '%';
      }
      if (minEl) minEl.addEventListener('input', paint);
      if (maxEl) maxEl.addEventListener('input', paint);
      paint();
    });
  }

  /** Link to the stone search carrying only the choices that differ from "any". */
  function goToSearch() {
    var params = new URLSearchParams();
    var shapes = selectedShapes();
    if (shapes.length) params.set('shape', shapes.join(','));
    ['color', 'clarity', 'cut'].forEach(function (name) {
      var picked = selectedGrades(name);
      if (picked.length) params.set(name, picked.join(','));
    });
    ['carat', 'price'].forEach(function (key) {
      var wrap = form.querySelector('[data-range-key="' + key + '"]');
      if (!wrap) return;
      var floor = Number(wrap.dataset.floor);
      var ceil = Number(wrap.dataset.ceil);
      var pair = rangePair(key);
      if (pair.min !== null && pair.min > floor) params.set('min_' + key, String(pair.min));
      if (pair.max !== null && pair.max < ceil) params.set('max_' + key, String(pair.max));
    });
    var query = params.toString();
    window.location.href = searchTarget + (query ? '?' + query : '');
  }

  if (form) {
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (searchOnly) {
        goToSearch();
        return;
      }
      state.page = 1;
      load();
    });
    if (searchOnly) {
      root.querySelectorAll('.lm-dfilter__origin-btn').forEach(function (btn) {
        btn.addEventListener('click', function (e) {
          e.preventDefault();
          searchTarget = btn.getAttribute('href') || searchTarget;
          root.querySelectorAll('.lm-dfilter__origin-btn').forEach(function (other) {
            var on = other === btn;
            other.classList.toggle('is-active', on);
            if (on) other.setAttribute('aria-current', 'page');
            else other.removeAttribute('aria-current');
          });
        });
      });
    }
    var reset = form.querySelector('.lm-dfilter__reset');
    if (reset) {
      reset.addEventListener('click', function (e) {
        e.preventDefault();
        form.reset();
        pinnedShapes = null;
        form.querySelectorAll('.lm-shape').forEach(function (l) {
          l.classList.remove('is-active');
        });
        lockShape();
        wireScales();
        wireRanges();
        state.page = 1;
        load();
      });
    }
    hydrateShapesFromURL();
    if (!searchOnly && resultsEl && sortEl && root.querySelector) wireSearchTools();
    wireScales();
    wireShapes();
    wireRanges();
  }

  if (sortEl) {
    sortEl.addEventListener('change', function () {
      state.sort = sortEl.value || 'price_asc';
      state.page = 1;
      load();
    });
  }

  if (pagerEl) {
    pagerEl.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-page]');
      if (!btn || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      if (btn.tagName === 'A') e.preventDefault();
      state.page = parseInt(btn.getAttribute('data-page'), 10) || 1;
      load();
      root.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  if (resultsEl) {
    resultsEl.addEventListener('click', function (e) {
      if (e.target.closest('[data-diamond-retry]')) {
        load();
        return;
      }
      var buyBtn = e.target.closest('[data-buy-handle], [data-add-handle]');
      if (!buyBtn) return;
      e.preventDefault();
      var handle = buyBtn.getAttribute('data-buy-handle') || buyBtn.getAttribute('data-add-handle');
      var checkout = buyBtn.hasAttribute('data-buy-handle');
      if (!handle) return;
      var original = buyBtn.textContent;
      buyBtn.disabled = true;
      buyBtn.textContent = '…';
      fetch('/products/' + handle + '.js', { headers: { Accept: 'application/json' } })
        .then(function (res) {
          if (!res.ok) throw new Error('Stone is not available to purchase yet');
          return res.json();
        })
        .then(function (product) {
          var variant = (product.variants || []).filter(function (v) {
            return v.available !== false;
          })[0];
          if (!variant || !variant.id) throw new Error('This stone cannot be added to cart');
          if (typeof window.lmAddToCart === 'function') {
            return window.lmAddToCart(variant.id, { checkout: checkout });
          }
          return fetch('/cart/add.js', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ id: variant.id, quantity: 1 }),
          }).then(function (res) {
            return res.json().then(function (data) {
              if (!res.ok || data.status) throw new Error(data.description || 'Could not add to cart');
              if (checkout) window.location.href = '/checkout';
              return data;
            });
          });
        })
        .then(function () {
          if (checkout) return;
          buyBtn.textContent = '✓ Added';
          setTimeout(function () {
            buyBtn.textContent = original;
            buyBtn.disabled = false;
          }, 1800);
        })
        .catch(function (err) {
          buyBtn.textContent = err.message || 'Unavailable';
          setTimeout(function () {
            buyBtn.textContent = original;
            buyBtn.disabled = false;
          }, 2200);
        });
    });
  }

  showArchivedAlternatives();

  initBuilder().then(function (ring) {
    builder = ring;
    if (builder) showBuilder();
    load();
  });
})();
