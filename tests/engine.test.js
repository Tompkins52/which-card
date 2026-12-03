/* Engine tests. Run: node tests/engine.test.js */
var assert = require('assert');
var E = require('../engine.js');

var data = {
  categories: [
    { id: 'gas', name: 'Gas', icon: 'pump', quick: true }, { id: 'groceries', name: 'Groceries', icon: 'cart', quick: true },
    { id: 'dining', name: 'Dining', icon: 'fork', quick: true }, { id: 'online', name: 'Online shopping', icon: 'box', quick: true },
    { id: 'warehouse', name: 'Warehouse club', icon: 'pallet', quick: true }, { id: 'superstore', name: 'Walmart or Target', icon: 'store', quick: true },
    { id: 'drugstore', name: 'Drugstore', icon: 'pill', quick: true }, { id: 'travel', name: 'Travel', icon: 'plane', quick: true },
    { id: 'wallet-pay', name: 'Phone wallet', icon: 'tap' }, { id: 'rotating', name: 'Rotating', icon: 'dots' }, { id: 'other', name: 'Everything else', icon: 'dots', quick: true }
  ],
  merchants: [
    { id: 'amazon', name: 'Amazon', category: 'online', online: true },
    { id: 'costco', name: 'Costco', category: 'warehouse', networks: ['Visa'], note: 'Visa only' },
    { id: 'costco-gas', name: 'Costco Gas', category: 'gas', also: ['warehouse'], networks: ['Visa'] },
    { id: 'walmart', name: 'Walmart', category: 'superstore' },
    { id: 'shell', name: 'Shell', category: 'gas', fuel: true },
    { id: 'jewel-osco', name: 'Jewel-Osco', category: 'groceries' }
  ],
  valuations: { programs: {
    cashback: { name: 'Cash back', unit: 'percent', cash: 1, travel: 1, transfer: 1 },
    'chase-ur': { name: 'Chase Ultimate Rewards', unit: 'points', cash: 1.0, travel: 1.25, transfer: 2.0 },
    'amex-mr': { name: 'Membership Rewards', unit: 'points', cash: 0.6, travel: 1.0, transfer: 2.0 }
  } },
  cards: [
    { id: 'prime', name: 'Prime Visa', issuer: 'Chase', network: 'Visa', type: 'personal', program: 'cashback', annualFee: 0, fxFee: 0, base: 1, color: '#111111',
      earn: [{ merchant: 'amazon', rate: 5 }, { category: 'gas', rate: 2 }, { category: 'dining', rate: 2 }] },
    { id: 'flex', name: 'Freedom Flex', issuer: 'Chase', network: 'Mastercard', type: 'personal', program: 'chase-ur', annualFee: 0, fxFee: 3, base: 1, color: '#222222',
      earn: [{ category: 'dining', rate: 3 }, { category: 'drugstore', rate: 3 }],
      rotating: { rate: 5, cap: 1500, capPeriod: 'quarter', activation: true, calendar: { '2026-Q4': { categories: ['gas'], activateBy: '2026-12-14', label: 'Gas stations' }, '2027-Q1': null } },
      benefits: { purchaseProtection: true, cellPhoneProtection: true } },
    { id: 'bcp', name: 'Blue Cash Preferred', issuer: 'American Express', network: 'American Express', type: 'personal', program: 'cashback', annualFee: 95, fxFee: 2.7, base: 1, color: '#333333',
      earn: [{ category: 'groceries', rate: 6, cap: 6000, capPeriod: 'year', excludes: ['superstore', 'warehouse'] }, { category: 'gas', rate: 3, excludes: ['warehouse', 'superstore'] }] },
    { id: 'gold', name: 'Amex Gold', issuer: 'American Express', network: 'American Express', type: 'personal', program: 'amex-mr', annualFee: 325, fxFee: 0, base: 1, color: '#444444',
      earn: [{ category: 'dining', rate: 4 }, { category: 'groceries', rate: 4, cap: 25000, capPeriod: 'year', excludes: ['superstore', 'warehouse'] }] },
    { id: 'custom', name: 'Custom Cash', issuer: 'Citi', network: 'Mastercard', type: 'personal', program: 'cashback', annualFee: 0, fxFee: 3, base: 1, color: '#555555',
      earn: [], choice: { slots: 1, rate: 5, auto: true, options: ['gas', 'groceries', 'dining'], cap: 500, capPeriod: 'cycle' } },
    { id: 'bofa', name: 'Customized Cash', issuer: 'Bank of America', network: 'Visa', type: 'personal', program: 'cashback', annualFee: 0, fxFee: 3, base: 1, color: '#666666',
      earn: [], choice: { slots: 1, rate: 3, options: ['gas', 'online', 'dining'], cap: 2500, capPeriod: 'quarter', secondTier: { rate: 2, categories: ['groceries', 'warehouse'], sharesCap: true } } },
    { id: 'altitude', name: 'Altitude Reserve', issuer: 'U.S. Bank', network: 'Visa', type: 'personal', program: 'cashback', annualFee: 400, fxFee: 0, base: 1, color: '#777777',
      earn: [{ category: 'wallet-pay', rate: 3 }] }
  ]
};

var Q4 = new Date('2026-10-28T12:00:00');
var Q1 = new Date('2027-01-15T12:00:00');
function st(wallet, prefs) { return { wallet: wallet, prefs: Object.assign({ priority: 'cash', redeem: {} }, prefs || {}) }; }
function ids(res) { return res.results.map(function (r) { return r.card.id; }); }

// 1. Merchant rule beats category rule
var r = E.recommend({ merchant: 'amazon', amount: 100 }, st([{ cardId: 'prime' }, { cardId: 'flex' }]), data, Q4);
assert.strictEqual(r.best.card.id, 'prime');
assert.strictEqual(r.best.rate, 5);
assert.strictEqual(Math.round(r.best.valueCents), 500);

// 2. Rotating applies only in the matching quarter, with an activation warning
r = E.recommend({ merchant: 'shell', amount: 50 }, st([{ cardId: 'prime' }, { cardId: 'flex' }]), data, Q4);
assert.strictEqual(r.best.card.id, 'flex');
assert.strictEqual(r.best.rate, 5);
assert.ok(r.best.warnings.some(function (w) { return /Activate/.test(w); }), 'activation warning');
r = E.recommend({ merchant: 'shell', amount: 50 }, st([{ cardId: 'prime' }, { cardId: 'flex', activated: { '2026-Q4': true } }]), data, Q4);
assert.strictEqual(r.best.warnings.length, 0);
r = E.recommend({ merchant: 'shell', amount: 50 }, st([{ cardId: 'prime' }, { cardId: 'flex' }]), data, Q1);
assert.strictEqual(r.best.card.id, 'prime', 'rotating does not carry into Q1');

// 2b. Past the activation date: the bonus counts only for a card marked activated, and the result says what
//     was left out, once, so the screen can ask. A card whose owner said no is not asked again.
var LATE = new Date('2026-12-20T12:00:00'), LASTDAY = new Date('2026-12-14T20:00:00');
r = E.recommend({ merchant: 'shell', amount: 50 }, st([{ cardId: 'prime' }, { cardId: 'flex' }]), data, LASTDAY);
assert.strictEqual(r.best.card.id, 'flex', 'on the last day to activate the bonus still counts');
assert.ok(r.best.activationNeeded && !r.best.missed, 'and it still says to activate first');
r = E.recommend({ merchant: 'shell', amount: 50 }, st([{ cardId: 'prime' }, { cardId: 'flex' }]), data, LATE);
assert.strictEqual(r.best.card.id, 'prime', 'after the date an unactivated 5x is not the answer');
var late = r.results.filter(function (x) { return x.card.id === 'flex'; })[0];
assert.strictEqual(late.rate, 1, 'the card is counted at its base rate');
assert.ok(late.missed && late.missed.rate === 5 && late.missed.by === '2026-12-14' && !late.activationNeeded, 'the result says which bonus was left out');
assert.ok(late.warnings.some(function (w) { return /5x here only if you activated by Dec 14/.test(w); }), 'and asks, in place of "activate first": ' + late.warnings.join('; '));
r = E.recommend({ merchant: 'shell', amount: 50 }, st([{ cardId: 'prime' }, { cardId: 'flex', activated: { '2026-Q4': true } }]), data, LATE);
assert.strictEqual(r.best.card.id, 'flex', 'a card marked activated keeps its 5x after the date');
assert.strictEqual(r.best.warnings.length, 0);
r = E.recommend({ merchant: 'shell', amount: 50 }, st([{ cardId: 'prime' }, { cardId: 'flex', activated: { '2026-Q4': false } }]), data, LATE);
late = r.results.filter(function (x) { return x.card.id === 'flex'; })[0];
assert.ok(r.best.card.id === 'prime' && late.missed && late.missed.said && late.warnings.length === 0, 'a card whose owner said it was not activated is not asked again');
var stand = E.activation(data.cards.filter(function (c) { return c.id === 'flex'; })[0], { cardId: 'flex' }, LATE);
assert.ok(stand && stand.late && !stand.on && !stand.said && stand.by === '2026-12-14', 'activation() reports a late, unanswered quarter');
assert.strictEqual(E.activation(data.cards.filter(function (c) { return c.id === 'prime'; })[0], { cardId: 'prime' }, LATE), null, 'and nothing for a card that does not rotate');

// 3. Caps: blended rate past the cap, base rate when the cap is used up
var flexEntry = { cardId: 'flex', activated: { '2026-Q4': true }, purchases: [{ date: '2026-10-20T10:00:00', amount: 1450, pool: 'rotating' }] };
r = E.recommend({ merchant: 'shell', amount: 100 }, st([flexEntry]), data, Q4);
assert.strictEqual(Math.round(r.best.units), 50 * 5 + 50 * 1);
assert.ok(r.best.warnings.some(function (w) { return /cap/.test(w); }));
flexEntry.purchases[0].amount = 1500;
r = E.recommend({ merchant: 'shell', amount: 100 }, st([flexEntry]), data, Q4);
assert.strictEqual(r.best.effectiveRate, 1);
// a purchase last quarter does not count
flexEntry.purchases[0].date = '2026-07-20T10:00:00';
r = E.recommend({ merchant: 'shell', amount: 100 }, st([flexEntry]), data, Q4);
assert.strictEqual(r.best.effectiveRate, 5);

// 4. Network acceptance: Costco rejects Amex and the Amex card sinks to the bottom
r = E.recommend({ merchant: 'costco', amount: 200 }, st([{ cardId: 'bcp' }, { cardId: 'prime' }]), data, Q4);
assert.strictEqual(r.best.card.id, 'prime');
assert.strictEqual(r.results[1].accepted, false);
assert.ok(r.notes.length === 1);

// 5. Priority changes the valuation and the ranking
var w = [{ cardId: 'gold' }, { cardId: 'prime' }];
r = E.recommend({ category: 'dining', amount: 100 }, st(w, { priority: 'cash' }), data, Q4);
assert.strictEqual(r.best.card.id, 'gold');  // 4 x 0.6 = 2.4 beats 2
assert.strictEqual(Math.round(r.best.valueCents), 240);
r = E.recommend({ category: 'dining', amount: 100 }, st(w, { priority: 'travel' }), data, Q4);
assert.strictEqual(Math.round(r.best.valueCents), 800);
r = E.recommend({ category: 'dining', amount: 100 }, st(w, { priority: 'travel', redeem: { 'amex-mr': 'cash' } }), data, Q4);
assert.strictEqual(Math.round(r.best.valueCents), 240, 'per-program override wins');

// 6. Choice cards
r = E.recommend({ merchant: 'shell', amount: 40 }, st([{ cardId: 'bofa', choices: ['online'] }, { cardId: 'prime' }]), data, Q4);
assert.strictEqual(r.best.card.id, 'prime');
r = E.recommend({ merchant: 'shell', amount: 40 }, st([{ cardId: 'bofa', choices: ['gas'] }, { cardId: 'prime' }]), data, Q4);
assert.strictEqual(r.best.card.id, 'bofa');
assert.strictEqual(r.best.rate, 3);
r = E.recommend({ merchant: 'costco', amount: 40 }, st([{ cardId: 'bofa', choices: ['gas'] }, { cardId: 'prime' }]), data, Q4);
assert.strictEqual(r.best.rate, 2, 'second tier at warehouse clubs');
r = E.recommend({ merchant: 'jewel-osco', amount: 40 }, st([{ cardId: 'custom' }, { cardId: 'prime' }]), data, Q4);
assert.strictEqual(r.best.rate, 1, 'an automatic-category card earns base until the holder names its category');
r = E.recommend({ merchant: 'jewel-osco', amount: 40 }, st([{ cardId: 'custom', choices: ['groceries'] }, { cardId: 'prime' }]), data, Q4);
assert.strictEqual(r.best.card.id, 'custom');
assert.ok(r.best.warnings.some(function (x) { return /one category/.test(x); }));

// 7. Exclusions: grocery bonus does not apply at Walmart; gas bonus does not apply at Costco Gas for the Amex
r = E.recommend({ merchant: 'walmart', amount: 80 }, st([{ cardId: 'bcp' }, { cardId: 'prime' }]), data, Q4);
assert.strictEqual(r.best.card.id, 'prime');
assert.strictEqual(r.results[1].rate, 1);
r = E.evaluateCard(E.cardById(data, 'bcp'), {}, { merchant: 'costco-gas', amount: 50 }, { priority: 'cash' }, data, Q4);
assert.strictEqual(r.rate, 1);
assert.strictEqual(r.accepted, false);

// 8. Bonus priority puts the card with an open goal first
r = E.recommend({ category: 'dining', amount: 30 }, st([{ cardId: 'gold' }, { cardId: 'prime', goals: [{ label: 'Welcome bonus', target: 4000, progress: 1000, deadline: '2027-01-31' }] }], { priority: 'bonus' }), data, Q4);
assert.strictEqual(r.best.card.id, 'prime');
assert.strictEqual(r.best.goal.remaining, 3000);
r = E.recommend({ category: 'dining', amount: 30 }, st([{ cardId: 'gold' }, { cardId: 'prime', goals: [{ label: 'Welcome bonus', target: 4000, progress: 4000 }] }], { priority: 'bonus' }), data, Q4);
assert.strictEqual(r.best.card.id, 'gold', 'a met goal no longer boosts');

// 9. Abroad: foreign fee counts against the card
r = E.recommend({ category: 'dining', amount: 100, abroad: true }, st([{ cardId: 'flex' }, { cardId: 'gold' }], { priority: 'cash' }), data, Q4);
assert.strictEqual(r.best.card.id, 'gold');  // flex: 3 pts x 1c = 300 - 300 fee = 0; gold: 4 x 0.6 = 240
assert.ok(r.results[1].warnings.some(function (x) { return /foreign/.test(x); }));

// 10. Phone wallet rule
r = E.recommend({ category: 'other', amount: 100, payMethod: 'wallet' }, st([{ cardId: 'altitude' }, { cardId: 'prime' }]), data, Q4);
assert.strictEqual(r.best.card.id, 'altitude');
r = E.recommend({ category: 'other', amount: 100, payMethod: 'card' }, st([{ cardId: 'altitude' }, { cardId: 'prime' }]), data, Q4);
assert.strictEqual(r.best.rate, 1);

// 11. No amount still ranks by effective value
r = E.recommend({ category: 'groceries' }, st([{ cardId: 'gold' }, { cardId: 'bcp' }], { priority: 'cash' }), data, Q4);
assert.strictEqual(r.best.card.id, 'bcp');
assert.strictEqual(r.best.effectivePercent, 6);

// 12. Gaps: a wallet with only the Prime card is missing a grocery card
var g = E.gaps(st([{ cardId: 'prime' }]), data, Q4);
assert.ok(g.some(function (x) { return x.category.id === 'groceries' && x.card.id === 'bcp'; }), 'grocery gap found');

// 13. Multiplier (Preferred Rewards style boost)
r = E.recommend({ merchant: 'shell', amount: 100 }, st([{ cardId: 'bofa', choices: ['gas'], multiplier: 1.75 }, { cardId: 'prime' }]), data, Q4);
assert.strictEqual(Math.round(r.best.units * 100) / 100, 525);

// 14. Quarter helpers
assert.strictEqual(E.quarterOf(Q4), '2026-Q4');
assert.strictEqual(E.nextQuarterKey(Q4), '2027-Q1');
assert.strictEqual(E.periodKey('year', Q4), 'year:2026');

console.log('engine tests passed');

// 15. Day-and-time windows (Friday and Saturday 6 PM to 6 AM Eastern)
data.cards.push({ id: 'elite', name: 'Strata Elite', issuer: 'Citi', network: 'Mastercard', type: 'personal', program: 'cashback', annualFee: 595, fxFee: 0, base: 1.5, color: '#111111',
  earn: [{ category: 'dining', rate: 6, when: { days: [5, 6], start: 18, end: 6, tz: 'America/New_York' }, label: 'Citi Nights dining' }, { category: 'dining', rate: 3 }] });
var fridayNight = new Date('2026-10-30T23:30:00-04:00');   // Friday 11:30 PM Eastern
var saturdayEarly = new Date('2026-10-31T03:00:00-04:00'); // Saturday 3 AM Eastern, still inside the Friday window
var sundayEarly = new Date('2026-11-01T03:00:00-04:00');   // Sunday 3 AM, inside the Saturday window
var mondayEarly = new Date('2026-11-02T03:00:00-05:00');   // Monday 3 AM, outside
var tuesdayDinner = new Date('2026-11-03T19:00:00-05:00'); // Tuesday 7 PM, outside
r = E.evaluateCard(E.cardById(data, 'elite'), {}, { category: 'dining', amount: 100 }, { priority: 'cash' }, data, fridayNight);
assert.strictEqual(r.rate, 6);
r = E.evaluateCard(E.cardById(data, 'elite'), {}, { category: 'dining', amount: 100 }, { priority: 'cash' }, data, saturdayEarly);
assert.strictEqual(r.rate, 6);
r = E.evaluateCard(E.cardById(data, 'elite'), {}, { category: 'dining', amount: 100 }, { priority: 'cash' }, data, sundayEarly);
assert.strictEqual(r.rate, 6);
r = E.evaluateCard(E.cardById(data, 'elite'), {}, { category: 'dining', amount: 100 }, { priority: 'cash' }, data, mondayEarly);
assert.strictEqual(r.rate, 3);
r = E.evaluateCard(E.cardById(data, 'elite'), {}, { category: 'dining', amount: 100 }, { priority: 'cash' }, data, tuesdayDinner);
assert.strictEqual(r.rate, 3);

// 16. Network override on the wallet entry
r = E.evaluateCard(E.cardById(data, 'flex'), { network: 'Visa' }, { merchant: 'costco', amount: 100 }, { priority: 'cash' }, data, Q4);
assert.strictEqual(r.accepted, true);

console.log('window and network tests passed');

// 17. Membership-dependent rates
data.cards.push({ id: 'primev', name: 'Prime Visa', issuer: 'Chase', network: 'Visa', type: 'personal', program: 'cashback', annualFee: 0, fxFee: 0, base: 1, color: '#111111',
  earn: [{ merchant: 'amazon', rate: 5, requires: 'amazon-prime' }, { merchant: 'amazon', rate: 3, unless: 'amazon-prime' }] });
r = E.evaluateCard(E.cardById(data, 'primev'), { memberships: { 'amazon-prime': true } }, { merchant: 'amazon', amount: 100 }, { priority: 'cash' }, data, Q4);
assert.strictEqual(r.rate, 5);
r = E.evaluateCard(E.cardById(data, 'primev'), { memberships: { 'amazon-prime': false } }, { merchant: 'amazon', amount: 100 }, { priority: 'cash' }, data, Q4);
assert.strictEqual(r.rate, 3);
r = E.evaluateCard(E.cardById(data, 'primev'), {}, { merchant: 'amazon', amount: 100 }, { priority: 'cash' }, data, Q4);
assert.strictEqual(r.rate, 3, 'unanswered counts as no membership');
console.log('membership tests passed');

// 18. Best card anywhere, ranked by yearly gain after fees, and the highest rate with its break-even
(function () {
  var st2 = { wallet: [{ cardId: 'prime' }], prefs: { priority: 'cash', redeem: {} } };
  var aw = E.bestAnywhere({ merchant: 'jewel-osco', amount: 85 }, st2, data, Q4, 85, 52);
  assert.ok(aw, 'bestAnywhere returns a result');
  assert.strictEqual(aw.best.card.id, 'custom', 'no-fee 5% (category pointed here) beats 6% with a $95 fee at 52 trips');
  assert.strictEqual(Math.round(aw.best.gain), Math.round((0.05 - 0.01) * 85 * 52 * 100));
  assert.strictEqual(aw.highestRate.card.id, 'bcp');
  assert.strictEqual(aw.highestRateBreakEven.trips, 23, 'bcp fee pays off after about 23 trips of $85');
  // the store's own card wins where it is accepted, and only there
  aw = E.bestAnywhere({ merchant: 'costco', amount: 150 }, st2, data, Q4, 150, 24);
  assert.notStrictEqual(aw.best.card.network, 'American Express', 'Amex is never suggested at Costco');
  // steady mode ignores rotating bonuses when judging a card to sign up for
  var st3 = { wallet: [{ cardId: 'prime' }], prefs: { priority: 'cash', redeem: {} } };
  aw = E.bestAnywhere({ merchant: 'shell', amount: 45 }, st3, data, Q4, 45, 52);
  assert.notStrictEqual(aw.best.card.id, 'flex', 'a rotating 5% is not a reason to get a card');
  console.log('best anywhere tests passed');
})();


// ---- Best cards: a card you hold that ties for the top comes first (against the real catalog) ----
(function () {
  var fs = require('fs'), path = require('path');
  function load(n) { return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', n + '.json'), 'utf8')); }
  var real = { categories: load('categories').categories, merchants: load('merchants').merchants, cards: load('cards').cards, bonuses: load('bonuses'), valuations: load('valuations') };
  var st = { wallet: [{ cardId: 'chase-freedom-unlimited' }], prefs: { priority: 'cash', redeem: {} } };
  // Walmart or Target, Chase cards only (the bank picks): Freedom Unlimited and Freedom Rise both earn 1.5%
  var list = E.bestCards({ category: 'superstore' }, st, real, new Date('2026-10-31T12:00:00'), 80).filter(function (r) { return r.card.issuer === 'Chase'; });
  var tied = list.filter(function (r) { return Math.abs(r.effectivePercent - list[0].effectivePercent) <= .005; });
  assert(tied.length > 1, 'there is a tie at the top at Walmart or Target among Chase cards');
  assert(list[0].card.id === 'chase-freedom-unlimited' && list[0].mine, 'the card you hold comes first in a tie for the top, got ' + list[0].card.id);
  console.log('best cards tests passed');
})();

// ---- Travel counts flights and hotels, and other things Mark found (against the real catalog) ----
(function () {
  var fs = require('fs'), path = require('path');
  function load(n) { return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', n + '.json'), 'utf8')); }
  var real = { categories: load('categories').categories, merchants: load('merchants').merchants, cards: load('cards').cards, bonuses: load('bonuses'), valuations: load('valuations') };
  var when = new Date('2026-11-01T16:40:00-05:00');
  var mark = ['chase-united-gateway', 'chase-freedom', 'chase-slate-edge', 'chase-sapphire-reserve', 'chase-freedom-unlimited'];
  ['cash', 'travel'].forEach(function (pri) {
    var st = { wallet: mark.map(function (id) { return { cardId: id, activated: { '2026-Q4': true } }; }), prefs: { priority: pri, payMethod: 'card', redeem: {} } };
    var travel = E.walletScale(st, real, when).filter(function (r) { return r.category.id === 'travel'; })[0];
    assert.strictEqual(travel.anywhere.card.id, 'chase-sapphire-reserve', pri + ': the Sapphire Reserve is the best card in the wallet for travel, got ' + travel.anywhere.card.id);
    assert.strictEqual(travel.level, 'great', pri + ': a wallet with the Sapphire Reserve is great at travel, got ' + travel.level);
    assert.strictEqual(travel.anywhere.reason, '4x on flights and hotels');
    assert.strictEqual(travel.mine.reason, '8x on Chase Travel', 'booked through Chase Travel it is 8x, the caveat on the row');
  });
  // the Best cards for travel list has the premium travel cards in it
  var none = { wallet: [], prefs: { priority: 'travel', redeem: {} } };
  var top = E.bestCards({ category: 'travel' }, none, real, when, 10).map(function (r) { return r.card.id; });
  ['amex-platinum', 'chase-sapphire-reserve'].forEach(function (id) { assert(top.indexOf(id) >= 0, id + ' should be among the best cards for travel: ' + top.join(', ')); });
  // at an airline the reserve still earns its flight rate, and a broader category that ties reads as one
  var r = E.recommend({ merchant: 'united', amount: 100 }, { wallet: [{ cardId: 'chase-sapphire-reserve' }], prefs: { priority: 'cash', redeem: {} } }, real, when).results[0];
  assert.strictEqual(r.reason, '4x on flights');
  var alt = E.recommend({ category: 'travel', amount: 100 }, { wallet: [{ cardId: 'us-bank-altitude-connect' }], prefs: { priority: 'cash', redeem: {} } }, real, when).results[0];
  assert.strictEqual(alt.reason, '4x on travel', 'travel covers flights and hotels, so it is named alone');
  // Cash+ 5% fast food is fast food, not every restaurant; movie theaters are not all entertainment
  var cp = { wallet: [{ cardId: 'us-bank-cash-plus', choices: ['fast-food', 'movies'], choices2: ['dining'] }], prefs: { priority: 'cash', redeem: {} } };
  function pct(ctx) { return E.recommend(Object.assign({ amount: 100 }, ctx), cp, real, when).results[0].effectivePercent; }
  assert.strictEqual(pct({ merchant: 'mcdonalds' }), 5);
  assert.strictEqual(pct({ merchant: 'olive-garden' }), 2);
  assert.strictEqual(pct({ category: 'dining' }), 2);
  assert.strictEqual(pct({ merchant: 'amc' }), 5);
  assert.strictEqual(pct({ merchant: 'ticketmaster' }), 1);
  var dine = E.bestCards({ category: 'dining' }, { wallet: [], prefs: { priority: 'cash', redeem: {} } }, real, when, 5);
  assert(dine[0].card.id !== 'us-bank-cash-plus', 'Cash+ is not the best card for restaurants');
  // a rotating bonus not activated yet says so on Compare
  var na = { wallet: [{ cardId: 'chase-freedom' }], prefs: { priority: 'cash', redeem: {} } };
  var groc = E.walletScale(na, real, when).filter(function (x) { return x.category.id === 'groceries'; })[0];
  assert.strictEqual(groc.activateBy, '2026-12-14', 'groceries on Compare says to activate by Dec 14');
  // a card with no rewards says so
  assert.strictEqual(E.cardSummary(real.cards.filter(function (c) { return c.id === 'chase-slate-edge'; })[0], real), 'No rewards');
  // Picking a company: Mark's Reserve pays 5x at Lyft, so rideshare is great with Lyft named as the caveat
  var stm = { wallet: mark.map(function (id) { return { cardId: id, activated: { '2026-Q4': true } }; }), prefs: { priority: 'cash', payMethod: 'card', redeem: {} } };
  var rows = E.walletScale(stm, real, when), byId = {};
  rows.forEach(function (r) { byId[r.category.id] = r; });
  assert.strictEqual(byId.transit.via && byId.transit.via.merchant.id, 'lyft', 'rideshare names Lyft');
  assert.strictEqual(byId.transit.minePct, 5); assert.strictEqual(byId.transit.level, 'great');
  assert.strictEqual(byId.transit.anywhere.card.id, 'chase-united-gateway', 'without Lyft the best is still the Gateway');
  assert.strictEqual(byId.travel.via && byId.travel.via.merchant.id, 'chase-travel', 'travel names Chase Travel for the 8x');
  assert(!byId.other.via, 'Everything else never gets a company caveat');
  assert(!byId.warehouse.via && !byId.entertainment.via, 'a bonus that only spills over from another kind (gas at Costco, hotels at Caesars) is not a company caveat');
  // a bank's travel site pays only its own cards
  var plat = { wallet: [{ cardId: 'amex-platinum' }], prefs: { priority: 'cash', redeem: {} } };
  assert.strictEqual(E.recommend({ merchant: 'chase-travel', amount: 100 }, plat, real, when).results[0].reason, '1x on everything', 'the Platinum earns nothing extra on Chase Travel');
  assert.strictEqual(E.recommend({ merchant: 'amex-travel', amount: 100 }, plat, real, when).results[0].reason, '5x on Amex Travel');
  console.log('travel, Cash+ and Compare tests passed');
})();

// ---- Reading a card from the letters on it (against the real catalog) ----
(function () {
  var real = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'data', 'cards.json'), 'utf8'));
  var catalog = real.cards || real;
  var reads = {
    'CHASE AOO Z SAPPHIRE PREFERRED VISA': 'chase-sapphire-preferred',
    'CHASE a Freedom Flex VISA': 'chase-freedom-flex',
    'AMERICAN EXPRESS ANOO BLUE CASH PREFERRED': 'amex-blue-cash-preferred',
    'ciTl A S O Costc o Anywhere Visa VISA': 'citi-costco-anywhere-visa',
    'CAPITAL ONE Venture X VISA': 'capital-one-venture-x',
    'WELLS FARGO A Active Cash VISA': 'wells-fargo-active-cash',
    'DISCOVER it CASH BACK': 'discover-it-cash-back',
    'citi DOUBLE CASH MASTERCARD': 'citi-double-cash',
    'UNITED Gateway MileagePlus': 'chase-united-gateway',
    // Cards closed to new applicants are still in wallets, so they are read too
    'freedom VISA Signature': 'chase-freedom',
    'AMERICAN EXPRESS EveryDay': 'amex-everyday'
  };
  Object.keys(reads).forEach(function (text) {
    var m = E.matchCardText(text, catalog);
    assert(m.length && m[0].card.id === reads[text], 'scan "' + text + '" should read ' + reads[text] + ', got ' + (m.length ? m[0].card.id : 'nothing'));
  });
  assert(E.matchCardText('MEMBER SINCE VALID THRU 4000 1234', catalog).length === 0, 'card boilerplate alone matches nothing');
  assert(E.matchCardText('', catalog).length === 0, 'empty text matches nothing');
  // Noise from a stone counter is full of short words; they alone never make a card
  assert(E.matchCardText('a oo co op ee it we ink on ay go my oe', catalog).length === 0, 'short noise words alone match nothing');
  var disc = E.matchCardText('DISCOVER it', catalog);
  assert(disc.length && /^discover-it/.test(disc[0].card.id), 'a short word with the bank name still reads (Discover it)');
  var ihg = E.matchCardText('IHG ONE REWARDS', catalog);
  assert(ihg.length && ihg[0].card.id.indexOf('ihg') >= 0, 'a name made of short words reads when it is all there in a row (IHG One Rewards): ' + (ihg[0] && ihg[0].card.id));
  var unitedOnly = E.matchCardText('UNITED', catalog);
  assert(unitedOnly.length >= 6 && unitedOnly.some(function (m) { return m.card.id === 'chase-united-gateway'; }), 'when only UNITED is read, every United card is offered, the Gateway included');
  var flex = E.matchCardText('CHASE FREEDOM FLEX', catalog);
  assert(flex[0].card.id === 'chase-freedom-flex' && flex[1].score < flex[0].score, 'the whole name beats a shared word');
  console.log('card scan matching tests passed');
})();
