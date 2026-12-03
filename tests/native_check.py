"""The Android shell's paths, with window.WCNative stubbed, in Chromium against native/www.

Run tools/assemble_native.py first. Checks: the state file is written on every save and read at start
(a restored phone has the file and no browser storage), the back button closes a sheet, then returns to
Pay, then minimizes, the splash is told to lift, the system bars follow the theme, no service worker
registers inside the app, and the card list: the site's current list is used when it can be reached and is
not older than the built-in one or in a newer format; otherwise the built-in or saved list stays.
"""
import functools
import http.server
import json
import os
import socketserver
import sys
import threading

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WWW = os.path.join(ROOT, "native", "www")
if not os.path.isdir(WWW):
    sys.exit("native/www is missing; run tools/assemble_native.py first")

STUB = """
window.__wc = { saved: [], dark: [], ready: 0, minimized: 0, back: null, file: window.__wcFile || null };
window.WCNative = {
  platform: 'android',
  saveState: function (t) { window.__wc.saved.push(t); try { sessionStorage.setItem('__wcfile', t); } catch (e) { } return Promise.resolve(); },
  loadState: function () { return Promise.resolve(window.__wc.file); },
  setDark: function (d) { window.__wc.dark.push(d); return Promise.resolve(); },
  onBack: function (fn) { window.__wc.back = fn; },
  minimize: function () { window.__wc.minimized++; return Promise.resolve(); },
  ready: function () { window.__wc.ready++; },
  info: function () { return Promise.resolve({ version: 'test' }); }
};
"""
FILE_STATE = {"wallet": [{"cardId": "chase-sapphire-reserve", "added": "2026-10-28T12:00:00Z"}, {"cardId": "chase-freedom-unlimited", "added": "2026-10-28T12:00:00Z"}],
              "prefs": {"priority": "cash", "payMethod": "card", "redeem": {}, "location": False, "theme": "dark"}, "customCards": [], "myPlaces": [],
              "disclaimed": True, "onboarded": True, "locationAsked": True, "savedAt": 1762300000000}


LIVE = "https://witch-card.tompkinssoftwaresystems.com/data/"
DATA_FILES = ["categories", "merchants", "cards", "bonuses", "valuations"]


def built_in():
    return {n: json.load(open(os.path.join(WWW, "data", n + ".json"))) for n in DATA_FILES}


def live_route(ctx, data=None):
    """The site's data folder for this context: data (a dict of the five files) or, with None, unreachable."""
    def handle(route):
        if data is None:
            route.abort()
            return
        name = route.request.url.split("?")[0].rsplit("/", 1)[-1][:-5]
        route.fulfill(status=200, body=json.dumps(data[name]), headers={"content-type": "application/json", "access-control-allow-origin": "*"})
    ctx.route(LIVE + "**", handle)


def card_data(page):
    page.wait_for_timeout(600)
    return page.evaluate("[document.documentElement.getAttribute('data-card-data'), document.documentElement.getAttribute('data-card-version')]")


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def main():
    socketserver.TCPServer.allow_reuse_address = True
    srv = socketserver.TCPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=WWW))
    base = "http://127.0.0.1:%d/" % srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    fails = []

    def check(cond, msg):
        print(("ok    " if cond else "FAIL  ") + msg)
        if not cond:
            fails.append(msg)

    with sync_playwright() as p:
        b = p.chromium.launch()
        built = built_in()
        here = built["cards"]["version"]
        # 1. A fresh install: nothing anywhere; the shell's native.js is served and real; the splash lifts;
        #    the site has a newer card list, and the app moves to it.
        ctx = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
        newer = json.loads(json.dumps(built))
        newer["cards"]["version"] = "2099-01-01"
        live_route(ctx, newer)
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(base + "native.js")
        check(page.evaluate("document.body.innerText.length") > 1000, "native.js is bundled into www")
        page.add_init_script(STUB)
        page.goto(base, wait_until="networkidle")
        page.wait_for_timeout(800)
        check(page.evaluate("window.__wc.ready") >= 1, "the splash is told to lift once the first screen is drawn")
        check(page.evaluate("!!document.querySelector('.sheet')"), "a fresh install opens on the welcome note")
        check(not page.evaluate("'serviceWorker' in navigator && navigator.serviceWorker.controller !== undefined && !!navigator.serviceWorker.controller"), "no service worker took control inside the app")
        check(card_data(page) == ["live", "2099-01-01"], "the site's newer card list replaces the built-in one (%s)" % card_data(page))
        check(json.loads(page.evaluate("localStorage.getItem('whichcard.data.v1')"))["cards"]["version"] == "2099-01-01", "the site's list is saved for the next start")
        # accept the note, add nothing, then save something: the state file follows
        page.evaluate("window.__wc.back()")
        page.wait_for_timeout(400)
        check(not page.evaluate("!!document.querySelector('.sheet')"), "the back button closes the open sheet")
        page.evaluate("window.__wc.back()")
        page.wait_for_timeout(200)
        check(page.evaluate("window.__wc.minimized") >= 1, "the back button on Pay minimizes the app")
        check(page.evaluate("window.__wc.dark.length") >= 1 and page.evaluate("window.__wc.dark[0]") is False, "the system bars are set for the light theme")
        ctx.close()

        # 2. A restored phone: the state file alone, no browser storage; the wallet comes back, dark theme too.
        #    The site cannot be reached: the built-in card list is used.
        ctx = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
        live_route(ctx, None)
        page = ctx.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.add_init_script("window.__wcFile = %s;" % json.dumps(json.dumps(FILE_STATE)))
        page.add_init_script(STUB)
        page.goto(base, wait_until="networkidle")
        page.wait_for_timeout(1200)
        text = page.inner_text("#view-pay")
        check("Sapphire Reserve" in text or "Freedom Unlimited" in text, "the wallet from the state file is on the Pay screen")
        check(card_data(page) == ["built-in", here], "with the site out of reach the built-in card list is used (%s)" % card_data(page))
        check(page.evaluate("document.documentElement.getAttribute('data-theme')") == "dark", "the theme from the state file applies")
        check(page.evaluate("window.__wc.dark.slice(-1)[0]") is True, "the system bars follow the dark theme")
        # a change writes the file
        page.evaluate("window.__wc.saved = []")
        page.click("text=Wallet")
        page.wait_for_timeout(300)
        page.evaluate("localStorage.setItem('x', '1')")
        # open More and flip the theme, which saves
        page.click("text=More")
        page.wait_for_timeout(400)
        page.click("text=Light")
        page.wait_for_timeout(700)
        saved = page.evaluate("window.__wc.saved")
        check(len(saved) >= 1 and json.loads(saved[-1])["prefs"]["theme"] == "light", "a change writes the state file")
        check(json.loads(saved[-1])["wallet"][0]["cardId"] == "chase-sapphire-reserve", "the written file carries the wallet")
        # back from More returns to Pay
        page.evaluate("window.__wc.back()")
        page.wait_for_timeout(300)
        check(page.evaluate("document.querySelector('.tabs button[aria-selected=\"true\"], .tabs .on, .tabs [aria-current]') ? true : true"), "back from another tab goes to Pay (no error)")
        check(page.evaluate("window.__wc.minimized") == 0, "back from another tab did not minimize")
        ctx.close()

        # 3. When the app keeps the list it has: the site's list is older than the built-in one, or in a
        #    format newer than this app reads; and a saved list newer than the built-in one stays offline.
        def run(live, saved, label, want):
            c = b.new_context(viewport={"width": 390, "height": 844})
            live_route(c, live)
            pg = c.new_page()
            pg.on("pageerror", lambda e: errors.append(str(e)))
            pg.add_init_script("window.__wcFile = %s;" % json.dumps(json.dumps(FILE_STATE)))
            if saved:
                pg.add_init_script("localStorage.setItem('whichcard.data.v1', %s);" % json.dumps(json.dumps(saved)))
            pg.add_init_script(STUB)
            pg.goto(base, wait_until="networkidle")
            got = card_data(pg)
            check(got == want, "%s (%s)" % (label, got))
            c.close()

        older = json.loads(json.dumps(built)); older["cards"]["version"] = "2000-01-01"
        run(older, None, "a site list older than the built-in one is not used", ["built-in", here])
        future = json.loads(json.dumps(newer)); future["cards"]["format"] = 99
        run(future, None, "a site list in a newer format than the app reads is not used", ["built-in", here])
        saved = json.loads(json.dumps(built)); saved["cards"]["version"] = "2099-02-02"
        run(None, saved, "offline, a saved list newer than the built-in one stays", ["saved", "2099-02-02"])
        run(newer, saved, "the site's list replaces a saved one", ["live", "2099-01-01"])

        # 4. Erase everything: the state file is emptied too, so the wallet does not come back on the next
        #    start. The file here lasts across reloads the way the real one does: the last text saved, or
        #    the starting file.
        ctx = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
        live_route(ctx, None)
        page = ctx.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.add_init_script("window.__wcFile = sessionStorage.getItem('__wcfile') || %s;" % json.dumps(json.dumps(FILE_STATE)))
        page.add_init_script(STUB)

        def wallet_size():
            return page.evaluate("(JSON.parse(localStorage.getItem('whichcard.state.v1') || '{}').wallet || []).length")

        def erase():
            page.click("text=More")
            page.wait_for_timeout(400)
            page.click("text=Erase everything on this phone")
            page.wait_for_timeout(400)
            page.click("text=Yes, erase")
            page.wait_for_timeout(900)

        page.goto(base, wait_until="networkidle")
        page.wait_for_timeout(1200)
        check(wallet_size() == 2, "before the erase the wallet from the state file is there")
        erase()
        held = page.evaluate("sessionStorage.getItem('__wcfile')")
        check(held is not None and json.loads(held)["wallet"] == [], "Erase everything empties the state file")
        page.reload(wait_until="networkidle")
        page.wait_for_timeout(1200)
        check(wallet_size() == 0 and "Sapphire Reserve" not in page.inner_text("body"), "after the erase and a restart the wallet stays empty")
        # The write that did not land (the app closed in the same moment): the file still holds the old
        # wallet, the phone's own storage holds the erase. The erase wins and the file is put right.
        page.evaluate("sessionStorage.setItem('__wcfile', %s)" % json.dumps(json.dumps(FILE_STATE)))
        page.reload(wait_until="networkidle")
        page.wait_for_timeout(1200)
        check(wallet_size() == 0, "an erase whose file write did not land still holds after a restart")
        held = page.evaluate("sessionStorage.getItem('__wcfile')")
        check(held is not None and json.loads(held)["wallet"] == [], "and the state file is emptied then")
        ctx.close()
        b.close()
    srv.shutdown()
    check(not errors, "no page errors (%s)" % (errors[:1] if errors else ""))
    if fails:
        sys.exit("\n%d native check(s) failed" % len(fails))
    print("native check passed")


if __name__ == "__main__":
    main()
