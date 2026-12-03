"""The answer when the plain case does not hold: a store that takes none of your cards, and a rotating
bonus before and after the bank's activation date. Also undo for a removed card, sheets and focus, damaged
saved data, and More keeping its place.
Run from the repo root: python3 tests/answer_check.py"""
import functools
import http.server
import json
import os
import socketserver
import sys
import threading

from playwright.sync_api import sync_playwright

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


socketserver.TCPServer.allow_reuse_address = True
server = socketserver.TCPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=ROOT))
BASE = 'http://127.0.0.1:%d/' % server.server_address[1]
threading.Thread(target=server.serve_forever, daemon=True).start()

failures = []
errors = []


def check(ok, what):
    print(('ok    ' if ok else 'FAIL  ') + what)
    if not ok:
        failures.append(what)


def state(cards, **extra):
    s = {'wallet': [{'cardId': c, 'added': '2026-10-28T12:00:00Z'} for c in cards],
         'prefs': {'priority': 'cash', 'payMethod': 'card', 'redeem': {}, 'location': False},
         'customCards': [], 'disclaimed': True, 'onboarded': True, 'locationAsked': True, 'dismissed': {}}
    s.update(extra)
    return s


# A clock that starts at a set day and keeps running, so the quarter and its activation date are known.
CLOCK = """(iso) => { const fixed = new Date(iso).getTime(), real = Date, start = real.now();
  class D extends real { constructor(...a) { if (a.length) super(...a); else super(fixed + (real.now() - start)); }
    static now() { return fixed + (real.now() - start); } }
  window.Date = D; }"""
FLEX = ['chase-freedom-flex', 'wells-fargo-active-cash', 'capital-one-savor-cash-rewards']

with sync_playwright() as p:
    browser = p.chromium.launch()

    def open_app(cards, path, when=None, size=(390, 844)):
        ctx = browser.new_context(viewport={'width': size[0], 'height': size[1]}, device_scale_factor=2, is_mobile=True,
                                  has_touch=True, service_workers='block')
        page = ctx.new_page()
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('console', lambda m: errors.append(m.text) if m.type == 'error' and 'ERR_TUNNEL' not in m.text and 'fonts.g' not in m.text else None)
        if when:
            page.add_init_script('(%s)(%s)' % (CLOCK, json.dumps(when)))
        page.goto(BASE + 'README.md', wait_until='domcontentloaded')
        page.evaluate('s => { localStorage.clear(); localStorage.setItem("whichcard.state.v1", JSON.stringify(s)); }', state(cards))
        page.goto(BASE + path, wait_until='networkidle')
        page.wait_for_timeout(900)
        return ctx, page

    def pay(page):
        return page.inner_text('#view-pay')

    def saved(page):
        return page.evaluate('JSON.parse(localStorage.getItem("whichcard.state.v1"))')

    # 1. A store that takes none of the wallet's cards never shows a card to use.
    ctx, page = open_app(['amex-blue-cash-preferred'], '?m=costco')
    t = pay(page)
    check('Your card does not work here' in t and 'Costco takes Visa only' in t and 'Use this card' not in t,
          'one Amex at Costco: it says the card does not work here, and why, instead of telling you to use it')
    ctx.close()
    ctx, page = open_app(['amex-blue-cash-preferred', 'amex-gold'], '?m=costco', size=(360, 740))
    t = pay(page)
    check('None of your cards work here' in t and 'Use this card' not in t and 'Your wallet' in t and t.count('Not accepted here') == 2,
          'two Amex cards at Costco: none work, and both are listed under "Your wallet" as not accepted')
    check(page.evaluate('document.documentElement.scrollWidth') <= 360, 'and nothing is wider than a small phone')
    ctx.close()
    ctx, page = open_app(['target-circle-card'], '?cat=gas')
    t = pay(page)
    check('Your card does not work here' in t and 'works only at Target' in t, 'a store card at a gas station: it does not work here, and it says where it does')
    ctx.close()
    ctx, page = open_app(['amex-blue-cash-preferred', 'citi-costco-anywhere-visa'], '?m=costco')
    t = pay(page)
    check('Use this card' in t and 'Costco Anywhere Visa' in t.split('The rest of your wallet')[0] and 'Not accepted here' in t,
          'with one card that works, that card is the answer and the other is marked not accepted')
    ctx.close()

    # 2. A rotating bonus before the bank's activation date: counted, with a reminder you can tap.
    ctx, page = open_app(FLEX, '?cat=dining', when='2026-12-03T12:00:00')
    t = pay(page)
    pill = page.locator('button.flag.tap')
    check('5x' in t.split('The rest of your wallet')[0] and pill.count() == 1 and 'Activate the 5x bonus first (by Dec 14)' in pill.first.inner_text(),
          'before the date the 5x counts and one reminder says to activate first, with the date')
    pill.first.click()
    page.wait_for_selector('.sheet')
    sheet = page.inner_text('.sheet')
    check('Activate on the Chase site' in sheet and 'I already activated it' in sheet and 'Later' in sheet,
          'tapping the reminder offers the bank\'s site, "I already activated it" and "Later"')
    page.click('.sheet button:has-text("I already activated it")')
    page.wait_for_timeout(500)
    check(not page.locator('button.flag.tap').count() and not page.locator('.sheet').count(), 'once marked, the reminder is gone')
    ctx.close()

    # 3. After the date, not marked activated: the bonus is not counted, and it asks instead of assuming.
    ctx, page = open_app(FLEX, '?cat=dining', when='2026-12-20T12:00:00')
    t = pay(page)
    top = t.split('The rest of your wallet')[0]
    check('3x' in top and '5x here only if you activated by Dec 14' in top, 'after the date the answer counts 3x, not 5x, and says why')
    page.click('.tabs button[data-view="wallet"]')
    page.wait_for_timeout(400)
    w = page.inner_text('#view-wallet')
    check('did you activate' in w and 'Yes, activated' in w, 'the Wallet asks whether it was activated')
    ctx.close()
    ctx, page = open_app(['chase-freedom-flex'], '?cat=groceries', when='2026-12-20T12:00:00')
    check('1x' in pay(page), 'after the date, with one card, groceries count at the everyday rate')
    page.click('button.flag.tap')
    page.wait_for_selector('.sheet')
    sheet = page.inner_text('.sheet')
    check('Did you activate it?' in sheet and 'Yes, I activated it' in sheet and 'No, I did not' in sheet, 'tapping the note asks "Did you activate it?"')
    page.click('.sheet button:has-text("Yes, I activated it")')
    page.wait_for_timeout(500)
    check('5x' in pay(page) and not page.locator('button.flag.tap').count(), 'a yes brings the 5x back')
    ctx.close()

    # 4. Removing a card can be undone.
    ctx, page = open_app(FLEX, '?cat=dining')
    page.click('.tabs button[data-view="wallet"]')
    page.wait_for_timeout(300)
    page.click('#view-wallet .tile:has-text("Wells Fargo Active Cash")')
    page.wait_for_selector('.sheet button:has-text("Remove from wallet")')
    page.click('.sheet button:has-text("Remove from wallet")')
    page.wait_for_timeout(400)
    gone = len(saved(page)['wallet']) == 2
    undo = page.locator('.toast button:has-text("Undo")')
    check(gone and undo.count() == 1, 'removing a card takes it out and offers Undo')
    if undo.count():
        undo.first.click()
        page.wait_for_timeout(400)
    check(len(saved(page)['wallet']) == 3, 'Undo puts the card back')
    ctx.close()

    # 5. Compare with no cards says what to do instead of showing an empty table.
    ctx, page = open_app([], '')
    page.click('.tabs button[data-view="offers"]')
    page.wait_for_timeout(400)
    c = page.inner_text('#view-offers')
    check('Choose my cards' in c, 'Compare with no cards offers "Choose my cards"')
    ctx.close()

    # 6. "Best cards" works before any store or kind is picked, and a sheet takes the page with it.
    ctx, page = open_app(FLEX, '')
    before = len(errors)
    page.click('.pocket-label .more')
    page.wait_for_selector('.sheet')
    page.wait_for_timeout(400)
    check('Ranked by what each card earns' in page.inner_text('.sheet') and len(errors) == before, '"Best cards" opens with no store or kind picked')
    BEHIND = "['header.top', 'main', 'nav.tabs'].map(s => document.querySelector(s).hasAttribute('inert'))"
    check(all(page.evaluate(BEHIND)) and page.evaluate("document.activeElement.classList.contains('sheet')"),
          'with a sheet open, focus is in it and the page behind is out of reach')
    page.click('.sheet .close')
    page.wait_for_timeout(500)
    check(not any(page.evaluate(BEHIND)) and 'Best cards' in page.evaluate("document.activeElement.textContent || ''"),
          'closing it gives the page back, with focus on the button that opened it')
    ctx.close()

    # 7. Damaged saved data starts clean instead of leaving a blank screen.
    for bad, what in [('5', 'a number'),
                      ('{"wallet":[null,{"cardId":"chase-freedom-flex"}],"prefs":7,"customCards":[null],"disclaimed":true,"onboarded":true}',
                       'a wallet holding an empty entry and settings that are a number')]:
        c2 = browser.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, service_workers='block')
        pg = c2.new_page()
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.goto(BASE + 'README.md', wait_until='domcontentloaded')
        pg.evaluate('t => { localStorage.clear(); localStorage.setItem("whichcard.state.v1", t); }', bad)
        pg.goto(BASE, wait_until='networkidle')
        pg.wait_for_timeout(700)
        check(len(pg.inner_text('body').strip()) > 60, 'saved data that is %s still starts the app' % what)
        c2.close()

    # 8. A setup code with a damaged entry loads the good card and the app still starts afterwards.
    import base64
    code = 'WC1.' + base64.b64encode(json.dumps({'wallet': [None, {'cardId': 'wells-fargo-active-cash', 'added': '2026-10-28T12:00:00Z'}],
                                                  'prefs': 3, 'customCards': [None]}).encode()).decode()
    ctx, page = open_app([], '')
    page.click('.tabs button[data-view="more"]')
    page.fill('textarea[aria-label="Setup code"]', code)
    page.click('button:has-text("Load a setup code")')
    page.wait_for_timeout(500)
    held = [e.get('cardId') for e in saved(page)['wallet']]
    page.reload(wait_until='networkidle')
    page.wait_for_timeout(700)
    check(held == ['wells-fargo-active-cash'] and 'Wells Fargo Active Cash' in pay(page), 'a setup code with a damaged entry loads the good card, and the app starts again after it')
    ctx.close()

    # 9. A switch on More leaves the page where it was.
    ctx, page = open_app(FLEX, '')
    page.click('.tabs button[data-view="more"]')
    page.wait_for_timeout(300)
    page.evaluate("""() => { const r = [...document.querySelectorAll('#view-more .row')].find(x => /outside the US/i.test(x.innerText)); r.scrollIntoView({ block: 'center' }); }""")
    page.wait_for_timeout(200)
    y0 = page.evaluate('window.scrollY')
    page.evaluate("""() => { const r = [...document.querySelectorAll('#view-more .row')].find(x => /outside the US/i.test(x.innerText)); (r.querySelector('.switch') || r).click(); }""")
    page.wait_for_timeout(400)
    y1 = page.evaluate('window.scrollY')
    check(y0 > 100 and abs(y1 - y0) < 12 and saved(page)['prefs'].get('abroad') is True, 'a switch on More flips without the page jumping to the top (%d then %d)' % (y0, y1))
    ctx.close()

    browser.close()

server.shutdown()
check(not errors, 'no console errors' + (': ' + '; '.join(errors[:3]) if errors else ''))
if failures:
    sys.exit(1)
print('all answer checks passed')
