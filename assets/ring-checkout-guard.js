/* Check ring components against the live storefront before opening checkout.
 * Cart JSON can still contain an archived item after a supplier refresh. */
(function () {
  'use strict';

  const handlePattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
  const root = () => (window.Shopify?.routes?.root || '/').replace(/\/?$/, '/');
  const isDiamond = handle => /^(lg|nd)-/.test(handle || '');
  const itemHandle = item => {
    const p = item.properties || {};
    return item.handle || p._lm_band_handle || (p['Set in'] ? p._lm_diamond_handle : p._lm_setting_handle);
  };

  function builds(items) {
    const groups = new Map();
    for (const item of items) {
      const p = item.properties || {};
      const key = p._lm_ring_id ? 'ring:' + p._lm_ring_id : p._lm_design_order ? 'design:' + p._lm_design_order : '';
      if (!key) continue;
      if (!groups.has(key)) groups.set(key, { id: p._lm_ring_id, lines: [] });
      groups.get(key).lines.push(item);
    }
    return [...groups.values()].map(group => {
      const props = group.lines.map(item => item.properties || {});
      const handles = group.lines.map(itemHandle);
      const setting = props.find(p => p._lm_setting_handle)?._lm_setting_handle || handles.find(h => h === 'made-to-order-ring-setting');
      const diamond = props.find(p => p._lm_diamond_handle)?._lm_diamond_handle || handles.find(isDiamond);
      const core = handle => Boolean(handle && handles.filter(h => h === handle).length === 1);
      const extras = group.lines.filter(item => itemHandle(item) !== setting && itemHandle(item) !== diamond);
      const slots = extras.map(item => item.properties?._lm_band_slot);
      const invalidBands = extras.some(item => !itemHandle(item) || item.properties?._lm_band_handle !== itemHandle(item)) ||
        (!group.id && (slots.some(slot => !['0', '1'].includes(slot)) || new Set(slots).size !== slots.length));
      return { ...group, setting, diamond, missingDiamond: !core(diamond),
        incomplete: !core(setting) || group.lines.length > 4 || invalidBands ||
          group.lines.some(item => Number(item.quantity) !== 1) };
    });
  }

  async function inspect(read) {
    const cart = await read('cart.js');
    if (!Array.isArray(cart?.items)) throw new Error('cart');
    const pending = new Map();
    const check = (item, handle) => {
      if (!handlePattern.test(handle || '')) return Promise.resolve(false);
      if (!pending.has(handle)) pending.set(handle, read('products/' + handle + '.js'));
      return pending.get(handle).then(p => Boolean(p?.handle === handle && p.variants?.some(v =>
        String(v.id) === String(item.variant_id || item.id) && v.available === true)));
    };
    return (await Promise.all(builds(cart.items).map(async group => {
      const states = await Promise.all(group.lines.map(async item => {
        const handle = itemHandle(item);
        return { handle, available: await check(item, handle) };
      }));
      const missingDiamond = group.missingDiamond || states.some(s => s.handle === group.diamond && !s.available);
      return group.incomplete || missingDiamond || states.some(s => !s.available) ? { ...group, missingDiamond } : null;
    }))).filter(Boolean);
  }

  function repairUrl(group, base) {
    if (!/^lmny-[a-z0-9-]+$/i.test(group.id || '') || !handlePattern.test(group.setting || '')) return '';
    const params = new URLSearchParams({ setting: group.setting, edit_group: group.id });
    if (handlePattern.test(group.diamond || '')) params.set('diamond', group.diamond);
    if (group.missingDiamond) params.set('step', 'diamond');
    return base + 'pages/ring-builder?' + params.toString();
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { builds, inspect, repairUrl };
    return;
  }

  async function read(path) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const res = await fetch(root() + path, { cache: 'no-store', headers: { Accept: 'application/json' }, signal: controller.signal });
      if (path.startsWith('products/') && (res.status === 404 || res.status === 410 ||
          (res.ok && res.redirected && !new URL(res.url).pathname.endsWith('/' + path)))) return null;
      if (!res.ok) throw new Error('availability');
      return await res.json();
    } finally { clearTimeout(timer); }
  }

  function show(issues, failed) {
    const host = document.querySelector('[data-ring-preflight]');
    if (!host) return;
    host.replaceChildren();
    host.hidden = !failed && !issues.length;
    if (host.hidden) return;
    const lines = failed ? [null] : issues;
    for (const group of lines) {
      const p = document.createElement('p');
      p.textContent = failed ? host.dataset.retry : group.missingDiamond ? host.dataset.missingDiamond : host.dataset.missingPiece;
      const href = group && repairUrl(group, root());
      if (href) {
        const a = document.createElement('a');
        a.href = href;
        a.textContent = group.missingDiamond ? host.dataset.replace : host.dataset.edit;
        p.append(' ', a);
      }
      host.append(p);
    }
  }

  let busy = false;
  async function go() {
    if (busy || document.querySelector('[data-ring-cart-busy]')) return;
    busy = true;
    try {
      let issues;
      try { issues = await inspect(read); }
      catch (_) {
        if (!document.querySelector('[data-ring-preflight]')) window.location.assign(root() + 'cart?ring_check=1');
        else show([], true);
        return;
      }
      if (!issues.length) { window.location.assign(root() + 'checkout'); return; }
      if (!document.querySelector('[data-ring-preflight]')) window.location.assign(root() + 'cart?ring_check=1');
      else { show(issues, false); document.querySelector('[data-ring-preflight]').focus(); }
    } finally { busy = false; }
  }

  window.lmRingCheckout = go;
  document.addEventListener('submit', event => {
    const form = event.target;
    if (!form.matches?.('.cart-form') && event.submitter?.name !== 'checkout') return;
    if (event.submitter && event.submitter.name !== 'checkout') return;
    event.preventDefault();
    if (form.querySelector('[data-incomplete-ring]')) return;
    void go();
  }, true);
  document.addEventListener('click', event => {
    const button = event.target.closest?.('[data-ring-checkout]');
    if (button) { if (!button.disabled) void go(); return; }
    const a = event.target.closest?.('a[href]');
    if (!a || a.origin !== window.location.origin || a.pathname !== root() + 'checkout') return;
    event.preventDefault();
    void go();
  }, true);
  function cartNotice() {
    if (!document.querySelector('[data-ring-preflight]') ||
        !document.querySelector('[data-ring-group], [data-design-order]')) return;
    inspect(read).then(issues => { if (!busy) show(issues, false); }).catch(() => { if (!busy) show([], true); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', cartNotice, { once: true });
  else cartNotice();
})();
