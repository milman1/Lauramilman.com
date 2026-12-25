(function () {
  'use strict';
  async function initialize() {
    const root = document.getElementById('lmny-ring-builder');
    if (!root || root.dataset.initialized) return;
    root.dataset.initialized = 'true';
    const cfg = JSON.parse(root.querySelector('[data-flow-config]').textContent);
    // The main page also serves the full diamond search, review and classic fallback.
    const here = new URL(location.href);
    const params = here.searchParams;
    const studio = root.hasAttribute('data-studio-entry') && cfg.currency === 'USD' &&
      !params.has('classic') && !params.has('edit_group') && !window.Shopify?.designMode;
    function studioURL(setting, diamond) {
      const u = new URL(here);
      u.searchParams.set('view', 'ring-studio');
      u.searchParams.delete('step');
      u.searchParams.delete('start');
      if (setting) u.searchParams.set('setting', setting);
      else u.searchParams.delete('setting');
      if (diamond) u.searchParams.set('diamond', diamond);
      else u.searchParams.delete('diamond');
      u.hash = '';
      return u;
    }
    function enterStudio() {
      if (!studio || here.hash || params.has('step') || params.has('view') || params.has('contact_posted') ||
          (params.has('setting') && params.has('diamond'))) return false;
      // Preserve filter deep links, custom orders and unfinished classic builds.
      if (['design','style','origin','metal','color','clarity','cut','min_carat','max_carat','min_price','max_price','sort'].some(k=>params.has(k))) return false;
      if (params.get('start')==='diamond' && !params.has('diamond')) return false;
      if (params.has('shape') && params.get('start')!=='setting' && !params.has('diamond') && !params.has('setting')) return false;
      if (!params.has('setting') && !params.has('diamond') && !params.has('start')) {
        try {
          const draft=JSON.parse(localStorage.getItem('lmRingFlowV1'));
          if (draft && (draft.setting || draft.diamond || draft.designDraft || draft.editGroup) && Date.now()-Number(draft.saved)<30*86400000) return false;
        } catch {}
      }
      const u=new URL(here);
      u.searchParams.set('view','ring-studio');
      location.replace(u.href);
      return true;
    }
    if (enterStudio()) return;
    if (cfg.catalogPath && cfg.catalogPages > 1) {
      try {
        cfg.settings = await fullSettings(cfg.catalogPath);
      } catch {
        const notice = document.createElement('p');
        notice.setAttribute('role','alert');
        notice.textContent = 'Only part of the setting collection loaded. Refresh to retry.';
        root.prepend(notice);
      }
      if (!root.isConnected) return;
    }
    const main = root.querySelector('[data-flow-main]');
    const aside = root.querySelector('[data-flow-summary]');
    const status = root.querySelector('[data-flow-status]');
    const sentBox = root.querySelector('[data-ring-sent]');
    const shapeSource = root.querySelector('[data-diamond-filter-template]');
    const shapeDoc = new DOMParser().parseFromString(shapeSource ? shapeSource.innerHTML : '', 'text/html');
    if (window.lmnySettingSizes) cfg.settings.forEach(window.lmnySettingSizes);
    const listedShapes = [...shapeDoc.querySelectorAll('.lm-shape__name')].map(el => el.textContent.trim()).filter(Boolean);
    const shapeTokens = [...shapeDoc.querySelectorAll('.lm-shape input')].flatMap(input => String(input.value).toLowerCase().split(',')).map(value => value.trim()).filter(Boolean);
    const shapes = [...new Set(listedShapes.concat((cfg.settings || []).map(product => String(product.shape || '')).filter(Boolean)))];
    const shapeKnown = token => {
      const key = String(token || '').trim().toLowerCase();
      if (!key) return true;
      return shapes.some(shape => shape.toLowerCase() === key) || shapeTokens.includes(key);
    };
    const handlePattern = /^[a-z0-9][a-z0-9-]{0,99}$/;
    const storageKey = 'lmRingFlowV1';
    const keepFor = 30 * 24 * 60 * 60 * 1000;
    const translations = Object.fromEntries(Object.entries(cfg.copy).map(([key, value]) => [key, String(value).replace(/&(amp|lt|gt|quot|#39|#x27);/g, entity => ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&#x27;': "'" }[entity]))]));
    const t = (key, values = {}) => Object.entries(values).reduce((s, [k, v]) => s.replaceAll('{{ ' + k + ' }}', String(v)).replaceAll('__' + k + '__', String(v)), translations[key] || key);
    const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const base = (cfg.root || '/').replace(/\/?$/, '/');
    const route = path => base + path;
    const money = (cents, currency = cfg.currency) => new Intl.NumberFormat(document.documentElement.lang || 'en-US', { style: 'currency', currency: currency || 'USD' }).format(cents / 100);
    const safeURL = value => {
      try {
        if (!value) return '';
        const u = new URL(String(value), window.location.origin);
        return u.protocol === 'https:' || u.origin === window.location.origin ? u.href : '';
      } catch (_) { return ''; }
    };
    const counted = (key, count) => t(Number(count) === 1 && translations[key + '_one'] ? key + '_one' : key, { count: Number(count).toLocaleString() });
    const button = (key, action, cls = 'primary', extra = '') => `<button type="button" class="${cls}" data-action="${esc(action)}" ${extra}>${esc(t(key))}</button>`;
    const image = (src, alt = '', cls = '', eager = false) => safeURL(src) ? `<img class="${cls}" src="${esc(safeURL(src))}" alt="${esc(alt)}" width="800" height="800" loading="${eager ? 'eager' : 'lazy'}" decoding="async">` : '';
    const state = { screen: 'start', kind: 'diamond', entry: '', setting: null, diamond: null, bandSelections: [{ product: null, options: [] }, { product: null, options: [] }], bandSlot: 0, bandsCollapsed: false, bandCategory: 'diamond', showAllBands: true, bandMetal: '', bandStyle: '', options: [], size: '', choicePrompt: false, engraving: '', font: 'block', date: '', detail: null, photo: 0, page: 1, totalPages: 1, rows: [], busy: false, generation: 0, group: '', editGroup: '', filters: { origin: 'lab', shape: 'Oval', style: '', metal: '', color: '', clarity: '', cut: '', min_carat: '', max_carat: '', min_price: '', max_price: '', sort: 'price_asc' } };
    let historyMode = 'replace', navPush = false;
    let designDraft = null;
    // The picker edits one slot; totals, persistence and cart operations use both.
    Object.defineProperties(state, {
      band: { get: () => state.bandSelections[state.bandSlot].product, set: p => { state.bandSelections[state.bandSlot].product = p; } },
      bandOptions: { get: () => state.bandSelections[state.bandSlot].options, set: options => { state.bandSelections[state.bandSlot].options = options; } }
    });
    const knownSettings = new Map(cfg.settings.filter(p => p.setting && shapes.includes(p.shape)).map(p => [p.handle, p]));
    // Some bands are tagged in Rings but absent from the curated collections.
    // Load only the small card fields. Always read the exact variants on selection.
    cfg.bands = [...new Map((cfg.bands || []).map(p => [p.handle, p])).values()];
    const knownBands = new Set(cfg.bands.map(p => p.handle));
    let supplementalBands;
    function expandBands() {
      if (!cfg.liveCatalog) return Promise.resolve();
      if (supplementalBands) return supplementalBands;
      const page = n => request(route('collections/rings?view=builder-bands&page=' + n), { timeout: 9000 });
      supplementalBands = (async () => {
        const first = await page(1);
        if (!Array.isArray(first.bands) || !Number.isInteger(first.pages) || first.pages > 125) return;
        const pages = [first];
        for (let n = 2; n <= first.pages; n += 4) {
          const requests = Array.from({length: Math.min(4, first.pages - n + 1)}, (_, i) => page(n + i));
          pages.push(...await Promise.all(requests));
        }
        for (const b of pages.flatMap(p => p.bands)) {
          if (!b || !handlePattern.test(b.handle) || knownBands.has(b.handle) || !safeURL(b.image) || !(b.price > 0)) continue;
          cfg.bands.push(b); knownBands.add(b.handle);
        }
        const picker = main.querySelector('.band-upsell');
        if (picker && !state.busy && !state.bandsCollapsed) {
          const dropdown = picker.querySelector('[data-band-product]');
          if (dropdown) dropdown.innerHTML = '<option value="">' + esc(t('no_band')) + '</option>' + bandOptions();
          const tabs = picker.querySelector('.band-categories');
          if (tabs) tabs.outerHTML = bandCategories();
          const filters = picker.querySelector('.band-filters');
          if (filters) filters.outerHTML = bandFilters();
          const cards = picker.querySelector('.band-cards');
          if (cards) { picker.querySelector('[data-band-count]')?.remove(); cards.outerHTML = bandCards(); }
        }
      })().catch(() => { supplementalBands = null; });
      return supplementalBands;
    }

    const settingCount = shape => [...supplierDesigns, ...shopDesigns].filter(design => !design.upgradeFrom && String(shape || '').split(',').some(s => s.trim().toLowerCase() === design.shape.toLowerCase())).length;
    const settingShape = shape => {
      const listed = String(shape || '').split(',').map(s => s.trim()).filter(Boolean);
      const own = shapes.find(s => listed.some(l => l.toLowerCase() === s.toLowerCase()) && settingCount(s));
      return own || shapes.slice().sort((a, b) => settingCount(b) - settingCount(a))[0] || listed[0] || '';
    };
    const fromPrice = p => {
      const prices = p.variants.filter(v => v.available).map(v => v.price);
      const low = Math.min(...prices);
      return prices.some(price => price !== low) ? t('price_from', { price: money(low) }) : money(low);
    };
    function accentText(p) {
      const n = Number(p.accent);
      if (p.accent != null && p.accent !== '' && Number.isFinite(n)) return t('accent_carat', { carat: n.toFixed(2) });
      const match = String(p.handle || '').match(/-(\d+)-(\d+)-ct$/);
      return match ? t('accent_carat', { carat: Number(match[1] + '.' + match[2]).toFixed(2) }) : '';
    }
    function settingHeading(p) {
      const accent = accentText(p);
      const duplicated = [...knownSettings.values()].filter(s => s.title === p.title).length > 1;
      return duplicated && accent ? p.title + ' — ' + accent : p.title;
    }
    function settingSubtitle(p) {
      return [p.shape, t('setting_only'), p.metalLabel, accentText(p)].filter(Boolean).join(' · ');
    }
    function metalPriceLines(p) {
      const lines = new Map();
      for (const v of (p.variants || []).filter(v => v.available)) {
        const label = (p.options || []).map((o, i) => /size/i.test(o.name) || o.name === 'Title' ? '' : v.options[i]).filter(Boolean).join(' · ');
        if (!label) continue;
        const price = Number(v.price);
        if (!lines.has(label) || price < lines.get(label)) lines.set(label, price);
      }
      return [...lines.entries()];
    }
    function settingPriceHtml(p) {
      const lines = metalPriceLines(p);
      if (lines.length <= 1) return esc(lines.length ? money(lines[0][1]) : fromPrice(p));
      return lines.map(([label, price]) => `<span class="metal-price">${esc(label)} ${esc(money(price))}</span>`).join('');
    }
    const metalOf = text => (String(text || '').match(/platinum|white|yellow|rose/i) || [''])[0].toLowerCase();
    const metalName = metal => t('metal_' + metal);
    const settingMetals = p => [...new Set(p.variants.filter(v => v.available).map(v => metalOf(v.options.join(' '))).concat(metalOf(p.title)).filter(Boolean))];
    let ready = false, searchTimer = 0;
    let diamondSearchStarted = false;
    const coloredCollections = {
      'colored-lab': 'colored-lab-grown-diamonds',
      'colored-natural': 'colored-natural-diamonds'
    };
    const isColored = origin => Object.hasOwn(coloredCollections, origin);

    const isBandSize = o => /^(?:us )?(?:ring )?size$/i.test(o.name.trim());
    const bandProperties = b => Object.fromEntries(b.product.options.flatMap((o,i) =>
      o.property ? [[o.property, b.options[i]]] : []));
    const bandPropertiesMatch = (b, line) => Object.entries(bandProperties(b)).every(([key, value]) =>
      line.properties?.[key] === value);
    const bandVariant = (slot = state.bandSlot) => {
      const b = state.bandSelections[slot];
      if (!b.product || b.product.options.some((o, i) => o.property && !o.values.includes(b.options[i]))) return null;
      return b.product.variants.find(v => v.available && v.options.every((value, i) => value === b.options[i])) || null;
    };
    const chosenBands = () => state.bandSelections.map((b, slot) => ({ ...b, slot, variant: bandVariant(slot) })).filter(b => b.product);
    const bandsValid = () => chosenBands().every(b => b.variant);
    const hasBands = () => chosenBands().length > 0;
    const bandLabel = slot => t(slot ? 'band_for_partner' : 'band_for_ring');
    const bandOptionText = b => b.product.options.map((o, i) => o.name === 'Title' ? '' : o.name + ': ' + (b.options[i] || t('choose_option'))).filter(Boolean).join(' · ');
    const both = () => state.setting && state.diamond;
    const sizeIndex = p => p.options.findIndex(o => /size/i.test(o.name));
    const optionsOf = p => p.options.filter(o => !/size/i.test(o.name) && o.name !== 'Title');
    function optionsReady(p = state.setting) {
      if (!p) return false;
      const si = sizeIndex(p);
      return p.options.every((o, i) => i === si || o.name === 'Title' || o.values.length < 2 || state.options[i]);
    }
    function chosenDetails(p) {
      if (!p) return '';
      const si = sizeIndex(p);
      return p.options.map((o, i) => i === si || o.name === 'Title' || !state.options[i] ? '' : state.options[i]).filter(Boolean).join(' · ');
    }
    // An empty size must not match a variant. The first available variant is
    // often size 6, and treating "no choice" as that variant put size 6 in the bag.
    function pickedVariant(p = state.setting) {
      if (!p || !state.size || !optionsReady(p)) return null;
      const si = sizeIndex(p);
      return p.variants.find(v => v.available && v.options.every((value, i) => i === si ? state.size === 'unsure' || String(value) === String(state.size) : value === state.options[i])) || null;
    }
    function explicitOptions(p, seed) {
      const si = sizeIndex(p);
      return p.options.map((o, i) => {
        if (o.name === 'Title') return seed?.[i] || o.values[0] || '';
        if (i === si || o.values.length > 1) return '';
        return o.values[0] || seed?.[i] || '';
      });
    }
    const styleOf = p => /three[- ]stone/i.test(p.title + ' ' + p.handle) ? 'three-stone' : /hidden[- ]halo/i.test(p.title + ' ' + p.handle) ? 'hidden-halo' : /solitaire/i.test(p.title + ' ' + p.handle) ? 'solitaire' : '';
    const variantPrice = p => p === state.setting ? pickedVariant(p)?.price : p?.variants?.find(v => v.available)?.price;
    const subtotal = () => (variantPrice(state.setting) || 0) + (state.diamond?.price || 0) + chosenBands().reduce((total, b) => total + (b.variant?.price || 0), 0);
    // The consent API is not automatically present on every storefront visit.
    // Wait for its supported loader; never interpret an unavailable API as consent.
    const privacyReady = new Promise(resolve => {
      if (window.Shopify?.customerPrivacy) return resolve();
      if (!window.Shopify?.loadFeatures) return resolve();
      try { window.Shopify.loadFeatures([{ name: 'consent-tracking-api', version: '0.2' }], () => resolve()); }
      catch (_) { resolve(); }
    });
    let openedTracked = false;
    function track(event, extra = {}) {
      const data = { screen: state.screen, origin: state.diamond?.origin || state.filters.origin, band_count: chosenBands().length, device_type: matchMedia('(max-width: 768px)').matches ? 'mobile' : 'desktop', ...extra };
      return privacyReady.then(() => {
        if (!root.isConnected || window.Shopify?.customerPrivacy?.analyticsProcessingAllowed?.() !== true) return;
        if (event === 'builder_opened' && openedTracked) return;
        if (typeof window.LMNYGa4?.track !== 'function') return;
        if (event === 'builder_opened') openedTracked = true;
        // Share the storefront Google tag and its session identity.
        return window.LMNYGa4.track(event, data).then(result => {
          if (event === 'builder_opened' && result === false) openedTracked = false;
        });
      }).catch(() => { if (event === 'builder_opened') openedTracked = false; });
    }
    document.addEventListener('visitorConsentCollected', () => {
      if (ready && !openedTracked) track('builder_opened');
    });
    function consultationLink() {
      const url = new URL(cfg.appointment, location.origin);
      url.searchParams.set('interest', 'ring');
      if (both()) url.hash = 'ring=' + encodeURIComponent(ringLink().href);
      return url.href;
    }
    function meetingLink(href, key, cls) {
      const url = safeURL(href);
      if (!url) return '';
      return `<a class="${cls}" href="${esc(url)}" target="_blank" rel="noopener">${esc(t(key))}<span class="sr-only"> (opens in a new tab)</span></a>`;
    }
    function meetingOffer() {
      const link = meetingLink(cfg.virtualMeeting, 'book_private_viewing', 'primary');
      if (!link) return '';
      return `<p class="quiet meeting-note">${esc(t('meeting_note'))}</p><div class="meeting-actions">${link}</div>`;
    }
    function notice(message, error = false) {
      status.textContent = message;
      status.classList.toggle('error', error);
      status.setAttribute('role', error ? 'alert' : 'status');
    }
    const urlFilters = ['design', 'origin', 'shape', 'style', 'metal', 'color', 'clarity', 'cut', 'min_carat', 'max_carat', 'min_price', 'max_price', 'sort'];
    function persist() {
      const stored = { designDraft, bands: state.bandSelections.map(b => ({ handle: b.product?.handle, options: b.options })), bandSlot: state.bandSlot, entry: state.entry, setting: state.setting?.handle, diamond: state.diamond?.handle, size: state.size, options: state.options, engraving: state.engraving, font: state.font, date: state.date, screen: state.screen, filters: state.filters, group: state.group, editGroup: state.editGroup };
      try { localStorage.setItem(storageKey, JSON.stringify({ ...stored, saved: Date.now() })); if (ready && both() && !state.savedEvent) { state.savedEvent = true; track('build_saved'); } } catch (_) {}
      const u = new URL(window.location.href);
      if (u.hash.startsWith('#build=') || u.hash.startsWith('#ring-size=')) u.hash = '';
      for (const k of ['setting', 'diamond', 'step', 'edit_group', ...urlFilters]) u.searchParams.delete(k);
      if (state.entry === 'setting' || state.entry === 'diamond') u.searchParams.set('start', state.entry);
      if (state.editGroup) u.searchParams.set('edit_group', state.editGroup);
      if (stored.setting) u.searchParams.set('setting', stored.setting);
      if (stored.diamond) u.searchParams.set('diamond', stored.diamond);
      const step = state.screen === 'review' ? 'review' : state.screen === 'catalog' || state.screen === 'detail' ? state.kind : '';
      if (step) u.searchParams.set('step', step);
      for (const key of urlFilters) {
        const value = state.filters[key];
        const skip = !value || (key === 'origin' && value === 'lab') || (key === 'sort' && value === 'price_asc') || (key === 'shape' && value === 'Oval' && !state.filters.style);
        if (!skip) u.searchParams.set(key, value);
      }
      const next = u.pathname + u.search + u.hash;
      const current = window.location.pathname + window.location.search + window.location.hash;
      if (next !== current) {
        if (historyMode === 'push') history.pushState({ lmRing: 1 }, '', next);
        else history.replaceState({ lmRing: 1 }, '', next);
      }
    }
    async function request(url, options = {}) {
      const timeout = options.timeout || 20000;
      const parent = options.signal;
      const rest = { ...options };
      delete rest.timeout;
      delete rest.signal;
      const controller = new AbortController();
      const stopParent = () => controller.abort();
      if (parent) {
        if (parent.aborted) controller.abort();
        else parent.addEventListener('abort', stopParent, { once: true });
      }
      let timer;
      const timed = new Promise((_, reject) => {
        timer = setTimeout(() => {
          const error = new Error(t('load_timeout'));
          error.name = 'TimeoutError';
          reject(error);
          controller.abort();
        }, timeout);
      });
      try {
        return await Promise.race([fetch(url, { ...rest, signal: controller.signal }).then(async res => {
          const data = await res.json().catch(error => {
            if (res.ok) throw error;
            return {};
          });
          if (!res.ok || data.status >= 400) {
            const error = new Error(data.description || data.error || t('request_failed'));
            error.status = res.ok ? data.status : res.status;
            error.retryAfter = res.headers.get('Retry-After');
            throw error;
          }
          return data;
        }), timed]);
      } finally {
        clearTimeout(timer);
        if (parent) parent.removeEventListener('abort', stopParent);
      }
    }
    function apiHeaders() {
      return cfg.apiKey ? { Accept: 'application/json', apikey: cfg.apiKey, Authorization: 'Bearer ' + cfg.apiKey } : { Accept: 'application/json' };
    }
    async function product(handle) {
      if (!handlePattern.test(handle || '')) throw new Error(t('unavailable'));
      const p = await request(route('products/' + handle + '?view=ring-flow-data'), { cache: 'no-store', headers: { Accept: 'text/html' } });
      if (p.handle !== handle || !p.available || !Array.isArray(p.variants) || !p.variants.some(v => v.available && Number.isFinite(v.price) && v.price > 0)) throw new Error(t('unavailable'));
      window.lmnySettingSizes?.(p);
      if (p.band && !p.options.some(isBandSize)) {
        p.options.push({ name: 'Requested US ring size', property: 'Ring size', values: Array.from({length:21}, (_, i) => String(3 + i / 2)) });
      }
      if (p.band && /yellow, white or rose gold/i.test(p.metalLabel || '') &&
          p.options.length === 2 && p.options.some(isBandSize) && p.options.some(o => /^jewelry material$/i.test(o.name))) {
        p.options.push({ name: 'Requested gold color', property: 'Requested gold color', values: ['Yellow gold', 'White gold', 'Rose gold'] });
      }
      return p;
    }
    function setSetting(p, restore = false) {
      if (!p.setting || !knownSettings.has(p.handle) || !shapes.includes(p.shape)) throw new Error(t('bad_selection'));
      if (state.diamond && p.shape !== state.diamond.shape) throw new Error(t('wrong_shape'));
      const previous = state.options.slice();
      state.setting = p;
      if (!restore) {
        const first = p.variants.find(v => v.available && state.filters.metal && metalOf(v.options.join(' ')) === state.filters.metal) || p.variants.find(v => v.available);
        // Multi-value metals stay blank until the shopper picks one. A single
        // metal is the only choice, so it can be selected and highlighted.
        state.options = explicitOptions(p, first?.options);
        p.options.forEach((o, i) => {
          if (sizeIndex(p) !== i && o.name !== 'Title' && o.values.length > 1 && previous[i] && o.values.includes(previous[i])) state.options[i] = previous[i];
        });
        const si = sizeIndex(p);
        if (si >= 0 && state.size && state.size !== 'unsure' && !p.variants.some(v => v.available && String(v.options[si]) === String(state.size))) state.size = '';
      }
      state.filters.shape = p.shape;
    }
    async function diamond(handle, supplied) {
      const p = await product(handle);
      if (p.setting || !['Lab-Grown Diamond', 'Natural Diamond'].includes(p.type) || !p.shape || !shapeKnown(p.shape)) throw new Error(t('unavailable'));
      if (state.setting && state.setting.shape !== p.shape) throw new Error(t('wrong_shape'));
      let spec = supplied;
      if (!spec && cfg.apiBase) {
        const ref = handle.replace(/^(lg|nd)-/, '');
        try { spec = (await request(cfg.apiBase + '?stock_ref=' + encodeURIComponent(ref), { headers: apiHeaders() })).stone; } catch (_) {}
      }
      return { ...p, price: p.variants.find(v => v.available).price, variant: p.variants.find(v => v.available).id, spec: spec || {}, origin: p.type === 'Natural Diamond' ? 'natural' : 'lab' };
    }
    function reviewAction(action) {
      const label = state.busy ? 'adding' : !state.size ? 'choose_size' : !optionsReady() || !pickedVariant() || !bandsValid() ? 'choose_option' : chosenBands().length > 1 ? 'add_with_bands' : hasBands() ? 'add_with_band' : 'add';
      const hint = !state.size ? 'size_required' : !optionsReady() ? 'metal_required' : !pickedVariant() ? 'size_unavailable' : !bandsValid() ? 'band_options_required' : '';
      return button(label, action, 'primary', state.busy || !both() ? 'disabled' : '') + (hint ? `<p class="${state.choicePrompt ? 'error' : 'quiet'} next-step">${esc(t(hint))}</p>` : '');
    }
    function diamondOffer(stone, total, mode = 'summary') {
      if (!['Lab-Grown Diamond', 'Natural Diamond'].includes(stone?.type) ||
          !Number.isSafeInteger(stone.price) || !Number.isSafeInteger(total) || total < stone.price) return '';
      return `<lm-diamond-offer cents="${stone.price}" total="${total}" mode="${mode}" currency="${esc(cfg.currency || 'USD')}"></lm-diamond-offer>`;
    }
    function summary() {
      aside.hidden = state.screen === 'start' || (state.screen === 'catalog' && (state.kind === 'diamond' || (!state.diamond && !state.setting)));
      root.querySelector('.layout').classList.toggle('solo', aside.hidden);
      root.querySelector('[data-flow-dock]').hidden = aside.hidden;
      document.body.classList.toggle('has-pdp-sticky', !aside.hidden);
      if (aside.hidden) return;
      const designForm = main.querySelector('[data-design-checkout][open] [data-buy-design]');
      const design = designForm && supplierDesigns.find(item => item.reference === designForm.dataset.buyDesign);
      const combined = design ? designTotal(design, state.diamond) : null;
      const total = design ? combined == null ? t('total_at_checkout') : money(combined, 'USD') : money(subtotal());
      const offerTotal = design ? combined : subtotal();
      const totalLabel = t(hasBands() ? 'order_subtotal' : both() || design ? 'subtotal' : 'selected_total');
      const size = designForm?.elements.namedItem('size');
      const designAction = design ? button(size?.value ? 'continue_shopify_checkout' : 'choose_ring_size', 'advance-design', 'primary', state.busy ? 'disabled' : '') : '';
      aside.innerHTML = `<h2>${esc(t('your_ring'))}</h2><div class="summary-items">${['setting', 'diamond'].map(k => {
        const customSetting = k === 'setting' && design;
        const p = customSetting || state[k];
        const price = customSetting ? design.price : k === 'setting' ? variantPrice(p) : p?.price;
        const detail = customSetting ? design.metal : k === 'setting' ? chosenDetails(p) : '';
        const formattedPrice = price == null ? esc(t(k === 'setting' && state.size && !optionsReady() ? 'metal_required' : 'size_unavailable')) : customSetting ? money(price, 'USD') + (cfg.currency === 'USD' ? '' : ' USD') : money(price);
        return `<div class="sum-item"><div class="sum-title"><span class="eyebrow">${esc(t(k))}</span>${p ? button('change', customSetting ? 'browse-settings' : 'change-' + k, 'link') : ''}</div>${p ? `<div class="sum-product">${image(p.image, '', 'thumb')}<div>${esc(p.title)}${detail ? ' · ' + esc(detail) : ''}<br>${formattedPrice}</div></div>` : `<p class="quiet">${esc(t('empty_selection'))}</p>`}</div>`;
      }).join('')}${bandSummary()}</div><div class="summary-checkout"><div class="row"><span>${esc(totalLabel)}</span><span class="total">${esc(total)}</span></div>${diamondOffer(state.diamond, offerTotal)}<p class="quiet">${esc(t(both() || design ? 'included' : state.setting ? 'missing_diamond' : state.diamond ? 'missing_setting' : 'intro'))}</p><p class="quiet">${esc(t('tax_shipping'))}</p>${both() && !design ? `<p class="quiet pairing-note">${esc(t('pairing_note'))}</p>` : ''}${state.screen === 'review' ? button(state.busy ? 'adding' : chosenBands().length > 1 ? 'add_with_bands' : hasBands() ? 'add_with_band' : 'add', 'add', 'primary', !state.size || !optionsReady() || !pickedVariant() || state.busy || !both() || !bandsValid() ? 'disabled' : '') + (!state.size ? `<p class="${state.choicePrompt ? 'error' : 'quiet'}">${esc(t('size_required'))}</p>` : !optionsReady() ? `<p class="${state.choicePrompt ? 'error' : 'quiet'}">${esc(t('metal_required'))}</p>` : !pickedVariant() ? `<p class="error">${esc(t('size_unavailable'))}</p>` : !bandsValid() ? `<p class="quiet">${esc(t('band_options_required'))}</p>` : '') : designAction || (both() ? button('review_ring', 'review') : '')}<p class="quiet promise">${esc(t('promise'))}</p><a class="link" href="${esc(cfg.cartUrl)}">${esc(t('view_bag'))}</a></div>`;
      const dock = root.querySelector('[data-flow-dock]');
      const next = state.screen === 'review' ? reviewAction('dock-add') : both() ? button('review_ring', 'review') : button('choose_' + (state.setting ? 'diamond' : state.diamond ? 'setting' : state.kind), 'catalog', 'primary');
      const selections = ['setting', 'diamond'].map(k => `<span class="dock-selection" title="${esc((k === 'setting' ? design?.title : '') || state[k]?.title || t('empty_selection'))}">${esc(t(k))}: ${esc((k === 'setting' ? design?.title : '') || state[k]?.title || t('empty_selection'))}</span>`).join('');
      const quote = state.screen === 'catalog' && state.kind === 'setting' && state.diamond && settingQuote;
      const designCheckout = state.screen === 'catalog' && state.kind === 'setting' && main.querySelector('[data-design-checkout]');
      // A second "Browse settings" action covers the gallery on mobile.
      if (designCheckout && !design) {
        dock.hidden = true;
        document.body.classList.remove('has-pdp-sticky');
      }
      const dockAction = designAction || (quote ? `<a class="primary" href="${esc(quote)}">Request a setting quote</a>` : next);
      dock.innerHTML = `<div><span class="eyebrow">${esc(totalLabel)}</span>${selections}<span class="total">${esc(total)}</span>${diamondOffer(state.diamond, offerTotal, 'dock')}</div><div class="dock-action">${dockAction}</div>`;
      const purchase = main.querySelector('[data-review-purchase]');
      if (purchase) purchase.innerHTML = `<div class="row"><span>${esc(t(hasBands() ? 'order_subtotal' : 'subtotal'))}</span><strong class="total">${money(subtotal())}</strong></div>${diamondOffer(state.diamond, subtotal())}${reviewAction('review-add')}<p class="quiet">${esc(t('production_note'))} <a class="link" href="${esc(consultationLink())}">${esc(t('compare_with_laura'))}</a></p>`;

      const designSubtotal = designForm?.querySelector('[data-design-total]');
      if (designSubtotal) designSubtotal.innerHTML = `<div class="row"><span>${esc(totalLabel)}</span><strong class="total">${esc(total)}</strong></div>`;

      if (state.busy) lockControls();
    }
    function lockControls() {
      root.querySelectorAll('button,input,select').forEach(el => {
        if (!el.closest('#RingDesignHelpForm')) el.disabled = true;
      });
      root.setAttribute('aria-busy', 'true');
    }
    function start() {
      const serverStart = main.dataset.initialStart === 'true' && main.querySelector('[data-action="start-diamond"]');
      main.dataset.initialStart = 'false';
      if (!serverStart) main.innerHTML = `<h2>${esc(t('where'))}</h2><div class="paths">${['diamond', 'setting'].map(k => {
        const p = k === 'setting' ? supplierDesigns[0] : null;
        const src = p?.image || root.dataset.diamondImage || '';
        return `<button type="button" class="path" data-action="start-${k}">${image(src, t(k), '', true)}<div><h2>${esc(t('start_' + k))}</h2><p class="quiet">${esc(t(k + '_intro'))}</p><span class="eyebrow">${esc(t('choose_' + k))} →</span></div></button>`;
      }).join('')}</div>`;
    }
    function selectField(label, key, values, current, disabled = false) {
      return `<label>${esc(t(label))}<select data-filter="${key}" ${disabled ? 'disabled' : ''}>${values.map(([v, text]) => `<option value="${esc(v)}" ${v === current ? 'selected' : ''}>${esc(text)}</option>`).join('')}</select></label>`;
    }
    // USD cents before optional bands, taxes and discounts. Keep this separate
    // from the loose diamond API filters and the price submitted at checkout.
    const ringBudgets = [
      ['', 'Any budget', 0, Infinity], ['under-2', 'Under $2,000', 0, 200000],
      ['2-3', '$2,000 – $2,999', 200000, 300000], ['3-5', '$3,000 – $4,999', 300000, 500000],
      ['5-7', '$5,000 – $7,499', 500000, 750000], ['7-up', '$7,500 and up', 750000, Infinity],
    ];
    let budgetFor = '', selectedBudget = '';
    function filters() {
      const lock = state.kind === 'diamond' ? state.setting : state.diamond;
      const shape = lock?.shape || state.filters.shape;
      if (state.kind === 'setting') {
        const pool = [...supplierDesigns, ...shopDesigns];
        const shapeDesigns = pool.filter(design => !shape || design.shape === shape);
        const shapeOptions = shapes.filter(s => s === shape || pool.some(design => design.shape === s)).map(s => [s, s]);
        const metals = [...new Set(shapeDesigns.filter(design => !state.filters.style || design.style === state.filters.style).flatMap(designMetals).filter(Boolean))];
        const styles = [...new Set(shapeDesigns.map(design => design.style))].sort((a, b) => styleOrder.indexOf(a) - styleOrder.indexOf(b));
        const styleButtons = ['', ...styles].map(style => {
          const label = style ? style.split('-').map(word => word[0].toUpperCase() + word.slice(1)).join('-') : 'All styles';
          return `<button type="button" class="chip" data-action="setting-style" data-setting-style="${esc(style)}" aria-pressed="${style === state.filters.style && !state.filters.design}">${esc(label)}</button>`;
        }).join('');
        const shapeField = lock ? '' : selectField('shape', 'shape', [['', t('all_shapes')], ...shapeOptions], shape);
        const metalField = metals.length > 1 ? selectField('metal', 'metal', [['', t('all_metals')], ...metals.map(m => [m, metalName(m)])], state.filters.metal) : '';
        if (budgetFor !== lock?.handle) { budgetFor = lock?.handle; selectedBudget = ''; }
        const budgetField = cfg.currency === 'USD' && lock?.price > 0
          ? '<label>Complete ring budget<select data-ring-budget>' + ringBudgets.map(([value,label]) =>
            `<option value="${value}" ${selectedBudget === value ? 'selected' : ''}>${esc(label)}</option>`).join('') + '</select></label>' : '';
        const diamondLabel = lock ? `<div class="setting-diamond">${image(lock.image, '', 'thumb')}<div><span class="eyebrow">Your diamond${Number.isFinite(lock.price) ? ' · ' + esc(money(lock.price)) : ''}</span><strong>${esc(lock.title)}</strong></div>${button('Change shape', 'clear-diamond', 'link')}</div>` : '';
        return `${diamondLabel}<div class="setting-styles" role="group" aria-label="Setting style">${styleButtons}</div>${shapeField || metalField || budgetField ? `<div class="filters setting-filters">${shapeField}${metalField}${budgetField}</div>` : ''}`;
      }
      return root.querySelector('[data-diamond-filter-template]').innerHTML + (lock ? `<p class="quiet">${esc(t('shape_locked', { shape }))} ${button('clear_setting', 'clear-setting', 'link')}</p>` : '');
    }
    // The diamond step uses the store's standard diamond filter (the same form
    // as the loose-diamond collections), with all four origin tabs. Colored
    // origins swap the D-M colour and cut scales for a hue choice.
    const originFromTab = href => /\/colored-lab-grown-/.test(href) ? 'colored-lab'
      : /\/colored-natural-/.test(href) ? 'colored-natural'
      : /\/natural-/.test(href) ? 'natural' : /\/lab-grown-/.test(href) ? 'lab' : '';
    const largeRangeFor = origin => isColored(origin) || origin === 'natural';
    function paintDiamondFilters() {
      const form = main.querySelector('#DiamondFilterForm');
      if (!form) return;
      form.dataset.searchForm = '';
      const origin = state.filters.origin;
      const colored = isColored(origin);
      const large = largeRangeFor(origin);
      main.querySelector('.diamond-search').classList.toggle('lm-dfilter--navy', origin !== 'natural' && origin !== 'colored-natural');
      main.querySelectorAll('.lm-dfilter__origin-btn').forEach(link => {
        const tab = originFromTab(link.getAttribute('href') || '');
        if (!tab) { link.hidden = true; return; }
        link.dataset.origin = tab;
        link.classList.toggle('is-active', origin === tab);
        if (origin === tab) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
      });
      form.querySelector('.lm-dfilter__reset').dataset.action = 'reset';
      form.querySelectorAll('.lm-shape input').forEach(input => {
        const wanted = (state.setting?.shape || state.filters.shape).split(',').map(value => value.trim().toLowerCase());
        input.checked = String(input.value).split(',').some(value => wanted.includes(value.trim().toLowerCase()));
        input.disabled = !!state.setting;
        input.parentElement.classList.toggle('is-active', input.checked);
      });
      const more = form.querySelector('.more-shapes');
      if (more && more.querySelector('input:checked')) more.open = true;
      const hue = form.querySelector('[data-hue-group]');
      if (hue) {
        hue.hidden = !colored;
        const select = hue.querySelector('[data-hue]');
        if (colored && [...select.options].some(option => option.value === state.filters.color)) select.value = state.filters.color;
        else select.value = '';
      }
      const toggle = form.querySelector('[data-action="more-filters"]');
      if (toggle) {
        const picked = (colored ? ['clarity'] : ['color', 'clarity', 'cut']).filter(key => state.filters[key]).length;
        toggle.textContent = t(toggle.getAttribute('aria-expanded') === 'true' ? 'fewer_filters' : 'more_filters') + (picked ? ' (' + picked + ')' : '');
      }
      form.querySelectorAll('[data-scale]').forEach(scale => {
        const key = scale.dataset.scale;
        const group = scale.closest('.lm-dfilter__group');
        if (group) group.hidden = colored && key !== 'clarity';
        const picked = colored && key !== 'clarity' ? [] : state.filters[key].split(',').filter(Boolean);
        scale.querySelectorAll('input').forEach(input => {
          input.checked = picked.includes(input.value);
          input.parentElement.classList.toggle('is-in-range', input.checked);
          input.parentElement.classList.toggle('is-floor', input.checked);
        });
        scale.querySelector('[data-scale-fill]').style.right = '100%';
        const hint = scale.parentElement.querySelector('[data-scale-hint]');
        if (!hint.dataset.any) hint.dataset.any = hint.textContent;
        hint.textContent = picked.length ? picked.join(', ') : hint.dataset.any;
      });
      form.querySelectorAll('[data-range]').forEach(range => {
        const key = range.dataset.rangeKey;
        const floor = key === 'carat' ? 0.3 : 0;
        const ceil = key === 'carat' ? (large ? 30 : 15) : (large ? 250000 : 50000);
        range.dataset.ceil = ceil;
        ['min', 'max'].forEach(side => {
          const input = range.querySelector('[data-range-' + side + ']');
          input.dataset.filter = side + '_' + key;
          input.max = ceil;
          if (key === 'price') input.step = 'any';
          input.placeholder = String(side === 'min' ? floor : ceil);
          // The ceiling is a placeholder, not the value. Writing 250000 back into
          // the field after the shopper applied 15000 made the box disagree with the results.
          if (document.activeElement !== input) input.value = state.filters[side + '_' + key] || '';
        });
        const rawLow = range.querySelector('[data-range-min]').value;
        const rawHigh = range.querySelector('[data-range-max]').value;
        const low = rawLow === '' ? floor : Number(rawLow);
        const high = rawHigh === '' ? ceil : Number(rawHigh);
        const pct = n => Math.max(0, Math.min(100, (n - floor) / (ceil - floor) * 100));
        const fill = range.querySelector('[data-range-fill]');
        fill.style.left = Math.min(pct(low), pct(high)) + '%';
        fill.style.right = (100 - Math.max(pct(low), pct(high))) + '%';
      });
    }
    function decorateShapes() {
      const grid = main.querySelector('#DiamondFilterForm .lm-dfilter__shapes');
      if (!grid) return;
      const custom = [];
      grid.querySelectorAll('.lm-shape').forEach((label, index) => {
        const n = settingCount([label.querySelector('.lm-shape__name')?.textContent || '', label.querySelector('input').value].join(','));
        if (index >= 10) { custom.push(label); return; }
        const fit = document.createElement('span');
        fit.className = 'lm-shape__fit';
        fit.textContent = counted('shape_settings', n);
        label.append(fit);
      });
      if (!custom.length) return;
      const more = document.createElement('details');
      more.className = 'more-shapes';
      more.innerHTML = `<summary>${esc(t('more_shapes', { count: custom.length }))}</summary><div class="lm-dfilter__shapes"></div>`;
      more.lastElementChild.append(...custom);
      grid.after(more);
    }
    function decorateFilters() {
      const form = main.querySelector('#DiamondFilterForm');
      const carat = form?.querySelector('[data-range-key="carat"]');
      if (!form || !carat) return;
      const hues = window.LMNYColoredDiamonds?.hues || [];
      if (hues.length) {
        const hue = document.createElement('label');
        hue.className = 'hue-filter';
        hue.dataset.hueGroup = '';
        hue.hidden = true;
        hue.innerHTML = `${esc(t('color'))}<select data-hue>${[['', t('any_grade')], ...hues.map(value => [value, value])].map(([value, label]) => `<option value="${esc(value)}">${esc(label)}</option>`).join('')}</select>`;
        carat.before(hue);
      }
      const groups = [...form.querySelectorAll('[data-scale]')].map(scale => scale.closest('.lm-dfilter__group'));
      if (!groups.length) return;
      const more = document.createElement('div');
      more.className = 'more-filters';
      more.dataset.moreFilters = '';
      more.hidden = false;
      groups[0].before(more);
      more.append(...groups);

    }
    function readDiamondFilters() {
      const form = main.querySelector('#DiamondFilterForm');
      if (!form) return;
      const colored = isColored(state.filters.origin);
      if (!state.setting) state.filters.shape = [...form.querySelectorAll('.lm-shape input:checked')].map(input => input.value).join(',');
      for (const key of ['color', 'clarity', 'cut']) {
        if (colored && key === 'color') { state.filters.color = form.querySelector('[data-hue]')?.value || ''; continue; }
        if (colored && key === 'cut') { state.filters.cut = ''; continue; }
        state.filters[key] = [...form.querySelectorAll('[data-scale="' + key + '"] input:checked')].map(input => input.value).join(',');
      }
      form.querySelectorAll('[data-range]').forEach(range => {
        const key = range.dataset.rangeKey;
        for (const side of ['min', 'max']) {
          const value = range.querySelector('[data-range-' + side + ']').value.trim();
          const bound = side === 'min' ? range.dataset.floor : range.dataset.ceil;
          state.filters[side + '_' + key] = value === '' || Number(value) === Number(bound) ? '' : value;
        }
      });
    }
    function setDiamondOrigin(origin) {
      if (isColored(origin) !== isColored(state.filters.origin)) { state.filters.color = ''; state.filters.cut = ''; }
      previewMode = 'diamond';
      state.filters.origin = origin;
    }
    function queueSearch(delay) {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => { if (!rangesValid() || state.busy) return; notice(''); state.page = 1; search(); persist(); }, delay);
    }
    function clearDiamondResults() {
      focusShape = ''; resultsOpen = false; previewIndex = 0;
      diamondSearchStarted = false;
      state.generation++;
      searchController?.abort();
      state.page = 1;
      state.rows = [];
      const matches = main.querySelector('[data-diamond-matches]');
      if (matches) {
        matches.hidden = true;
        for (const key of ['results', 'pager', 'count']) matches.querySelector('[data-' + key + ']').replaceChildren();
      }
    }

    // The highlighted row is a preview only. Selection still resolves the Shopify product.
    let focusShape = '', previewIndex = 0, previewMode = 'diamond', resultsOpen = false, visibleRows = 4;
    function showMatches(open) {
      resultsOpen = open;
      root.classList.toggle('studio-results-open', open);
      const target = main.querySelector(open ? '[data-diamond-matches]' : '.studio-search');
      if (!target) return;
      target.tabIndex = -1;
      target.focus({ preventScroll: true });
      if (matchMedia('(max-width: 960px)').matches) scrollStepTop();
      else reveal(target);
    }

    // Only an explicit setting choice can represent the shopper's actual ring.
    // Inspiration is independent of diamond price, carat and inventory ordering.
    const inspirationNames = { oval: 'Oval solitaire', round: 'Round pavé', emerald: 'Emerald three-stone', pear: 'Pear solitaire' };
    function inspirationPhoto(shape) {
      return !isColored(state.filters.origin) && !state.filters.design && !state.filters.metal && !state.filters.style &&
        Object.hasOwn(inspirationNames, shape) && safeURL(cfg.inspiration?.[shape]);
    }
    const photoZoom = `<button type="button" class="studio-zoom" aria-label="Enlarge photo" data-action="studio-zoom"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6M7 10h6M10 7v6"/></svg></button>`;
    // Catalog reference images are illustrations only, never priced products.
    const shapeExamples = {
      "round": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_a8b00628-60f9-48c0-a97b-292126165fe7.jpg?v=1785359930",
      "princess": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_40fa3e10-bbe4-48f0-b0a0-3245de9e6a42.jpg?v=1785359937",
      "cushion": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_b2fefe9f-3acc-48ec-99c2-357c6e9e432b.jpg?v=1788540539",
      "emerald": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_5524ae96-f3e3-4475-9a09-9e6a9a0fe846.jpg?v=1785359932",
      "oval": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_c053e41c-f777-4deb-b7d5-0e47ebd12d2f.jpg?v=1785359931",
      "radiant": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_a5838078-eec0-49e8-88a4-4fab30e93749.jpg?v=1785359930",
      "asscher": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_ffca7bbf-0332-48a9-939f-475fbfb42f5c.jpg?v=1785359951",
      "marquise": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_5cf7ad62-a037-4559-a03c-f536a071bd92.jpg?v=1785359930",
      "heart": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_6fd12175-f808-4b99-a5a9-786342839cb9.jpg?v=1785359931",
      "pear": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_44bfb43d-dd59-4dfc-bea7-8b71a04a0b0f.jpg?v=1785359930",
      "ashoka": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_970e1986-9c08-4b92-9d84-b1f3b0f2557e.jpg?v=1785359930",
      "old miner": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_672b71e1-0847-445a-b513-14d3fece1d64.jpg?v=1785359949",
      "dutch marquise step": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_56309dba-3c44-4592-aa1f-b083af3ac27c.jpg?v=1785359983",
      "oval step": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_bcb7f69f-da51-4b24-ab65-02d8749b225e.jpg?v=1785359933",
      "pear step": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_ba1897fc-f82d-4be0-95fa-cd1d860a1c3b.jpg?v=1785360009",
      "portuguese": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_bc91b0ed-b421-465e-86f9-768019ae421d.jpg?v=1785360678",
      "half moon": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_98d58775-c65f-4b5e-bf2e-722279be299d.jpg?v=1785359966",
      "moval": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_fedd5f49-594c-422f-b096-ecac3f320a0c.jpg?v=1785359970",
      "triangle": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_5ca84cc9-88fc-4845-9093-3f8384c3ead3.jpg?v=1796097414",
      "cushion brilliant": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_120a190d-3414-40f7-a37b-5cfb753ad661.jpg?v=1785360052",
      "european cut": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_f3587310-6905-46c9-bcfc-b41f88960e0f.jpg?v=1785360119",
      "criss cut": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_e29563e3-53f7-4efd-a532-efaec9e5d49d.jpg?v=1785359961",
      "trilliant": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_418d1541-5346-4e49-a877-50720326783d.jpg?v=1785360047",
      "shield": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_edb4c587-5500-4f60-a7c2-837bc03ba465.jpg?v=1785359958",
      "bullet": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_976d756a-6568-40b2-b63e-d9477bc1e71e.jpg?v=1785360108",
      "butterfly": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_e6e257c4-aee3-42ec-acc1-cafe3329d7c6.jpg?v=1788240170",
      "hexagonal": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_77cf20a8-de03-43fb-8596-001a4c5ec245.jpg?v=1785359945",
      "lozenge": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_9ca51aa1-6acc-48a8-8cde-b9d24a77c992.jpg?v=1785359965",
      "cadillac": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_27479c55-38e6-4e69-a80c-c160dc64d342.jpg?v=1785360244",
      "oldmine pear": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_28a6e549-2b77-4418-bd0a-55e72b9b4430.jpg?v=1792174490",
      "pentagonal": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_bba56b2c-e0a8-4338-bf7d-46bbe0d1224b.jpg?v=1785359941",
      "oldmine oval": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_58fe92ca-fe00-4646-ad34-901d3a5a480a.jpg?v=1789414507",
      "horse head": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_0f2e3685-00f1-4467-9dc4-cf09aed66fe0.jpg?v=1788240176",
      "kite": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_c13132c5-9ae2-4018-8747-1e92141346d9.jpg?v=1785360137",
      "trapezoid": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_b46d259b-0712-4999-9542-8613058fdc5e.jpg?v=1785359984",
      "old european": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_02d7a1e0-7fb7-43e7-a748-bc579a2c8474.jpg?v=1792174494",
      "lady heart": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_95ae710b-88e9-45a7-aae3-b67e284bba13.jpg?v=1787176274",
      "cushion modified": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_3abff918-2569-4237-a3a2-ca2644eada06.jpg?v=1796097362",
      "capsule": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_140091f0-6aee-4597-9275-4ef5c7e9006f.jpg?v=1785360112",
      "octagonal": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_336c7f00-ff36-416b-a216-47ef02d5fa08.jpg?v=1785359973",
      "oldmine moval": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_79a5f95b-3aeb-4295-90ff-6aedbb452745.jpg?v=1787709982",
      "tycoon": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_2bd0c20d-cbb8-4a59-a0b7-7f88976653dc.jpg?v=1797391939",
      "round star": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_00e79e80-f40d-4d3c-8292-05a98b84a207.jpg?v=1785360158",
      "trump": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_c2508424-aa56-4f94-8d6c-66d4034afea8.jpg?v=1789414522",
      "cross": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_42f4fb0d-fdf5-4e5b-b15b-1faf9e5626d3.jpg?v=1790973505",
      "oldmine asscher": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_5e8b4dc4-f882-4382-a59e-1aaf1fbf2166.jpg?v=1788240168",
      "duck": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_0a91de07-b11b-45d6-a5b2-b5eae8f40b69.jpg?v=1790973506",
      "oldmine cushion": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_5890edd0-1ab5-4305-a8c4-1fba4297f8da.jpg?v=1792521365",
      "round rose cut": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_9175ee2b-8147-4df3-936a-dca1e49fcb5e.jpg?v=1791857687",
      "oldmine marquise": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_43fadce2-1b25-439b-999e-6d8829657c8d.jpg?v=1792185917",
      "oval polygon step cut": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_cb161ecb-7472-4b08-bb53-ecfec3effcb0.jpg?v=1791582833",
      "square cushion stepcut": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_a3fdafe6-f415-4848-97bf-2e08bf3edc11.jpg?v=1791597322",
      "oval step cut": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_1256bdac-a83a-4b8d-8d64-3a1a0be24e35.jpg?v=1785360033",
      "dutch marquise": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_f9f47664-10a6-4192-9613-5a50ce82128a.jpg?v=1785360198",
      "marquise step": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_584d13d6-6736-4309-b08a-5773cea10ac2.jpg?v=1785360191",
      "horse": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_10c61712-2b9a-4217-bbac-dc0135d18339.jpg?v=1796097795",
      "angel cut": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_d2e6b1ad-0954-424d-9111-47973f7e2def.jpg?v=1793229809",
      "marquise modified brilli": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_5cf7ad62-a037-4559-a03c-f536a071bd92.jpg?v=1785359930",
      "halfmoon": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_98d58775-c65f-4b5e-bf2e-722279be299d.jpg?v=1785359966",
      "europeancut": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_f3587310-6905-46c9-bcfc-b41f88960e0f.jpg?v=1785360119",
      "hexagonal step": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_77cf20a8-de03-43fb-8596-001a4c5ec245.jpg?v=1785359945",
      "lozenge step": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_9ca51aa1-6acc-48a8-8cde-b9d24a77c992.jpg?v=1785359965",
      "lozenge step cut": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_9ca51aa1-6acc-48a8-8cde-b9d24a77c992.jpg?v=1785359965",
      "pentagonal step": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_bba56b2c-e0a8-4338-bf7d-46bbe0d1224b.jpg?v=1785359941",
      "kite step cut": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_c13132c5-9ae2-4018-8747-1e92141346d9.jpg?v=1785360137",
      "kite step": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_c13132c5-9ae2-4018-8747-1e92141346d9.jpg?v=1785360137",
      "octagonal step cut": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_336c7f00-ff36-416b-a216-47ef02d5fa08.jpg?v=1785359973",
      "old moval": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_79a5f95b-3aeb-4295-90ff-6aedbb452745.jpg?v=1787709982",
      "tycoon cut": "https://cdn.shopify.com/s/files/1/1727/2565/files/still_2bd0c20d-cbb8-4a59-a0b7-7f88976653dc.jpg?v=1797391939"
    };
    const failedMedia = new Set();
    const supplemental = new WeakMap();
    const usable = src => safeURL(src) && !failedMedia.has(safeURL(src));
    function studioMedia(row, design, shape) {
      const extra = row && supplemental.get(row);
      const photo = [...(row?.image_urls || []), ...(extra?.images || [])].find(usable);
      const clip = [...(row?.video_urls || []), ...(extra?.videos || [])].find(usable);
      const setting = usable(design?.image);
      const example = Object.hasOwn(shapeExamples, shape) && shapeExamples[shape];
      // Check Shopify for additional media belonging to this exact stone.
      if (row && !photo && !clip && !extra) {
        supplemental.set(row, {});
        diamond(stoneHandle(row), row).then(p => {
          if (p.shape.toLowerCase() !== shape) return;
          supplemental.set(row, {images:[p.image, ...(p.images || [])], videos:p.videos});
          if (state.rows[previewIndex] === row && state.kind === 'diamond') updateStudio();
        }).catch(() => { /* Keep the labelled example. */ });
      }
      let mode = previewMode;
      if (mode === 'ring' && !setting) mode = 'diamond';
      if (mode === 'video' && !clip) mode = 'diamond';
      if (mode === 'diamond' && !photo && clip) mode = 'video';
      if (!shape && !row && !setting) return '';
      const ring = mode === 'ring';
      const reference = mode === 'diamond' && !photo;
      const title = ring ? design.title : reference ? shape.replace(/\b\w/g, c => c.toUpperCase()) : stoneTitle(row);
      const label = ring ? (design.inspiration ? 'Setting inspiration' : 'Your setting') :
        reference ? 'Shape example only' : 'Diamond only';
      const media = mode === 'video' && safeURL(clip)
        ? `<video controls playsinline muted preload="metadata" src="${esc(safeURL(clip))}"></video>`
        : image(ring ? design.image : reference ? (usable(example) ? example : '') : photo, label + ' · ' + title, 'studio-image', true);
      const fallback = '<p class="quiet">Photo unavailable for this diamond.</p>';
      const tab = (name, key) => button(name, 'studio-' + key, 'studio-tab', `aria-pressed="${mode === key}"`);
      const tabs = [
        setting ? tab('Ring', 'ring') : '',
        photo || (!clip && shape) ? tab('Diamond', 'diamond') : '',
        clip ? tab('Video', 'video') : ''
      ].filter(Boolean);
      const zoom = mode === 'video' || !media ? '' : photoZoom;
      return `<div class="studio-preview ${ring && design?.inspiration ? 'editorial' : ''}"><div class="studio-visual">${media || fallback}${zoom}</div><div class="studio-media-bar"><div><small>${label}</small><strong>${esc(title)}</strong></div>${tabs.length > 1 ? `<div class="studio-toggle">${tabs.join('')}</div>` : ''}</div></div>`;
    }
    function updateStudio() {
      const host = main.querySelector('[data-studio-media]');
      if (!host) return;
      const row = state.rows[previewIndex];
      const shape = String(row?.shape || focusShape || state.setting?.shape || state.filters.shape.split(',')[0]).toLowerCase();
      const chosen = state.setting || (state.filters.design && supplierDesigns.find(d =>
        d.reference === state.filters.design && d.shape.toLowerCase() === shape && !d.genericPhoto));
      const editorial = inspirationPhoto(shape);
      const design = chosen || (editorial && { image: editorial, title: inspirationNames[shape], inspiration: true });
      host.innerHTML = studioMedia(row, design, shape);
      host.hidden = !host.innerHTML;
      main.querySelectorAll('[data-preview-index]').forEach(el => el.setAttribute('aria-pressed', String(Number(el.dataset.previewIndex) === previewIndex)));
      const target = main.querySelector('[data-studio-buy]');
      if (target) {
        const handle = row && stoneHandle(row);
        const url = handlePattern.test(handle || '') ? route('products/' + handle) : '';
        target.innerHTML = row ? `<div class="studio-buy-line"><div><span class="quiet">Diamond only</span><strong>${rowPrice(row)}</strong></div>${button((state.setting || state.filters.design && design?.price) ? 'review_ring' : 'Choose a setting', 'quick-' + previewIndex)}</div>${url ? `<a class="link" href="${esc(url)}">Buy the diamond alone</a>` : ''}`
          : state.rows.length ? '<p class="quiet">Select a diamond above to preview it and continue.</p>' : '';
      }
    }
    const rowPrice = row => esc(money(Math.round((row.currency ? row.price : row.retail_usd) * 100), row.currency || 'USD'));
    function previewRows(rows) {
      const group = [...shapeDoc.querySelectorAll('.lm-shape input')].find(input =>
        input.value.split(',').includes(focusShape));
      const aliases = (group?.value || focusShape).toLowerCase().split(',');
      const preferred = rows.findIndex(row => aliases.includes(String(row.shape).toLowerCase()));
      const selected = rows.findIndex(row => stoneHandle(row) === state.diamond?.handle);
      const last = main.querySelector('[data-studio-buy] a')?.pathname.split('/').pop();
      const current = last ? rows.findIndex(row => stoneHandle(row) === last) : -1;
      // The most recently checked shape may only appear on later pages.
      // Keep its example visible without pairing it with another shape's price.
      const waitingForPick = focusShape && preferred < 0 && state.filters.shape.includes(',');
      previewIndex = waitingForPick ? -1 : current >= 0 && (!focusShape || aliases.includes(String(rows[current].shape).toLowerCase()))
        ? current : preferred >= 0 ? preferred : selected >= 0 ? selected : 0;
      visibleRows = Math.max(visibleRows, previewIndex + 1);
      return `<div class="studio-list">${rows.map((row, i) => {
        const info = [t(row.kind === 'natural' ? 'natural' : 'lab'), row.color, row.clarity, row.cut, row.lab].filter(Boolean).join(' · ');
        return `<article class="product studio-row" ${i >= visibleRows ? 'hidden' : ''}><button type="button" class="studio-pick" data-preview-index="${i}" data-action="studio-pick" aria-pressed="false"><span class="studio-dot"></span>${image(row.image_urls?.[0])}<span class="studio-facts"><strong>${esc(stoneTitle(row))}</strong><small>${esc(info)}</small>${faceUpText(row.measurements) ? `<small class="studio-dimensions">${esc(faceUpText(row.measurements))}</small>` : ''}</span><strong>${rowPrice(row)}</strong></button><button type="button" class="studio-info" data-action="details-${i}" aria-label="${esc(t('view_details') + ' · ' + stoneTitle(row))}"><span aria-hidden="true">i</span></button></article>`;
      }).join('')}</div>`;
    }
    function studioCatalog(results) {
      const switchPath = state.setting ? button('back', 'back-step', 'link') : state.diamond ? button('choose_setting', 'change-setting', 'link') : button('start_setting', 'start-setting', 'link');
      return `<div class="studio-grid"><section class="studio-search"><div class="heading"><h2>${esc(t('choose_diamond'))}</h2>${switchPath}</div>${state.setting ? `<p class="quiet">${esc(state.setting.title)}</p>` : ''}${filters()}</section><section data-diamond-matches hidden><div data-studio-media hidden></div>${results}<div data-studio-buy></div></section></div>`;
    }
    function activeDesign() {
      const form = main.querySelector('[data-design-checkout][open] [data-buy-design]');
      return form && supplierDesigns.find(item => item.reference === form.dataset.buyDesign);
    }
    let reviewedDesign = null;
    function designReview() {
      const open = main.querySelector('[data-design-checkout][open]');
      const design = activeDesign();
      const review = !!design;
      if (!design) reviewedDesign = null;
      root.classList.toggle('studio-review', review);
      main.querySelectorAll('.setting-card').forEach(card => card.classList.toggle('studio-selected', !!open && card.contains(open)));
      main.querySelectorAll('[data-band-host]').forEach(host => {
        if (!open?.contains(host)) { host.replaceChildren(); return; }
        if (!host.childElementCount) host.innerHTML = bandPicker();
      });
      main.querySelectorAll('[data-design-checkout]:not([open]) > summary').forEach(el => { el.textContent = 'Choose this setting'; });
      setStages();
    }
    function setStages() {
      const review = state.screen === 'review' || root.classList.contains('studio-review');
      if (root.classList.contains('studio-settings')) {
        const heading = main.querySelector('.heading h2');
        if (heading) heading.textContent = review ? 'Review your ring' : t('choose_setting');
        const summary = main.querySelector('[data-design-checkout][open] > summary');
        if (summary) summary.textContent = 'Change setting';
      }
      const first = state.entry === 'setting' || state.filters.design ? 'setting' : 'diamond';
      const stage = review ? 3 : state.screen === 'start' || state.kind === first ? 1 : 2;
      const labels = first === 'setting' ? ['Setting', 'Diamond', 'Review'] : ['Diamond', 'Setting', 'Review'];
      root.querySelectorAll('[data-stage]').forEach(el => {
        const n = Number(el.dataset.stage);
        el.innerHTML = `<span class="studio-step" aria-hidden="true">${n < stage ? '✓' : n}</span>${labels[n - 1]}`;
        el.classList.toggle('active', n === stage);
        if (n === stage) el.setAttribute('aria-current','step'); else el.removeAttribute('aria-current');
      });
    }

    function designTotal(design, diamond) {
      const price = designRingPrice(design, diamond);
      return price == null ? null : price + chosenBands().reduce((sum, b) => sum + (b.variant?.price || 0), 0);
    }
    function invalidateMatches() {
      state.generation++;
      searchController?.abort();
      state.rows = [];
      const results = main.querySelector('[data-results]');
      if (results) results.textContent = t('searching');
      const apply = main.querySelector('.lm-dfilter__apply');
      if (apply) apply.textContent = 'View diamonds';
      const count = main.querySelector('[data-count]');
      if (count) count.textContent = '';
      main.querySelector('[data-pager]')?.replaceChildren();
      updateStudio();
    }

    function catalogShell() {
      const k = state.kind;
      const results = `<div class="toolbar"><span class="quiet" data-count aria-live="polite"></span>${k === 'diamond' ? `<label><select data-sort aria-label="${esc(t('sort'))}">${['price_asc', 'price_desc', 'carat_asc', 'carat_desc'].map(s => `<option value="${s}" ${state.filters.sort === s ? 'selected' : ''}>${esc(t(s))}</option>`).join('')}</select></label>` : ''}</div><div data-results></div><div class="studio-links"><div class="pager" data-pager></div>${k === 'diamond' ? button('Edit filters', 'studio-refine', 'link studio-refine') : ''}</div><p class="quiet rule studio-pricing">${esc(t(k === 'diamond' ? (isColored(state.filters.origin) ? 'colored_prices' : cfg.currency === 'USD' ? 'diamond_only' : 'unit_usd') : 'setting_only'))}</p>`;

      main.innerHTML = k === 'diamond' ? studioCatalog(results) : `<div class="heading"><h2>${esc(t('choose_setting'))}</h2>${button('back', 'back-step', 'link')}</div>${filters()}${results}`;

      if (k === 'diamond') { decorateShapes(); decorateFilters(); paintDiamondFilters(); diamondSearchStarted = true; }
    }
    function empty(settings = false) {
      return `<div class="empty"><h3>${esc(t('no_matches'))}</h3><p class="quiet">${esc(t(settings ? 'no_settings' : 'widen'))}</p>${settings ? `<a class="secondary" href="${esc(cfg.contact)}">${esc(t('custom_setting'))}</a>` : button('reset', 'reset', 'secondary')}</div>`;
    }
    // Made-to-order supplier designs. Quote-only prices use twice the estimated setting cost, after deducting a comparable center diamond.
    const supplierDesigns = [
      {
        "title": "Oval Hidden Halo",
        "reference": "oval-hidden-halo-3",
        "style": "hidden-halo",
        "video": "https://im.lgdus.co/Jwl/RG8540/RG8540.mp4",
        "price": 248596,
        "shape": "Oval",
        "center": 3,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8540_20_1.png?v=1791392613"
      },
      {
        "title": "Oval Three-Stone",
        "reference": "oval-three-stone-3",
        "style": "three-stone",
        "video": "https://lgdus.co/RGW3OVHM/RGW3OVHM%20(1).mp4",
        "price": 286790,
        "shape": "Oval",
        "center": 3,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RGW3OVHM_20_1.png?v=1791392607",
        "genericPhoto": true
      },
      {
        "title": "Oval Solitaire",
        "reference": "oval-solitaire-2",
        "style": "solitaire",
        "video": "https://im.lgdus.co/Jwl/RG7834/RG7834.mp4",
        "price": 199398,
        "shape": "Oval",
        "center": 2,
        "metal": "14K Yellow Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG7834_20_1.png?v=1791392616"
      },
      {
        "title": "Marquise Solitaire",
        "style": "solitaire",
        "shape": "Marquise",
        "center": 2.05,
        "metal": "14K Yellow Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG6142_20_1.png?v=1790487325",
        "reference": "2-05-ct-marquise-lab-grown-diamond-solitaire-ring-in-14k-yellow-gold-rg14ysomq200pin",
        "price": 189160,
        "finishedHandle": "2-05-ct-marquise-lab-grown-diamond-solitaire-ring-in-14k-yellow-gold-rg14ysomq200pin"
      },
      {
        "title": "Marquise Solitaire",
        "style": "solitaire",
        "shape": "Marquise",
        "center": 2.6,
        "metal": "14K Two-Tone Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG6091_20_1.png?v=1790487327",
        "reference": "2-6-ct-marquise-lab-grown-diamond-solitaire-ring-in-14k-two-tone-rg14ttsomq250pns",
        "price": 207480,
        "finishedHandle": "2-6-ct-marquise-lab-grown-diamond-solitaire-ring-in-14k-two-tone-rg14ttsomq250pns"
      },
      {
        "title": "Marquise Solitaire",
        "style": "solitaire",
        "shape": "Marquise",
        "center": 1.59,
        "metal": "14K Yellow Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG7692_20_1.png?v=1790487329",
        "reference": "1-59-ct-marquise-lab-grown-diamond-solitaire-ring-in-14k-yellow-gold-rg14ysomq150pns",
        "price": 205656,
        "finishedHandle": "1-59-ct-marquise-lab-grown-diamond-solitaire-ring-in-14k-yellow-gold-rg14ysomq150pns"
      },
      {
        "title": "Oval Solitaire",
        "style": "solitaire",
        "shape": "Oval",
        "center": 1.52,
        "metal": "14K Yellow Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG7666_20_1.png?v=1790487331",
        "reference": "1-52-ct-oval-lab-grown-diamond-solitaire-ring-in-14k-yellow-gold-rg14ysoov150pns",
        "price": 212640,
        "finishedHandle": "1-52-ct-oval-lab-grown-diamond-solitaire-ring-in-14k-yellow-gold-rg14ysoov150pns"
      },
      {
        "title": "Emerald Solitaire",
        "style": "solitaire",
        "shape": "Emerald",
        "center": 1.41,
        "metal": "14K Yellow Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8674_20_1.png?v=1790487336",
        "reference": "1-41-ct-emerald-lab-grown-diamond-solitaire-ring-in-14k-yellow-gold-rg14ysoem125pns",
        "price": 153120,
        "finishedHandle": "1-41-ct-emerald-lab-grown-diamond-solitaire-ring-in-14k-yellow-gold-rg14ysoem125pns"
      },
      {
        "title": "Marquise Solitaire",
        "style": "solitaire",
        "shape": "Marquise",
        "center": 2.04,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8972_20_1.png?v=1790487338",
        "reference": "2-04-ct-marquise-lab-grown-diamond-solitaire-ring-in-14k-white-gold-rg14wsomq200pns",
        "price": 172672,
        "finishedHandle": "2-04-ct-marquise-lab-grown-diamond-solitaire-ring-in-14k-white-gold-rg14wsomq200pns"
      },
      {
        "title": "Marquise Solitaire",
        "style": "solitaire",
        "shape": "Marquise",
        "center": 2.53,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8974_20_1.png?v=1790487340",
        "reference": "2-53-ct-marquise-lab-grown-diamond-solitaire-ring-in-14k-white-gold-rg14wsomq250pns",
        "price": 191424,
        "finishedHandle": "2-53-ct-marquise-lab-grown-diamond-solitaire-ring-in-14k-white-gold-rg14wsomq250pns"
      },
      {
        "title": "Round Solitaire",
        "style": "solitaire",
        "video": "https://cdn.shopify.com/videos/c/vp/51018d7bb5884b7d9a338247501cd89d/51018d7bb5884b7d9a338247501cd89d.SD-480p-1.5Mbps-95854380.mp4",
        "shape": "Round",
        "center": 1.25,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG5465_20_1.png?v=1790662356",
        "reference": "lab-grown-round-diamond-solitaire-ring-1-25-ct-14k-white-gold",
        "price": 146936,
        "finishedHandle": "lab-grown-round-diamond-solitaire-ring-1-25-ct-14k-white-gold"
      },
      {
        "title": "Emerald East-West",
        "style": "east-west",
        "video": "https://cdn.shopify.com/videos/c/vp/f9881f0c62554409bdfc560ad31db295/f9881f0c62554409bdfc560ad31db295.SD-480p-1.5Mbps-95854398.mp4",
        "shape": "Emerald",
        "center": 0.8,
        "metal": "14K Yellow Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG6231_20_1.png?v=1790662357",
        "reference": "lab-grown-emerald-diamond-east-west-ring-0-80-ct-14k-yellow-gold",
        "price": 123680,
        "finishedHandle": "lab-grown-emerald-diamond-east-west-ring-0-80-ct-14k-yellow-gold"
      },
      {
        "title": "Antique Marquise Solitaire",
        "style": "solitaire",
        "video": "https://cdn.shopify.com/videos/c/vp/685f7eae7f7b41b2a60914ebb771730a/685f7eae7f7b41b2a60914ebb771730a.SD-480p-1.5Mbps-95854413.mp4",
        "shape": "Marquise",
        "center": 1.02,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8942_20_1.png?v=1790662359",
        "reference": "lab-grown-antique-marquise-diamond-solitaire-ring-1-02-ct-14k-white-gold",
        "price": 147102,
        "finishedHandle": "lab-grown-antique-marquise-diamond-solitaire-ring-1-02-ct-14k-white-gold"
      },
      {
        "title": "Step Marquise Solitaire",
        "style": "solitaire",
        "video": "https://cdn.shopify.com/videos/c/vp/175c277bc5434eb2b692a1a67b40dc6c/175c277bc5434eb2b692a1a67b40dc6c.SD-480p-1.5Mbps-96457194.mp4",
        "shape": "Step Marquise",
        "center": 1.02,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8987_20_1.png?v=1791208774",
        "reference": "step-marquise-lab-grown-diamond-ring-1-02-ct-white-gold",
        "price": 148386,
        "finishedHandle": "step-marquise-lab-grown-diamond-ring-1-02-ct-white-gold"
      },
      {
        "title": "Step Marquise Solitaire",
        "style": "solitaire",
        "video": "https://cdn.shopify.com/videos/c/vp/50011479b2534131829465418d659517/50011479b2534131829465418d659517.SD-480p-1.5Mbps-96457797.mp4",
        "shape": "Step Marquise",
        "center": 1.64,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8988_20_1.png?v=1791209129",
        "reference": "step-marquise-lab-grown-diamond-ring-1-64-ct-white-gold",
        "price": 165680,
        "finishedHandle": "step-marquise-lab-grown-diamond-ring-1-64-ct-white-gold"
      },
      {
        "title": "Step Marquise Solitaire",
        "style": "solitaire",
        "video": "https://cdn.shopify.com/videos/c/vp/580bdce81a124dc0b85fb83943c09015/580bdce81a124dc0b85fb83943c09015.SD-480p-1.5Mbps-96457872.mp4",
        "shape": "Step Marquise",
        "center": 2.51,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8992_20_1.png?v=1791209147",
        "reference": "step-marquise-lab-grown-diamond-ring-2-51-ct-white-gold",
        "price": 169760,
        "finishedHandle": "step-marquise-lab-grown-diamond-ring-2-51-ct-white-gold"
      },
      {
        "title": "Step Marquise Solitaire",
        "style": "solitaire",
        "video": "https://cdn.shopify.com/videos/c/vp/b11dfccd1c884ca085439e630a33bcf3/b11dfccd1c884ca085439e630a33bcf3.SD-480p-1.5Mbps-96457798.mp4",
        "shape": "Step Marquise",
        "center": 2.16,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8935_20_1.png?v=1791209159",
        "reference": "step-marquise-lab-grown-diamond-ring-2-16-ct-white-gold",
        "price": 184192,
        "finishedHandle": "step-marquise-lab-grown-diamond-ring-2-16-ct-white-gold"
      },
      {
        "title": "Step Marquise Solitaire",
        "style": "solitaire",
        "video": "https://cdn.shopify.com/videos/c/vp/ba76439e199d4a3b91990e5130d46c66/ba76439e199d4a3b91990e5130d46c66.SD-480p-1.5Mbps-96458410.mp4",
        "shape": "Step Marquise",
        "center": 3.58,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8997_20_1.png?v=1791209726",
        "reference": "step-marquise-lab-grown-diamond-ring-3-58-ct-white-gold",
        "price": 223816,
        "finishedHandle": "step-marquise-lab-grown-diamond-ring-3-58-ct-white-gold"
      },
      {
        "title": "Round Hidden Halo",
        "reference": "design-rg8453",
        "style": "hidden-halo",
        "shape": "Round",
        "center": 1.73,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8453_20_1.png?v=1795803941",
        "video": "https://im.lgdus.co/Jwl/RG8453/RG8453.mp4",
        "price": 166040,
        "finishedHandle": "round-lab-grown-diamond-hidden-halo-ring-1-73-ct-14k-white-gold-rg8453"
      },
      {
        "title": "Radiant Hidden Halo",
        "reference": "design-rg1522",
        "style": "hidden-halo",
        "shape": "Radiant",
        "center": 1.01,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG1522_20_1.png?v=1795803998",
        "video": "https://lgdus.co/RG1522/RG1522.mp4",
        "price": 180284,
        "finishedHandle": "radiant-lab-grown-diamond-hidden-halo-ring-1-01-ct-14k-white-gold-rg1522"
      },
      {
        "title": "Emerald Hidden Halo",
        "reference": "design-rg1657",
        "style": "hidden-halo",
        "shape": "Emerald",
        "center": 1.64,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RGWEMSS_20_1_b0a8438b-88e5-4ced-9ade-c683446e1886.png?v=1795804000",
        "video": "https://im.lgdus.co/Jwl/RGWEMSS/RGWEMSS.mp4",
        "price": 211470,
        "finishedHandle": "emerald-lab-grown-diamond-hidden-halo-ring-1-64-ct-14k-white-gold-rg1657"
      },
      {
        "title": "Emerald Split Shank",
        "reference": "design-rg1556",
        "style": "split-shank",
        "shape": "Emerald",
        "center": 1,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RGWSSEM_20_1.jpg?v=1795803983",
        "video": "https://lgdus.co/RGWSSEM/RGWSSEM.mp4",
        "price": 191354,
        "finishedHandle": "emerald-lab-grown-diamond-split-shank-ring-1-ct-14k-white-gold-rg1556"
      },
      {
        "title": "Emerald Hidden Halo",
        "reference": "design-rg8435",
        "style": "hidden-halo",
        "shape": "Emerald",
        "center": 4.09,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8435_20_1.png?v=1795803999",
        "video": "https://im.lgdus.co/Jwl/RG8435/RG8435.mp4",
        "price": 257480,
        "finishedHandle": "emerald-lab-grown-diamond-hidden-halo-ring-4-09-ct-14k-white-gold-rg8435"
      },
      {
        "title": "Round Three-Stone",
        "reference": "design-rg1387",
        "style": "three-stone",
        "shape": "Round",
        "center": 1.55,
        "metal": "Platinum",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RGBRPLTHM_20_1.png?v=1795803943",
        "video": "https://im.lgdus.co/Jwl/RGBRPLTHM/RGBRPLTHM.mp4",
        "price": 249400,
        "finishedHandle": "round-lab-grown-diamond-three-stone-ring-1-55-ct-platinum-rg1387"
      },
      {
        "title": "Marquise Split Shank",
        "reference": "design-rg1243",
        "style": "split-shank",
        "shape": "Marquise",
        "center": 3.15,
        "metal": "14K Yellow Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RGYSSMQ_1.jpg?v=1795804000",
        "video": "https://lgdus.co/RGYSSMQ/RGYSSMQ.mp4",
        "price": 580020,
        "finishedHandle": "marquise-lab-grown-diamond-split-shank-ring-3-15-ct-14k-yellow-gold-rg1243"
      },
      {
        "title": "Emerald Split Shank",
        "reference": "design-rg874",
        "style": "split-shank",
        "shape": "Emerald",
        "center": 1.51,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RGWSSEM_20_1_3f3522fd-0a25-4621-bbfe-f8c315dd2516.jpg?v=1795804001",
        "video": "https://lgdus.co/RGWSSEM/RGWSSEM.mp4",
        "price": 235272,
        "finishedHandle": "emerald-lab-grown-diamond-split-shank-ring-1-51-ct-14k-white-gold-rg874"
      },
      {
        "title": "Emerald Hidden Halo",
        "reference": "design-rg3405",
        "style": "hidden-halo",
        "shape": "Emerald",
        "center": 2.11,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG3405_20_1.png?v=1795804003",
        "video": "https://im.lgdus.co/Jwl/RG3405/RG3405.mp4",
        "price": 258700,
        "finishedHandle": "emerald-lab-grown-diamond-hidden-halo-ring-2-11-ct-14k-white-gold-rg3405"
      },
      {
        "title": "Oval Three-Stone",
        "reference": "design-rg986",
        "style": "three-stone",
        "shape": "Oval",
        "center": 1.56,
        "metal": "Platinum",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RGW3OVHM_20_1_1c5481aa-e783-4387-8fe2-ac34004a656b.png?v=1795804004",
        "video": "https://lgdus.co/RGW3OVHM/RGW3OVHM%20(1).mp4",
        "price": 261184,
        "finishedHandle": "oval-lab-grown-diamond-three-stone-ring-1-56-ct-platinum-rg986"
      },
      {
        "title": "Radiant Split Shank",
        "reference": "design-rg1496",
        "style": "split-shank",
        "shape": "Radiant",
        "center": 1.67,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RGWSSRAD_20_1.png?v=1795804004",
        "video": "https://lgdus.co/RGWSSRAD/RGWSSRAD.mp4",
        "price": 257960,
        "finishedHandle": "radiant-lab-grown-diamond-split-shank-ring-1-67-ct-14k-white-gold-rg1496"
      },
      {
        "title": "Oval Three-Stone",
        "reference": "design-rg928",
        "style": "three-stone",
        "shape": "Oval",
        "center": 2.03,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RGW3OVHM_20_1_136801ba-38c3-4bd4-a855-49ee790be7aa.png?v=1795804005",
        "video": "https://lgdus.co/RGW3OVHM/RGW3OVHM%20(1).mp4",
        "price": 304656,
        "finishedHandle": "oval-lab-grown-diamond-three-stone-ring-2-03-ct-14k-white-gold-rg928"
      },
      {
        "title": "Radiant Split Shank",
        "reference": "design-rg2352",
        "style": "split-shank",
        "shape": "Radiant",
        "center": 3.28,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG2352_20_1.png?v=1795804006",
        "video": "https://im.lgdus.co/Jwl/RG2352/RG2352.mp4",
        "price": 261680,
        "finishedHandle": "radiant-lab-grown-diamond-split-shank-ring-3-28-ct-14k-white-gold-rg2352"
      },
      {
        "title": "Oval Three-Stone",
        "reference": "design-rg2096",
        "style": "three-stone",
        "shape": "Oval",
        "center": 2.08,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/NLR_200407_20_1.png?v=1795804006",
        "video": "https://im.lgdus.co/Jwl/NLR%200407/NLR%200407.mp4",
        "price": 288154,
        "finishedHandle": "oval-lab-grown-diamond-three-stone-ring-2-08-ct-14k-white-gold-rg2096"
      },
      {
        "title": "Emerald Three-Stone",
        "reference": "design-rg2118",
        "style": "three-stone",
        "shape": "Emerald",
        "center": 2.06,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG2118_20_1.png?v=1795804007",
        "video": "https://im.lgdus.co/Jwl/RG2118/RG2118.mp4",
        "price": 230194,
        "finishedHandle": "emerald-lab-grown-diamond-three-stone-ring-2-06-ct-14k-white-gold-rg2118"
      },
      {
        "title": "Emerald Three-Stone",
        "reference": "design-rg1696",
        "style": "three-stone",
        "shape": "Emerald",
        "center": 1.01,
        "metal": "Platinum",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RGW3EMTRA_20_2.png?v=1795804009",
        "video": "https://lgdus.co/RGW3EMTRA/RGW3EMTRA%20(1).mp4",
        "price": 247928,
        "finishedHandle": "emerald-lab-grown-diamond-three-stone-ring-1-01-ct-platinum-rg1696"
      },
      {
        "title": "Emerald Three-Stone",
        "reference": "design-rg1692",
        "style": "three-stone",
        "shape": "Emerald",
        "center": 1.14,
        "metal": "Platinum",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RGW3EMTRA_20_2_ccdeb6d7-1d01-4c9d-897d-0955cfac8369.png?v=1795804023",
        "video": "https://lgdus.co/RGW3EMTRA/RGW3EMTRA%20(1).mp4",
        "price": 240344,
        "finishedHandle": "emerald-lab-grown-diamond-three-stone-ring-1-14-ct-platinum-rg1692"
      },
      {
        "title": "Oval Three-Stone",
        "reference": "design-rg1674",
        "style": "three-stone",
        "shape": "Oval",
        "center": 1.04,
        "metal": "Platinum",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RGW3OVHM_20_1_402a078f-e10a-4afe-9ae1-7ba6920ba8b8.png?v=1795804023",
        "video": "https://lgdus.co/RGW3OVHM/RGW3OVHM%20(1).mp4",
        "price": 245898,
        "finishedHandle": "oval-lab-grown-diamond-three-stone-ring-1-04-ct-platinum-rg1674"
      },
      {
        "title": "Emerald Split Shank",
        "reference": "design-rg1478",
        "style": "split-shank",
        "shape": "Emerald",
        "center": 1.65,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RGWSSEM_20_1_6e420430-51a5-4fa5-a145-02dd1852a9cd.jpg?v=1795804023",
        "video": "https://lgdus.co/RGWSSEM/RGWSSEM.mp4",
        "price": 242016,
        "finishedHandle": "emerald-lab-grown-diamond-split-shank-ring-1-65-ct-14k-white-gold-rg1478"
      },
      {
        "title": "Emerald Split Shank",
        "reference": "design-rg1453",
        "style": "split-shank",
        "shape": "Emerald",
        "center": 2.02,
        "metal": "Platinum",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RGWSSEM_20_1_c557fef9-8288-49a3-a814-b815d52c4c45.jpg?v=1795804024",
        "video": "https://lgdus.co/RGWSSEM/RGWSSEM.mp4",
        "price": 348248,
        "finishedHandle": "emerald-lab-grown-diamond-split-shank-ring-2-02-ct-platinum-rg1453"
      },
      {
        "title": "Round Three-Stone",
        "reference": "design-rg1388",
        "style": "three-stone",
        "shape": "Round",
        "center": 2.02,
        "metal": "Platinum",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RGWGBRHM_20_1_7556bcf5-d488-4bfc-a2cd-3a131258ac02.png?v=1795804025",
        "video": "https://im.lgdus.co/Jwl/RGWGBRHM/RGWGBRHM.mp4",
        "price": 238036,
        "finishedHandle": "round-lab-grown-diamond-three-stone-ring-2-02-ct-platinum-rg1388"
      },
      {
        "title": "Round Three-Stone",
        "reference": "design-rg1378",
        "style": "three-stone",
        "shape": "Round",
        "center": 1.14,
        "metal": "Platinum",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RGBRPLTHM_20_2_19c2dc6d-a5f3-4ea1-a544-ce992a9fccaa.png?v=1795804025",
        "video": "https://im.lgdus.co/Jwl/RGBRPLTHM/RGBRPLTHM.mp4",
        "price": 206302,
        "finishedHandle": "round-lab-grown-diamond-three-stone-ring-1-14-ct-platinum-rg1378"
      },
      {
        "title": "Round Three-Stone",
        "reference": "design-rg1330",
        "style": "three-stone",
        "shape": "Round",
        "center": 0.72,
        "metal": "Platinum",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RGBRPLTBR_20_1.png?v=1795804026",
        "video": "https://im.lgdus.co/Jwl/RGBRPLTBR/RGBRPLTBR.mp4",
        "price": 216752,
        "finishedHandle": "round-lab-grown-diamond-three-stone-ring-0-72-ct-platinum-rg1330"
      },
      {
        "title": "Round Three-Stone",
        "reference": "design-rg1339",
        "style": "three-stone",
        "shape": "Round",
        "center": 2.11,
        "metal": "Platinum",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RGWGBRHM_20_1_1a0e86cd-5c99-43df-be0d-2b1a806c1ca0.png?v=1795804027",
        "video": "https://im.lgdus.co/Jwl/RGWGBRHM/RGWGBRHM.mp4",
        "price": 268994,
        "finishedHandle": "round-lab-grown-diamond-three-stone-ring-2-11-ct-platinum-rg1339"
      },
      {
        "title": "Emerald Hidden Halo",
        "reference": "design-rg1219",
        "style": "hidden-halo",
        "shape": "Emerald",
        "center": 1.01,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RGWEMSS_20_1_ab85eb21-afdb-49fb-8865-aaf34015df18.png?v=1795804029",
        "video": "https://im.lgdus.co/Jwl/RGWEMSS/RGWEMSS.mp4",
        "price": 131354,
        "finishedHandle": "emerald-lab-grown-diamond-hidden-halo-ring-1-01-ct-14k-white-gold-rg1219"
      },
      {
        "title": "Round Three-Stone",
        "reference": "design-rg1115",
        "style": "three-stone",
        "shape": "Round",
        "center": 1.51,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RGWGBRHM_20_1_673f401a-ca28-4745-ac6d-8cc84a5b0dfe.png?v=1795804028",
        "video": "https://im.lgdus.co/Jwl/RGWGBRHM/RGWGBRHM.mp4",
        "price": 154134,
        "finishedHandle": "round-lab-grown-diamond-three-stone-ring-1-51-ct-14k-white-gold-rg1115"
      },
      {
        "title": "Round Split Shank",
        "reference": "design-rg1041",
        "style": "split-shank",
        "shape": "Round",
        "center": 4.2,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG1877_20_1.png?v=1795804029",
        "video": "https://im.lgdus.co/Jwl/RG1877/RG1877.mp4",
        "price": 1064246,
        "finishedHandle": "round-lab-grown-diamond-split-shank-ring-4-2-ct-14k-white-gold-rg1041"
      },
      {
        "title": "Round Split Shank",
        "reference": "design-rg964",
        "style": "split-shank",
        "shape": "Round",
        "center": 2.07,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG1874_20_1.png?v=1795804029",
        "video": "https://im.lgdus.co/Jwl/RG1874/RG1874.mp4",
        "price": 287580,
        "finishedHandle": "round-lab-grown-diamond-split-shank-ring-2-07-ct-14k-white-gold-rg964"
      },
      {
        "title": "Oval Three-Stone",
        "reference": "design-rg909",
        "style": "three-stone",
        "shape": "Oval",
        "center": 1,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RGW3OVHM_20_1_7af0f7f8-c615-4955-8421-4db36dd16d4e.png?v=1795804031",
        "video": "https://lgdus.co/RGW3OVHM/RGW3OVHM%20(1).mp4",
        "price": 159414,
        "finishedHandle": "oval-lab-grown-diamond-three-stone-ring-1-ct-14k-white-gold-rg909"
      },
      {
        "title": "Emerald Three-Stone",
        "reference": "design-rg1635",
        "style": "three-stone",
        "shape": "Emerald",
        "center": 1.62,
        "metal": "Platinum",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RGW3EMTRA_20_2_7726f7b0-bbdc-4659-bb38-5e508426e579.png?v=1795804031",
        "video": "https://lgdus.co/RGW3EMTRA/RGW3EMTRA%20(1).mp4",
        "price": 312016,
        "finishedHandle": "emerald-lab-grown-diamond-three-stone-ring-1-62-ct-platinum-rg1635"
      },
      {
        "title": "Round Hidden Halo",
        "reference": "design-rg3929",
        "style": "hidden-halo",
        "shape": "Round",
        "center": 2,
        "metal": "14K Yellow Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG3929_20_1.png?v=1795804032",
        "video": "https://im.lgdus.co/Jwl/RG3929/RG3929.mp4",
        "price": 188036,
        "finishedHandle": "round-lab-grown-diamond-hidden-halo-ring-2-ct-14k-yellow-gold-rg3929"
      },
      {
        "title": "Round Hidden Halo",
        "reference": "design-rg3931",
        "style": "hidden-halo",
        "shape": "Round",
        "center": 2.54,
        "metal": "18K Yellow Gold - Platinum",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG3931_20_1.png?v=1795804037",
        "video": "https://im.lgdus.co/Jwl/RG3931/RG3931.mp4",
        "price": 218376,
        "finishedHandle": "round-lab-grown-diamond-ring-2-54-ct-18k-yellow-gold-platinum-rg3931"
      },
      {
        "title": "Round Hidden Halo",
        "reference": "design-rg3927",
        "style": "hidden-halo",
        "shape": "Round",
        "center": 2,
        "metal": "18K Yellow Gold - Platinum",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG3927_20_1.png?v=1795804038",
        "video": "https://im.lgdus.co/Jwl/RG3927/RG3927.mp4",
        "price": 218036,
        "finishedHandle": "round-lab-grown-diamond-ring-2-ct-18k-yellow-gold-platinum-rg3927"
      },
      {
        "title": "Round Hidden Halo",
        "reference": "design-rg3955",
        "style": "hidden-halo",
        "shape": "Round",
        "center": 3.36,
        "metal": "18K Yellow Gold - Platinum",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG3955_20_1.png?v=1795804039",
        "video": "https://im.lgdus.co/Jwl/RG3955/RG3955.mp4",
        "price": 297324,
        "finishedHandle": "round-lab-grown-diamond-ring-3-36-ct-18k-yellow-gold-platinum-rg3955"
      },
      {
        "title": "Emerald Solitaire",
        "reference": "design-rg8884",
        "style": "solitaire",
        "shape": "Emerald",
        "center": 2.21,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8884_20_1.png?v=1795804039",
        "video": "https://im.lgdus.co/Jwl/RG8884/RG8884.mp4",
        "price": 189734,
        "finishedHandle": "emerald-lab-grown-diamond-solitaire-ring-2-21-ct-14k-white-gold-rg8884"
      },
      {
        "title": "Round Solitaire",
        "reference": "design-rg8913",
        "style": "solitaire",
        "shape": "Round",
        "center": 2.6,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8913_20_1.png?v=1795804039",
        "video": "https://im.lgdus.co/Jwl/RG8913/RG8913.mp4",
        "price": 168376,
        "finishedHandle": "round-lab-grown-diamond-solitaire-ring-2-6-ct-14k-white-gold-rg8913"
      },
      {
        "title": "Radiant Hidden Halo",
        "reference": "design-rg8545",
        "style": "hidden-halo",
        "shape": "Radiant",
        "center": 3.22,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8545_20_1.png?v=1795804040",
        "video": "https://im.lgdus.co/Jwl/RG8545/RG8545.mp4",
        "price": 236224,
        "finishedHandle": "radiant-lab-grown-diamond-hidden-halo-ring-3-22-ct-14k-white-gold-rg8545"
      },
      {
        "title": "Princess Solitaire",
        "reference": "design-rg5360",
        "style": "solitaire",
        "shape": "Princess",
        "center": 2.5,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG5360_20_1.png?v=1795804040",
        "video": "https://im.lgdus.co/Jwl/RG5360/RG5360.mp4",
        "price": 196668,
        "finishedHandle": "princess-lab-grown-diamond-solitaire-ring-2-5-ct-14k-white-gold-rg5360"
      },
      {
        "title": "Round Solitaire",
        "reference": "design-rg5663",
        "style": "solitaire",
        "shape": "Round",
        "center": 2.04,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG5663_20_1.png?v=1795804041",
        "video": "https://im.lgdus.co/Jwl/RG5663/RG5663.mp4",
        "price": 210860,
        "finishedHandle": "round-lab-grown-diamond-solitaire-ring-2-04-ct-14k-white-gold-rg5663"
      },
      {
        "title": "Radiant Diamond-Shank Solitaire",
        "reference": "design-rg6645",
        "style": "diamond-shank",
        "shape": "Radiant",
        "center": 5.18,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG6645_20_1.png?v=1795803942",
        "video": "https://im.lgdus.co/Jwl/RG6645/RG6645.mp4",
        "price": 306680,
        "finishedHandle": "radiant-lab-grown-diamond-ring-5-18-ct-14k-white-gold-rg6645"
      },
      {
        "title": "Oval Hidden Halo",
        "reference": "design-rg6587",
        "style": "hidden-halo",
        "shape": "Oval",
        "center": 5.11,
        "metal": "14K Yellow Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG6587_20_1.png?v=1795804043",
        "video": "https://im.lgdus.co/Jwl/RG6587/RG6587.mp4",
        "price": 410228,
        "finishedHandle": "oval-lab-grown-diamond-hidden-halo-ring-5-11-ct-14k-yellow-gold-rg6587"
      },
      {
        "title": "Emerald Halo",
        "reference": "design-rg6836",
        "style": "halo",
        "shape": "Emerald",
        "center": 2.05,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG6836_20_1.png?v=1795804043",
        "video": "https://im.lgdus.co/Jwl/RG6836/RG6836.mp4",
        "price": 283526,
        "finishedHandle": "emerald-lab-grown-diamond-halo-ring-2-05-ct-14k-white-gold-rg6836"
      },
      {
        "title": "Pear Solitaire",
        "reference": "design-rg6913",
        "style": "solitaire",
        "shape": "Pear",
        "center": 2.02,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG6913_20_1.png?v=1795804043",
        "video": "https://im.lgdus.co/Jwl/RG6913/RG6913.mp4",
        "price": 224954,
        "finishedHandle": "pear-lab-grown-diamond-solitaire-ring-2-02-ct-14k-white-gold-rg6913"
      },
      {
        "title": "Princess Solitaire",
        "reference": "design-rg7720",
        "style": "solitaire",
        "shape": "Princess",
        "center": 3.11,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG7720_20_1.png?v=1795804044",
        "video": "https://im.lgdus.co/Jwl/RG7720/RG7720.mp4",
        "price": 267828,
        "finishedHandle": "princess-lab-grown-diamond-solitaire-ring-3-11-ct-14k-white-gold-rg7720"
      },
      {
        "title": "Princess Solitaire",
        "reference": "design-rg6986",
        "style": "solitaire",
        "shape": "Princess",
        "center": 2.04,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG6986_20_1.png?v=1795804045",
        "video": "https://im.lgdus.co/Jwl/RG6986/RG6986.mp4",
        "price": 197378,
        "finishedHandle": "princess-lab-grown-diamond-solitaire-ring-2-04-ct-14k-white-gold-rg6986"
      },
      {
        "title": "Princess Solitaire",
        "reference": "design-rg6548",
        "style": "solitaire",
        "shape": "Princess",
        "center": 2.54,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG6548_20_1.png?v=1795804052",
        "video": "https://im.lgdus.co/Jwl/RG6548/RG6548.mp4",
        "price": 216668,
        "finishedHandle": "princess-lab-grown-diamond-solitaire-ring-2-54-ct-14k-white-gold-rg6548"
      },
      {
        "title": "Marquise Modified Split Shank",
        "reference": "design-rg6722",
        "style": "split-shank",
        "shape": "Marquise Modified",
        "center": 4.56,
        "metal": "14K Yellow Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG6722_20_1.png?v=1795804052",
        "video": "https://im.lgdus.co/Jwl/RG6722/RG6722.mp4",
        "price": 365774,
        "finishedHandle": "marquise-modified-lab-grown-diamond-ring-4-56-ct-14k-yellow-gold-rg6722"
      },
      {
        "title": "Oval Hidden Halo",
        "reference": "design-rg6715",
        "style": "hidden-halo",
        "shape": "Oval",
        "center": 3.04,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG6715_20_1.png?v=1795804053",
        "video": "https://im.lgdus.co/Jwl/RG6715/RG6715.mp4",
        "price": 245304,
        "finishedHandle": "oval-lab-grown-diamond-hidden-halo-ring-3-04-ct-14k-white-gold-rg6715"
      },
      {
        "title": "Round Three-Stone",
        "reference": "design-rg7819",
        "style": "three-stone",
        "shape": "Round",
        "center": 2.1,
        "metal": "14K Yellow Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG7819_20_1.png?v=1795804054",
        "video": "https://im.lgdus.co/Jwl/RG7819/RG7819.mp4",
        "price": 459178,
        "finishedHandle": "round-lab-grown-diamond-three-stone-ring-2-1-ct-14k-yellow-gold-rg7819"
      },
      {
        "title": "Oval Solitaire",
        "reference": "design-rg7190",
        "style": "solitaire",
        "shape": "Oval",
        "center": 4.21,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG7190_20_1.png?v=1795804055",
        "video": "https://im.lgdus.co/Jwl/RG7190/RG7190.mp4",
        "price": 294752,
        "finishedHandle": "oval-lab-grown-diamond-solitaire-ring-4-21-ct-14k-white-gold-rg7190"
      },
      {
        "title": "Round Diamond-Shank Solitaire",
        "reference": "design-rg7550",
        "style": "diamond-shank",
        "shape": "Round",
        "center": 3.75,
        "metal": "14K Rose Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG7550_20_1.png?v=1795804055",
        "video": "https://im.lgdus.co/Jwl/RG7550/RG7550.mp4",
        "price": 248382,
        "finishedHandle": "round-lab-grown-diamond-ring-3-75-ct-14k-rose-gold-rg7550"
      },
      {
        "title": "Round Solitaire",
        "reference": "design-rg7551",
        "style": "solitaire",
        "shape": "Round",
        "center": 1.53,
        "metal": "14K Yellow Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG7551_20_1.png?v=1795804056",
        "video": "https://im.lgdus.co/Jwl/RG7551/RG7551.mp4",
        "price": 131232,
        "finishedHandle": "round-lab-grown-diamond-solitaire-ring-1-53-ct-14k-yellow-gold-rg7551"
      },
      {
        "title": "Radiant Solitaire",
        "reference": "design-rg8524",
        "style": "solitaire",
        "shape": "Radiant",
        "center": 2.08,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8524_20_1.png?v=1795804057",
        "video": "https://im.lgdus.co/Jwl/RG8524/RG8524.mp4",
        "price": 183150,
        "finishedHandle": "radiant-lab-grown-diamond-solitaire-ring-2-08-ct-14k-white-gold-rg8524"
      },
      {
        "title": "Radiant Solitaire",
        "reference": "design-rg7652",
        "style": "solitaire",
        "shape": "Radiant",
        "center": 2.05,
        "metal": "14K Yellow Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG7652_20_1.png?v=1795804058",
        "video": "https://im.lgdus.co/Jwl/RG7652/RG7652.mp4",
        "price": 221000,
        "finishedHandle": "radiant-lab-grown-diamond-solitaire-ring-2-05-ct-14k-yellow-gold-rg7652"
      },
      {
        "title": "Princess Solitaire",
        "reference": "design-rg7715",
        "style": "solitaire",
        "shape": "Princess",
        "center": 2.04,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG7715_20_1.png?v=1795804059",
        "video": "https://im.lgdus.co/Jwl/RG7715/RG7715.mp4",
        "price": 213668,
        "finishedHandle": "princess-lab-grown-diamond-solitaire-ring-2-04-ct-14k-white-gold-rg7715"
      },
      {
        "title": "Oval Solitaire",
        "reference": "design-rg7665",
        "style": "solitaire",
        "shape": "Oval",
        "center": 1.53,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG7665_20_1_de9b80a5-b343-4202-aaa9-a408a4467631.png?v=1795804060",
        "video": "https://im.lgdus.co/Jwl/RG7665/RG7665.mp4",
        "price": 205800,
        "finishedHandle": "oval-lab-grown-diamond-solitaire-ring-1-53-ct-14k-white-gold-rg7665"
      },
      {
        "title": "Cushion Brilliant Solitaire",
        "reference": "design-rg7681",
        "style": "solitaire",
        "shape": "Cushion Brilliant",
        "center": 1.52,
        "metal": "14K Yellow Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG7681_20_1.png?v=1795804060",
        "video": "https://im.lgdus.co/Jwl/RG7681/RG7681.mp4",
        "price": 200518,
        "finishedHandle": "cushion-brilliant-lab-grown-diamond-ring-1-52-ct-14k-yellow-gold-rg7681"
      },
      {
        "title": "Radiant Solitaire",
        "reference": "design-rg7643",
        "style": "solitaire",
        "shape": "Radiant",
        "center": 1.55,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG7643_20_1_bb67f4d8-a169-4e58-aa6e-681ab85b211a.png?v=1795804061",
        "video": "https://im.lgdus.co/Jwl/RG7643/RG7643.mp4",
        "price": 198276,
        "finishedHandle": "radiant-lab-grown-diamond-solitaire-ring-1-55-ct-14k-white-gold-rg7643"
      },
      {
        "title": "Radiant Solitaire",
        "reference": "design-rg7646",
        "style": "solitaire",
        "shape": "Radiant",
        "center": 1.56,
        "metal": "14K Yellow Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG7646_20_1_436889b0-3bd8-4547-a551-3ce110a107f6.png?v=1795804062",
        "video": "https://im.lgdus.co/Jwl/RG7646/RG7646.mp4",
        "price": 203792,
        "finishedHandle": "radiant-lab-grown-diamond-solitaire-ring-1-56-ct-14k-yellow-gold-rg7646"
      },
      {
        "title": "Emerald Solitaire",
        "reference": "design-rg7630",
        "style": "solitaire",
        "shape": "Emerald",
        "center": 1.5,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG7630_20_1_dea5c4e1-1727-4597-b47c-5006622ee3ee.png?v=1795804070",
        "video": "https://im.lgdus.co/Jwl/RG7630/RG7630.mp4",
        "price": 201728,
        "finishedHandle": "emerald-lab-grown-diamond-solitaire-ring-1-5-ct-14k-white-gold-rg7630"
      },
      {
        "title": "Round Solitaire",
        "reference": "design-rg8910",
        "style": "solitaire",
        "shape": "Round",
        "center": 1.71,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8910_20_1.png?v=1795804072",
        "video": "https://im.lgdus.co/Jwl/RG8910/RG8910.mp4",
        "price": 155214,
        "finishedHandle": "round-lab-grown-diamond-solitaire-ring-1-71-ct-14k-white-gold-rg8910"
      },
      {
        "title": "Oval Solitaire",
        "reference": "design-rg7672",
        "style": "solitaire",
        "shape": "Oval",
        "center": 2.12,
        "metal": "14K Yellow Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG7672_20_1.png?v=1795804073",
        "video": "https://im.lgdus.co/Jwl/RG7672/RG7672.mp4",
        "price": 246322,
        "finishedHandle": "oval-lab-grown-diamond-solitaire-ring-2-12-ct-14k-yellow-gold-rg7672"
      },
      {
        "title": "Marquise Solitaire",
        "reference": "design-rg7689",
        "style": "solitaire",
        "shape": "Marquise",
        "center": 1.56,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG7689_20_1.png?v=1795804074",
        "video": "https://im.lgdus.co/Jwl/RG7689/RG7689.mp4",
        "price": 204066,
        "finishedHandle": "marquise-lab-grown-diamond-solitaire-ring-1-56-ct-14k-white-gold-rg7689"
      },
      {
        "title": "Oval Solitaire",
        "reference": "design-rg7837",
        "style": "solitaire",
        "shape": "Oval",
        "center": 3.52,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG7837_20_1_4f0e7521-671b-48e9-a07f-2bae3c27319b.png?v=1795804074",
        "video": "https://im.lgdus.co/Jwl/RG7837/RG7837.mp4",
        "price": 280176,
        "finishedHandle": "oval-lab-grown-diamond-solitaire-ring-3-52-ct-14k-white-gold-rg7837"
      },
      {
        "title": "Emerald Solitaire",
        "reference": "design-rg7632",
        "style": "solitaire",
        "shape": "Emerald",
        "center": 1.53,
        "metal": "14K Yellow Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG7632_20_1_af6b7c40-75c3-4be5-87f9-59a8a9643edb.png?v=1795804075",
        "video": "https://im.lgdus.co/Jwl/RG7632/RG7632.mp4",
        "price": 201728,
        "finishedHandle": "emerald-lab-grown-diamond-solitaire-ring-1-53-ct-14k-yellow-gold-rg7632"
      },
      {
        "title": "Round Diamond-Shank Solitaire",
        "reference": "design-rg7844",
        "style": "diamond-shank",
        "shape": "Round",
        "center": 2.5,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG7844_20_1.png?v=1795804076",
        "video": "https://im.lgdus.co/Jwl/RG7844/RG7844.mp4",
        "price": 242518,
        "finishedHandle": "round-lab-grown-diamond-ring-2-5-ct-14k-white-gold-rg7844"
      },
      {
        "title": "Round Diamond-Shank Solitaire",
        "reference": "design-rg7842",
        "style": "diamond-shank",
        "shape": "Round",
        "center": 1.51,
        "metal": "14K Yellow Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG7842_20_1.png?v=1795804077",
        "video": "https://im.lgdus.co/Jwl/RG7842/RG7842.mp4",
        "price": 190026,
        "finishedHandle": "round-lab-grown-diamond-ring-1-51-ct-14k-yellow-gold-rg7842"
      },
      {
        "title": "Round Solitaire",
        "reference": "design-rg8365",
        "style": "solitaire",
        "shape": "Round",
        "center": 1.53,
        "metal": "14K Yellow Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8365_20_1_26c8accb-f194-42ca-86a1-d91739ca9a63.png?v=1795804078",
        "video": "https://im.lgdus.co/Jwl/RG8365/RG8365.mp4",
        "price": 171232,
        "finishedHandle": "round-lab-grown-diamond-solitaire-ring-1-53-ct-14k-yellow-gold-rg8365"
      },
      {
        "title": "Radiant Solitaire",
        "reference": "design-rg8412",
        "style": "solitaire",
        "shape": "Radiant",
        "center": 4.2,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8412_20_1.png?v=1795804079",
        "video": "https://im.lgdus.co/Jwl/RG8412/RG8412.mp4",
        "price": 256256,
        "finishedHandle": "radiant-lab-grown-diamond-solitaire-ring-4-2-ct-14k-white-gold-rg8412"
      },
      {
        "title": "Radiant Solitaire",
        "reference": "design-rg8501",
        "style": "solitaire",
        "shape": "Radiant",
        "center": 4.87,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8501_20_1.png?v=1795804080",
        "video": "https://im.lgdus.co/Jwl/RG8501/RG8501.mp4",
        "price": 298570,
        "finishedHandle": "radiant-lab-grown-diamond-solitaire-ring-4-87-ct-14k-white-gold-rg8501"
      },
      {
        "title": "Emerald Solitaire",
        "reference": "design-rg8885",
        "style": "solitaire",
        "shape": "Emerald",
        "center": 2.57,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8885_20_1.png?v=1795804080",
        "video": "https://im.lgdus.co/Jwl/RG8885/RG8885.mp4",
        "price": 194334,
        "finishedHandle": "emerald-lab-grown-diamond-solitaire-ring-2-57-ct-14k-white-gold-rg8885"
      },
      {
        "title": "Radiant Solitaire",
        "reference": "design-rg8530",
        "style": "solitaire",
        "shape": "Radiant",
        "center": 3.53,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8530_20_1.png?v=1795804086",
        "video": "https://im.lgdus.co/Jwl/RG8530/RG8530.mp4",
        "price": 234386,
        "finishedHandle": "radiant-lab-grown-diamond-solitaire-ring-3-53-ct-14k-white-gold-rg8530"
      },
      {
        "title": "Emerald Solitaire",
        "reference": "design-rg8889",
        "style": "solitaire",
        "shape": "Emerald",
        "center": 3.51,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8889_20_1_c4683966-b354-4705-b67f-c22f0d75d836.png?v=1795804087",
        "video": "https://im.lgdus.co/Jwl/RG8889/RG8889.mp4",
        "price": 259106,
        "finishedHandle": "emerald-lab-grown-diamond-solitaire-ring-3-51-ct-14k-white-gold-rg8889"
      },
      {
        "title": "Radiant Hidden Halo",
        "reference": "design-rg8447",
        "style": "hidden-halo",
        "shape": "Radiant",
        "center": 4.05,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8447_20_1.png?v=1795804088",
        "video": "https://im.lgdus.co/Jwl/RG8447/RG8447.mp4",
        "price": 258622,
        "finishedHandle": "radiant-lab-grown-diamond-hidden-halo-ring-4-05-ct-14k-white-gold-rg8447"
      },
      {
        "title": "Round Hidden Halo",
        "reference": "design-rg8450",
        "style": "hidden-halo",
        "shape": "Round",
        "center": 1.13,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8450_20_1.png?v=1795804089",
        "video": "https://im.lgdus.co/Jwl/RG8450/RG8450.mp4",
        "price": 141784,
        "finishedHandle": "round-lab-grown-diamond-hidden-halo-ring-1-13-ct-14k-white-gold-rg8450"
      },
      {
        "title": "Round Hidden Halo",
        "reference": "design-rg8455",
        "style": "hidden-halo",
        "shape": "Round",
        "center": 2.28,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8455_20_1.png?v=1795804089",
        "video": "https://im.lgdus.co/Jwl/RG8455/RG8455.mp4",
        "price": 213056,
        "finishedHandle": "round-lab-grown-diamond-hidden-halo-ring-2-28-ct-14k-white-gold-rg8455"
      },
      {
        "title": "Oval Hidden Halo",
        "reference": "design-rg9067",
        "style": "hidden-halo",
        "shape": "Oval",
        "center": 2.12,
        "metal": "14K Yellow Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG9067_20_1.png?v=1795804090",
        "video": "https://im.lgdus.co/Jwl/RG9067/RG9067.mp4",
        "price": 218300,
        "finishedHandle": "oval-lab-grown-diamond-hidden-halo-ring-2-12-ct-14k-yellow-gold-rg9067"
      },
      {
        "title": "Emerald Hidden Halo",
        "reference": "design-rg8437",
        "style": "hidden-halo",
        "shape": "Emerald",
        "center": 4.55,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8437_20_1.png?v=1795804090",
        "video": "https://im.lgdus.co/Jwl/RG8437/RG8437.mp4",
        "price": 298558,
        "finishedHandle": "emerald-lab-grown-diamond-hidden-halo-ring-4-55-ct-14k-white-gold-rg8437"
      },
      {
        "title": "Emerald Hidden Halo",
        "reference": "design-rg8431",
        "style": "hidden-halo",
        "shape": "Emerald",
        "center": 3.18,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8431_20_1.png?v=1795804091",
        "video": "https://im.lgdus.co/Jwl/RG8431/RG8431.mp4",
        "price": 253580,
        "finishedHandle": "emerald-lab-grown-diamond-hidden-halo-ring-3-18-ct-14k-white-gold-rg8431"
      },
      {
        "title": "Marquise Diamond-Shank Solitaire",
        "reference": "design-rg8465",
        "style": "diamond-shank",
        "shape": "Marquise",
        "center": 2,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8465_20_1.png?v=1795804092",
        "video": "https://im.lgdus.co/Jwl/RG8465/RG8465.mp4",
        "price": 183688,
        "finishedHandle": "marquise-lab-grown-diamond-ring-2-ct-14k-white-gold-rg8465"
      },
      {
        "title": "Marquise Diamond-Shank Solitaire",
        "reference": "design-rg8470",
        "style": "diamond-shank",
        "shape": "Marquise",
        "center": 3.02,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8470_20_1.png?v=1795804092",
        "video": "https://im.lgdus.co/Jwl/RG8470/RG8470.mp4",
        "price": 235886,
        "finishedHandle": "marquise-lab-grown-diamond-ring-3-02-ct-14k-white-gold-rg8470"
      },
      {
        "title": "Emerald Hidden Halo",
        "reference": "design-rg8428",
        "style": "hidden-halo",
        "shape": "Emerald",
        "center": 2.7,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8428_20_1.png?v=1795804093",
        "video": "https://im.lgdus.co/Jwl/RG8428/RG8428.mp4",
        "price": 230142,
        "finishedHandle": "emerald-lab-grown-diamond-hidden-halo-ring-2-7-ct-14k-white-gold-rg8428"
      },
      {
        "title": "Round Solitaire",
        "reference": "design-rg8912",
        "style": "solitaire",
        "shape": "Round",
        "center": 2.24,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8912_20_1.png?v=1795804094",
        "video": "https://im.lgdus.co/Jwl/RG8912/RG8912.mp4",
        "price": 177408,
        "finishedHandle": "round-lab-grown-diamond-solitaire-ring-2-24-ct-14k-white-gold-rg8912"
      },
      {
        "title": "Emerald Solitaire",
        "reference": "design-rg8894",
        "style": "solitaire",
        "shape": "Emerald",
        "center": 4.53,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8894_20_1.png?v=1795804095",
        "video": "https://im.lgdus.co/Jwl/RG8894/RG8894.mp4",
        "price": 298558,
        "finishedHandle": "emerald-lab-grown-diamond-solitaire-ring-4-53-ct-14k-white-gold-rg8894"
      },
      {
        "title": "Round Solitaire",
        "reference": "design-rg8915",
        "style": "solitaire",
        "shape": "Round",
        "center": 3.61,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8915_20_1_25eb3748-09e3-44c9-8233-c51c93b7423f.png?v=1795804095",
        "video": "https://im.lgdus.co/Jwl/RG8915/RG8915.mp4",
        "price": 242602,
        "finishedHandle": "round-lab-grown-diamond-solitaire-ring-3-61-ct-14k-white-gold-rg8915"
      },
      {
        "title": "Antique Marquise Diamond-Shank Solitaire",
        "reference": "design-rg8948",
        "style": "diamond-shank",
        "shape": "Antique Marquise",
        "center": 2.74,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8948_20_1.png?v=1795804103",
        "video": "https://im.lgdus.co/Jwl/RG8948/RG8948.mp4",
        "price": 203178,
        "finishedHandle": "antique-marquise-lab-grown-diamond-ring-2-74-ct-14k-white-gold-rg8948"
      },
      {
        "title": "Round Solitaire",
        "reference": "design-rg8926",
        "style": "solitaire",
        "shape": "Round",
        "center": 1.3,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8926_20_1.png?v=1795804105",
        "video": "https://im.lgdus.co/Jwl/RG8926/RG8926.mp4",
        "price": 132398,
        "finishedHandle": "round-lab-grown-diamond-solitaire-ring-1-3-ct-14k-white-gold-rg8926"
      },
      {
        "title": "Antique Marquise Solitaire",
        "reference": "design-rg8986",
        "style": "solitaire",
        "shape": "Antique Marquise",
        "center": 2.37,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8986_20_1.png?v=1795804105",
        "video": "https://im.lgdus.co/Jwl/RG8986/RG8986.mp4",
        "price": 157636,
        "finishedHandle": "antique-marquise-lab-grown-diamond-ring-2-37-ct-14k-white-gold-rg8986"
      },
      {
        "title": "Round Hidden Halo",
        "reference": "design-rg8898",
        "style": "hidden-halo",
        "shape": "Round",
        "center": 2.02,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8898_20_1.png?v=1795804106",
        "video": "https://im.lgdus.co/Jwl/RG8898/RG8898.mp4",
        "price": 146724,
        "finishedHandle": "round-lab-grown-diamond-hidden-halo-ring-2-02-ct-14k-white-gold-rg8898"
      },
      {
        "title": "Round Solitaire",
        "reference": "design-rg8932",
        "style": "solitaire",
        "shape": "Round",
        "center": 4.06,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8932_20_1.png?v=1795804107",
        "video": "https://im.lgdus.co/Jwl/RG8932/RG8932.mp4",
        "price": 225964,
        "finishedHandle": "round-lab-grown-diamond-solitaire-ring-4-06-ct-14k-white-gold-rg8932"
      },
      {
        "title": "Round Hidden Halo",
        "reference": "design-rg8897",
        "style": "hidden-halo",
        "shape": "Round",
        "center": 1.56,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8897_20_1.png?v=1795804107",
        "video": "https://im.lgdus.co/Jwl/RG8897/RG8897.mp4",
        "price": 149400,
        "finishedHandle": "round-lab-grown-diamond-hidden-halo-ring-1-56-ct-14k-white-gold-rg8897"
      },
      {
        "title": "Round Hidden Halo",
        "reference": "design-rg8901",
        "style": "hidden-halo",
        "shape": "Round",
        "center": 2.56,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8901_20_1.png?v=1795804108",
        "video": "https://im.lgdus.co/Jwl/RG8901/RG8901.mp4",
        "price": 175488,
        "finishedHandle": "round-lab-grown-diamond-hidden-halo-ring-2-56-ct-14k-white-gold-rg8901"
      },
      {
        "title": "Round Hidden Halo",
        "reference": "design-rg8919",
        "style": "hidden-halo",
        "shape": "Round",
        "center": 1.27,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8919_20_1.png?v=1795804109",
        "video": "https://im.lgdus.co/Jwl/RG8919/RG8919.mp4",
        "price": 149898,
        "finishedHandle": "round-lab-grown-diamond-hidden-halo-ring-1-27-ct-14k-white-gold-rg8919"
      },
      {
        "title": "Antique Marquise Solitaire",
        "reference": "design-rg8944",
        "style": "solitaire",
        "shape": "Antique Marquise",
        "center": 1.75,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8944_20_1.png?v=1795804110",
        "video": "https://im.lgdus.co/Jwl/RG8944/RG8944.mp4",
        "price": 173842,
        "finishedHandle": "antique-marquise-lab-grown-diamond-ring-1-75-ct-14k-white-gold-rg8944"
      },
      {
        "title": "Marquise Diamond-Shank Solitaire",
        "reference": "design-rg8956",
        "style": "diamond-shank",
        "shape": "Marquise",
        "center": 2.05,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8956_20_1.png?v=1795804111",
        "video": "https://im.lgdus.co/Jwl/RG8956/RG8956.mp4",
        "price": 172138,
        "finishedHandle": "marquise-lab-grown-diamond-ring-2-05-ct-14k-white-gold-rg8956"
      },
      {
        "title": "Emerald Solitaire",
        "reference": "design-rg8888",
        "style": "solitaire",
        "shape": "Emerald",
        "center": 3.06,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8888_20_1.png?v=1795804112",
        "video": "https://im.lgdus.co/Jwl/RG8888/RG8888.mp4",
        "price": 245924,
        "finishedHandle": "emerald-lab-grown-diamond-solitaire-ring-3-06-ct-14k-white-gold-rg8888"
      },
      {
        "title": "Radiant Hidden Halo",
        "reference": "design-rg8548",
        "style": "hidden-halo",
        "shape": "Radiant",
        "center": 3.74,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8548_20_1.png?v=1795804112",
        "video": "https://im.lgdus.co/Jwl/RG8548/RG8548.mp4",
        "price": 255934,
        "finishedHandle": "radiant-lab-grown-diamond-hidden-halo-ring-3-74-ct-14k-white-gold-rg8548"
      },
      {
        "title": "Round Hidden Halo",
        "reference": "design-rg8923",
        "style": "hidden-halo",
        "shape": "Round",
        "center": 2.4,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8923_20_1.png?v=1795804118",
        "video": "https://im.lgdus.co/Jwl/RG8923/RG8923.mp4",
        "price": 193248,
        "finishedHandle": "round-lab-grown-diamond-hidden-halo-ring-2-4-ct-14k-white-gold-rg8923"
      },
      {
        "title": "Round Solitaire",
        "reference": "design-rg8930",
        "style": "solitaire",
        "shape": "Round",
        "center": 3.21,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8930_20_1.png?v=1795804118",
        "video": "https://im.lgdus.co/Jwl/RG8930/RG8930.mp4",
        "price": 191960,
        "finishedHandle": "round-lab-grown-diamond-solitaire-ring-3-21-ct-14k-white-gold-rg8930"
      },
      {
        "title": "Round Diamond-Shank Solitaire",
        "reference": "design-rg8922",
        "style": "diamond-shank",
        "shape": "Round",
        "center": 2.38,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8922_20_1.png?v=1795804119",
        "video": "https://im.lgdus.co/Jwl/RG8922/RG8922.mp4",
        "price": 196740,
        "finishedHandle": "round-lab-grown-diamond-ring-2-38-ct-14k-white-gold-rg8922"
      },
      {
        "title": "Round Hidden Halo",
        "reference": "design-rg8921",
        "style": "hidden-halo",
        "shape": "Round",
        "center": 1.78,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8921_20_1.png?v=1795804121",
        "video": "https://im.lgdus.co/Jwl/RG8921/RG8921.mp4",
        "price": 159732,
        "finishedHandle": "round-lab-grown-diamond-hidden-halo-ring-1-78-ct-14k-white-gold-rg8921"
      },
      {
        "title": "Round Hidden Halo",
        "reference": "design-rg8903",
        "style": "hidden-halo",
        "shape": "Round",
        "center": 2.97,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8903_20_1.png?v=1795804123",
        "video": "https://im.lgdus.co/Jwl/RG8903/RG8903.mp4",
        "price": 199884,
        "finishedHandle": "round-lab-grown-diamond-hidden-halo-ring-2-97-ct-14k-white-gold-rg8903"
      },
      {
        "title": "Round Diamond-Shank Solitaire",
        "reference": "design-rg8920",
        "style": "diamond-shank",
        "shape": "Round",
        "center": 1.27,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8920_20_1.png?v=1795804123",
        "video": "https://im.lgdus.co/Jwl/RG8920/RG8920.mp4",
        "price": 156122,
        "finishedHandle": "round-lab-grown-diamond-ring-1-27-ct-14k-white-gold-rg8920"
      },
      {
        "title": "Marquise Diamond-Shank Solitaire",
        "reference": "design-rg9017",
        "style": "diamond-shank",
        "shape": "Marquise",
        "center": 2.06,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG9017_20_1.png?v=1795804124",
        "video": "https://im.lgdus.co/Jwl/RG9017/RG9017.mp4",
        "price": 185092,
        "finishedHandle": "marquise-lab-grown-diamond-ring-2-06-ct-14k-white-gold-rg9017"
      },
      {
        "title": "Marquise Diamond-Shank Solitaire",
        "reference": "design-rg9022",
        "style": "diamond-shank",
        "shape": "Marquise",
        "center": 3.13,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG9022_20_1.png?v=1795804125",
        "video": "https://im.lgdus.co/Jwl/RG9022/RG9022.mp4",
        "price": 211180,
        "finishedHandle": "marquise-lab-grown-diamond-ring-3-13-ct-14k-white-gold-rg9022"
      },
      {
        "title": "Marquise Diamond-Shank Solitaire",
        "reference": "design-rg8955",
        "style": "diamond-shank",
        "shape": "Marquise",
        "center": 1.53,
        "metal": "14K White Gold",
        "image": "https://cdn.shopify.com/s/files/1/1727/2565/files/RG8955_20_1.png?v=1795804125",
        "video": "https://im.lgdus.co/Jwl/RG8955/RG8955.mp4",
        "price": 165660,
        "finishedHandle": "marquise-lab-grown-diamond-ring-1-53-ct-14k-white-gold-rg8955"
      }
    ];

    // Verified Shopify LMNY-BUILDER-<reference>-PT prices in USD cents.
    // Only provisioned 14K references without a platinum sibling are eligible.
    const platinumPrices = {
      "oval-hidden-halo-3": 298596,
      "oval-solitaire-2": 249398,
      "2-05-ct-marquise-lab-grown-diamond-solitaire-ring-in-14k-yellow-gold-rg14ysomq200pin": 239160,
      "2-6-ct-marquise-lab-grown-diamond-solitaire-ring-in-14k-two-tone-rg14ttsomq250pns": 257480,
      "1-59-ct-marquise-lab-grown-diamond-solitaire-ring-in-14k-yellow-gold-rg14ysomq150pns": 255656,
      "1-52-ct-oval-lab-grown-diamond-solitaire-ring-in-14k-yellow-gold-rg14ysoov150pns": 262640,
      "1-41-ct-emerald-lab-grown-diamond-solitaire-ring-in-14k-yellow-gold-rg14ysoem125pns": 203120,
      "2-04-ct-marquise-lab-grown-diamond-solitaire-ring-in-14k-white-gold-rg14wsomq200pns": 222672,
      "2-53-ct-marquise-lab-grown-diamond-solitaire-ring-in-14k-white-gold-rg14wsomq250pns": 241424,
      "lab-grown-round-diamond-solitaire-ring-1-25-ct-14k-white-gold": 196936,
      "lab-grown-emerald-diamond-east-west-ring-0-80-ct-14k-yellow-gold": 173680,
      "lab-grown-antique-marquise-diamond-solitaire-ring-1-02-ct-14k-white-gold": 197102,
      "step-marquise-lab-grown-diamond-ring-1-02-ct-white-gold": 198386,
      "step-marquise-lab-grown-diamond-ring-1-64-ct-white-gold": 215680,
      "step-marquise-lab-grown-diamond-ring-2-51-ct-white-gold": 219760,
      "step-marquise-lab-grown-diamond-ring-2-16-ct-white-gold": 234192,
      "step-marquise-lab-grown-diamond-ring-3-58-ct-white-gold": 273816,
      "design-rg8453": 216040,
      "design-rg1522": 230284,
      "design-rg1657": 261470,
      "design-rg8435": 307480,
      "design-rg1243": 630020,
      "design-rg3405": 308700,
      "design-rg1496": 307960,
      "design-rg2352": 311680,
      "design-rg2096": 338154,
      "design-rg2118": 280194,
      "design-rg1219": 181354,
      "design-rg1041": 1114246,
      "design-rg964": 337580,
      "design-rg3929": 238036,
      "design-rg8884": 239734,
      "design-rg8913": 218376,
      "design-rg8545": 286224,
      "design-rg5360": 246668,
      "design-rg5663": 260860,
      "design-rg6645": 356680,
      "design-rg6587": 460228,
      "design-rg6836": 333526,
      "design-rg6913": 274954,
      "design-rg7720": 317828,
      "design-rg6986": 247378,
      "design-rg6548": 266668,
      "design-rg6722": 415774,
      "design-rg6715": 295304,
      "design-rg7819": 509178,
      "design-rg7190": 344752,
      "design-rg7550": 298382,
      "design-rg7551": 181232,
      "design-rg8524": 233150,
      "design-rg7652": 271000,
      "design-rg7715": 263668,
      "design-rg7665": 255800,
      "design-rg7681": 250518,
      "design-rg7643": 248276,
      "design-rg7646": 253792,
      "design-rg7630": 251728,
      "design-rg8910": 205214,
      "design-rg7672": 296322,
      "design-rg7689": 254066,
      "design-rg7837": 330176,
      "design-rg7632": 251728,
      "design-rg7844": 292518,
      "design-rg7842": 240026,
      "design-rg8365": 221232,
      "design-rg8412": 306256,
      "design-rg8501": 348570,
      "design-rg8885": 244334,
      "design-rg8530": 284386,
      "design-rg8889": 309106,
      "design-rg8447": 308622,
      "design-rg8450": 191784,
      "design-rg8455": 263056,
      "design-rg9067": 268300,
      "design-rg8437": 348558,
      "design-rg8431": 303580,
      "design-rg8465": 233688,
      "design-rg8470": 285886,
      "design-rg8428": 280142,
      "design-rg8912": 227408,
      "design-rg8894": 348558,
      "design-rg8915": 292602,
      "design-rg8948": 253178,
      "design-rg8926": 182398,
      "design-rg8986": 207636,
      "design-rg8898": 196724,
      "design-rg8932": 275964,
      "design-rg8897": 199400,
      "design-rg8901": 225488,
      "design-rg8919": 199898,
      "design-rg8944": 223842,
      "design-rg8956": 222138,
      "design-rg8888": 295924,
      "design-rg8548": 305934,
      "design-rg8923": 243248,
      "design-rg8930": 241960,
      "design-rg8922": 246740,
      "design-rg8921": 209732,
      "design-rg8903": 249884,
      "design-rg8920": 206122,
      "design-rg9017": 235092,
      "design-rg9022": 261180,
      "design-rg8955": 215660
    };
    for (const base of supplierDesigns.slice()) {
      const price = platinumPrices[base.reference];
      if (!Number.isFinite(price) || !/^14K\b/i.test(base.metal)) continue;
      supplierDesigns.push({ ...base, reference: base.reference + '-pt', metal: 'Platinum',
        price, upgradeFrom: base.reference, finishedHandle: '', genericPhoto: true });
    }

    // Native settings carry their own Shopify variants. A finished-ring price
    // never goes into the setting subtotal or the made-to-order SKU lookup.
    const fitCheck = 'oval-hidden-halo-engagement-ring-setting-in-18k-yellow-gold-0-11-ct';
    const liveSettings = new Map((cfg.liveCatalog ? [...knownSettings.values()] : [])
      .filter(p => p.image && p.available && p.variants.some(v => v.available && v.price > 0))
      .map(p => [p.handle, p]));
    const shopDesigns = [...liveSettings.values()].map(p => ({
      native: p, reference: p.handle, title: p.title, shape: p.shape, image: p.image,
      price: Math.min(...p.variants.filter(v => v.available).map(v => v.price)),
      metal: p.metalLabel || p.title,
      style: /half.moon/i.test(p.title) ? 'half-moon' : /two.stone/i.test(p.title) ? 'two-stone' :
        /bezel/i.test(p.title) ? 'bezel' : /pav[eé]/i.test(p.title) ? 'pavé' :
        /four.prong/i.test(p.title) ? 'four-prong' : styleOf(p) || 'other'
    }));
    function designMetals(design) {
      const names = design.native ? metalPriceLines(design.native).map(([label]) => metalOf(label)).filter(Boolean) : [];
      return names.length ? names : [metalOf(design.metal)];
    }
    function shopCard(p, diamond) {
      const title = settingHeading(p);
      const action = p.handle === fitCheck
        ? (diamond ? referenceLink(p, diamond, 'Confirm fit with Laura') : `<a class="secondary" href="${esc(route('products/' + p.handle))}">View setting</a>`)
        : button(diamond ? 'Choose this setting' : 'Choose a matching diamond', 'shop-setting', 'primary', `data-shop-setting="${esc(p.handle)}"`);
      const min = Math.min(...p.variants.filter(v => v.available).map(v => v.price));
      return `<article class="product setting-card shop-setting"><figure><div class="setting-photo">${image(p.image, title)}${photoZoom}</div><figcaption>Setting only · center sold separately</figcaption></figure><div class="setting-card-body"><h3>${esc(title)}</h3>${diamond ? `<p class="quiet complete-ring-price">From <strong>${esc(money(diamond.price + min))}</strong> with your diamond</p>` : ''}<div class="price">${esc(fromPrice(p))} setting</div><div class="setting-card-action">${action}</div></div></article>`;
    }
    function referenceLink(ring, diamond, label) {
      const url = new URL(customSettingQuote(diamond));
      url.searchParams.set('quote_design', ring.title + ' · ' + ring.handle);
      return `<a class="secondary" href="${esc(url.href)}">${esc(label)}</a>`;
    }
    const collectionReferences = [...root.querySelectorAll('[data-ring-references]')].flatMap(script => {
      try { return JSON.parse(script.textContent); } catch (_) { return []; }
    });
    const represented = new Set(supplierDesigns.map(item => item.finishedHandle).filter(Boolean));
    const inspirationRings = [...new Map([...(cfg.ringReferences || []), ...collectionReferences]
      .filter(p => handlePattern.test(p.handle) && !represented.has(p.handle) && safeURL(p.image))
      .map(p => [p.handle, p])).values()];
    function referenceStyle(ring) {
      const text = ring.title + ' ' + (ring.style || '');
      return ['Half bezel','Bezel','Cathedral','Channel','Hidden halo','Halo','Three stone','East west','Split shank','Vintage','Solitaire','Side stone'].find(s =>
        text.toLowerCase().replace(/[-‐‑–]/g, ' ').includes(s.toLowerCase())) || 'Other';
    }
    // Supplier specifications may include accent cuts after the center shape.
    function referenceShape(ring) {
      return (ring.shape || ring.detail || '').toLowerCase().split(/[,/]/)[0].trim()
        .replace(/^square cushion$/, 'cushion');
    }
    function referenceGallery(diamond) {
      if (!diamond || !inspirationRings.length || state.filters.design) return null;
      // Stone 1 is a design reference only, never a confirmed center fit.
      const matched = inspirationRings.filter(p => referenceShape(p) === diamond.shape.toLowerCase());
      const others = inspirationRings.filter(p => !matched.includes(p));
      const styles = [...new Set(matched.map(referenceStyle))].sort();
      const option = s => `<option value="${esc(s)}">${esc(s)}</option>`;
      const label = matched.length ? matched.length + ' more ' + diamond.shape.toLowerCase() + (matched.length === 1 ? ' design by request' : ' designs by request') : 'Explore designs for other shapes by request';
      const jump = button(label, 'browse-references', 'link reference-jump');
      const gallery = `<section class="reference-gallery"><h3 tabindex="-1">${esc(label)}<small>${esc(styles.filter(s => s !== 'Other').slice(0,5).join(' · '))}</small></h3>
        <p>These rings come with their own center stones. Ask Laura about adapting a design for your diamond and pricing the setting separately.</p>
        <label>Show designs<select data-reference-style>${matched.length ? `<option value="">All ${esc(diamond.shape)} references</option>${styles.map(option).join('')}` : ''}${others.length ? '<option value="all">All shapes and other designs</option>' : ''}</select></label>
        <div class="reference-rail"></div></section>`;
      return { jump, gallery };
    }
    function fillReferences(select) {
      const records = inspirationRings.filter(p => select.value === 'all' ||
        (referenceShape(p) === state.diamond.shape.toLowerCase() && (!select.value || referenceStyle(p) === select.value)));
      const rail = select.closest('.reference-gallery').querySelector('.reference-rail');
      rail.innerHTML = records.map(p => `<article class="setting-card"><div class="setting-photo">${image(p.image, p.title)}${photoZoom}</div><div class="setting-card-body"><h3>${esc(p.title)}</h3><a class="link" href="${esc(route('products/' + p.handle))}" target="_blank" rel="noopener">View finished ring</a>${referenceLink(p, state.diamond, 'Request setting quote')}</div></article>`).join('');
      rail.scrollLeft = 0;
    }
    const designsPerPage = 12;
    function diamondCarats(diamond) {
      return Number(diamond?.spec?.carat || diamond?.carat || /^\s*(\d+(?:\.\d+)?)\s*ct\b/i.exec(diamond?.title || '')?.[1]);
    }
    function customSettingQuote(diamond, reference) {
      const url = new URL(cfg.appointment, window.location.origin);
      const style = state.filters.style.replace(/-/g, ' ');
      const metal = state.filters.metal ? metalName(state.filters.metal) : '';
      url.searchParams.set('interest', 'ring');
      url.searchParams.set('shopify_checkout', '1');
      const design = reference
        ? [reference.title, reference.metal, reference.reference, reference.center.toFixed(2) + ' ct shown']
        : ['Custom setting', style, metal];
      url.searchParams.set('quote_design', design.filter(Boolean).join(' · '));
      url.searchParams.set('quote_diamond', [diamond.title || stoneTitle(diamond), diamond.handle].filter(Boolean).join(' · '));
      return url.href;
    }
    function designRingPrice(design, diamond) {
      const diamondPrice = Number(diamond?.price);
      return cfg.currency === 'USD' && Number.isFinite(design.price) && Number.isFinite(diamondPrice) && diamondPrice > 0
        ? design.price + diamondPrice : null;
    }
    function settingPrice(design, diamond) {
      if (!Number.isFinite(design.price)) return '<div class="price">Setting priced by quote</div>';
      const combined = designRingPrice(design, diamond);
      const total = combined != null
        ? `<p class="quiet complete-ring-price"><strong>${esc(money(combined, 'USD'))}</strong> with your diamond</p>${diamondOffer(diamond, combined)}`
        : '';
      if (total) return `${total}<div class="price setting-component">${esc(money(design.price, 'USD'))} setting</div>`;
      const currencyNote = cfg.currency === 'USD' ? '' : ' USD';
      return `<div class="price">${esc(money(design.price, 'USD'))}${currencyNote} setting</div>${total || (diamond && currencyNote ? '<p class="quiet">See the total in your currency at Shopify checkout.</p>' : '')}`;
    }
    const madeToOrderSettingHandle = 'made-to-order-ring-setting';
    const madeToOrderSizes = Array.from({ length: 41 }, (_, i) => String(3 + i / 4));
    function designCheckoutControl(design, diamond, quote) {
      if (!diamond || !Number.isFinite(design.price)) {
        return `<a class="secondary" href="${esc(quote)}">Request a setting quote</a>`;
      }
      const selected = designDraft?.reference === design.reference && designDraft.diamond === diamond.handle;
      const size = selected ? designDraft.size : '';
      return `<details name="lmny-design-choice" data-design-checkout ${selected ? 'open' : ''}><summary>Choose this setting</summary><form data-buy-design="${esc(design.reference)}"><label>${esc(t('choose_ring_size'))}<select name="size" required><option value="">${esc(t('choose_size'))}</option>${madeToOrderSizes.map(option => `<option value="${option}" ${size === option ? 'selected' : ''}>${option}</option>`).join('')}</select></label><div data-band-host></div><div data-design-total aria-live="polite"></div><button type="submit" class="primary">${esc(t('continue_shopify_checkout'))}</button><button type="button" class="link" data-action="save-design">Save this build</button><p class="quiet" data-design-save-status role="status"></p><label hidden data-design-save-fallback>Copy this link to reopen your build<input type="url" readonly></label></form></details>`;
    }
    function rememberDesign(form) {
      designDraft = {
        reference: form.dataset.buyDesign,
        diamond: state.diamond.handle,
        size: form.elements.namedItem('size').value
      };
      persist();
    }
    async function saveDesign(form) {
      rememberDesign(form);
      const url = new URL(location.pathname, location.origin);
      url.search = new URLSearchParams({
        start: state.entry || 'diamond',
        step: 'setting',
        diamond: designDraft.diamond,
        shape: state.diamond.shape,
        design: designDraft.reference
      });

      const selection = new URLSearchParams({ 'ring-size': designDraft.size });
      for (const b of chosenBands()) selection.set('band' + b.slot, JSON.stringify([b.product.handle, b.options]));
      url.hash = selection.toString();

      const feedback = form.querySelector('[data-design-save-status]');
      const fallback = form.querySelector('[data-design-save-fallback]');
      try {
        await navigator.clipboard.writeText(url.href);
        fallback.hidden = true;
        feedback.textContent = 'Build link copied. Open it on any device to resume.';
      } catch (_) {
        feedback.textContent = '';
        fallback.hidden = false;
        const input = fallback.querySelector('input');
        input.value = url.href;
        input.focus();
        input.select();
      }
    }
    const styleOrder = ['solitaire', 'hidden-halo', 'three-stone', 'diamond-shank', 'halo', 'split-shank', 'east-west', 'bezel', 'pavé', 'half-moon', 'four-prong', 'two-stone', 'other'];
    // Shopify gives reuploads of the same supplier photo a UUID suffix.
    // Keep every purchasable reference, even when the metal and photo match.
    function settingGroups(matches) {
      const byPhoto = new Map();
      for (const design of matches) {
        const photo = safeURL(design.image).split('?')[0]
          .replace(/_[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}(?=\.[a-z]+$)/i, '');
        const key = design.native ? design.reference : JSON.stringify([design.shape, design.style, design.title, photo || design.reference]);
        if (!byPhoto.has(key)) byPhoto.set(key, []);
        byPhoto.get(key).push(design);
      }
      // Matches are nearest carat first. Take one photo per style before
      // repeating a style, keeping each style's closest example first.
      const styles = new Map();
      for (const group of byPhoto.values()) {
        const style = group[0].style;
        if (!styles.has(style)) styles.set(style, []);
        styles.get(style).push(group);
      }
      const queues = [...new Set([...styleOrder, ...styles.keys()])].map(style => styles.get(style)).filter(Boolean);
      const groups = [];
      for (let i = 0; groups.length < byPhoto.size; i++) {
        for (const queue of queues) if (queue[i]) groups.push(queue[i]);
      }
      return groups;
    }
    function designOptions(options, design) {
      const label = `<span class="setting-metal">${esc(design.metal)}</span>`;
      if (options.length < 2) return `<p class="quiet">${label}</p>`;
      const choices = options.map(item => {
        const price = Number.isFinite(item.price) ? money(item.price, 'USD') : 'By quote';
        const caption = item.metal + ' · ' + price + ' · ' + item.center.toFixed(2) + ' ct shown';
        return `<option value="${esc(item.reference)}" ${item === design ? 'selected' : ''}>${esc(caption)}</option>`;
      }).join('');
      const metals = [...new Set(options.map(item => item.metal))];
      const dots = metals.map(name => `<i aria-hidden="true" class="finish-${esc(metalOf(name))}"></i>`).join('');
      return `<label class="setting-options quiet">${label}<span class="setting-choices">${dots}<span>${metals.length > 1 ? 'Metal &amp; price' : options.length + ' options'}</span></span><select aria-label="${esc(design.title)} metal and setting price in USD" data-design-option>${choices}</select></label>`;
    }
    let visibleGroups = new Map();
    const groupPicks = new Map();
    let pickedForDiamond = '';
    function settingCard(options, diamond) {
      if (options[0].native) return shopCard(options[0].native, diamond);
      const selected = diamond && designDraft?.diamond === diamond.handle && designDraft.reference;
      const picked = groupPicks.get(options[0].reference);
      const design = options.find(item => item.reference === selected) || options.find(item => item.reference === picked) || options[0];
      const sourcingQuote = !diamond && !shapes.includes(design.shape);
      const quote = new URL(diamond || sourcingQuote ? cfg.appointment : route('pages/ring-builder'), window.location.origin);
      if (diamond || sourcingQuote) {
        quote.searchParams.set('interest', 'ring');
        if (diamond) quote.searchParams.set('shopify_checkout', '1');
        quote.searchParams.set('quote_design', design.title + ' · ' + design.metal + ' · ' + design.center.toFixed(2) + ' ct reference');
        const stone = diamond ? [diamond.title || stoneTitle(diamond), diamond.handle].filter(Boolean).join(' · ') : 'Help sourcing a matching ' + design.shape.toLowerCase() + ' diamond';
        quote.searchParams.set('quote_diamond', stone);
      } else {
        const center = Math.round(design.center);
        for (const [key, value] of Object.entries({ start: 'diamond', shape: design.shape, style: design.style, design: design.reference, min_carat: center - 0.5, max_carat: center + 0.49 })) quote.searchParams.set(key, value);
      }
      const video = safeURL(design.video);
      const watch = video ? `<a class="setting-video" aria-label="Watch design video · ${esc(design.title)}" href="${esc(video)}" target="_blank" rel="noopener"><span aria-hidden="true"></span> Video</a>` : '';
      const finishedRing = !diamond && design.finishedHandle ? `<p><a class="link" href="${esc(route('products/' + design.finishedHandle))}">View finished ring</a></p>` : '';
      const note = design.genericPhoto ? 'Style reference photo' : `${design.center.toFixed(2)} ct center shown`;
      return `<article class="product setting-card" data-design-group="${esc(options[0].reference)}"><figure><div class="setting-photo">${image(design.image, design.title)}${diamond && safeURL(design.image) ? photoZoom : ''}${watch}</div><figcaption>${esc(note)}</figcaption></figure><div class="setting-card-body"><h3>${esc(design.title)}</h3>${designOptions(options, design)}${settingPrice(design, diamond)}<div class="setting-card-action">${diamond || sourcingQuote ? designCheckoutControl(design, diamond, quote.href) : `<a class="secondary" href="${esc(quote.href)}">Choose a matching diamond</a>`}</div>${finishedRing}</div></article>`;
    }
    function supplierDesignCards(diamond) {
      const shape = diamond?.shape || state.filters.shape;
      const budget = diamond && cfg.currency === 'USD' && selectedBudget && ringBudgets.find(b => b[0] === selectedBudget);
      const matches = [...supplierDesigns, ...shopDesigns].filter(design =>
        (!budget || (Number.isFinite(design.price) && designRingPrice(design, diamond) >= budget[2] && designRingPrice(design, diamond) < budget[3])) &&
        (!shape || design.shape === shape) &&
        (!state.filters.design || design.reference === state.filters.design || design.upgradeFrom === state.filters.design) &&
        (!state.filters.style || design.style === state.filters.style) &&
        (!state.filters.metal || designMetals(design).includes(state.filters.metal))
      );
      if (pickedForDiamond !== diamond?.handle) { groupPicks.clear(); pickedForDiamond = diamond?.handle; }
      const weight = diamondCarats(diamond);
      if (Number.isFinite(weight) && weight > 0) {
        matches.sort((a, b) => Math.abs((a.center ?? 1000) - weight) - Math.abs((b.center ?? 1000) - weight));
      }
      const groups = diamond ? settingGroups(matches) : matches
        .filter(design => !design.upgradeFrom || state.filters.metal === 'platinum' || state.filters.design === design.reference)
        .map(design => [design]);
      state.totalPages = diamond ? 1 : Math.max(1, Math.ceil(groups.length / designsPerPage));
      state.page = Math.max(1, Math.min(state.page, state.totalPages));
      main.querySelector('[data-count]').textContent = groups.length + (groups.length === 1 ? ' setting' : ' settings');
      visibleGroups = new Map();
      if (!groups.length) return '';
      const pageStart = (state.page - 1) * designsPerPage;
      const pageMatches = diamond ? groups : groups.slice(pageStart, pageStart + designsPerPage);
      const intro = diamond ? 'Budget filters use the starting price of your diamond and setting, before discounts, tax and optional bands.' : 'Choose a design to see matching diamonds.';
      const cards = pageMatches.map(options => {
        visibleGroups.set(options[0].reference, options);
        return settingCard(options, diamond);
      });
      return `<section aria-label="Made-to-order ring designs"><p class="quiet settings-intro">${intro}</p><div class="products setting-gallery">${cards.join('')}</div></section>`;
    }
    let settingQuote = '';
    function settingResults() {
      void expandBands();
      state.rows = [];
      const diamond = state.diamond;
      const cards = supplierDesignCards(diamond);
      const filtered = state.filters.design || state.filters.style || state.filters.metal || selectedBudget;
      settingQuote = diamond && !cards ? customSettingQuote(diamond) : '';
      const clear = !cards && filtered ? button('Clear all filters', 'clear-setting-filters', 'secondary') : '';
      const custom = diamond ? `<section class="setting-help" aria-label="Custom setting"><a class="link" href="${esc(customSettingQuote(diamond))}">Ask Laura about a different design</a></section>` : '';
      const references = selectedBudget ? null : referenceGallery(diamond);
      const results = (references?.jump || "") + (cards || (clear ? `<div class="empty"><h3>No settings match these filters</h3>${clear}</div>` : diamond ? '' : empty(true))) + (references?.gallery || '') + custom;
      main.querySelector('[data-results]').innerHTML = results;
      if (references) fillReferences(main.querySelector('[data-reference-style]'));
      const pager = main.querySelector('[data-pager]');
      pager.innerHTML = state.totalPages > 1 ? `${button('previous', 'previous', 'secondary', state.page === 1 ? 'disabled' : '')} <span>${state.page} / ${state.totalPages}</span> ${button('next', 'next', 'secondary', state.page === state.totalPages ? 'disabled' : '')}` : '';
    }
    function returnToCard() {
      if (state.returnIndex == null) return;
      const card = main.querySelector('[data-action="details-' + state.returnIndex + '"]')?.closest('.product');
      state.returnIndex = null;
      if (card) card.scrollIntoView({ block: 'center' });
    }
    function rangesValid() {
      return [['min_carat', 'max_carat'], ['min_price', 'max_price']].every(pair => {
        const [low, high] = pair.map(k => state.filters[k]);
        return !((low !== '' && (!Number.isFinite(Number(low)) || Number(low) < 0)) || (high !== '' && (!Number.isFinite(Number(high)) || Number(high) < 0)) || (low !== '' && high !== '' && Number(low) > Number(high)));
      });
    }
    const searchCache = new Map();
    const coloredCatalogs = new Map();
    const pendingColoredCatalogs = new Map();
    let searchController = null;
    const searchMemoryKey = 'lmDiamondSearchV1';
    function recallSearch(key) {
      if (searchCache.has(key)) return searchCache.get(key);
      try {
        const bag = JSON.parse(sessionStorage.getItem(searchMemoryKey) || '{}');
        const hit = bag[key];
        if (hit && Date.now() - Number(hit.at) < 10 * 60 * 1000 && hit.data) {
          searchCache.set(key, hit.data);
          return hit.data;
        }
      } catch (_) {}
      return null;
    }
    function rememberSearch(key, data) {
      searchCache.set(key, data);
      try {
        const bag = JSON.parse(sessionStorage.getItem(searchMemoryKey) || '{}');
        bag[key] = { at: Date.now(), data };
        const fresh = Object.entries(bag).filter(([, value]) => Date.now() - Number(value.at) < 10 * 60 * 1000).slice(-8);
        sessionStorage.setItem(searchMemoryKey, JSON.stringify(Object.fromEntries(fresh)));
      } catch (_) {}
    }
    function diamondQuery() {
      const params = new URLSearchParams({ kind: state.filters.origin, page: String(state.page), per_page: '12', sort: state.filters.sort, shape: state.setting?.shape || state.filters.shape });
      for (const [key, value] of Object.entries(state.filters)) if (value !== '' && !['origin', 'shape', 'sort', 'metal', 'style'].includes(key)) params.set(key === 'color' ? 'colors' : key === 'clarity' ? 'clarities' : key === 'cut' ? 'cuts' : key, value);
      return params;
    }
    function paintDiamonds(response, result) {
      if (!result?.isConnected) return;
      result.dataset.query = diamondQuery().toString();
      state.rows = response.stones || [];
      state.totalPages = Math.max(1, response.total_pages || 1);
      const count = main.querySelector('[data-count]');
      const pager = main.querySelector('[data-pager]');
      if (count) count.textContent = counted('results', response.total || 0);

      const apply = main.querySelector('.lm-dfilter__apply');
      if (apply) apply.textContent = 'View ' + counted('results', response.total ?? state.rows.length);
      visibleRows = Math.max(4, (state.returnIndex ?? 0) + 1);
      result.innerHTML = state.rows.length ? previewRows(state.rows) : empty();
      updateStudio();

      returnToCard();

      if (pager) {
        const more = state.rows.length > visibleRows ? button('View more diamonds', 'studio-more', 'link') : '';
        const previous = state.page > 1 ? button('previous', 'previous', 'link') : '';
        const next = state.page < state.totalPages ? button('next', 'next', 'link') : '';
        const pages = previous || next ? `<span class="studio-pages" ${more ? 'hidden' : ''}>${previous}<span>${state.page} / ${state.totalPages}</span>${next}</span>` : '';
        pager.innerHTML = more + pages;
      }

    }
    function searchFailed(result, timedOut) {
      const count = main.querySelector('[data-count]');
      if (count) count.textContent = '';
      if (result?.isConnected) result.innerHTML = `<p>${esc(t(timedOut ? 'load_timeout' : 'load_failed'))}</p>${button('retry', 'retry', 'secondary')} <a class="link" href="${esc(cfg.contact)}">${esc(t('help'))}</a>`;
    }
    async function searchInventory(key, signal) {
      const url = cfg.apiBase + '?' + key;
      const options = { headers: apiHeaders(), signal, timeout: 12000 };
      try {
        return await request(url, options);
      } catch (error) {
        const transient = error.name === 'TimeoutError' || error.name === 'TypeError' ||
          [408, 429, 500, 502, 503, 504].includes(error.status);
        const retryAfter = error.retryAfter;
        const seconds = Number(retryAfter);
        const delay = retryAfter == null ? 350 : Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - Date.now();
        if (signal.aborted || !transient || !Number.isFinite(delay) || delay > 2000) throw error;
        await new Promise(resolve => setTimeout(resolve, Math.max(350, delay)));
        if (signal.aborted) throw error;
        return request(url, options);
      }
    }
    async function searchColoredDiamonds(origin, signal) {
      const path = route('collections/' + coloredCollections[origin]);
      const colored = window.LMNYColoredDiamonds;
      if (!colored) throw new Error(t('search_unavailable'));
      let catalog = coloredCatalogs.get(origin);
      if (!catalog || Date.now() - catalog.saved > 5 * 60 * 1000) {
        // Each origin serves a full catalog. Hue and grade changes can reuse its in-flight pages.
        let loading = pendingColoredCatalogs.get(origin);
        if (!loading) {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(new DOMException('Catalog timed out', 'TimeoutError')), 20000);
          loading = colored.loadCatalog(path, { signal: controller.signal })
            .then(data => {
              const fresh = { ...data, saved: Date.now() };
              coloredCatalogs.set(origin, fresh);
              return fresh;
            })
            .finally(() => { clearTimeout(timer); pendingColoredCatalogs.delete(origin); });
          pendingColoredCatalogs.set(origin, loading);
        }
        catalog = await loading;
        if (signal.aborted) throw new DOMException('Search superseded', 'AbortError');



      }
      const selected = state.setting?.shape || state.filters.shape;
      const matchingShapes = [...new Set(selected.split(',').flatMap(shape => {
        const input = [...shapeDoc.querySelectorAll('.lm-shape input')].find(item =>
          item.value.split(',').some(value => value.toLowerCase() === shape.toLowerCase()));
        return input ? input.value.split(',') : shape || [];
      }))];
      const filters = { shape:matchingShapes, color:state.filters.color.split(',').filter(Boolean), clarity:state.filters.clarity.split(',').filter(Boolean) };
      for (const key of ['min_carat', 'max_carat', 'min_price', 'max_price']) {
        if (state.filters[key] !== '') filters[key] = Number(state.filters[key]);
      }
      const candidates = catalog.stones.flatMap(stone => {
        const handle = /^\/products\/([a-z0-9-]+)(?:\?|$)/.exec(stone.url || '')?.[1];
        return stone.available && handle && handlePattern.test(handle) && shapeKnown(stone.shape) ? [{ ...stone, handle }] : [];
      });
      const rows = colored.filterStones(candidates, filters, state.filters.sort);
      const pageSize = 12;
      return {
        stones: rows.slice((state.page - 1) * pageSize, state.page * pageSize).map(stone => ({
          ...stone, currency: catalog.currency || cfg.currency, kind: origin === 'colored-natural' ? 'natural' : 'lab',
          image_urls: [stone.image], video_urls: [stone.video], cert_url: stone.report
        })),
        total: rows.length,
        total_pages: Math.ceil(rows.length / pageSize)
      };
    }
    async function search() {
      clearTimeout(searchTimer);
      if (!diamondSearchStarted) return;
      const matches = main.querySelector('[data-diamond-matches]');
      if (!matches) return;
      matches.hidden = false;
      const generation = ++state.generation;
      if (searchController) searchController.abort();
      const controller = new AbortController();
      searchController = controller;
      const result = main.querySelector('[data-results]');
      if (!result) return;
      const origin = state.filters.origin;
      if (!isColored(origin) && !cfg.apiBase) { result.innerHTML = `<p>${esc(t('search_unavailable'))}</p>`; return; }
      const key = diamondQuery().toString();
      const cached = recallSearch(key);
      if (cached) paintDiamonds(cached, result);
      else {
        state.rows = []; updateStudio();
        result.innerHTML = `<p>${esc(t('searching'))}</p>`;
        const count = main.querySelector('[data-count]');
        if (count) count.textContent = t('loading');
        const pager = main.querySelector('[data-pager]');
        if (pager) pager.innerHTML = '';
      }
      try {
        const response = await (isColored(origin) ? searchColoredDiamonds(origin, controller.signal) : searchInventory(key, controller.signal));
        if (generation !== state.generation || state.screen !== 'catalog' || state.kind !== 'diamond') return;
        rememberSearch(key, response);
        if (!cached || JSON.stringify(cached) !== JSON.stringify(response)) paintDiamonds(response, result);
      } catch (error) {
        if (generation !== state.generation || state.screen !== 'catalog' || state.kind !== 'diamond') return;
        if (error?.name === 'AbortError') return;
        if (cached && result.isConnected) {
          result.insertAdjacentHTML('afterbegin', `<p class="quiet">${esc(t('cached_inventory'))} ${button('retry', 'retry', 'secondary')}</p>`);
        } else searchFailed(result, error?.name === 'TimeoutError');
      }
    }

    function stoneTitle(s) { return [s.carat ? s.carat + ' ct' : '', s.shape || ''].filter(Boolean).join(' '); }
    function stoneHandle(s) { return s.handle || (s.kind === 'natural' ? 'nd-' : 'lg-') + String(s.stock_ref).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''); }
    async function openDetails(index, quick = false) {
      const row = state.rows[index];
      if (!row) return;
      const generation = ++state.generation;
      const kind = state.kind;
      notice(t('loading_piece'));
      try {
        const p = kind === 'setting' ? await product(row.handle) : await diamond(stoneHandle(row), row);
        if (generation !== state.generation) return;
        if (kind === 'setting' && (!p.setting || p.shape !== (state.diamond?.shape || state.filters.shape))) throw new Error(t('wrong_shape'));
        if (kind === 'diamond' && !row.handle) {
          try { p.spec = (await request(cfg.apiBase + '?stock_ref=' + encodeURIComponent(row.stock_ref), { headers: apiHeaders() })).stone || row; } catch (_) {}
          if (generation !== state.generation) return;
        }
        state.detail = p;
        state.photo = 0;
        state.detailIndex = index;
        notice('');
        track('product_viewed', { product_kind: state.kind });
        if (quick) choose(); else go('detail');
      } catch (error) { if (generation === state.generation) notice(error.message || t('load_failed'), true); }
    }
    function relatedShapes(setting) {
      const style = styleOf(setting);
      if (state.diamond || !['solitaire', 'hidden-halo'].includes(style)) return '';
      const alternatives = new Map();
      for (const candidate of knownSettings.values()) {
        if (candidate.shape !== setting.shape && styleOf(candidate) === style && !alternatives.has(candidate.shape)) {
          alternatives.set(candidate.shape, candidate);
        }
      }
      if (!alternatives.size) return '';
      const links = Array.from(alternatives, ([shape, candidate]) =>
        `<a class="link" href="${esc(candidate.url)}">${esc(shape)}</a>`
      ).join(' · ');
      return `<p class="quiet">${esc(t('similar_shapes'))} ${links}</p>`;
    }
    function detail() {
      const p = state.detail;
      if (!p) return go('catalog');
      const isSetting = state.kind === 'setting';
      const photos = p.images?.length ? p.images : [p.image];
      const s = p.spec || {};
      const facts = [['shape', p.shape], ...(!isSetting ? [['origin', t(p.origin === 'natural' ? 'natural' : 'lab')], ['color', s.color], ['clarity', s.clarity], ['cut', s.cut], ['polish', s.polish], ['symmetry', s.symmetry], ['fluorescence', s.fluorescence], ['measurements', s.measurements], ['table', s.table_pct != null ? s.table_pct + '%' : null], ['depth', s.depth_pct != null ? s.depth_pct + '%' : null], ['certificate', [s.lab, s.cert_number].filter(Boolean).join(' ')]] : [])].filter(([, value]) => value != null && value !== '');
      const videos = [...new Set([...(p.videos || []), ...(s.video_urls || [])].filter(safeURL))];
      main.innerHTML = `${button('back_results', 'catalog', 'link')}<div class="detail"><div><div class="media" data-media>${image(photos[state.photo], p.title, '', true)}</div>${photos.length > 1 ? `<div class="media-thumbs">${photos.map((src, i) => `<button type="button" data-action="photo-${i}" aria-label="${esc(t('photo', { number: i + 1 }))}" aria-pressed="${i === state.photo}">${image(src)}</button>`).join('')}</div>` : ''}${videos.map((src, i) => `<button type="button" class="link" data-action="video-${i}">${esc(t('video'))}</button>`).join('')}${safeURL(s.cert_url) ? `<p><a class="link" href="${esc(safeURL(s.cert_url))}" data-cert-popout target="_blank" rel="noopener">${esc(t('report'))}</a></p>` : ''}</div><div><div class="eyebrow">${esc(t(isSetting ? 'setting' : 'diamond'))}</div><h2>${esc(p.title)}</h2><p class="total">${isSetting ? settingPriceHtml(p) : esc(money(p.price))}</p><p class="quiet">${esc(t(isSetting ? 'setting_only' : 'diamond_only'))}</p>${button(isSetting ? 'select_setting' : 'select_diamond', 'select')}${isSetting ? relatedShapes(p) : ''}<p class="quiet">${esc(t(!isSetting && !state.setting && !settingCount(p.shape) ? 'no_setting_shape' : 'fits_check'))}</p><p class="detail-help"><a class="link" href="${esc(cfg.contact)}">${esc(t(isSetting ? 'ask_setting' : 'ask_stone'))}</a><a class="link" href="${esc(consultationLink())}">${esc(t('book_viewing'))}</a></p><div class="facts">${facts.map(([key, value]) => `<div class="row"><span class="fact-label">${esc(t(key))}</span><span>${esc(value)}</span></div>`).join('')}</div><a class="link" href="${esc(p.url)}" target="_blank" rel="noopener">${esc(t('open_product'))}</a></div></div>`;
      state.detailVideos = videos;
    }
    function bandSummary() {
      return chosenBands().map(b => `<div class="sum-item" data-band-summary="${b.slot}"><div class="sum-title"><span class="eyebrow">${esc(bandLabel(b.slot))}</span><div>${button('change', 'edit-band-' + b.slot, 'link')} ${button('remove', 'remove-band-' + b.slot, 'link')}</div></div><div class="sum-product">${image(b.product.image, '', 'thumb')}<div>${esc(b.product.title)}<p class="quiet">${esc(bandOptionText(b))}</p>${b.variant ? money(b.variant.price) : esc(t('band_options_required'))}</div></div></div>`).join('');
    }
    function bandPicker() {
      void expandBands();
      if (!(cfg.bands || []).length) return '';
      const p = state.band;
      if (state.bandsCollapsed) return `<section class="rule band-upsell band-upsell--collapsed" aria-label="${esc(t('band_heading'))}"><div><span class="eyebrow">${esc(t('band_optional'))}</span><h2>${esc(t('band_heading'))}</h2><p class="quiet">${esc(t(hasBands() ? 'band_kept' : 'band_skipped'))}</p></div>${button(hasBands() ? 'band_edit_selection' : 'band_browse', 'reopen-bands', 'secondary')}</section>`;
      return `<section class="rule band-upsell" aria-label="${esc(t('band_heading'))}"><div class="heading"><div><span class="eyebrow">${esc(t('band_optional'))}</span><h2>${esc(t('band_heading'))}</h2></div>${!hasBands() ? button('band_skip', 'finish-bands', 'link') : ''}</div><p class="quiet">${esc(t('band_pair_note'))}</p><div class="band-slots">${state.bandSelections.map((b, slot) => `<button type="button" class="secondary" data-action="edit-band-${slot}" aria-pressed="${state.bandSlot === slot}"><strong>${esc(bandLabel(slot))}</strong><span>${esc(b.product?.title || t(slot ? 'add_second_band' : 'choose_band'))}</span></button>`).join('')}</div><div class="heading"><h3>${esc(bandLabel(state.bandSlot))}</h3>${p ? button('remove', 'remove-band', 'link') : ''}</div>${bandCategories()}${button(state.showAllBands ? 'band_show_featured' : 'band_view_all', 'toggle-all-bands', 'link')}${state.showAllBands ? bandFilters() : ''}${bandCards()}<label>${esc(t('band'))}<select data-band-product><option value="">${esc(t('no_band'))}</option>${bandOptions()}</select></label>${p ? `<div class="sum-product">${image(p.image, p.title, 'thumb')}<a class="link" href="${esc(p.url)}" target="_blank" rel="noopener">${esc(t('open_product'))}</a></div><div class="fields">${p.options.map((o,i) => o.name === 'Title' ? '' : `<label>${esc(o.name)}<select data-band-option="${i}"><option value="">${esc(t('choose_option'))}</option>${o.values.map(v => `<option value="${esc(v)}" ${state.bandOptions[i] === v ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>`).join('')}</div>${p.options.some(o => o.property) ? '<p class="quiet">We’ll confirm your requested band details before production.</p>' : ''}<p class="${bandVariant() ? 'quiet' : 'error'}">${bandVariant() ? money(bandVariant().price) : esc(t('band_options_required'))}</p>` : ''}<div class="band-next">${button(hasBands() ? 'band_continue' : 'band_skip', 'finish-bands', hasBands() ? 'primary' : 'secondary')}</div></section>`;
    }
    const bandStylePatterns = { eternity: /eternity/, half: /half.eternity/, three_quarter: /three.quarter/, stone: /(?:five|seven).stone/, satin: /satin|brushed|matte|silk/, hammered: /hammered/, milgrain: /milgrain/, carved: /carved|chevron|crosshatch|diagonal|vine|scroll/, groove: /groove|channel|stripe/ };
    const bandMetals = b => [...new Set((String(b.metalText || b.title).toLowerCase().match(/white|yellow|rose|platinum/g) || []))];
    const categoryBands = () => cfg.bands.filter(b => (b.category || 'diamond') === state.bandCategory);
    function bandFilters() {
      const rows = categoryBands();
      const metals = [...new Set(rows.flatMap(bandMetals))];
      const styles = Object.entries(bandStylePatterns).filter(([, pattern]) => rows.some(b => pattern.test(b.title.toLowerCase())));
      return `<div class="fields band-filters"><label>${esc(t('metal'))}<select data-band-filter="metal"><option value="">${esc(t('all_metals'))}</option>${metals.map(m => `<option value="${esc(m)}" ${state.bandMetal === m ? 'selected' : ''}>${esc(metalName(m))}</option>`).join('')}</select></label><label>${esc(t('band_style'))}<select data-band-filter="style"><option value="">${esc(t('band_all_styles'))}</option>${styles.map(([key]) => `<option value="${key}" ${state.bandStyle === key ? 'selected' : ''}>${esc(t('band_style_' + key))}</option>`).join('')}</select></label></div>`;
    }
    function bandCategories() {
      if (!cfg.bands.some(b => b.category === 'mens')) return '';
      return `<div class="band-categories">${['diamond', 'mens'].map(category => button(cfg.liveCatalog ? (category === 'mens' ? 'Men’s bands' : 'Women’s bands') + ' (' + cfg.bands.filter(b => (b.category || 'diamond') === category && b.image).length + ')' : 'band_' + category, 'band-category-' + category, 'secondary', `aria-pressed="${state.bandCategory === category}"`)).join('')}</div>`;
    }
    function bandCards() {
      const ring = metalOf(activeDesign()?.metal || pickedVariant()?.options.join(' ') || state.setting?.title);
      const ranked = categoryBands().filter(b => !state.showAllBands || ((!state.bandMetal || bandMetals(b).includes(state.bandMetal)) && (!state.bandStyle || bandStylePatterns[state.bandStyle]?.test(b.title.toLowerCase())))).sort((a, b) => Number(metalOf(b.title) === ring && !!ring) - Number(metalOf(a.title) === ring && !!ring));
      const featured = ranked.filter(b => b.image).slice(0, state.showAllBands ? ranked.length : 3);
      if (!state.showAllBands && state.band && !featured.some(b => b.handle === state.band.handle)) {
        const selected = ranked.find(b => b.handle === state.band.handle);
        if (selected?.image) featured.splice(2, 1, selected);
      }
      return `${state.showAllBands ? `<p class="quiet" data-band-count>${esc(t('band_results', { count: featured.length }))}</p>` : ''}<div class="band-cards ${state.showAllBands ? 'band-cards--all' : ''}">${featured.map(b => {
        const selected = state.band?.handle === b.handle;
        return `<button type="button" class="band-card" data-action="choose-band" data-band-handle="${esc(b.handle)}" aria-pressed="${selected}">${image(b.image, b.title)}<span class="band-card-title">${esc(b.title)}</span><span>${esc(b.price_varies ? t('price_from', { price: money(b.price) }) : money(b.price))}</span><span class="band-card-cta">${esc(t(selected ? 'band_selected' : 'band_select'))}</span></button>`;
      }).join('')}</div>`;
    }
    async function chooseBand(handle) {
      if (!handle) { state.band = null; state.bandOptions = []; state.group = ''; render(); return; }
      state.busy = true; lockControls(); notice(t('loading_piece'));
      try { await selectBand(handle); state.group = ''; track('band_selected'); notice(''); }
      catch (error) { notice(error.message, true); }
      finally { state.busy = false; render(); }
      const options = main.querySelector('[data-band-option]');
      reveal(options);
      options?.focus({ preventScroll: true });
    }
    function bandOptions() {
      const ring = metalOf(activeDesign()?.metal || pickedVariant()?.options.join(' ') || state.setting?.title);
      const option = b => `<option value="${esc(b.handle)}" ${state.band?.handle === b.handle ? 'selected' : ''}>${esc(b.title)}${b.price ? ' · ' + esc(b.price_varies ? t('price_from', { price: money(b.price) }) : money(b.price)) : ''}</option>`;
      const diamondBands = cfg.bands.filter(b => b.category !== 'mens');
      const mensBands = cfg.bands.filter(b => b.category === 'mens');
      const mensGroup = mensBands.length ? `<optgroup label="${esc(t('band_mens'))}">${mensBands.map(option).join('')}</optgroup>` : '';
      const matching = diamondBands.filter(b => ring && metalOf(b.title) === ring);
      if (!matching.length) return diamondBands.map(option).join('') + mensGroup;
      const others = diamondBands.filter(b => !matching.includes(b));
      return `<optgroup label="${esc(t('band_match', { metal: metalName(ring).toLowerCase() }))}">${matching.map(option).join('')}</optgroup>${others.length ? `<optgroup label="${esc(t('band_other'))}">${others.map(option).join('')}</optgroup>` : ''}${mensGroup}`;
    }
    async function selectBand(handle, options = []) {
      if (!knownBands.has(handle)) await expandBands();
      if (!knownBands.has(handle)) throw new Error(t('unavailable'));
      const p = await product(handle);
      if (!p.band) throw new Error(t('unavailable'));
      state.band = p;
      state.bandCategory = cfg.bands.find(b => b.handle === handle)?.category || 'diamond';
      state.bandOptions = options;
      if (options.length) return;
      const ringMetal = activeDesign()?.metal || pickedVariant()?.options.find(value => metalOf(value));
      p.options.forEach((o, i) => {
        const wanted = (isBandSize(o) || o.property === 'Ring size') ? (state.bandCategory === 'mens' || state.bandSlot > 0 ? '' : (main.querySelector('[data-design-checkout][open] select[name="size"]')?.value || state.size)) : /metal/i.test(o.name) ? ringMetal : '';
        if (o.values.length === 1) state.bandOptions[i] = o.values[0];
        if (wanted && o.values.includes(wanted)) state.bandOptions[i] = wanted;
      });
    }
    function reviewModel() {
      if (!studio || !window.ringModel || !both()) return;
      const ct = diamondCarats(state.diamond);
      const target = main.querySelector('.review-images');
      if (!target || !(ct > 0 && ct < 100)) return;
      const box = document.createElement('details');
      box.className='review-spin';
      box.innerHTML='<summary>360° ring preview</summary><canvas aria-label="Illustrative ring. Drag to rotate or use the view buttons."></canvas><div></div><small>Illustration only. See the setting and diamond photos for details.</small>';
      target.before(box);
      box.ontoggle=()=>{
        if (!box.open || box.dataset.ready) return;
        box.dataset.ready='1';
        const model=window.ringModel(box.querySelector('canvas'));
        model.build(state.setting,ct,chosenDetails(state.setting)||state.setting.title.split(/ in /i).pop());
        for (const label of ['Top','Side','Angle','Zoom']) {
          const b=document.createElement('button');
          b.type='button';b.textContent=label;
          b.onclick=()=>model.view(label==='Zoom'?'zoom':label);
          box.querySelector('div').append(b)
        }
      };
    }
    function review() {
      if (!both()) return go('catalog');
      const p = state.setting, si = sizeIndex(p), available = p.variants.filter(v => v.available);
      const sizes = si >= 0 ? [...new Set(p.variants.map(v => String(v.options[si])))] : Array.from({ length: 10 }, (_, i) => String(4 + i * .5));
      const sizeOptions = `<option value="" ${state.size ? '' : 'selected'}>${esc(t('choose_size'))}</option>${sizes.map(s => `<option value="${esc(s)}" ${state.size === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}<option value="unsure" ${state.size === 'unsure' ? 'selected' : ''}>${esc(t('not_sure'))}</option>`;
      const optionFields = p.options.map((o, i) => {
        if (i === si || o.name === 'Title') return '';
        const multi = o.values.length > 1;
        const current = state.options[i] || '';
        const placeholder = multi ? `<option value="" ${current ? '' : 'selected'}>${esc(t('choose_metal'))}</option>` : '';
        return `<label>${esc(o.name)}<select data-option="${i}" class="${multi ? (current ? 'is-set' : 'is-empty') : 'is-set'}">${placeholder}${o.values.map(v => `<option value="${esc(v)}" ${current === v ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>${multi && !current ? `<span class="${state.choicePrompt ? 'error' : 'quiet'}" data-metal-hint>${esc(t('metal_required'))}</span>` : ''}</label>`;
      }).join('');
      main.innerHTML = `<div class="heading"><h2>${esc(t('make_yours'))}</h2>${button('back', 'back-step', 'link')}</div><div class="review-images">${['setting', 'diamond'].map(k => `<figure><div data-review-media="${k}">${image(state[k].image, state[k].title)}</div><figcaption>${esc(k === 'setting' && chosenDetails(state.setting) ? state.setting.title.replace(/\s+in\s+.+$/i, ' in ' + chosenDetails(state.setting)) : state[k].title)}${k === 'setting' && (state.setting.videos || []).some(safeURL) ? ` ${button('watch_setting', 'review-video', 'link')}` : ''}</figcaption></figure>`).join('')}</div><div class="fields"><div><label>${esc(t('size'))}<select data-field="size" class="${state.size ? 'is-set' : 'is-empty'}">${sizeOptions}</select></label><p class="${state.choicePrompt && !state.size ? 'error' : 'quiet'}" data-size-hint role="status" ${state.size ? 'hidden' : ''}>${esc(t('size_required'))}</p><a class="link" href="${esc(cfg.sizeGuide)}" target="_blank" rel="noopener">${esc(t('size_guide'))}</a></div>${optionFields}</div>${state.size && optionsReady() && !pickedVariant() ? `<p class="error">${esc(t('size_unavailable'))}</p>` : ''}${scaleView()}<p class="detail-help">${button('share_ring', 'share', 'link')}<a class="link" href="${esc(cfg.contact)}">${esc(t('ask_ring'))}</a></p>${meetingOffer()}<p class="quiet">${esc(t('fits_check'))}</p><div class="fields rule"><label>${esc(t('engraving'))}<input data-field="engraving" maxlength="20" value="${esc(state.engraving)}"><span class="quiet">${esc(t('engraving_hint'))}</span></label><label>${esc(t('engraving_font'))}<select data-field="font"><option value="block" ${state.font === 'block' ? 'selected' : ''}>${esc(t('block'))}</option><option value="script" ${state.font === 'script' ? 'selected' : ''}>${esc(t('script'))}</option></select></label></div><div class="inscription ${state.font === 'script' ? 'script' : ''}" data-inscription aria-label="${esc(t('engraving_preview'))}" ${state.engraving ? '' : 'hidden'}>${esc(state.engraving)}</div><label class="rule">${esc(t('date'))}<input data-field="date" type="date" value="${esc(state.date)}"><span class="quiet">${esc(t('date_hint'))}</span></label><div class="callout"><strong>${esc(t('made_order'))}</strong><br>${esc(t('production_note'))}</div><p class="quiet fulfillment">${esc(t('fulfillment'))} <a class="link" href="${esc(route('pages/shipping-returns'))}">${esc(t('shipping_returns'))}</a></p><div class="review-purchase" data-review-purchase></div>${bandPicker()}`;
    }
    function faceUp(measurements) {
      const found = String(measurements || '').match(/(\d+(?:\.\d+)?)\s*(?:mm)?\s*[x×*-]\s*(\d+(?:\.\d+)?)/i);
      const [length, width] = found ? [Number(found[1]), Number(found[2])].sort((a, b) => b - a) : [];
      return length > 2 && length < 40 && width > 1 ? [length, width] : [];
    }
    function faceUpText(measurements) {
      const [length, width] = faceUp(measurements);
      if (!length) return '';
      return length / width < 1.03 ? t('mm_round', { size: ((length + width) / 2).toFixed(1) }) : t('mm_face', { length: length.toFixed(1), width: width.toFixed(1) });
    }
    function shapeOutline(shape, w, h) {
      const key = String(shape || '').toLowerCase(), x = w / 2, y = h / 2, cut = Math.min(w, h) * (/asscher/.test(key) ? 0.25 : 0.14);
      if (/pear/.test(key)) return `<path d="M0 ${-y}C${x * 0.7} ${-y * 0.35} ${x} ${y * 0.1} ${x} ${y * 0.4}A${x} ${y * 0.6} 0 0 1 ${-x} ${y * 0.4}C${-x} ${y * 0.1} ${-x * 0.7} ${-y * 0.35} 0 ${-y}Z"/>`;
      if (/marquise/.test(key)) return `<path d="M0 ${-y}Q${w} 0 0 ${y}Q${-w} 0 0 ${-y}Z"/>`;
      if (/heart/.test(key)) return `<path d="M0 ${y}C${-x * 0.4} ${y * 0.55} ${-x} ${y * 0.1} ${-x} ${-y * 0.35}A${x / 2} ${y / 2} 0 0 1 0 ${-y * 0.45}A${x / 2} ${y / 2} 0 0 1 ${x} ${-y * 0.35}C${x} ${y * 0.1} ${x * 0.4} ${y * 0.55} 0 ${y}Z"/>`;
      if (/emerald|asscher|radiant/.test(key)) return `<path d="M${-x + cut} ${-y}H${x - cut}L${x} ${-y + cut}V${y - cut}L${x - cut} ${y}H${-x + cut}L${-x} ${y - cut}V${-y + cut}Z"/>`;
      if (/princess/.test(key)) return `<rect x="${-x}" y="${-y}" width="${w}" height="${h}"/>`;
      if (/cushion/.test(key)) return `<rect x="${-x}" y="${-y}" width="${w}" height="${h}" rx="${Math.min(w, h) * 0.28}"/>`;
      return `<ellipse rx="${x}" ry="${y}"/>`;
    }
    function scaleView() {
      const [length, width] = faceUp(state.diamond?.spec?.measurements);
      if (!length) return '';
      const chosen = state.size && state.size !== 'unsure';
      const size = chosen ? Number(state.size) : 6, finger = 11.63 + 0.8128 * size, view = Math.max(26, length + 8);
      return `<figure class="scale" data-scale-view><svg viewBox="${-view / 2} ${-view / 2} ${view} ${view}" role="img" aria-label="${esc(t('scale_label'))}"><rect class="finger" x="${-finger / 2}" y="${-view / 2 - 2}" width="${finger}" height="${view + 4}"/><g class="stone">${shapeOutline(state.diamond.shape, width, length)}</g></svg><figcaption>${esc(t(chosen ? 'scale_caption' : 'scale_example', { length: length.toFixed(2), width: width.toFixed(2), size: chosen ? state.size : 6, finger: finger.toFixed(1) }))}</figcaption></figure>`;
    }
    function ringLink() {
      const url = new URL(location.pathname, location.origin);
      url.searchParams.set('setting', state.setting.handle);
      url.searchParams.set('diamond', state.diamond.handle);
      url.searchParams.set('step', 'review');
      url.hash = 'build=' + encodeURIComponent(JSON.stringify({
        v: 1, setting: state.setting.handle, diamond: state.diamond.handle,
        size: state.size, options: state.options, engraving: state.engraving,
        font: state.font, date: state.date,
        bands: state.bandSelections.map(b => ({ handle: b.product?.handle || '', options: b.options }))
      }));
      return url;
    }
    function sharedBuild(params) {
      if (!location.hash.startsWith('#build=') || location.hash.length > 6000) return null;
      try {
        const value = JSON.parse(decodeURIComponent(location.hash.slice(7)));
        const text = (v, max) => typeof v === 'string' && v.length <= max;
        const options = v => Array.isArray(v) && v.length <= 4 && v.every(o => o == null || text(o, 100));
        if (!value || value.v !== 1 || !handlePattern.test(value.setting || '') || !handlePattern.test(value.diamond || '') || value.setting !== params.get('setting') || value.diamond !== params.get('diamond')) return null;
        if (!text(value.size, 20) || !options(value.options) || value.options.length > 3 || !text(value.engraving, 20) || !['block', 'script'].includes(value.font) || !text(value.date, 10) || (value.date && !/^\d{4}-\d{2}-\d{2}$/.test(value.date))) return null;
        if (!Array.isArray(value.bands) || value.bands.length > 2 || !value.bands.every(b => b && text(b.handle, 100) && (!b.handle || handlePattern.test(b.handle)) && options(b.options))) return null;
        return { setting: value.setting, diamond: value.diamond, size: value.size, options: value.options, engraving: value.engraving, font: value.font, date: value.date, bands: value.bands.map(b => ({ handle: b.handle, options: b.options })) };
      } catch (_) { return null; }
    }
    function fillRingEmail(form) {
      const variant = pickedVariant();
      const values = {
        link: ringLink().href,
        setting: state.setting.title,
        diamond: state.diamond.title,
        size: state.size === 'unsure' ? t('not_sure') : state.size,
        options: [...state.setting.options.map((o, i) => /size/i.test(o.name) || o.name === 'Title' || !variant ? '' : o.name + ': ' + variant.options[i]), ...chosenBands().map(b => bandLabel(b.slot) + ': ' + b.product.title + ' · ' + bandOptionText(b) + ' · ' + (b.variant ? money(b.variant.price) : t('band_options_required'))), state.engraving.trim() ? t('engraving') + ': ' + state.engraving.trim() : ''].filter(Boolean).join(' · '),
        subtotal: money(subtotal())
      };
      form.querySelectorAll('[data-ring-email-field]').forEach(input => { input.value = values[input.dataset.ringEmailField] || ''; });
    }
    async function share() {
      const url = ringLink();
      try {
        if (navigator.share) await navigator.share({ title: t('your_ring'), text: [state.setting.title, state.diamond.title].join(' · '), url: url.href });
        else { await navigator.clipboard.writeText(url.href); notice(t('link_copied')); }
        track('build_shared');
      } catch (error) { if (error?.name !== 'AbortError') notice(t('share_failed', { url: url.href }), true); }
    }
    // After the ring email posts, Shopify reloads this page with contact_posted=true.
    // The builder draws the review after load, so the #RingEmailForm jump lands at
    // the top; confirm at the top instead, then drop the flag so a refresh or a
    // shared link does not say "Sent" again. A failed send goes back to the form.
    function afterRingEmail() {
      if (window.location.hash === '#RingDesignHelpForm') return;
      const mail = root.querySelector('[data-ring-email]');
      const sent = mail && !mail.hidden && mail.querySelector('[data-ring-email-sent]');
      const failed = mail && !mail.hidden && mail.querySelector('[data-ring-email-error]');
      const u = new URL(window.location.href);
      if (sent && sentBox) {
        const items = ['setting', 'diamond'].filter(k => state[k]).map(k => `<li><span class="eyebrow">${esc(t(k))}</span>${esc(state[k].title)}</li>`).join('');
        sentBox.innerHTML = `<h2>${esc(t('email_sent_title'))}</h2><p>${esc(t('email_sent'))}</p>${items ? `<ul>${items}</ul>` : ''}<p class="detail-help"><a class="link" href="${esc(consultationLink())}">${esc(t('book_viewing'))} →</a>${button('keep_personalizing', 'keep-personalizing', 'link')}</p>`;
        sentBox.hidden = false;
        reveal(sentBox);
        sentBox.focus({ preventScroll: true });
      } else if (failed) {
        reveal(mail);
        mail.querySelector('input[type="email"]')?.focus({ preventScroll: true });
      }
      if (u.searchParams.has('contact_posted') || u.hash === '#RingEmailForm') {
        u.searchParams.delete('contact_posted');
        if (u.hash === '#RingEmailForm') u.hash = '';
        history.replaceState(null, '', u.pathname + u.search + u.hash);
      }
    }
    function render() {
      root.removeAttribute('aria-busy');
      root.querySelector('footer button').disabled = false;

      root.classList.toggle('studio-searching', state.screen === 'catalog' && state.kind === 'diamond');
      root.classList.toggle('studio-settings', state.screen === 'catalog' && state.kind === 'setting');
      root.classList.toggle('studio-results-open', resultsOpen);

      if (state.screen === 'start') start();
      if (state.screen === 'catalog') { catalogShell(); if (state.kind === 'setting') settingResults(); else search(); }
      if (state.screen === 'detail') detail();
      if (state.screen === 'review') { review(); reviewModel(); }
      designReview();

      summary();
      persist();
      const mail = root.querySelector('[data-ring-email]');
      if (mail) {
        mail.hidden = state.screen !== 'review';
        mail.querySelectorAll('button,input').forEach(el => { el.disabled = false; });
      }
      if (sentBox && state.screen !== 'review') sentBox.hidden = true;
    }
    function reveal(target) {
      if (!target) return;
      const offset = parseFloat(getComputedStyle(document.body).paddingTop) || 0;
      const top = target.getBoundingClientRect().top;
      if (top < offset || top > window.innerHeight * 0.75) window.scrollTo({ top: Math.max(0, top + window.scrollY - offset - 16), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }
    function scrollStepTop() {
      const offset = parseFloat(getComputedStyle(document.body).paddingTop) || 0;
      const top = root.getBoundingClientRect().top + window.scrollY - offset - 8;
      window.scrollTo({ top: Math.max(0, top), behavior: 'auto' });
    }
    function go(screen) {
      const previous = state.screen;
      const moved = ready && (screen !== previous || navPush);
      navPush = false;
      const back = screen === 'catalog' && state.returnIndex != null;
      state.generation++;
      state.screen = screen;
      historyMode = moved ? 'push' : 'replace';
      render();
      historyMode = 'replace';
      if (!back && (moved || !ready)) scrollStepTop();
      if (!moved) return;
      if (screen === 'review' && both()) track('build_review_reached');
      const heading = main.querySelector('h2');
      if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
    }
    function resetSearch() {
      if (state.kind === 'diamond') {
        clearDiamondResults();
        state.filters.shape = state.setting?.shape || '';
      }
      for (const key of ['color', 'clarity', 'cut', 'min_carat', 'max_carat', 'min_price', 'max_price']) state.filters[key] = '';
      state.page = 1;
      notice('');
      go('catalog');
    }
    async function cart() { return request(route('cart.js')); }
    function groupLines(c, group = state.group) { return (c.items || []).filter(item => item.properties?._lm_ring_id === group); }
    function completeGroup(lines, variant, stone) {
      return lines.length === 2 + chosenBands().length && chosenBands().every(b => b.variant && lines.some(i => Number(i.variant_id || i.id) === Number(b.variant.id) && i.quantity === 1 && Number(i.properties?._lm_band_slot || 0) === b.slot && bandPropertiesMatch(b, i))) && lines.some(i => Number(i.variant_id || i.id) === Number(variant.id) && i.quantity === 1 && (!variant.madeToSize || (i.properties?.Metal === variant.options[1] && i.properties?.['Ring size'] === (state.size === 'unsure' ? t('not_sure') : state.size)))) && lines.some(i => Number(i.variant_id || i.id) === Number(stone.variant) && i.quantity === 1);
    }
    async function removeGroup(lines) {
      if (!lines.length) return;
      const updates = Object.fromEntries(lines.map(item => [item.key, 0]));
      await request(route('cart/update.js'), { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ updates }) });
    }
    async function buyMadeToOrderRing(design, size, form) {
      const selected = state.diamond;
      if (state.busy || !selected || !design || selected.shape !== design.shape ||
          !madeToOrderSizes.includes(size)) return;

      const bands = chosenBands();
      const incomplete = bands.find(b => !b.variant);
      if (incomplete) {
        state.bandSlot = incomplete.slot;
        state.bandsCollapsed = false;
        state.bandCategory = cfg.bands.find(b => b.handle === incomplete.product.handle)?.category || 'diamond';
        render();
        notice(t('band_options_required'), true);
        const option = main.querySelector('[data-band-option]');
        reveal(option); option?.focus({ preventScroll: true });
        return;
      }

      state.busy = true;
      notice(t('adding'));
      lockControls();
      const group = 'design-' + (globalThis.crypto?.randomUUID?.() || Date.now() + '-' + Math.random().toString(36).slice(2));
      let addAttempted = false;
      let expectedIds;
      const checkout = () => window.lmRingCheckout();
      const ownLines = c => (c.items || []).filter(item => item.properties?._lm_design_order === group);
      const itemId = item => Number(item.variant_id || item.id);
      const complete = lines => expectedIds && lines.length === 2 + bands.length &&
        expectedIds.every(id => lines.some(line => itemId(line) === id && line.quantity === 1 && !line.properties?._lm_band_handle)) &&
        bands.every(b => lines.some(line => itemId(line) === Number(b.variant.id) && line.quantity === 1 &&
          line.properties?._lm_band_handle === b.product.handle && line.properties?._lm_band_slot === String(b.slot) && bandPropertiesMatch(b, line)));
      try {
        const [stone, setting] = await Promise.all([
          diamond(selected.handle, selected.spec),
          request(route('products/' + madeToOrderSettingHandle + '.js'), { headers: { Accept: 'application/json' } })
        ]);

        await Promise.all(bands.map(async b => {
          const fresh = await product(b.product.handle);
          const variant = fresh.variants.find(v => v.available && v.id === b.variant.id &&
            v.options.length === b.options.length && v.options.every((option, i) => option === b.options[i]));
          if (!fresh.band || !knownBands.has(fresh.handle) || !variant || fresh.options.some((o, i) => o.property && !o.values.includes(b.options[i])) || fresh.options.length !== b.product.options.length) throw new Error(t('unavailable'));
          if (variant.price !== b.variant.price) {
            state.bandSelections[b.slot].product = fresh;
            throw new Error(t('price_changed'));
          }
        }));

        const variant = setting.variants?.find(item => item.sku === 'LMNY-BUILDER-' + design.reference.toUpperCase());
        if (setting.handle !== madeToOrderSettingHandle || !variant?.available) throw new Error(t('unavailable'));
        if (stone.shape !== design.shape || stone.variant !== selected.variant) throw new Error(t('unavailable'));
        if ((cfg.currency === 'USD' && Number(variant.price) !== design.price) || stone.price !== selected.price) throw new Error(t('price_changed'));
        expectedIds = [Number(variant.id), Number(stone.variant)];
        const current = await cart();
        const previousStone = (current.items || []).find(item => itemId(item) === expectedIds[1]);
        if (previousStone) {
          const existingGroup = previousStone.properties?._lm_design_order;
          const existing = (current.items || []).filter(item => existingGroup && item.properties?._lm_design_order === existingGroup);
          if (complete(existing) && previousStone.properties?.['Ring size'] === size) { await checkout(); return; }
          throw new Error('This diamond is already in your bag. Remove it there to choose a different setting, size or band.');
        }
        const properties = { _lm_design_order: group, _lm_setting_handle: madeToOrderSettingHandle,
          _lm_diamond_handle: stone.handle, 'Ring size': size };
        const items = [
          { id: expectedIds[0], quantity: 1, properties: { ...properties, Design: design.title, Metal: design.metal, Diamond: stone.title } },
          { id: expectedIds[1], quantity: 1, properties: { ...properties, 'Set in': design.title + ' · ' + design.metal } }
        ];

        for (const b of bands) {
          items.push({ id: b.variant.id, quantity: 1, properties: {
            _lm_design_order: group, _lm_band_handle: b.product.handle, _lm_band_slot: String(b.slot), ...bandProperties(b),
            _lm_setting_handle: madeToOrderSettingHandle, _lm_diamond_handle: stone.handle,
            'Paired with': design.title
          } });
        }

        addAttempted = true;
        await request(route('cart/add.js'), { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ items }) });
        if (!complete(ownLines(await cart()))) throw new Error(t('cart_failed'));
        await checkout();
      } catch (error) {
        if (addAttempted) {
          try {
            const lines = ownLines(await cart());
            if (complete(lines)) { await checkout(); return; }
            await removeGroup(lines);
          } catch (_) { error = new Error(t('cart_uncertain')); }
        }
        state.busy = false;
        render();
        const checkoutForm = [...main.querySelectorAll('[data-buy-design]')].find(item => item.dataset.buyDesign === form.dataset.buyDesign);
        if (checkoutForm) {
          checkoutForm.closest('details').open = true;
          checkoutForm.querySelector('select').value = size;
        }
        notice(error.message || t('cart_failed'), true);
        reveal(status);
      }
    }
    async function addRing() {
      if (state.busy || !both() || !state.size || !optionsReady() || !pickedVariant() || !bandsValid()) return;
      const oldTotal = subtotal(), settingHandle = state.setting.handle, diamondHandle = state.diamond.handle;
      state.busy = true;
      notice(t('adding'));
      summary();
      lockControls();
      let addAttempted = false, selectedVariant;
      try {
        const [freshSetting, freshDiamond, freshBands] = await Promise.all([product(settingHandle), diamond(diamondHandle), Promise.all(chosenBands().map(async b => ({ slot: b.slot, product: await product(b.product.handle) })))]);
        for (const fresh of freshBands) {
          if (!fresh.product.band || !knownBands.has(fresh.product.handle) || fresh.product.options.length !== state.bandSelections[fresh.slot].product.options.length) throw new Error(t('unavailable'));
          state.bandSelections[fresh.slot].product = fresh.product;
        }
        if (!bandsValid()) throw new Error(t('band_options_required'));
        setSetting(freshSetting, true);
        if (freshSetting.shape !== freshDiamond.shape) throw new Error(t('wrong_shape'));
        state.diamond = freshDiamond;
        selectedVariant = pickedVariant();
        const sizeAt = sizeIndex(state.setting);
        if (!state.size || !selectedVariant || (sizeAt >= 0 && state.size !== 'unsure' && String(selectedVariant.options[sizeAt]) !== String(state.size))) throw new Error(t('size_required'));
        if (subtotal() !== oldTotal) throw new Error(t('price_changed'));
        if (!state.group) state.group = 'lmny-' + (globalThis.crypto?.randomUUID?.() || Date.now() + '-' + Math.random().toString(36).slice(2));
        persist();
        const current = await cart(), existing = groupLines(current);
        if (completeGroup(existing, selectedVariant, state.diamond)) { if (state.editGroup && state.editGroup !== state.group) await removeGroup(groupLines(current, state.editGroup)); window.location.assign(cfg.cartUrl); return; }
        if (existing.length) await removeGroup(existing);
        const properties = { _lm_ring_id: state.group, _lm_setting_handle: settingHandle, _lm_diamond_handle: diamondHandle, Ring: state.setting.title, Diamond: state.diamond.title, 'Ring size': state.size === 'unsure' ? t('not_sure') : state.size };

        if (state.size === 'unsure') properties['Size check'] = t('not_sure');
        state.setting.options.forEach((o, i) => { if (!/size/i.test(o.name) && o.name !== 'Title') properties[o.name] = selectedVariant.options[i]; });
        if (state.engraving.trim()) { properties.Engraving = state.engraving.trim().slice(0, 20); properties['Engraving font'] = t(state.font === 'script' ? 'script' : 'block'); }
        if (state.date) properties['Requested date'] = state.date;
        const items = [{ id: selectedVariant.id, quantity: 1, properties }, { id: state.diamond.variant, quantity: 1, properties: { _lm_ring_id: state.group, _lm_setting_handle: settingHandle, _lm_diamond_handle: diamondHandle, 'Set in': state.setting.title, 'Ring size': properties['Ring size'] } }];
        chosenBands().forEach(b => items.push({ id: b.variant.id, quantity: 1, properties: { _lm_ring_id: state.group, _lm_band_handle: b.product.handle, _lm_band_slot: String(b.slot), ...bandProperties(b), _lm_setting_handle: settingHandle, _lm_diamond_handle: diamondHandle, 'Paired with': state.setting.title } }));
        addAttempted = true;
        await request(route('cart/add.js'), { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ items }) });
        const verified = groupLines(await cart());
        if (!completeGroup(verified, selectedVariant, state.diamond)) { await removeGroup(verified); throw new Error(t('cart_failed')); }
        if (state.editGroup && state.editGroup !== state.group) await removeGroup(groupLines(await cart(), state.editGroup));
        state.editGroup = ''; persist();
        await track('build_added_to_cart');
        notice(t('added'));
        window.location.assign(cfg.cartUrl);
      } catch (error) {
        if (addAttempted) {
          try {
            const lines = groupLines(await cart());
            if (selectedVariant && completeGroup(lines, selectedVariant, state.diamond)) {
              if (state.editGroup && state.editGroup !== state.group) await removeGroup(groupLines(await cart(), state.editGroup));
              await track('build_added_to_cart');
              window.location.assign(cfg.cartUrl);
              return;
            }
            await removeGroup(lines);
          } catch (_) { error = new Error(t('cart_uncertain')); }
        }
        state.busy = false;
        go('review');
        notice(error.message || t('cart_failed'), true);
      }
    }
    function choose() {
      try {
        if (state.kind === 'setting') {
          clearDiamondResults();
          setSetting(state.detail);
        }
        else { if (state.setting && state.detail.shape !== state.setting.shape) throw new Error(t('wrong_shape')); state.diamond = state.detail; state.filters.shape = state.diamond.shape; }

        if (state.kind === 'diamond' && !state.setting && state.filters.design) {
          const design = supplierDesigns.find(d => d.reference === state.filters.design && d.shape === state.diamond.shape);
          if (design && Number.isFinite(design.price)) {
            designDraft = { reference: design.reference, diamond: state.diamond.handle, size: '' };
          } else if (!design) {
            Object.assign(state.filters, { design: '', style: '', metal: '' });
          }
        }

        state.group = '';
        track(state.kind + '_selected');
        if (studio && state.kind === 'diamond' && !state.setting && !state.filters.design &&
            !state.filters.style && !state.filters.metal && !state.editGroup && !designDraft &&
            cfg.settings.some(s=>s.shape===state.diamond.shape && s.available && s.image)){
          const u=studioURL(null,state.diamond.handle);
          u.searchParams.set('from','diamond');
          location.assign(u.href);return;
        }
        if (both()) go('review'); else { state.kind = state.kind === 'setting' ? 'diamond' : 'setting'; state.page = 1; state.returnIndex = null; navPush = true; go('catalog'); }
      } catch (error) { notice(error.message, true); }
    }
    root.addEventListener('mouseover', event => {
      const media = event.target.closest('[data-video]');
      if (!media || media.querySelector('video') || !matchMedia('(hover: hover)').matches) return;
      media.insertAdjacentHTML('beforeend', `<video muted loop playsinline autoplay preload="none" aria-hidden="true" src="${esc(media.dataset.video)}"></video>`);
    });
    root.addEventListener('mouseout', event => {
      const media = event.target.closest('[data-video]');
      if (media && !media.contains(event.relatedTarget)) media.querySelector('video')?.remove();
    });
    root.addEventListener('toggle', event => {
      const details = event.target;
      if (!details.matches('[data-design-checkout]') || state.busy) return;

      if (!details.isConnected) return;
      const reviewing = reviewedDesign === activeDesign();
      if (!details.open && !activeDesign()) {
        designDraft = null;
        if (state.filters.design) {
          Object.assign(state.filters, { design: '', style: '', metal: '' });
          state.page = 1; render(); reveal(main); return;
        }
        persist();
      }
      designReview();

      summary();
      const form = details.querySelector('[data-buy-design]');
      if (details.open && form && state.diamond) rememberDesign(form);
      const size = details.querySelector('select');
      // A band filter re-render also fires toggle on the restored open design.
      if (details.open) reviewedDesign = activeDesign();
      if (details.open && size && !size.value && !reviewing && !main.querySelector('[data-band-option]') && !state.bandsCollapsed && state.bandSlot === 0) {
        reveal(size);
        size.focus({ preventScroll: true });
      }
    }, true);

    root.addEventListener('error', event => {
      const img = event.target;
      if (img.matches?.('.setting-diamond .thumb')) { img.hidden = true; return; }
      if (img.matches?.('.studio-visual img, .studio-visual video') && main.contains(img)) {
        failedMedia.add(img.src);
        updateStudio();
      } else if (img.matches?.('.studio-grid img')) img.hidden = true;
    }, true);

    root.addEventListener('click', async event => {
      const designChoice = event.target.closest('[data-design-checkout] > summary');
      if (designChoice && !designChoice.parentElement.open && !state.busy) {
        track('setting_selected', { product_kind: 'setting' });
      }
      const originLink = event.target.closest('[data-origin]');
      if (originLink) {
        event.preventDefault();
        if (state.busy) return;
        readDiamondFilters(); setDiamondOrigin(originLink.dataset.origin);
        state.page = 1; paintDiamondFilters(); search(); persist(); return;
      }
      const resetLink = event.target.closest('.lm-dfilter__reset');
      if (resetLink) event.preventDefault();
      const el = event.target.closest('[data-action]');
      if (!el || el.disabled || state.busy) return;
      const action = el.dataset.action;

      
      if (action === 'shop-setting') {
        const handle = el.dataset.shopSetting;
        if (!liveSettings.has(handle) || handle === fitCheck) return;
        state.busy = true; lockControls(); notice(t('loading_piece'));
        try {
          const selected = await product(handle);
          if (studio && !state.editGroup && !state.setting && !state.size && !state.engraving && !hasBands()){
            location.assign(studioURL(handle,state.diamond?.handle).href);return;
          }
          setSetting(selected);
          designDraft = null; state.filters.design = ''; state.group = '';
          track('setting_selected', { product_kind: 'setting' });
          state.busy = false; notice(''); navPush = true;
          if (state.diamond) go('review');
          else { state.kind = 'diamond'; state.page = 1; clearDiamondResults(); go('catalog'); }
        } catch (e) { state.busy = false; render(); notice(e.message, true); }
        return;
      }
      if (action === 'studio-zoom') {
        const img = el.parentElement.querySelector('img');
        if (!img || !img.complete || !img.naturalWidth) return;
        const dialog = document.createElement('dialog');
        dialog.className = 'studio-lightbox';
        dialog.setAttribute('aria-label', img.alt);
        dialog.innerHTML = `<button type="button" aria-label="Close photo">×</button>${image(img.src, img.alt, '', true)}<p>${esc(img.alt)}</p>`;
        root.append(dialog);
        dialog.addEventListener('click', e => { if (e.target === dialog || e.target.closest('button')) dialog.close(); });
        dialog.addEventListener('close', () => { dialog.remove(); el.focus({ preventScroll: true }); }, { once: true });
        dialog.showModal();
        return;
      }
      if (action === 'studio-more') {
        const cards = [...main.querySelectorAll('.studio-row[hidden]')];
        cards.slice(0, 4).forEach(card => { card.hidden = false; });
        visibleRows += 4;
        if (cards.length <= 4) {
          el.hidden = true;
          const pages = main.querySelector('.studio-pages');
          if (pages) pages.hidden = false;
        }
        cards[0]?.querySelector('.studio-pick')?.focus({ preventScroll: true });
        return;
      }
      if (action === 'studio-pick') {
        if (previewMode === 'ring' && !state.setting) previewMode = 'diamond';
        previewIndex = Number(el.dataset.previewIndex);
        focusShape = state.rows[previewIndex]?.shape || '';
        updateStudio(); return;
      }
      if (action === 'studio-refine') { showMatches(false); return; }
      if (['studio-ring', 'studio-diamond', 'studio-video'].includes(action)) {
        previewMode = action.slice(7); updateStudio();
        main.querySelector('[data-action="' + action + '"]')?.focus({ preventScroll: true });
        return;
      }

      if (action === 'advance-design') {
        const form = main.querySelector('[data-design-checkout][open] [data-buy-design]');
        const size = form?.elements.namedItem('size');
        if (size?.value) form.requestSubmit();
        else if (size) { reveal(size); size.focus({ preventScroll: true }); }
        return;
      }
      if (action === 'browse-settings') {

        const open = main.querySelector('[data-design-checkout][open]');
        if (open) {
          open.open = false; designDraft = null;
          if (state.filters.design) { Object.assign(state.filters, { design: '', style: '', metal: '' }); state.page = 1; render(); }
          else { designReview(); summary(); persist(); }
        }

        const gallery = main.querySelector('.setting-gallery');
        reveal(gallery);
        gallery?.querySelector('summary')?.focus({ preventScroll: true });
        return;
      }
      if (action === 'browse-references') {
        const target = main.querySelector('.reference-gallery > h3');
        reveal(target);
        target?.focus({ preventScroll: true });
        return;
      }
      if (action === 'setting-style' || action === 'clear-setting-filters') {
        if (action === 'clear-setting-filters') selectedBudget = '';
        const style = el.dataset.settingStyle || '';
        Object.assign(state.filters, { design: '', style, metal: '' });
        state.page = 1;
        render();
        main.querySelector('[data-setting-style="' + style + '"]')?.focus({ preventScroll: true });
        return;
      }
      if (!action.startsWith('photo-') && !action.startsWith('video-')) notice('');
      if (action.startsWith('band-category-')) { state.bandCategory = action.slice(14); state.bandMetal = ''; state.bandStyle = ''; render(); return; }
      if (action === 'reopen-bands') { state.bandsCollapsed = false; render(); const target = main.querySelector('.band-slots button'); reveal(main.querySelector('.band-upsell')); target?.focus({ preventScroll: true }); return; }
      if (action === 'finish-bands') {
        const incomplete = chosenBands().find(b => !b.variant);
        if (incomplete) {
          state.bandSlot = incomplete.slot;
          state.bandCategory = cfg.bands.find(b => b.handle === incomplete.product.handle)?.category || 'diamond';
          state.bandMetal = ''; state.bandStyle = ''; render(); notice(t('band_options_required'), true);
          const option = main.querySelector('[data-band-option]'); reveal(option); option?.focus({ preventScroll: true }); return;
        }
        state.bandsCollapsed = true; render();
        const size = main.querySelector('[data-field="size"], [data-design-checkout][open] select[name="size"]'); reveal(size?.closest('label')); size?.focus({ preventScroll: true }); return;
      }
      if (action === 'toggle-all-bands') { state.showAllBands = !state.showAllBands; render(); return; }
      if (action.startsWith('edit-band-')) { state.bandsCollapsed = false; state.bandSlot = Number(action.slice(10)) === 1 ? 1 : 0; state.bandCategory = state.band ? cfg.bands.find(b => b.handle === state.band.handle)?.category || 'diamond' : state.bandSlot && cfg.bands.some(b => b.category === 'mens') ? 'mens' : 'diamond'; state.bandMetal = ''; state.bandStyle = ''; if (state.screen !== 'review' && both()) go('review'); else render(); reveal(main.querySelector('.band-upsell')); return; }
      if (action.startsWith('remove-band-')) { const slot = Number(action.slice(12)) === 1 ? 1 : 0; state.bandSelections[slot] = { product: null, options: [] }; state.group = ''; render(); return; }
      if (action === 'choose-band') { await chooseBand(el.dataset.bandHandle); return; }
      if (action === 'remove-band') { state.band = null; state.bandOptions = []; state.group = ''; render(); }
      else if (action.startsWith('start-') || action.startsWith('change-')) {
        if (studio && action === 'start-setting' && !state.setting && !state.diamond) {
          const u=studioURL();u.searchParams.set('start','setting');location.assign(u.href);return;
        }
        const starting = action.startsWith('start-');
        state.kind = action.split('-')[1]; state.page = 1; state.returnIndex = null;
        if (starting) {
          state.entry = state.kind;
          Object.assign(state.filters, { design: '', style: '', metal: '' });
          navPush = true;
        }
        if (state.kind === 'setting') {
          if (action === 'change-setting' && liveSettings.has(state.setting?.handle)) { state.setting = null; state.options = []; state.group = ''; }
          state.filters.shape = state.diamond ? state.diamond.shape : '';
        }
        if (state.kind === 'diamond') {
          clearDiamondResults();
          if (state.setting) state.filters.shape = state.setting.shape;
        }
        go('catalog');
        if (starting) track('builder_path_selected', { product_kind: state.kind });
      } else if (action.startsWith('details-')) openDetails(Number(action.slice(8)));
      else if (action.startsWith('quick-')) openDetails(Number(action.slice(6)), true);
      else if (action === 'select') choose();
      else if (action === 'more-filters') { state.moreFilters = el.getAttribute('aria-expanded') !== 'true'; el.setAttribute('aria-expanded', String(state.moreFilters)); main.querySelector('[data-more-filters]').hidden = !state.moreFilters; paintDiamondFilters(); persist(); }
      else if (action.startsWith('clear-')) {
        state[action.slice(6)] = null;
        state.group = '';
        if (state.kind === 'diamond') clearDiamondResults();
        go('catalog');
      }
      else if (action === 'review') go('review');
      else if (action === 'keep-personalizing') { const size = main.querySelector('[data-field="size"]'); reveal(size?.closest('label')); size?.focus({ preventScroll: true }); }
      else if (action === 'back-step') {
        if (activeDesign()) { main.querySelector('[data-design-checkout][open]').open = false; reveal(main); return; }
        if (state.screen === 'detail') {
          state.returnIndex = state.detailIndex;
          go('catalog');
        } else if (state.screen === 'review' || (state.screen === 'catalog' && ((state.entry === 'setting' && state.kind === 'diamond' && state.setting) || (state.entry === 'diamond' && state.kind === 'setting' && state.diamond)))) {
          state.kind = state.entry === 'setting' ? 'setting' : 'diamond';
          state.page = 1;
          state.returnIndex = null;
          navPush = true;
          go('catalog');
        } else if (state.screen === 'catalog' && !state.setting && !state.diamond) {
          let outside = false;
          try {
            const ref = new URL(document.referrer);
            outside = ref.origin === location.origin && !ref.pathname.includes('/pages/ring-builder');
          } catch (_) {}
          if (outside && history.length > 1) { history.back(); return; }
          go('start');
        } else go('start');
      }
      else if (action === 'catalog' || action === 'start') {
        if (action === 'start' && state.screen === 'catalog' && !state.setting && !state.diamond) {
          let outside = false;
          try {
            const ref = new URL(document.referrer);
            outside = ref.origin === location.origin && !ref.pathname.includes('/pages/ring-builder');
          } catch (_) {}
          if (outside && history.length > 1) { history.back(); return; }
        }
        state.returnIndex = action === 'catalog' && state.screen === 'detail' ? state.detailIndex : null;
        go(action);
      }
      else if (action === 'reset') resetSearch();
      else if (action === 'retry') search();
      else if (action === 'next' || action === 'previous') { state.page += action === 'next' ? 1 : -1; reveal(main.querySelector('.toolbar')); if (state.kind === 'setting') { settingResults(); summary(); } else search(); persist(); }
      else if (action === 'dock-summary') reveal(aside);
      else if (action === 'share') share();
      else if (action === 'save-design' && state.diamond) await saveDesign(el.closest('[data-buy-design]'));
      else if (action === 'review-video') {
        const src = (state.setting.videos || []).map(safeURL).find(Boolean);
        if (src) main.querySelector('[data-review-media="setting"]').innerHTML = `<video controls playsinline autoplay muted preload="metadata" src="${esc(src)}"></video>`;
      }
      else if (action === 'dock-add' || action === 'review-add' || action === 'add') {
        const field = main.querySelector('[data-field="size"]');
        state.choicePrompt = true;
        if (!state.size && field) {
          const hint = main.querySelector('[data-size-hint]');
          if (hint) { hint.hidden = false; hint.className = 'error'; }
          notice(t('size_required'), true); reveal(field); field.focus({ preventScroll: true });
        }
        else if (!optionsReady()) { notice(t('metal_required'), true); const option = main.querySelector('[data-option].is-empty, [data-option]'); reveal(option); option?.focus({ preventScroll: true }); }
        else if (!pickedVariant()) { notice(t('size_unavailable'), true); const option = main.querySelector('[data-option]') || field; reveal(option); option?.focus({ preventScroll: true }); }
        else if (!bandsValid()) {
          const incomplete = chosenBands().find(b => !b.variant);
          state.bandSlot = incomplete.slot; state.bandsCollapsed = false; render();
          notice(t('band_options_required'), true);
          const option = main.querySelector('[data-band-option]'); reveal(option); option?.focus({ preventScroll: true });
        }
        else addRing();
      }
      else if (action.startsWith('photo-')) { state.photo = Number(action.slice(6)); detail(); }
      else if (action.startsWith('video-')) {
        const src = safeURL(state.detailVideos[Number(action.slice(6))]);
        if (src) main.querySelector('[data-media]').innerHTML = `<video controls playsinline preload="metadata" src="${esc(src)}"></video>`;
      }
      else if (action === 'restart') {
        main.dataset.initialStart = 'false';
        clearDiamondResults();
        designDraft = null; groupPicks.clear();
        state.setting = null; state.diamond = null; state.bandSelections = [{ product: null, options: [] }, { product: null, options: [] }]; state.bandSlot = 0; state.bandsCollapsed = false; state.bandCategory = 'diamond'; state.showAllBands = true; state.bandMetal = ''; state.bandStyle = ''; state.entry = ''; state.size = ''; state.choicePrompt = false; state.options = []; state.engraving = ''; state.font = 'block'; state.date = ''; state.group = ''; state.editGroup = ''; designDraft = null; state.filters.style = ''; state.filters.design = ''; state.page = 1; go('start');
      }
    });
    root.addEventListener('submit', event => {
      if (event.target.id === 'RingDesignHelpForm') {
        readDiamondFilters();
        const link = event.target.querySelector('[data-ring-idea-link]');
        const url = new URL(location.pathname, location.origin);
        if (state.entry) url.searchParams.set('start', state.entry);
        for (const key of urlFilters) if (state.filters[key]) url.searchParams.set(key, state.filters[key]);
        if (state.diamond) url.searchParams.set('diamond', state.diamond.handle);
        if (link) link.value = url.href;
        return;
      }
      if (event.target.matches('[data-buy-design]')) {
        event.preventDefault();
        const form = event.target;
        const design = supplierDesigns.find(item => item.reference === form.dataset.buyDesign);
        void buyMadeToOrderRing(design, new FormData(form).get('size'), form);
        return;
      }
      if (event.target.id === 'RingEmailForm') { if (both()) fillRingEmail(event.target); else event.preventDefault(); return; }
      if (!event.target.matches('[data-search-form]')) return;
      event.preventDefault();
      if (state.busy) return;
      readDiamondFilters();
      if (!rangesValid()) { clearTimeout(searchTimer); notice(t('range_error'), true); return; }
      notice('');
      state.page = 1;
      diamondSearchStarted = true;
      const results = main.querySelector('[data-results]');
      if (state.rows.length && results?.dataset.query === diamondQuery().toString()) clearTimeout(searchTimer);
      else search();
      showMatches(true);
      persist();
    });
    root.addEventListener('change', async event => {
      if (state.busy) return;
      const el = event.target;
      if (el.hasAttribute('data-reference-style')) { fillReferences(el); return; }
      if (el.hasAttribute('data-design-option')) {
        const card = el.closest('[data-design-group]');
        const key = card.dataset.designGroup;
        const options = visibleGroups.get(key);
        if (!options?.some(item => item.reference === el.value) || activeDesign()) return;
        groupPicks.set(key, el.value);
        const replacement = document.createElement('template');
        replacement.innerHTML = settingCard(options, state.diamond);
        const nextCard = replacement.content.firstElementChild;
        card.replaceWith(nextCard);
        nextCard.querySelector('[data-design-option]').focus({ preventScroll: true });
        return;
      }
      if (el.matches('[data-buy-design] select[name="size"]')) {
        const form = el.closest('[data-buy-design]');
        form.querySelector('[data-design-save-status]').textContent = '';
        form.querySelector('[data-design-save-fallback]').hidden = true;
        rememberDesign(form);
        summary();
        return;
      }
      if (el.hasAttribute('data-band-filter')) { state[el.dataset.bandFilter === 'metal' ? 'bandMetal' : 'bandStyle'] = el.value; render(); main.querySelector('[data-band-filter="' + el.dataset.bandFilter + '"]')?.focus({ preventScroll: true }); return; }
      if (el.hasAttribute('data-band-product')) {
        await chooseBand(el.value);
        return;
      }
      if (el.hasAttribute('data-band-option')) { state.bandOptions[Number(el.dataset.bandOption)] = el.value; state.group = ''; render(); return; }

      if (el.closest('#DiamondFilterForm')) {
        readDiamondFilters(); paintDiamondFilters();
        if (el.closest('.lm-shape')) {
          previewMode = 'diamond';
          focusShape = el.checked ? el.value.split(',')[0] : state.filters.shape.split(',')[0];
          if (!state.setting && (state.filters.design || state.filters.style || state.filters.metal)) {
            Object.assign(state.filters, { design: '', style: '', metal: '' }); state.entry = 'diamond'; setStages();
          }
        }
        invalidateMatches();
        persist(); queueSearch(el.type === 'number' ? 700 : 250); return;
      }

      if (el.hasAttribute('data-ring-budget')) {
        selectedBudget = el.value;
        state.page = 1;
        settingResults();
        return;
      }
      if (el.dataset.filter) {
        state.filters[el.dataset.filter] = el.value;
        if (state.kind === 'setting') {
          state.page = 1;
          if (el.dataset.filter === 'shape') {
            state.filters.metal = '';
            state.filters.style = '';
            state.filters.design = '';
            catalogShell();
            main.querySelector('[data-filter="' + el.dataset.filter + '"]')?.focus();
          }
          settingResults(); summary(); persist();
        }
      } else if (el.hasAttribute('data-sort')) { state.filters.sort = el.value; state.page = 1; search(); persist(); }
      else if (el.hasAttribute('data-option')) { state.options[Number(el.dataset.option)] = el.value; state.group = ''; render(); }
      else if (el.dataset.field) {
        state[el.dataset.field] = el.value;
        state.group = '';
        if (el.dataset.field === 'size') { summary(); main.querySelector('[data-scale-view]')?.insertAdjacentHTML('afterend', scaleView()); main.querySelector('[data-scale-view]')?.remove(); }
        if (el.dataset.field === 'font') main.querySelector('[data-inscription]').classList.toggle('script', state.font === 'script');
        persist();
      }
    });
    root.addEventListener('input', event => {
      if (state.busy) return;
      const el = event.target;
      if (el.closest('#DiamondFilterForm')) { readDiamondFilters(); paintDiamondFilters(); if (el.type === 'number') { invalidateMatches(); queueSearch(700); } return; }
      if (el.dataset.filter) state.filters[el.dataset.filter] = el.value;
      if (el.dataset.field === 'engraving') { state.engraving = el.value.slice(0, 20); state.group = ''; const inscription = main.querySelector('[data-inscription]'); inscription.textContent = state.engraving; inscription.hidden = !state.engraving; persist(); }
    });
    async function restore() {
      let stored = {};
      try { stored = JSON.parse(localStorage.getItem(storageKey) || '{}') || {}; } catch (_) {}
      if (!(Date.now() - Number(stored.saved) < keepFor)) stored = {};
      const params = new URLSearchParams(location.search);
      const hasDesignLink = location.hash.startsWith('#ring-size=');
      const hasSharedBuild = location.hash.startsWith('#build=');
      const shared = hasSharedBuild ? sharedBuild(params) : null;
      if (hasSharedBuild) stored = shared || {};
      const linked = params.has('setting') || params.has('diamond') || params.has('start');
      const settingHandle = linked ? params.get('setting') : stored.setting;
      const diamondHandle = linked ? params.get('diamond') : stored.diamond;
      const requestedShape = params.get('shape');
      const edit = hasSharedBuild ? '' : params.get('edit_group') || (!linked ? stored.editGroup : '');
      if (/^lmny-[a-z0-9-]+$/i.test(edit || '')) state.editGroup = edit;
      const sameSelection = (!params.has('setting') || params.get('setting') === stored.setting) && (!params.has('diamond') || params.get('diamond') === stored.diamond);
      const freshPath = (params.get('start') === 'setting' || params.get('start') === 'diamond') && !params.get('setting') && !params.get('diamond');
      const begin = params.get('start') || (!settingHandle && !diamondHandle ? 'diamond' : '');
      if (begin === 'setting' || begin === 'diamond') state.entry = begin;
      else if (!freshPath && (stored.entry === 'setting' || stored.entry === 'diamond')) state.entry = stored.entry;
      if (sameSelection && !freshPath) {
        state.size = typeof stored.size === 'string' ? stored.size : '';
        state.options = Array.isArray(stored.options) ? stored.options : [];
        state.engraving = typeof stored.engraving === 'string' ? stored.engraving.slice(0, 20) : '';
        state.date = /^\d{4}-\d{2}-\d{2}$/.test(stored.date || '') ? stored.date : '';
        state.font = stored.font === 'script' ? 'script' : 'block';
        state.group = /^lmny-[a-z0-9-]+$/i.test(stored.group || '') ? stored.group : '';
        if (stored.filters && String(stored.filters.shape || '').split(',').every(shapeKnown)) state.filters = { ...state.filters, style: '', ...stored.filters };
      }
      for (const key of urlFilters) if (key !== 'shape' && params.has(key)) state.filters[key] = params.get(key) || '';
      if (requestedShape && shapeKnown(requestedShape)) state.filters.shape = requestedShape;
      if (!settingHandle && !diamondHandle) {
        main.dataset.initialStart = 'true';
        root.dataset.diamondImage = main.querySelector('[data-action="start-diamond"] img')?.src || '';
        if (begin === 'diamond' || begin === 'setting') {
          state.kind = begin; state.page = 1;
          if (begin === 'setting' && !requestedShape) state.filters.shape = '';
          go('catalog');
        }
        ready = true;
        track('builder_opened');
        if (params.has('start') && (begin === 'diamond' || begin === 'setting')) track('builder_path_selected', { product_kind: begin });
        return;
      }
      root.dataset.diamondImage = main.querySelector('[data-action="start-diamond"] img')?.src || '';
      notice(t('restoring'));
      state.busy = true; lockControls();
      let editLine = null, editBands = [];
      if (state.editGroup) {
        try {
          const lines = groupLines(await cart(), state.editGroup);
          editBands = lines.filter(line => line.properties?._lm_band_handle === line.handle).slice(0, 2);
          editLine = lines.find(line => line.properties?._lm_setting_handle === settingHandle && line.handle === settingHandle);
          if (editLine) {
            const props = editLine.properties || {};
            state.size = props['Size check'] ? 'unsure' : String(props['Ring size'] || '');
            state.engraving = String(props.Engraving || '').slice(0, 20);
            state.font = props['Engraving font'] === t('script') ? 'script' : 'block';
            state.date = /^\d{4}-\d{2}-\d{2}$/.test(props['Requested date'] || '') ? props['Requested date'] : '';
            state.group = state.editGroup;
          }
        } catch (_) {}
      }
      let failed = hasSharedBuild && !shared;
      if (settingHandle && (state.editGroup || (liveSettings.has(settingHandle) && settingHandle !== fitCheck))) { try { const p = await product(settingHandle); if (editLine) state.options = p.variants.find(v => Number(v.id) === Number(editLine.variant_id || editLine.id))?.options?.slice() || []; setSetting(p, sameSelection || !!editLine); if (shared && (state.size !== shared.size || JSON.stringify(state.options) !== JSON.stringify(shared.options))) failed = true; } catch (_) { failed = true; state.setting = null; } }
      if (diamondHandle) { try { state.diamond = await diamond(diamondHandle); } catch (_) { failed = true; state.diamond = null; } }
      const replacingStone = Boolean(editLine && state.setting && !state.diamond);
      if (replacingStone) {
        // Retain the saved group until the replacement bundle is verified in cart.
        state.group = '';
        state.filters.origin = /^nd-/.test(diamondHandle || '') ? 'natural' : 'lab';
        state.filters.shape = state.setting.shape;
      }

      const selection = new URLSearchParams(location.hash.slice(1));
      const draft = hasDesignLink ? { reference: params.get('design'), diamond: diamondHandle, size: selection.get('ring-size') } : stored.designDraft;

      const draftDesign = draft && supplierDesigns.find(design => design.reference === draft.reference && design.shape === state.diamond?.shape && Number.isFinite(design.price));
      if (draftDesign && !freshPath && !state.setting && (params.get('step') || 'setting') === 'setting' &&
          draft.diamond === state.diamond.handle && (!params.has('design') || params.get('design') === draft.reference)) {
        designDraft = { ...draft, size: madeToOrderSizes.includes(draft.size) ? draft.size : '' };
        if (!linked) Object.assign(state.filters, { design: draft.reference, style: '', metal: '' });
      }
      if (hasDesignLink && !designDraft) failed = true;
      if (shared && both() && state.setting.shape !== state.diamond.shape) { state.diamond = null; failed = true; }
      let savedBands = Array.isArray(stored.bands) ? stored.bands.slice(0, 2) : stored.band ? [{ handle: stored.band, options: stored.bandOptions }] : [];

      if (hasDesignLink || savedBands.some(b => b?.handle && !knownBands.has(b.handle)) || editBands.length) await expandBands();
      if (hasDesignLink) {
        savedBands = [0, 1].map(slot => {
          const raw = selection.get('band' + slot);
          if (!raw || !designDraft) return {};
          try {
            const [handle, options] = JSON.parse(raw);
            if (knownBands.has(handle) && Array.isArray(options) && options.length <= 4 &&
              options.every(value => value === null || typeof value === 'string')) return { handle, options };
          } catch (_) {}
          failed = true;
          return {};
        });
      }

      const restoreBands = editBands.length ? editBands.map((line, index) => ({ handle: line.handle, slot: Number(line.properties?._lm_band_slot ?? index) === 1 ? 1 : 0, line })) : !state.editGroup && (hasDesignLink || sameSelection) && !freshPath ? savedBands.map((b, slot) => ({ ...b, slot })) : [];
      for (const saved of restoreBands.filter(b => b.handle)) {
        state.bandSlot = saved.slot;
        try {
          await selectBand(saved.handle, Array.isArray(saved.options) ? saved.options : []);
          if (saved.line) {
            state.bandOptions = state.band.variants.find(v => Number(v.id) === Number(saved.line.variant_id || saved.line.id))?.options.slice() || [];
            for (const o of state.band.options) if (o.property) state.bandOptions.push(saved.line.properties?.[o.property] || '');
          }
        } catch (_) { failed = true; state.band = null; state.bandOptions = []; state.group = ''; }
      }
      state.bandSlot = stored.bandSlot === 1 ? 1 : 0;
      state.bandCategory = cfg.bands.find(b => b.handle === state.band?.handle)?.category || 'diamond';
      state.busy = false;
      const step = params.get('step');
      if (state.setting && step !== 'diamond') state.filters.shape = state.setting.shape;
      if (state.diamond) state.filters.shape = state.diamond.shape;
      if (step === 'setting' && state.setting) { state.kind = 'setting'; go('catalog'); }
      else if (step === 'diamond') { state.kind = 'diamond'; go('catalog'); }
      else if (both()) go('review');
      else { state.kind = state.setting ? 'diamond' : state.diamond ? 'setting' : 'diamond'; go('catalog'); }
      notice(replacingStone ? 'Choose another diamond. Your setting and ring size are saved.' : failed ? t('restore_failed') : '', failed);
      ready = true;
      afterRingEmail();
      track('builder_opened');
      if (both()) track('build_review_reached');
    }
    window.addEventListener('hashchange', () => { if (location.hash.startsWith('#build=') || location.hash.startsWith('#ring-size=')) location.reload(); });
    window.addEventListener('popstate', () => { location.reload(); });
    restore();
  }
async function fullSettings(path) {
  const found = new Map();
  const read = async page => {
    const url = new URL(path, location.origin);
    url.searchParams.set('view','studio-settings');
    url.searchParams.set('page',page);
    const res = await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(12000)});
    if(!res.ok) throw Error('Catalog unavailable');
    const data = await res.json();
    if(data.page !== page || !Number.isInteger(data.pages) || !Array.isArray(data.items)) throw Error('Invalid page');
    return data;
  };
  const first = await read(1);
  function add(data) {
    if(data.pages !== first.pages) throw Error('Catalog changed');
    for(const x of data.items) if(x.available && x.setting && x.shape && x.image && x.variants.some(v=>v.available && v.price>0)) found.set(x.handle,x);
  }
  add(first);
  for(let n=2;n<=first.pages;n+=3) {
    const group=await Promise.all(Array.from({length:Math.min(3,first.pages-n+1)},(_,k)=>read(n+k)));
    group.forEach(add);
  }
  return Array.from(found.values());
}
  initialize();
  document.addEventListener('shopify:section:load', initialize);
})();

