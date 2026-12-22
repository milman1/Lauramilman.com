(function () {
  'use strict';
  if (window.LMNYGa4) return;
  const destination = 'G-CTWW9B42MX';
  const events = new Set(['builder_opened', 'builder_path_selected', 'build_review_reached', 'product_viewed', 'setting_selected', 'diamond_selected', 'build_saved', 'build_shared', 'band_selected', 'build_added_to_cart', 'diamond_purchase_viewed', 'purchase_mode_selected', 'ring_builder_started', 'diamond_added_to_cart', 'diamond_cart_attempted', 'diamond_cart_failed']);
  const values = {
    screen: ['start', 'catalog', 'detail', 'review', 'diamond_product'],
    purchase_mode: ['build_ring', 'diamond_only'],
    entry_point: ['main_cta', 'sticky_cta', 'setting_card', 'all_settings', 'add_to_cart', 'buy_now'],
    origin: ['lab', 'natural'], device_type: ['mobile', 'desktop'],
    product_kind: ['setting', 'diamond', 'band'],
    failure_reason: ['inventory_unavailable', 'missing_variant', 'shopify_rejected', 'rate_limited', 'server_error', 'request_failed']
  };
  const allowed = () => window.Shopify?.customerPrivacy?.analyticsProcessingAllowed?.() === true;
  const cartHandoffKey = 'lmny_ga4_cart_handoff_v1';
  function clearHandoff() { try { sessionStorage.removeItem(cartHandoffKey); } catch (_) {} }
  let generation = 0, studioReady = -1;
  document.addEventListener('visitorConsentCollected', () => { generation++; if (!allowed()) clearHandoff(); });
  // Use the existing Google app tag. Never initialize/configure another tag,
  // generate an identity, parse GA cookies, or emit standard ecommerce events.
  function send(name, params) {
    if (!allowed()) return Promise.resolve(false);
    const epoch = generation;
    return new Promise(resolve => {
      let attempts = 0;
      let finished = false;
      const timeout = setTimeout(() => finish(false), 10000);
      function finish(sent) { if (!finished) { finished = true; clearTimeout(timeout); resolve(sent); } }
      function attempt() {
        if (finished) return;
        if (!allowed() || generation !== epoch) return finish(false);
        if (typeof window.gtag !== 'function') {
          if (++attempts >= 100) return finish(false);
          setTimeout(attempt, 100); return;
        }
        try {
          // The get callback runs only once the existing destination is ready.
          // Recheck consent there so a delayed tag cannot replay revoked events.
          window.gtag('get', destination, 'client_id', clientId => {
            if (finished) return;
            if (!clientId || !allowed() || generation !== epoch) return finish(false);
            try {
              if (name.startsWith('lmny_studio_')) studioReady = epoch;
              window.gtag('event', name, { ...params, send_to: destination,
                allow_google_signals: false, allow_ad_personalization_signals: false });
              finish(true);
            } catch (_) { finish(false); }
          });
        } catch (_) { finish(false); }
      }
      attempt();
    });
  }
  // Closed vocabulary. Never include search text, size, shared URLs or recipients.
  const studioActions = new Set('open search sort shape setting origin grade weight metal size diamond page next_stones upgrade retry empty error save restore share hint review back exit'.split(' '));
  function track(name, data = {}) {
    if (name === 'studio' && studioActions.has(data.action)) {
      const params = { page_location:'https://www.lauramilman.com/pages/ring-builder?view=ring-studio',
        page_title:'Ring Studio', page_referrer:'', transport_type:'beacon' };
      if (['catalog','setting','diamond','size','ready','error'].includes(data.stage)) params.studio_stage=data.stage;
      if (['home','menu','builder'].includes(data.entry)) params.studio_entry=data.entry;
      if (['lab','natural'].includes(data.origin)) params.origin=data.origin;
      if (['curated','all'].includes(data.quality)) params.studio_quality=data.quality;
      if (/^(Round|Oval|Emerald|Radiant|Marquise|Cushion|Asscher|Pear|Heart|Princess)$/.test(data.shape)) params.studio_shape=data.shape;
      if (['0','1','2','3','4','5'].includes(data.weight)) params.carat_band=data.weight;
      // When navigating, use the already verified destination before the page unloads.
      if (['review','exit','restore'].includes(data.action) && studioReady === generation &&
          allowed() && typeof window.gtag === 'function') {
        try {
          window.gtag('event','lmny_studio_'+data.action,{ ...params, send_to:destination,
            allow_google_signals:false, allow_ad_personalization_signals:false });
          return Promise.resolve(true);
        } catch (_) { return Promise.resolve(false); }
      }
      return send('lmny_studio_'+data.action,params);
    }
    if (name === 'private_viewing_submitted') {
      return send('lmny_private_viewing_submitted', {
        page_location: 'https://www.lauramilman.com/pages/private-clients',
        page_title: 'Private Clients', page_referrer: ''
      });
    }
    if (!events.has(name) || !allowed()) return Promise.resolve(false);
    const productEvent = ['diamond_purchase_viewed', 'purchase_mode_selected', 'ring_builder_started', 'diamond_added_to_cart', 'diamond_cart_attempted', 'diamond_cart_failed'].includes(name);
    if (productEvent && data.screen !== 'diamond_product') return Promise.resolve(false);
    const params = { page_location: 'https://www.lauramilman.com/pages/ring-builder', page_referrer: '', page_title: 'Build your ring' };
    if (data.screen === 'diamond_product') {
      if (!/^(lg|nd)-[a-z0-9-]{1,96}$/.test(data.product_handle || '')) return Promise.resolve(false);
      params.page_location = 'https://www.lauramilman.com/products/' + data.product_handle;
      params.page_title = 'Diamond details';
    }
    Object.entries(values).forEach(([key, choices]) => { if (choices.includes(data[key])) params[key] = data[key]; });
    if (Number.isInteger(data.band_count) && data.band_count >= 0 && data.band_count <= 2) params.band_count = data.band_count;
    if (name === 'build_added_to_cart') {
      // GA's callback can precede network batching. Carry this verified cart
      // conversion across the imminent navigation, then send from the cart.
      try {
        sessionStorage.setItem(cartHandoffKey, JSON.stringify({ expires: Date.now() + 120000, params }));
        return Promise.resolve(true);
      } catch (_) { return Promise.resolve(false); }
    }
    return send('lmny_' + name, params);
  }
  window.LMNYGa4 = { track };
  const homepageHandoffKey = 'lmny_ga4_homepage_hero_v1';
  const heroActions = new Set(['loose_diamonds', 'build_ring']);
  const diamondCards = new Set(['fancy_yellow', 'lab_grown', 'natural', 'old_mine', 'ashoka_style']);
  function sendHomepageClick({ action, card, position, button }) {
    const params = { page_location: 'https://www.lauramilman.com/', page_referrer: '' };
    if (diamondCards.has(card)) return send('lmny_diamond_edit_' + card + '_click', params);
    if (!Number.isInteger(position) || position < 1 || position > 12 || !['primary', 'secondary'].includes(button)) return;
    const name = heroActions.has(action) ? 'lmny_home_hero_' + action + '_click' : 'lmny_homepage_hero_click';
    return send(name, { ...params, slide_position: position, cta_position: button });
  }
  function homepageClick(event) {
    const link = event.target.closest?.('a[href]');
    if (!link || event.defaultPrevented || !allowed()) return;
    const card = link.closest('[data-diamond-edit-card]')?.dataset.diamondEditCard;
    const button = link.dataset.holidayCta;
    if (!diamondCards.has(card) && !button) return;
    const click = {
      card, button, position: Number(link.dataset.holidayPosition), action: link.dataset.homeHeroAction
    };
    const current = window.location;
    const destination = new URL(link.href, current.href);
    // GA may batch a click after the page unloads. Send from the next page
    // on same-tab navigation, without delaying the link or passing URL data to GA.
    if (event.button === 0 && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
        (!link.target || link.target === '_self') && destination.origin === current.origin &&
        (destination.pathname !== current.pathname || destination.search !== current.search)) {
      try {
        sessionStorage.setItem(homepageHandoffKey, JSON.stringify({
          ...click, path: destination.pathname, expires: Date.now() + 30000
        }));
        return;
      } catch (_) {}
    }
    sendHomepageClick(click);
  }
  document.addEventListener('click', homepageClick);
  document.addEventListener('auxclick', event => { if (event.button === 1) homepageClick(event); });
  document.addEventListener('DOMContentLoaded', () => {
    if (window.Shopify?.customerPrivacy || !document.querySelector('a[data-holiday-cta], [data-diamond-edit-card]')) return;
    try { window.Shopify?.loadFeatures?.([{ name: 'consent-tracking-api', version: '0.2' }], () => {}); } catch (_) {}
  }, { once: true });

  function flushHomepageHandoff() {
    let pending;
    try {
      pending = JSON.parse(sessionStorage.getItem(homepageHandoffKey) || 'null');
      sessionStorage.removeItem(homepageHandoffKey);
    } catch (_) { return; }
    if (!pending || pending.path !== window.location.pathname ||
        !Number.isFinite(pending.expires) || pending.expires < Date.now() || pending.expires > Date.now() + 30000) return;
    sendHomepageClick(pending);
  }
  document.addEventListener('visitorConsentCollected', () => {
    if (!allowed()) {
      try { sessionStorage.removeItem(homepageHandoffKey); } catch (_) {}
    }
  });
  let hasHomepageHandoff = false;
  try { hasHomepageHandoff = !!sessionStorage.getItem(homepageHandoffKey); } catch (_) {}
  if (hasHomepageHandoff) {
    if (window.Shopify?.customerPrivacy) flushHomepageHandoff();
    else if (window.Shopify?.loadFeatures) {
      try { window.Shopify.loadFeatures([{ name: 'consent-tracking-api', version: '0.2' }], flushHomepageHandoff); } catch (_) {}
    }
  }
  if (/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?cart\/?$/.test(new URL(window.location.href).pathname)) {
    let viewed = false;
    function cartViewed() {
      const form = document.querySelector?.('[data-lmny-cart]');
      const kind = form?.dataset.lmnyCart;
      if (viewed || !allowed() || !['ring_build', 'loose_diamond', 'other'].includes(kind)) return;
      viewed = true;
      send('lmny_cart_with_items_viewed', {
        page_location: 'https://www.lauramilman.com/cart', page_title: 'Cart', page_referrer: '',
        cart_kind: kind, cart_blocked: form.querySelector('[data-incomplete-ring]') ? 'yes' : 'no'
      }).then(sent => { if (!sent) viewed = false; });
    }
    document.addEventListener('DOMContentLoaded', () => {
      if (window.Shopify?.customerPrivacy) cartViewed();
      else if (window.Shopify?.loadFeatures) {
        try { window.Shopify.loadFeatures([{ name: 'consent-tracking-api', version: '0.2' }], cartViewed); } catch (_) {}
      }
    });
    document.addEventListener('visitorConsentCollected', cartViewed);
  }
  function flushCartHandoff() {
    if (!allowed()) { clearHandoff(); return; }
    if (!/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?cart\/?$/.test(new URL(window.location.href).pathname)) return;
    let pending;
    try { pending = JSON.parse(sessionStorage.getItem(cartHandoffKey) || 'null'); } catch (_) {}
    clearHandoff(); // Claim once: reloads and duplicate consent events cannot replay it.
    if (!pending || !Number.isFinite(pending.expires) || pending.expires < Date.now() || pending.expires > Date.now() + 120000) return;
    const params = { page_location: 'https://www.lauramilman.com/pages/ring-builder', page_referrer: '', page_title: 'Build your ring' };
    Object.entries(values).forEach(([key, choices]) => { if (choices.includes(pending.params?.[key])) params[key] = pending.params[key]; });
    if (Number.isInteger(pending.params?.band_count) && pending.params.band_count >= 0 && pending.params.band_count <= 2) params.band_count = pending.params.band_count;
    send('lmny_build_added_to_cart', params);
  }
  document.addEventListener('visitorConsentCollected', flushCartHandoff);
  let hasHandoff = false;
  try { hasHandoff = !!sessionStorage.getItem(cartHandoffKey); } catch (_) {}
  if (hasHandoff) {
    if (window.Shopify?.customerPrivacy) flushCartHandoff();
    else if (window.Shopify?.loadFeatures) {
      try { window.Shopify.loadFeatures([{ name: 'consent-tracking-api', version: '0.2' }], flushCartHandoff); } catch (_) {}
    }
  }
  if (!new URL(window.location.href).searchParams.has('lmny_redirect')) return;
  let redirectSent = false;
  function redirect() {
    if (redirectSent || !allowed()) return;
    const url = new URL(window.location.href);
    const handle = url.searchParams.get('lmny_redirect');
    if (!['www.lauramilman.com', 'lauramilman.com'].includes(url.hostname) || url.protocol !== 'https:') return;
    if (!/^(lg|nd)-[a-z0-9-]{1,96}$/.test(handle || '') || !/^\/collections\/[a-z0-9-]+$/.test(url.pathname)) return;
    let referrer = '';
    try { const ref = new URL(document.referrer); if (['https:', 'http:'].includes(ref.protocol)) referrer = ref.origin + '/'; } catch (_) {}
    redirectSent = true;
    send('lmny_diamond_redirect_landing', {
      page_location: 'https://www.lauramilman.com' + url.pathname,
      page_title: 'Diamond alternatives', page_referrer: referrer,
      original_diamond: handle, redirect_collection: url.pathname.slice('/collections/'.length),
      origin: handle.startsWith('nd-') ? 'natural' : handle.startsWith('lg-color-') ? 'colored_lab' : 'lab'
    }).then(sent => { if (!sent) redirectSent = false; });
  }
  document.addEventListener('visitorConsentCollected', redirect);
  if (window.Shopify?.customerPrivacy) redirect();
  else if (window.Shopify?.loadFeatures) {
    try { window.Shopify.loadFeatures([{ name: 'consent-tracking-api', version: '0.2' }], redirect); } catch (_) {}
  }
})();
