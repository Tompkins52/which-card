/* Witch Card recommendation engine (the global keeps its old name, WhichCardEngine).
   Pure functions, no DOM. Works in the browser (window.WhichCardEngine) and in Node (module.exports). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WhichCardEngine = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var PRIORITY_KEYS = { cash: 'cash', travel: 'transfer', bonus: 'transfer' };

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function quarterOf(d) {
    var q = Math.floor(d.getMonth() / 3) + 1;
    return d.getFullYear() + '-Q' + q;
  }
  function quarterEnd(d) {
    var q = Math.floor(d.getMonth() / 3);
    return new Date(d.getFullYear(), q * 3 + 3, 0, 23, 59, 59);
  }
  // The last moment of a day written as 2026-12-14.
  function endOfDay(s) { return new Date(s + 'T23:59:59'); }
  // Where a rotating card stands this quarter: on (marked activated, or the card needs no activation),
  // late (it had to be activated by a date that has passed) and said (the person has answered yes or no
  // for this quarter). A late bonus counts only for a card marked activated: nobody can activate it any
  // more, so "activate first" would promise something the bank will not give.
  function activation(card, entry, now) {
    now = now || new Date();
    var rot = card && card.rotating, q = quarterOf(now), cal = rot && rot.calendar ? rot.calendar[q] : null;
    if (!rot || !cal) return null;
    var on = !rot.activation || !!(entry && entry.activated && entry.activated[q]);
    var late = !on && !!cal.activateBy && now > endOfDay(cal.activateBy);
    var said = !!(entry && entry.activated && typeof entry.activated[q] === 'boolean');
    return { quarter: q, cal: cal, on: on, late: late, said: said, by: cal.activateBy || null };
  }
  function nextQuarterKey(d) {
    var q = Math.floor(d.getMonth() / 3) + 1;
    var y = d.getFullYear();
    if (q === 4) { q = 1; y += 1; } else { q += 1; }
    return y + '-Q' + q;
  }
  function periodKey(period, d) {
    switch (period) {
      case 'quarter': return 'quarter:' + quarterOf(d);
      case 'month':
      case 'cycle': return 'month:' + d.getFullYear() + '-' + pad2(d.getMonth() + 1);
      case 'year': return 'year:' + d.getFullYear();
      default: return 'all';
    }
  }
  function periodLabel(period) {
    return { quarter: 'this quarter', month: 'this month', cycle: 'this billing cycle', year: 'this year' }[period] || '';
  }

  function unitFor(program, data) {
    var p = data.valuations && data.valuations.programs && data.valuations.programs[program];
    if (program === 'cashback' || (p && p.unit === 'percent')) return 'percent';
    if (p && p.unit) return p.unit;
    if (/miles/.test(program)) return 'miles';
    if (program === 'cashback' || /cashback|cash|circle/.test(program)) return 'percent';
    return 'points';
  }

  // Cents of value per unit (1 for 1% cash back = 1 cent per "percent point" of a dollar).
  function valuation(program, prefs, data, wallet) {
    var p = data.valuations && data.valuations.programs && data.valuations.programs[program];
    if (!p || unitFor(program, data) === 'percent') return 1;
    var mode = (prefs.redeem && prefs.redeem[program]) || PRIORITY_KEYS[prefs.priority || 'cash'] || 'cash';
    if (mode === 'transfer' && p.transferRequires && p.transferRequires.length) {
      var has = (wallet || []).some(function (e) { return p.transferRequires.indexOf(e.cardId) >= 0; });
      if (!has) mode = 'travel';
    }
    var v = p[mode];
    if (!v) v = p.transfer || p.travel || p.cash || 1;
    if (mode === 'transfer' && !p.transfer) v = p.travel || p.cash || 1;
    if (mode === 'cash' && !p.cash) v = p.travel || p.transfer || 1;
    return v;
  }

  function merchantById(data, id) {
    if (!id) return null;
    for (var i = 0; i < data.merchants.length; i++) if (data.merchants[i].id === id) return data.merchants[i];
    return null;
  }
  function cardById(data, id) {
    for (var i = 0; i < data.cards.length; i++) if (data.cards[i].id === id) return data.cards[i];
    return null;
  }
  function categoryById(data, id) {
    for (var i = 0; i < data.categories.length; i++) if (data.categories[i].id === id) return data.categories[i];
    return null;
  }

  // Everything the purchase "is": the merchant's primary category, its secondary ones, and the chosen category.
  function contextCategories(ctx, data) {
    var set = {};
    var primary = ctx.category || null;
    var m = merchantById(data, ctx.merchant);
    if (m) {
      if (!primary) primary = m.category;
      set[m.category] = true;
      (m.also || []).forEach(function (c) { set[c] = true; });
      if (m.online) set.online = true;
    }
    if (primary) set[primary] = true;
    // A kind of place picked without a store (Travel) also counts the purchases it covers (flights
    // and hotels booked directly), so a card that pays extra on those is not judged on its base rate.
    if (!m && primary) {
      var kind = categoryById(data, primary);
      if (kind && kind.includes) kind.includes.forEach(function (c) { set[c] = true; });
    }
    if (ctx.payMethod === 'wallet') set['wallet-pay'] = true;
    if (ctx.online) set.online = true;
    return { primary: primary || 'other', all: set, merchant: m };
  }

  function excluded(rule, cats) {
    if (!rule.excludes) return false;
    for (var i = 0; i < rule.excludes.length; i++) if (cats.all[rule.excludes[i]]) return true;
    return false;
  }

  // Spend already logged against a cap pool in the current period.
  function spendInPool(entry, poolKey, period, now) {
    var key = periodKey(period, now);
    var total = 0;
    (entry.purchases || []).forEach(function (p) {
      if (p.pool !== poolKey) return;
      var d = new Date(p.date);
      if (periodKey(period, d) === key) total += Number(p.amount) || 0;
    });
    return total;
  }

  // Day-and-time windows such as "Friday and Saturday 6 PM to 6 AM Eastern".
  function inWindow(when, now) {
    if (!when) return true;
    var day, hour;
    try {
      var parts = new Intl.DateTimeFormat('en-US', { timeZone: when.tz || 'America/New_York', weekday: 'short', hour: 'numeric', hour12: false }).formatToParts(now);
      var map = {}; parts.forEach(function (p) { map[p.type] = p.value; });
      day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(map.weekday);
      hour = parseInt(map.hour, 10) % 24;
    } catch (e) { day = now.getDay(); hour = now.getHours(); }
    var start = when.start, end = when.end;
    if (start <= end) return when.days.indexOf(day) >= 0 && hour >= start && hour < end;
    // window crosses midnight: evening of a listed day, or early morning of the following day
    if (hour >= start) return when.days.indexOf(day) >= 0;
    if (hour < end) return when.days.indexOf((day + 6) % 7) >= 0;
    return false;
  }

  // Candidate earning rules for this card in this context.
  function candidates(card, entry, cats, now, data, ctx) {
    var list = [];
    ctx = ctx || {};
    var q = quarterOf(now);
    (card.earn || []).forEach(function (r, idx) {
      var hit = false, label = '';
      var rate = r.rate;
      if (r.when && (ctx.steady || !inWindow(r.when, now))) return;
      if (r.walletPayOnly && !cats.all['wallet-pay']) return;
      if (r.onlineOnly && !cats.all.online) return;
      if (r.requires && !(entry.memberships && entry.memberships[r.requires])) return;
      if (r.unless && entry.memberships && entry.memberships[r.unless]) return;
      if (r.until && now > new Date(r.until + 'T23:59:59')) { if (r.afterRate) rate = r.afterRate; else return; }
      var byCompany = false;  // the bonus is for this company (or the issuer's own travel site), not the kind of place
      if (r.merchant && cats.merchant && (cats.merchant.id === r.merchant || cats.merchant.parent === r.merchant)) { hit = true; byCompany = true; label = cats.merchant.name; }
      else if (r.category && r.category !== 'rotating' && r.category !== 'choice' && cats.all[r.category]) {
        if (r.category === 'select-merchants') { hit = !!(r.merchants && cats.merchant && r.merchants.indexOf(cats.merchant.id) >= 0); byCompany = hit; }
        else if (r.category === 'portal-travel' && cats.merchant && cats.merchant.issuer) { hit = cats.merchant.issuer === card.issuer; byCompany = hit; }  // a travel site pays only its own bank's cards
        else hit = true;
        label = r.label || r.category;
      }
      if (!hit || excluded(r, cats)) return;
      list.push({ rate: rate, source: 'earn', label: label, cap: r.cap || 0, capPeriod: r.capPeriod || '', pool: r.capGroup || ('earn:' + idx), activation: !!r.activation, note: r.note || '', byCompany: byCompany });
    });
    if (card.largePurchase && card.largePurchase.minAmount && Number(ctx.amount) >= card.largePurchase.minAmount) {
      list.push({ rate: card.largePurchase.rate, source: 'earn', label: 'purchases of $' + card.largePurchase.minAmount.toLocaleString() + ' or more', cap: 0, capPeriod: '', pool: 'large', activation: false, note: '' });
    }
    if (card.choice) {
      var ch = card.choice;
      var picks = entry.choices || [];
      var matches = function (c) { return !!cats.all[c] || !!(cats.merchant && (cats.merchant.id === c || cats.merchant.parent === c)); };
      var inPick = picks.some(matches);
      if (inPick) list.push({ rate: ch.rate, source: 'choice', label: ch.auto ? 'the category you give this card' : 'your chosen category', cap: ch.cap || 0, capPeriod: ch.capPeriod || '', pool: 'choice', activation: false, auto: !!ch.auto, slots: ch.slots || 1, note: '' });
      if (ch.secondTier) {
        var st = ch.secondTier;
        var tierCats = st.slots ? (entry.choices2 || []) : st.categories;
        if (tierCats.some(matches)) list.push({ rate: st.rate, source: 'choice2', label: 'second tier', cap: st.sharesCap ? (ch.cap || 0) : (st.cap || 0), capPeriod: st.sharesCap ? ch.capPeriod : (st.capPeriod || ''), pool: st.sharesCap ? 'choice' : 'choice2', activation: false, note: '' });
      }
    }
    if (card.rotating && card.rotating.calendar && !ctx.steady) {
      var cal = card.rotating.calendar[q];
      if (cal) {
        var rotCat = (cal.categories || []).filter(function (c) { return cats.all[c]; })[0];
        var rotMerchant = (cal.merchants || []).filter(function (m) { return cats.merchant && (cats.merchant.id === m || cats.merchant.parent === m); })[0];
        if (rotCat || rotMerchant) {
          var act = entry.activated && entry.activated[q];
          var rotLabel = rotMerchant ? (merchantById(data, rotMerchant) || { name: rotMerchant }).name : (categoryById(data, rotCat) || { name: rotCat }).name.toLowerCase();
          // Past the activation date and not marked activated: the bonus is left out, and the list says what
          // was left out so the screen can ask whether it was activated in time.
          var stand = activation(card, entry, now);
          if (stand && stand.late) list.missed = { rate: card.rotating.rate, label: rotLabel, by: cal.activateBy, quarter: q, said: stand.said };
          else list.push({ rate: card.rotating.rate, source: 'rotating', label: rotLabel, cap: card.rotating.cap || 0, capPeriod: card.rotating.capPeriod || 'quarter', pool: 'rotating', activation: !!card.rotating.activation, activated: !!act, quarter: q, activateBy: cal.activateBy || '', byCompany: !!rotMerchant && !rotCat });
        }
      }
    }
    return list;
  }

  function evaluateCard(card, entry, ctx, prefs, data, now) {
    var cats = contextCategories(ctx, data);
    var amount = Number(ctx.amount) || 0;
    var unit = unitFor(card.program, data);
    var cpp = valuation(card.program, prefs, data, prefs.wallet);
    var mult = Number(entry.multiplier) || 1;
    var base = Number(card.base) || 0;
    var warnings = [];
    var accepted = true;

    var network = entry.network || card.network;
    if (cats.merchant && cats.merchant.networks && cats.merchant.networks.indexOf(network) < 0) {
      accepted = false;
      warnings.push(cats.merchant.name + ' takes ' + cats.merchant.networks.join(' or ') + ' only');
    }
    if (card.onlyAt && card.onlyAt.length) {
      var here = cats.merchant && card.onlyAt.some(function (m) { return cats.merchant.id === m || cats.merchant.parent === m; });
      if (!here) { accepted = false; warnings.push('Store card: works only at ' + (merchantById(data, card.onlyAt[0]) || { name: card.onlyAt[0] }).name); }
    }

    var list = candidates(card, entry, cats, now, data, ctx);
    var best = null;
    list.forEach(function (c) { if (!best || c.rate > best.rate) best = c; });
    var missed = list.missed || null;
    if (missed && !missed.said) warnings.push(missed.rate + (unit === 'percent' ? '%' : 'x') + ' here only if you activated by ' + fmtDate(missed.by));

    var rate = best ? best.rate : base;
    var units = 0, capInfo = null, effectiveRate = rate;
    if (best) {
      if (best.activation && !best.activated) {
        warnings.push('Activate the ' + best.rate + (unit === 'percent' ? '%' : 'x') + ' bonus first' + (best.activateBy ? ' (by ' + fmtDate(best.activateBy) + ')' : ''));
      }
      if (best.auto) warnings.push(best.slots > 1 ? 'Top rate goes to its top ' + best.slots + ' categories each billing cycle; keep this card on them' : 'Top rate goes to one category per billing cycle; keep this card on it');
      if (best.cap) {
        var used = spendInPool(entry, best.pool, best.capPeriod, now);
        var left = Math.max(0, best.cap - used);
        capInfo = { cap: best.cap, used: used, left: left, period: best.capPeriod, label: periodLabel(best.capPeriod) };
        if (left <= 0) {
          warnings.push('Bonus cap reached ' + periodLabel(best.capPeriod) + ', earning the base rate');
          effectiveRate = base;
          units = amount * base;
        } else if (amount > left) {
          units = left * best.rate + (amount - left) * base;
          effectiveRate = amount ? units / amount : best.rate;
          warnings.push('Only $' + fmtMoney(left) + ' of the bonus cap is left ' + periodLabel(best.capPeriod));
        } else {
          units = amount * best.rate;
        }
      } else {
        units = amount * best.rate;
      }
    } else {
      units = amount * base;
    }
    units = units * mult;
    effectiveRate = effectiveRate * mult;

    var fxPenalty = 0;
    if (ctx.abroad && card.fxFee) {
      fxPenalty = amount * card.fxFee / 100;
      warnings.push(card.fxFee + '% foreign transaction fee');
    }

    var valueCents = units * cpp - fxPenalty * 100;
    var effectivePercent = effectiveRate * cpp - (ctx.abroad ? (card.fxFee || 0) : 0);

    var goal = null;
    (entry.goals || []).forEach(function (g) {
      if (g.done) return;
      var remaining = Math.max(0, (Number(g.target) || 0) - (Number(g.progress) || 0));
      if (remaining <= 0) return;
      if (g.deadline && new Date(g.deadline) < now) return;
      if (!goal || remaining < goal.remaining) goal = { label: g.label || 'Spend goal', remaining: remaining, deadline: g.deadline || '' };
    });

    var reason;
    if (!accepted) reason = 'Not accepted here';
    else if (best) {
      var onWhat = prettyLabel(best.label, data);
      if (best.source === 'earn') {
        // Every category that ties for the top rate, minus any a broader tying one already covers
        // ("4x on flights and hotels", but "4x on travel" when travel itself pays 4x).
        var tied = [];
        list.forEach(function (c) { if (c.source === 'earn' && c.rate === best.rate && c.label && tied.indexOf(c.label) < 0) tied.push(c.label); });
        tied = tied.filter(function (l) { return !tied.some(function (o) { var oc = categoryById(data, o); return o !== l && oc && (oc.includes || []).indexOf(l) >= 0; }); });
        var names = [];
        tied.forEach(function (l) { var n = prettyLabel(l, data); if (names.indexOf(n) < 0) names.push(n); });
        if (names.length > 1) onWhat = names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
        else if (names.length === 1) onWhat = names[0];
      }
      reason = best.rate + (unit === 'percent' ? '% ' : 'x ') + (best.source === 'rotating' ? 'on ' + best.label + ' this quarter' : best.source === 'choice' ? (best.auto ? (best.slots > 1 ? 'as one of its top ' + best.slots + ' categories' : 'as its top category') : 'your chosen category') : best.source === 'choice2' ? 'your second category' : 'on ' + onWhat);
    } else reason = base + (unit === 'percent' ? '% ' : 'x ') + 'on everything';

    var protections = [];
    if (card.benefits) {
      if (card.benefits.purchaseProtection) protections.push('Purchase protection');
      if (card.benefits.extendedWarranty) protections.push('Extended warranty');
      if (card.benefits.cellPhoneProtection && (cats.all.phone)) protections.push('Cell phone protection');
      if (card.benefits.rentalCarCDW && cats.all['rental-car']) protections.push(card.benefits.rentalCarCDW === 'primary' ? 'Primary rental coverage' : 'Secondary rental coverage');
    }

    return {
      card: card, entry: entry, accepted: accepted,
      rate: rate, effectiveRate: effectiveRate, unit: unit, cpp: cpp,
      units: units, valueCents: valueCents, effectivePercent: effectivePercent,
      reason: reason, source: best ? best.source : 'base', warnings: warnings, cap: capInfo,
      goal: goal, protections: protections, pool: best ? best.pool : 'base',
      activationNeeded: !!(best && best.activation && !best.activated),
      missed: missed,
      byCompany: !!(best && best.byCompany)
    };
  }

  function prettyLabel(label, data) {
    var c = categoryById(data, label);
    return c ? c.name.toLowerCase() : label;
  }

  function fmtMoney(n) {
    n = Math.round(n * 100) / 100;
    return n.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  }
  function fmtDate(s) {
    var d = new Date(s + (s.length === 10 ? 'T12:00:00' : ''));
    if (isNaN(d)) return s;
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }

  function recommend(ctx, state, data, now) {
    now = now || new Date();
    var prefs = Object.assign({}, state.prefs || {}, { wallet: state.wallet || [] });
    var results = [];
    (state.wallet || []).forEach(function (entry) {
      var card = cardById(data, entry.cardId);
      if (!card) return;
      results.push(evaluateCard(card, entry, ctx, prefs, data, now));
    });
    var amount = Number(ctx.amount) || 0;
    var bonusMode = prefs.priority === 'bonus';
    results.sort(function (a, b) {
      if (a.accepted !== b.accepted) return a.accepted ? -1 : 1;
      if (bonusMode && (!!a.goal) !== (!!b.goal)) return a.goal ? -1 : 1;
      var av = amount ? a.valueCents : a.effectivePercent;
      var bv = amount ? b.valueCents : b.effectivePercent;
      if (Math.abs(bv - av) > 1e-9) return bv - av;
      if (a.activationNeeded !== b.activationNeeded) return a.activationNeeded ? 1 : -1;
      if (b.protections.length !== a.protections.length) return b.protections.length - a.protections.length;
      return (a.card.annualFee || 0) - (b.card.annualFee || 0);
    });
    var cats = contextCategories(ctx, data);
    var notes = [];
    if (cats.merchant && cats.merchant.note) notes.push(cats.merchant.note);
    return { results: results, best: results[0] || null, categories: cats, notes: notes };
  }

  // ---- Cards you do not hold ----------------------------------------------------------

  // Memberships the person has told us about on any card (Prime, Sam's Club Plus ...).
  function knownMemberships(state) {
    var m = {};
    (state.wallet || []).forEach(function (e) {
      Object.keys(e.memberships || {}).forEach(function (k) { if (e.memberships[k]) m[k] = true; else if (!(k in m)) m[k] = false; });
    });
    return m;
  }

  // How a card would be set up if you got it for this purchase: its bonus category pointed here,
  // the memberships you have told us about applied, unknown ones assumed or not.
  function hypotheticalEntry(card, ctx, data, known, assume) {
    var cats = contextCategories(ctx, data);
    var matches = function (c) { return !!cats.all[c] || !!(cats.merchant && (cats.merchant.id === c || cats.merchant.parent === c)); };
    var entry = { memberships: {}, purchases: [] };
    (card.memberships || []).forEach(function (m) { entry.memberships[m.id] = (m.id in known) ? known[m.id] : !!assume; });
    if (card.choice) {
      var ch = card.choice;
      var hit = (ch.options || []).filter(matches);
      if (hit.length) entry.choices = hit.slice(0, ch.slots || 1);
      if (ch.secondTier && ch.secondTier.slots) {
        var hit2 = (ch.secondTier.categories || []).filter(matches);
        if (hit2.length) entry.choices2 = hit2.slice(0, ch.secondTier.slots);
      }
    }
    return entry;
  }

  // Cards someone could still sign up for: not in the wallet, not closed, business cards only for business owners.
  function catalogPool(state, data) {
    var walletIds = {}, hasBusiness = false;
    (state.wallet || []).forEach(function (e) {
      walletIds[e.cardId] = true;
      var c = cardById(data, e.cardId);
      if (c && c.type === 'business') hasBusiness = true;
    });
    return data.cards.filter(function (card) {
      if (walletIds[card.id] || card.custom || card.hidden || card.closed) return false;
      if (card.type === 'business' && !hasBusiness) return false;
      return true;
    });
  }

  function yearlyCost(card) { return ((card.annualFee || 0) + (card.subscriptionFee || 0)) * 100; }

  // Every catalog card you could get, evaluated for this purchase on its everyday rate
  // (no rotating or time-window bonuses), set up the way you would use it here.
  function catalogOptions(ctx, state, data, now, opts) {
    opts = opts || {};
    var basePrefs = Object.assign({}, state.prefs || {}, { wallet: state.wallet || [] });
    var cash = (basePrefs.priority || 'cash') === 'cash';
    var steadyCtx = Object.assign({}, ctx, { steady: true });
    var known = knownMemberships(state);
    var out = [];
    catalogPool(state, data).forEach(function (card) {
      if (opts.skipStoreCards && card.onlyAt) return;
      var pv = data.valuations.programs[card.program];
      if (cash && pv && unitFor(card.program, data) !== 'percent' && !pv.cash) return;
      if (opts.maxFee !== undefined && (card.annualFee || 0) > opts.maxFee) return;
      var prefs = Object.assign({}, basePrefs, { wallet: basePrefs.wallet.concat([{ cardId: card.id }]) });
      var unknown = (card.memberships || []).filter(function (m) { return !(m.id in known); });
      [false].concat(unknown.length ? [true] : []).forEach(function (assume) {
        var entry = hypotheticalEntry(card, steadyCtx, data, known, assume);
        var r = evaluateCard(card, entry, steadyCtx, prefs, data, now);
        if (!r.accepted || r.effectiveRate <= 0) return;
        if (opts.bonusOnly && r.source === 'base') return;
        r.needs = assume ? unknown.map(function (m) { return m.yes; }) : [];
        r.prefs = prefs;
        out.push(r);
      });
    });
    return out;
  }
  function byRate(a, b) {
    if (Math.abs(b.effectivePercent - a.effectivePercent) > 1e-9) return b.effectivePercent - a.effectivePercent;
    if (yearlyCost(a.card) !== yearlyCost(b.card)) return yearlyCost(a.card) - yearlyCost(b.card);
    if (a.needs.length !== b.needs.length) return a.needs.length - b.needs.length;
    var ae = a.card.eligibility ? 1 : 0, be = b.card.eligibility ? 1 : 0;
    if (ae !== be) return ae - be;
    var as = a.card.onlyAt ? 1 : 0, bs = b.card.onlyAt ? 1 : 0;
    if (as !== bs) return as - bs;
    return (a.card.type === 'business' ? 1 : 0) - (b.card.type === 'business' ? 1 : 0);
  }
  function bestCatalogCard(ctx, state, data, now, opts) {
    var list = catalogOptions(ctx, state, data, now, opts);
    list.sort(byRate);
    return list[0] || null;
  }

  // Value in cents of spending perTrip dollars, trips times a year, on a card. Caps are honored by
  // spreading the spend evenly across each cap period.
  function yearlyValue(res, ctx, data, now, perTrip, trips) {
    if (!res || !res.card || perTrip <= 0 || trips <= 0) return 0;
    var steadyCtx = Object.assign({}, ctx, { steady: true });
    var entry = Object.assign({}, res.entry || {}, { purchases: [] });
    var prefs = res.prefs || {};
    var probe = evaluateCard(res.card, entry, Object.assign({}, steadyCtx, { amount: perTrip }), prefs, data, now);
    var period = probe.cap ? probe.cap.period : '';
    var k = { quarter: 4, month: 12, cycle: 12, year: 1 }[period] || 1;
    var r = evaluateCard(res.card, entry, Object.assign({}, steadyCtx, { amount: perTrip * trips / k }), prefs, data, now);
    return r.accepted ? r.valueCents * k : 0;
  }

  // The best card anywhere for this store at your pace (perTrip dollars, trips times a year), against
  // the best card you already hold. "best" maximizes yearly rewards after the card's yearly cost;
  // "highestRate" is the top rate regardless of fee, with how many trips its fee needs to pay off.
  function bestAnywhere(ctx, state, data, now, perTrip, trips) {
    now = now || new Date();
    var minePrefs = Object.assign({}, state.prefs || {}, { wallet: state.wallet || [] });
    // Compare against the highest-earning card you hold, even when bonus mode ranks a goal card first.
    function topEarner(results) {
      var top = null;
      results.forEach(function (r) { if (r.accepted && (!top || r.effectivePercent > top.effectivePercent + 1e-9)) top = r; });
      return top;
    }
    var mineNow = topEarner(recommend(ctx, state, data, now).results);
    var mineSteady = topEarner(recommend(Object.assign({}, ctx, { steady: true }), state, data, now).results);
    if (mineSteady) mineSteady.prefs = minePrefs;
    var mineYear = mineSteady ? yearlyValue(mineSteady, ctx, data, now, perTrip, trips) : 0;
    var list = catalogOptions(ctx, state, data, now);
    if (!list.length) return null;
    list.forEach(function (r) {
      r.year = yearlyValue(r, ctx, data, now, perTrip, trips);
      r.cost = yearlyCost(r.card);
      r.gain = r.year - r.cost - mineYear;
    });
    var best = list.slice().sort(function (a, b) {
      if (Math.abs(b.gain - a.gain) > 0.5) return b.gain - a.gain;
      return byRate(a, b);
    })[0];
    var highestRate = list.slice().sort(byRate)[0];
    function breakEven(r) {
      if (!r.cost) return { trips: 0, never: false };
      function gainAt(t) { return yearlyValue(r, ctx, data, now, perTrip, t) - r.cost - (mineSteady ? yearlyValue(mineSteady, ctx, data, now, perTrip, t) : 0); }
      var lo = 0, hi = null;
      [1, 2, 4, 8, 12, 24, 36, 52, 78, 104, 156, 208, 312, 416, 520, 780, 1040].some(function (t) { if (gainAt(t) >= 0) { hi = t; return true; } lo = t; return false; });
      if (hi === null) return { trips: null, never: true };
      for (var i = 0; i < 24 && hi - lo > 0.5; i++) { var mid = (lo + hi) / 2; if (gainAt(mid) >= 0) hi = mid; else lo = mid; }
      return { trips: Math.ceil(hi), never: false };
    }
    return {
      mine: mineNow, mineSteady: mineSteady, minePct: mineNow ? mineNow.effectivePercent : 0, mineYear: mineYear,
      best: best, highestRate: highestRate, perTrip: perTrip, trips: trips,
      worthIt: best.gain >= 100,
      highestRateBreakEven: highestRate !== best ? breakEven(highestRate) : null,
      bestBreakEven: breakEven(best)
    };
  }

  // The best cards for a store or a kind of place, yours and the rest, on their everyday rates (no
  // rotating or time-window bonuses), best first. In a tie a card you already hold goes first: you
  // already have the best card there, and nothing should suggest getting another. Other ties go to
  // the lower fee. Store-only cards count only at their own store. mine marks the cards in the wallet.
  function bestCards(ctx, state, data, now, limit) {
    now = now || new Date();
    var c = Object.assign({ amount: 100 }, ctx, { steady: true });
    var out = catalogOptions(c, state, data, now, { skipStoreCards: !c.merchant });
    recommend(c, state, data, now).results.forEach(function (r) {
      if (!r.accepted || r.effectiveRate <= 0) return;
      r.mine = true; r.needs = r.needs || []; out.push(r);
    });
    out.sort(function (a, b) {
      if (Math.abs(b.effectivePercent - a.effectivePercent) > 0.005) return b.effectivePercent - a.effectivePercent;
      if (!!a.mine !== !!b.mine) return a.mine ? -1 : 1;
      return byRate(a, b);
    });
    var seen = {};
    return out.filter(function (r) { if (seen[r.card.id]) return false; seen[r.card.id] = true; return true; }).slice(0, limit || 10);
  }

  // How the wallet does in each everyday kind of place, for the Compare tab: where its best card
  // sits between 1% (weak) and the best card anyone can get there (great), as 0 to 1. The wallet
  // counts what it earns today, this quarter's rotating 5% included (rotating says until when),
  // and the best it can do by picking a company in that kind of place (via names it; anywhere is
  // the best without picking); the top is year-round rates at the kind itself, and cards for
  // members of a group (military, a credit union) or that need a membership do not set it.
  function walletScale(state, data, now) {
    now = now || new Date();
    var pay = (state.prefs || {}).payMethod || 'card';
    function bestIn(ctx) {
      var best = null;
      recommend(ctx, state, data, now).results.forEach(function (r) { if (r.accepted && (!best || r.effectivePercent > best.effectivePercent + 1e-9)) best = r; });
      return best;
    }
    return data.categories.filter(function (c) { return c.quick; }).map(function (cat) {
      var ctx = { category: cat.id, amount: 100, payMethod: pay };
      var mine = bestIn(ctx);
      // A company inside this kind of place where a card in the wallet pays more (Lyft for rideshare,
      // Whole Foods for groceries, Chase Travel for travel): you can choose to go there, so the wallet
      // is judged on that too, with the company named. Not for Everything else, which is no choice.
      var via = null;
      if (cat.id !== 'other') data.merchants.forEach(function (m) {
        // companies of this kind, and a bank's own travel site for travel; only a bonus for the company itself counts
        if (m.category !== cat.id && !(m.issuer && (m.also || []).indexOf(cat.id) >= 0)) return;
        var best = bestIn({ merchant: m.id, amount: 100, payMethod: pay });
        if (best && best.byCompany && best.effectivePercent > (via ? via.result.effectivePercent : (mine ? mine.effectivePercent : 0)) + 0.005) via = { merchant: m, result: best };
      });
      var shown = via ? via.result : mine;
      ctx.steady = true;
      var minePct = shown ? shown.effectivePercent : 0, top = 0;
      catalogOptions(ctx, state, data, now, { skipStoreCards: true }).forEach(function (r) {
        if (r.card.eligibility || r.needs.length) return;
        if (r.effectivePercent > top) top = r.effectivePercent;
      });
      top = Math.max(top, minePct);
      var pos = top - 1 > .05 ? (minePct - 1) / (top - 1) : (minePct >= top ? 1 : 0);
      pos = Math.max(0, Math.min(1, pos));
      var cal = shown && shown.source === 'rotating' && shown.card.rotating && shown.card.rotating.calendar ? shown.card.rotating.calendar[quarterOf(now)] : null;
      return { category: cat, mine: shown, anywhere: mine, via: via, minePct: minePct, topPct: top, pos: pos, level: pos >= .75 ? 'great' : pos >= .33 ? 'good' : 'weak',
        rotating: shown && shown.source === 'rotating' ? quarterEnd(now) : null,
        activateBy: shown && shown.activationNeeded ? ((cal && cal.activateBy) || 'soon') : null };
    });
  }

  // Where the catalog beats the wallet, for the Compare tab.
  function gaps(state, data, now) {
    now = now || new Date();
    var out = [];
    var cash = ((state.prefs || {}).priority || 'cash') === 'cash';
    data.categories.forEach(function (cat) {
      if (!cat.quick || cat.id === 'other') return;
      var ctx = { category: cat.id, amount: 100, steady: true };
      var mine = recommend(ctx, state, data, now).best;
      var minePct = mine && mine.accepted ? mine.effectivePercent : 0;
      var bestCatalog = bestCatalogCard(ctx, state, data, now, { skipStoreCards: true, bonusOnly: true, maxFee: cash ? 150 : undefined });
      if (bestCatalog && bestCatalog.effectivePercent - minePct >= 1.5) {
        out.push({ category: cat, mine: mine, minePct: minePct, card: bestCatalog.card, pct: bestCatalog.effectivePercent, reason: bestCatalog.reason });
      }
    });
    out.sort(function (a, b) { return (b.pct - b.minePct) - (a.pct - a.minePct); });
    return out;
  }

  // A one-line summary of a card's best uses, for the wallet and the card detail.
  function cardSummary(card, data) {
    var parts = [];
    var unit = unitFor(card.program, data);
    var seen = {};
    (card.earn || []).slice().sort(function (a, b) { return (a.merchant ? 1 : 0) - (b.merchant ? 1 : 0) || b.rate - a.rate; }).forEach(function (r) {
      if (r.when || r.walletPayOnly) return;
      var label = r.label || (r.merchant ? (merchantById(data, r.merchant) || { name: r.merchant }).name : prettyLabel(r.category, data));
      if (seen[label]) return; seen[label] = true;
      parts.push(r.rate + (unit === 'percent' ? '%' : 'x') + ' ' + label);
    });
    if (card.rotating) parts.unshift(card.rotating.rate + (unit === 'percent' ? '%' : 'x') + ' rotating');
    if (card.choice) parts.unshift(card.choice.rate + (unit === 'percent' ? '%' : 'x') + ' ' + (card.choice.auto ? (card.choice.slots > 1 ? 'top ' + card.choice.slots + ' categories' : 'top category') : 'chosen category'));
    if (!parts.length && !Number(card.base)) return 'No rewards';
    parts.push(card.base + (unit === 'percent' ? '%' : 'x') + ' everything else');
    return parts.slice(0, 5).join(', ');
  }

  // ---- Reading a card from the letters printed on it ----
  // The scanner reads letters only (never digits), so a card is matched on the words of its name and
  // issuer: distinctive words count most, generic ones little, and an issuer or network that
  // contradicts the text counts against a card. Returns the best matches, best first.
  var GENERIC = { card: 1, credit: 1, the: 1, of: 1, and: 1, for: 1, from: 1, by: 1, visa: 1, mastercard: 1, amex: 1, american: 1, express: 1, signature: 1, world: 1, elite: 1, infinite: 1, member: 1, since: 1, valid: 1, thru: 1, good: 1, debit: 1 };
  var WEAK = { rewards: 1, cash: 1, business: 1, plus: 1, one: 1, bank: 1, premier: 1, preferred: 0, platinum: 0, gold: 0, blue: 0 };
  var ISSUER_WORDS = { chase: 'Chase', citi: 'Citi', 'capital one': 'Capital One', 'american express': 'American Express', amex: 'American Express', barclays: 'Barclays', synchrony: 'Synchrony', 'us bank': 'U.S. Bank', 'bank of america': 'Bank of America', 'wells fargo': 'Wells Fargo', 'bread financial': 'Bread Financial', comenity: 'Bread Financial', 'navy federal': 'Navy Federal', usaa: 'USAA', discover: 'Discover', 'pnc': 'PNC', 'td bank': 'TD Bank', 'fifth third': 'Fifth Third', 'goldman sachs': 'Goldman Sachs', 'apple': 'Goldman Sachs' };
  var NETWORK_WORDS = { visa: 'Visa', mastercard: 'Mastercard', discover: 'Discover', 'american express': 'American Express', amex: 'American Express' };
  function normText(t) { return String(t || '').toLowerCase().replace(/[^a-z&' ]+/g, ' ').replace(/'/g, '').replace(/\s+/g, ' ').trim(); }
  function editDistance(a, b) {
    if (a === b) return 0; if (!a.length || !b.length) return Math.max(a.length, b.length);
    var prev = [], cur = [], i, j;
    for (j = 0; j <= b.length; j++) prev[j] = j;
    for (i = 1; i <= a.length; i++) { cur = [i]; for (j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur; }
    return prev[b.length];
  }
  function matchCardText(text, cards) {
    var norm = normText(text), toks = norm ? norm.split(' ') : [], squashed = norm.replace(/ /g, '');
    if (!toks.length) return [];
    var has = {}; toks.forEach(function (t) { has[t] = true; });
    function present(word) {
      if (has[word]) return 1;
      if (word.length >= 5) { for (var i = 0; i < toks.length; i++) { if (Math.abs(toks[i].length - word.length) <= 1 && editDistance(toks[i], word) <= 1) return .8; } }
      if (word.length >= 6 && squashed.indexOf(word) >= 0) return .7;  // "costc o" read with a gap
      return 0;
    }
    function phrase(ph) { return (' ' + norm + ' ').indexOf(' ' + ph + ' ') >= 0 || squashed.indexOf(ph.replace(/ /g, '')) >= 0; }
    var saidIssuer = null, saidNetwork = null;
    Object.keys(ISSUER_WORDS).forEach(function (w) { if (phrase(w) && (!saidIssuer || w.length > saidIssuer.length)) saidIssuer = w; });
    Object.keys(NETWORK_WORDS).forEach(function (w) { if (phrase(w) && (!saidNetwork || w.length > saidNetwork.length)) saidNetwork = w; });
    var out = [];
    cards.forEach(function (card) {
      if (card.custom) return;  // cards closed to new applicants are still in people's wallets
      var words = normText(card.name).split(' ').filter(function (w) { return w.length >= 2 && !GENERIC[w]; });
      var issuerWords = normText(card.issuer).split(' ').filter(function (w) { return !GENERIC[w] || w === 'american' || w === 'express'; });
      var score = 0, hits = 0, strong = 0, strongShort = 0;
      words.forEach(function (w) {
        if (issuerWords.indexOf(w) >= 0) return;  // the issuer in the name is scored once, below
        var p = present(w); if (!p) return;
        var weight = (w in WEAK) ? (WEAK[w] || 1.5) : 3;
        score += weight * p; hits++;
        if (weight >= 1.5) { if (w.length >= 4) strong += p; else strongShort += p; }
      });
      var issuerSaid = saidIssuer && ISSUER_WORDS[saidIssuer] === card.issuer;
      // A short word ("it", "ink", "co") turns up in the noise of a busy background, so a card read
      // only by short words also needs its bank's name, or its whole name in a row.
      if (!hits || (strong < .7 && !(strongShort >= 1 && (issuerSaid || phrase(words.join(' ')))))) return;
      if (issuerSaid) score += 2; else if (saidIssuer && saidIssuer !== 'discover') score -= 2;
      if (saidNetwork) { if (NETWORK_WORDS[saidNetwork] === card.network) score += .5; else if (saidNetwork !== 'amex' || card.issuer !== 'American Express') score -= 1.5; }
      // A card whose whole name was read beats one that only shares a word
      var all = words.every(function (w) { return issuerWords.indexOf(w) >= 0 || present(w); });
      if (all) score += 1;
      out.push({ card: card, score: score });
    });
    out.sort(function (a, b) { return b.score - a.score || (b.card.popular ? 1 : 0) - (a.card.popular ? 1 : 0) || a.card.name.length - b.card.name.length; });
    return out.filter(function (o) { return o.score >= 2.5; }).slice(0, 8);
  }

  return {
    quarterOf: quarterOf, quarterEnd: quarterEnd, nextQuarterKey: nextQuarterKey, periodKey: periodKey,
    valuation: valuation, unitFor: unitFor, merchantById: merchantById, cardById: cardById, categoryById: categoryById,
    contextCategories: contextCategories, evaluateCard: evaluateCard, recommend: recommend, gaps: gaps,
    bestAnywhere: bestAnywhere, yearlyValue: yearlyValue, catalogOptions: catalogOptions, yearlyCost: yearlyCost, knownMemberships: knownMemberships,
    cardSummary: cardSummary, spendInPool: spendInPool, fmtMoney: fmtMoney, fmtDate: fmtDate, matchCardText: matchCardText,
    bestCards: bestCards, walletScale: walletScale, activation: activation
  };
}));
