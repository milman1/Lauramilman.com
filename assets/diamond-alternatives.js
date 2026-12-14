/**
 * Smart Alternatives — when a diamond search finds nothing (or almost
 * nothing), find the closest stones in stock and say plainly what differs.
 *
 * Merchant decisions (2026-12-07):
 *   - Never swap lab-grown and natural. `kind` is never relaxed.
 *   - Colour and clarity may move up to two grades below the request.
 *   - Price may run up to 10% over the shopper's maximum, labelled as such.
 *   - Shape is never relaxed. Cut moves one grade at most, never below Very Good.
 *
 * Pure functions only; diamond-storefront.js does the fetching and painting.
 * Notes avoid per-stone promises ("eye-clean") that only a certificate or a
 * video can support, and never quote savings against list prices.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.LMNYDiamondAlternatives = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  /* Best grade first, as the steps below count "worse" as a higher index. */
  var COLOR = ['D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M'];
  var CLARITY = ['FL', 'IF', 'VVS1', 'VVS2', 'VS1', 'VS2', 'SI1', 'SI2'];
  var CUT = ['Ideal', 'Excellent', 'Very Good', 'Good', 'Fair', 'Poor'];
  var CUT_FLOOR = CUT.indexOf('Very Good');

  var GRADE_STEPS_DOWN = 2;
  var GRADE_STEPS_UP = 1;
  var CARAT_SLACK = 0.1;
  var PRICE_SLACK = 0.1;
  var LIMIT = 8;

  function index(scale, grade) {
    return scale.indexOf(String(grade || '').trim());
  }

  function bounds(scale, picked) {
    var idx = (picked || []).map(function (g) { return index(scale, g); })
      .filter(function (i) { return i !== -1; });
    if (!idx.length) return null;
    return { best: Math.min.apply(null, idx), worst: Math.max.apply(null, idx) };
  }

  /** Grades to ask for: the shopper's own, up to `down` worse and `up` better. */
  function widen(scale, picked, down, up, floor) {
    var b = bounds(scale, picked);
    if (!b) return [];
    var last = Math.min(scale.length - 1, b.worst + down);
    if (floor != null) last = Math.min(last, Math.max(floor, b.worst));
    var out = [];
    for (var i = Math.max(0, b.best - up); i <= last; i++) out.push(scale[i]);
    return out;
  }

  function round2(n) { return Math.round(n * 100) / 100; }

  /**
   * criteria: { kind, shapes[], colors[], clarities[], cuts[],
   *             minCarat, maxCarat, minPrice, maxPrice }
   * Carat and price bounds are null unless the shopper narrowed them.
   */
  function relaxed(criteria) {
    var c = criteria || {};
    return {
      colors: widen(COLOR, c.colors, GRADE_STEPS_DOWN, GRADE_STEPS_UP),
      clarities: widen(CLARITY, c.clarities, GRADE_STEPS_DOWN, GRADE_STEPS_UP),
      cuts: widen(CUT, c.cuts, 1, 0, CUT_FLOOR),
      minCarat: c.minCarat != null ? round2(c.minCarat * (1 - CARAT_SLACK)) : null,
      maxCarat: c.maxCarat != null ? round2(c.maxCarat * (1 + CARAT_SLACK)) : null,
      maxPrice: c.maxPrice != null ? Math.round(c.maxPrice * (1 + PRICE_SLACK)) : null,
    };
  }

  function onlyRounds(shapes) {
    return !!(shapes && shapes.length) && shapes.every(function (s) { return /^round$/i.test(String(s).trim()); });
  }

  function sameList(a, b) {
    return (a || []).join(',') === (b || []).join(',');
  }

  /**
   * One search per dimension the shopper actually set (so a stone that
   * differs in one way only is found even when the store has thousands
   * differing in several), then one with everything relaxed together.
   * Returns [{ key, params }] with params as plain objects for URLSearchParams.
   */
  function plan(criteria) {
    var c = criteria || {};
    var r = relaxed(c);
    var base = {
      kind: c.kind || 'lab',
      page: '1',
      per_page: '12',
      sort: 'price_asc',
    };
    if (c.shapes && c.shapes.length) base.shapes = c.shapes.join(',');
    /* Only round stones carry a cut grade. For any other shape (or no shape
       chosen) a cut filter would drop every stone, so the searches leave cut
       out and assess() applies the cut rule to the stones that have one. */
    var cutGraded = onlyRounds(c.shapes);
    function strict() {
      var p = Object.assign({}, base);
      if (c.colors && c.colors.length) p.colors = c.colors.join(',');
      if (c.clarities && c.clarities.length) p.clarities = c.clarities.join(',');
      if (cutGraded && c.cuts && c.cuts.length) p.cuts = c.cuts.join(',');
      if (c.minCarat != null) p.min_carat = String(c.minCarat);
      if (c.maxCarat != null) p.max_carat = String(c.maxCarat);
      if (c.maxPrice != null) p.max_price = String(c.maxPrice);
      return p;
    }
    var searches = [];
    var moved = 0;
    if (!sameList(r.colors, c.colors)) {
      moved++;
      searches.push({ key: 'color', params: Object.assign(strict(), { colors: r.colors.join(',') }) });
    }
    if (!sameList(r.clarities, c.clarities)) {
      moved++;
      searches.push({ key: 'clarity', params: Object.assign(strict(), { clarities: r.clarities.join(',') }) });
    }
    if (c.cuts && c.cuts.length && !cutGraded) {
      moved++;
      searches.push({ key: 'cut', params: Object.assign(strict(), { per_page: '24' }) });
    } else if (!sameList(r.cuts, c.cuts)) {
      moved++;
      searches.push({ key: 'cut', params: Object.assign(strict(), { cuts: r.cuts.join(',') }) });
    }
    if (r.minCarat != null || r.maxCarat != null) {
      moved++;
      var cp = strict();
      if (r.minCarat != null) cp.min_carat = String(r.minCarat);
      if (r.maxCarat != null) cp.max_carat = String(r.maxCarat);
      /* Largest first: the stones nearest the request sit at the top. */
      cp.sort = 'carat_desc';
      searches.push({ key: 'carat', params: cp });
    }
    if (r.maxPrice != null) {
      moved++;
      /* Only the band just over budget; cheapest of those first. */
      searches.push({
        key: 'price',
        params: Object.assign(strict(), { min_price: String(c.maxPrice), max_price: String(r.maxPrice) }),
      });
    }
    if (moved > 1) {
      var all = Object.assign({}, base, { per_page: '24' });
      if (r.colors.length) all.colors = r.colors.join(',');
      if (r.clarities.length) all.clarities = r.clarities.join(',');
      if (cutGraded && r.cuts.length) all.cuts = r.cuts.join(',');
      if (r.minCarat != null) all.min_carat = String(r.minCarat);
      if (r.maxCarat != null) all.max_carat = String(r.maxCarat);
      if (r.maxPrice != null) all.max_price = String(r.maxPrice);
      searches.push({ key: 'all', params: all });
    }
    return searches;
  }

  function money(n) {
    return '$' + Math.round(n).toLocaleString('en-US');
  }

  /* Round-number weights, where prices step up. */
  var ROUND_WEIGHTS = [0.5, 0.75, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 10];

  /** Approximate change in face-up width for the same shape and proportions. */
  function widthChange(carat, target) {
    return Math.round(Math.abs(1 - Math.cbrt(carat / target)) * 100);
  }

  function colorReason(grade, steps) {
    if (index(COLOR, grade) >= index(COLOR, 'J')) {
      return 'Some warmth can show at ' + grade + ' color; it looks especially good in yellow or rose gold.';
    }
    if (steps === 1) {
      return 'One color grade is very hard to see once a stone is set, so it is one of the easiest places to save.';
    }
    return 'Side by side you may notice a faint difference in color, but on its own the stone still looks white.';
  }

  function clarityReason(grade) {
    var g = String(grade).toUpperCase();
    if (g === 'SI2') return 'Inclusions can be visible at SI2, so watch this stone’s video before deciding.';
    if (g === 'SI1') return 'Inclusions are often hard to see without magnification at SI1. Watch the video to check this stone.';
    return 'Inclusions at ' + g + ' are typically visible only under magnification, not to the eye.';
  }

  function cutReason(grade) {
    if (grade === 'Excellent') return 'Excellent is still a top cut grade, so the stone keeps strong sparkle.';
    return 'Very Good is one step below the top cut grades. Cut drives sparkle, so compare the videos.';
  }

  /**
   * Score one stone against the request. Returns null when it breaks a hard
   * rule; otherwise { score, changes, reasons[], differences[] }:
   *   reasons     — why it is a good alternative (shown first)
   *   differences — what is not as requested, stated plainly
   */
  function assess(criteria, stone) {
    var c = criteria || {};
    if (!stone || !stone.stock_ref) return null;
    if (c.kind && stone.kind && stone.kind !== c.kind) return null;
    if (c.shapes && c.shapes.length && c.shapes.indexOf(stone.shape) === -1) return null;

    var reasons = [];
    var bonuses = [];
    var differences = [];
    var score = 0;
    var changes = 0;

    var colorB = bounds(COLOR, c.colors);
    if (colorB) {
      var ci = index(COLOR, stone.color);
      if (ci === -1) return null;
      if (ci > colorB.worst) {
        var cs = ci - colorB.worst;
        if (cs > GRADE_STEPS_DOWN) return null;
        score += cs;
        changes++;
        differences.push(stone.color + ' color instead of ' + COLOR[colorB.worst] + ' (' + (cs === 1 ? 'one grade' : 'two grades') + ')');
        reasons.push(colorReason(stone.color, cs));
      } else if (ci < colorB.best) {
        if (colorB.best - ci > GRADE_STEPS_UP) return null;
        bonuses.push('Bonus: ' + stone.color + ' color, a grade better than you asked for.');
      }
    }

    var clarB = bounds(CLARITY, c.clarities);
    if (clarB) {
      var li = index(CLARITY, stone.clarity);
      if (li === -1) return null;
      if (li > clarB.worst) {
        var ls = li - clarB.worst;
        if (ls > GRADE_STEPS_DOWN) return null;
        score += ls;
        changes++;
        differences.push(String(stone.clarity).toUpperCase() + ' clarity instead of ' + CLARITY[clarB.worst]);
        reasons.push(clarityReason(stone.clarity));
      } else if (li < clarB.best) {
        if (clarB.best - li > GRADE_STEPS_UP) return null;
        bonuses.push('Bonus: ' + String(stone.clarity).toUpperCase() + ' clarity, a grade better than you asked for.');
      }
    }

    var cutB = bounds(CUT, c.cuts);
    if (cutB && !stone.cut && !/^round$/i.test(String(stone.shape || ''))) {
      /* Fancy shapes carry no cut grade; that is the shape, not a flaw. */
      score += 0.25;
      changes++;
      differences.push('No cut grade (' + String(stone.shape).toLowerCase() + ' diamonds are not graded for cut)');
      reasons.push('Cut is graded only on round diamonds. For this shape, check polish and symmetry on the report and watch the video.');
    } else if (cutB) {
      var ui = index(CUT, stone.cut);
      if (ui === -1) return null;
      if (ui > cutB.worst) {
        if (ui - cutB.worst > 1 || ui > Math.max(CUT_FLOOR, cutB.worst)) return null;
        score += 1.5;
        changes++;
        differences.push(stone.cut + ' cut instead of ' + CUT[cutB.worst]);
        reasons.push(cutReason(stone.cut));
      }
    }

    var carat = Number(stone.carat);
    if (c.minCarat != null || c.maxCarat != null) {
      if (!Number.isFinite(carat) || carat <= 0) return null;
      if (c.minCarat != null && carat < c.minCarat) {
        var shortBy = (c.minCarat - carat) / c.minCarat;
        if (shortBy > CARAT_SLACK + 1e-9) return null;
        score += shortBy * 10;
        changes++;
        var narrower = widthChange(carat, c.minCarat);
        differences.push(carat.toFixed(2) + ' ct instead of ' + Number(c.minCarat).toFixed(2) + ' ct (' +
          (narrower < 1 ? 'practically the same width' : 'about ' + narrower + '% narrower across the top') + ')');
        reasons.push(ROUND_WEIGHTS.indexOf(Number(c.minCarat)) !== -1
          ? 'Stones just under ' + Number(c.minCarat) + ' ct usually cost noticeably less than ones at the round number, and the size difference is rarely visible once set.'
          : 'A size difference this small is rarely visible once the stone is set.');
      } else if (c.maxCarat != null && carat > c.maxCarat) {
        var overBy = (carat - c.maxCarat) / c.maxCarat;
        if (overBy > CARAT_SLACK + 1e-9) return null;
        score += overBy * 5;
        changes++;
        differences.push(carat.toFixed(2) + ' ct, a little above your carat range');
        reasons.push('A little more size than you searched for.');
      }
    }

    var price = Number(stone.retail_usd);
    if (c.maxPrice != null && Number.isFinite(price) && price > c.maxPrice) {
      var over = (price - c.maxPrice) / c.maxPrice;
      if (over > PRICE_SLACK + 1e-9) return null;
      score += over * 15;
      changes++;
      differences.push(money(price - c.maxPrice) + ' over your budget (' + Math.max(1, Math.round(over * 100)) + '%)');
      /* Over budget and nothing else: it met every grade, so say that. */
      if (changes === 1) reasons.unshift('It meets every grade and size you chose, just past your budget.');
    }

    /* Several small changes add up; prefer a stone that differs in one way. */
    if (changes > 1) score += (changes - 1) * 0.5;
    return {
      score: score,
      changes: changes,
      reasons: reasons.concat(bonuses),
      differences: differences,
    };
  }

  /**
   * Merge results from every search, drop duplicates, stones already on the
   * page, and anything breaking a rule; best matches first.
   */
  function rank(criteria, stones, options) {
    var skip = {};
    ((options && options.exclude) || []).forEach(function (ref) { skip[ref] = true; });
    var limit = (options && options.limit) || LIMIT;
    var seen = {};
    var out = [];
    (stones || []).forEach(function (stone) {
      if (!stone || !stone.stock_ref || seen[stone.stock_ref] || skip[stone.stock_ref]) return;
      seen[stone.stock_ref] = true;
      var a = assess(criteria, stone);
      if (!a || !a.changes) return;
      out.push({ stone: stone, score: a.score, reasons: a.reasons, differences: a.differences });
    });
    out.sort(function (x, y) {
      return x.score - y.score || (Number(x.stone.retail_usd) || 0) - (Number(y.stone.retail_usd) || 0);
    });
    return out.slice(0, limit);
  }

  /** An archived link is not a shopper filter. Prefer exact original specs;
   * older #548 redirects provide a symmetric carat window, not a grade/price.
   * A bare handle (old 404) can't establish comparability, so don't guess.
   */
  function redirectShape(params) {
    var key = params.get('shape_key') || '';
    return /^(?:lg|nd)-[a-z0-9-]{1,96}$/.test(params.get('lmny_redirect') || '') &&
      /^[a-z][a-z-]*(?:_[a-z][a-z-]*)+$/i.test(key) && key.length <= 36
      ? key.replace(/_/g, ' ') : '';
  }

  function archivedCriteria(kind, params) {
    var original = params.get('lmny_redirect') || '';
    if (!(kind === 'lab' ? /^lg-[a-z0-9-]{1,96}$/ : kind === 'natural' ? /^nd-[a-z0-9-]{1,96}$/ : /$a/).test(original)) return null;
    var shape = (redirectShape(params) || params.get('shape') || params.get('shapes') || '').trim();
    var min = Number(params.get('min_carat'));
    var max = Number(params.get('max_carat'));
    var weight = Number(params.get('original_carat'));
    if (!(weight > 0) && min > 0 && max >= min) weight = round2((min + max) / 2);
    var color = (params.get('original_color') || '').trim();
    var clarity = (params.get('original_clarity') || '').trim();
    var price = Number(params.get('original_price'));
    return {
      original: original, kind: kind, shape: shape, weight: weight,
      color: color, clarity: clarity, price: price, comparable: /^[a-z][a-z -]{0,35}$/i.test(shape) && weight > 0 && weight <= 100,
    };
  }

  function archivedPlan(c) {
    if (!c || !c.comparable) return null;
    var params = {
      kind: c.kind, shapes: c.shape, page: '1', per_page: '40', sort: 'price_asc',
      min_carat: String(Math.floor(c.weight * 90) / 100),
      max_carat: String(Math.ceil(c.weight * 110) / 100),
    };
    var colors = widen(COLOR, [c.color], GRADE_STEPS_DOWN, GRADE_STEPS_UP);
    var clarities = widen(CLARITY, [c.clarity], GRADE_STEPS_DOWN, GRADE_STEPS_UP);
    if (colors.length) params.colors = colors.join(',');
    if (clarities.length) params.clarities = clarities.join(',');
    if (c.price > 0) params.max_price = String(round2(c.price * (1 + PRICE_SLACK)));
    return params;
  }

  function gradeDistance(scale, from, to) {
    if (!from) return 0;
    var a = index(scale, from), b = index(scale, to);
    if (a < 0) return from === to ? 0 : Infinity;
    if (b < 0 || b - a > GRADE_STEPS_DOWN || a - b > GRADE_STEPS_UP) return Infinity;
    return Math.abs(b - a);
  }

  function archivedRank(c, stones, getHandle, limit) {
    if (!c || !c.comparable) return [];
    var seen = new Set();
    return (stones || []).reduce(function (out, s) {
      if (!s || !s.stock_ref || s.kind !== c.kind || String(s.shape).toLowerCase() !== c.shape.toLowerCase()) return out;
      var handle = getHandle(s);
      if (handle === c.original || seen.has(handle)) return out;
      var weight = Number(s.carat), price = Number(s.retail_usd);
      if (!(weight > 0) || !(price > 0) || !Number.isFinite(price)) return out;
      var gap = Math.abs(weight - c.weight) / c.weight;
      if (gap > CARAT_SLACK + 1e-9 || (c.price > 0 && price > c.price * (1 + PRICE_SLACK) + 1e-9)) return out;
      var color = gradeDistance(COLOR, c.color, s.color);
      var clarity = gradeDistance(CLARITY, c.clarity, s.clarity);
      if (!Number.isFinite(color + clarity)) return out;
      var differences = [];
      var reasons = ['Same shape and diamond origin.'];
      if (weight !== c.weight) differences.push(weight.toFixed(2) + ' ct vs. ' + c.weight.toFixed(2) + ' ct');
      else reasons.push('Same carat weight.');
      if (color) differences.push(s.color + ' color vs. ' + c.color);
      if (clarity) differences.push(s.clarity + ' clarity vs. ' + c.clarity);
      if (c.price > 0 && price !== c.price) differences.push(money(Math.abs(price - c.price)) + (price > c.price ? ' above' : ' below') + ' the previous price');
      seen.add(handle);
      out.push({ stone: s, score: gap * 10 + color + clarity, above: c.price > 0 && price > c.price,
        reasons: reasons, differences: differences });
      return out;
    }, []).sort(function (a, b) {
      return Number(a.above) - Number(b.above) || a.score - b.score || Number(a.stone.retail_usd) - Number(b.stone.retail_usd);
    }).slice(0, limit || 3);
  }

  return {
    redirectShape: redirectShape,
    archivedCriteria: archivedCriteria,
    archivedPlan: archivedPlan,
    archivedRank: archivedRank,
    COLOR: COLOR,
    CLARITY: CLARITY,
    CUT: CUT,
    relaxed: relaxed,
    plan: plan,
    assess: assess,
    rank: rank,
  };
});
