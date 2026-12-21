"""Tests for the AoID reader corrections page, /aoid/corrections/, by email (CODE-AOID2-165, step 421).

Replaces the tests of the retired form (CODE-AOID2-47, step 88; ruling SITE-CONTACT-NO-EMAIL option 1).

Switch OFF: the page and every link to it are absent. Switch ON: the page shows the approved wording
(data-sources/aoid/second-edition/WoP_AOID2_CorrectionsPage_Email_Wording_APPROVED_20261219.md, Part 1)
word for word and in order; it has no form, field or contact API call; the address is visible, bold and a
mailto link whose decoded address, subject and body are those of Part 2; ?article= and ?floor= fill the
"teaching I am writing about" line only for Articles and floor ids the site holds; without JavaScript the
link still works with that line empty; keyboard focus reaches the address; nothing is stored on the device.
Every request to the live API host is aborted and recorded, and no test follows the mailto link, so no
message is ever sent.

Run: python -m pytest scripts/aoid_tests/test_corrections_page.py
"""
import functools
import html
import http.server
import os
import re
import subprocess
import threading
from pathlib import Path
from urllib.parse import unquote, urlsplit

import pytest
from playwright.sync_api import sync_playwright

REPO = Path(__file__).resolve().parents[2]
WORDING = REPO / "data-sources" / "aoid" / "second-edition" / "WoP_AOID2_CorrectionsPage_Email_Wording_APPROVED_20261219.md"
API_HOST = "pythonanywhere.com"
ADDRESS = "host@brotheraaron.org"
LINK_TEXT = "Has your church's text been misread or missed? Tell us."
TEACHING_HEADING = "The teaching I am writing about:"


def build(out, on):
    env = {k: v for k, v in os.environ.items() if k != "WOP_AOID2_SECOND_EDITION"}
    if on:
        env["WOP_AOID2_SECOND_EDITION"] = "1"
    r = subprocess.run(["npx", "@11ty/eleventy", f"--output={Path(out).as_posix()}"], cwd=REPO, env=env,
                       stdin=subprocess.DEVNULL, capture_output=True, encoding="utf-8", errors="replace", shell=(os.name == "nt"))
    assert r.returncode == 0, r.stderr[-2000:] + r.stdout[-1000:]


@pytest.fixture(scope="module")
def site_off(tmp_path_factory):
    out = tmp_path_factory.mktemp("off")
    build(out, False)
    return out


@pytest.fixture(scope="module")
def site_on(tmp_path_factory):
    out = tmp_path_factory.mktemp("on")
    build(out, True)
    return out


@pytest.fixture(scope="module")
def server(site_on):
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(site_on))
    handler.log_message = lambda *a, **k: None
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{srv.server_address[1]}"
    srv.shutdown()


@pytest.fixture(scope="module")
def browser():
    with sync_playwright() as p:
        b = p.chromium.launch()
        yield b
        b.close()


def _context(browser, **kw):
    ctx = browser.new_context(service_workers="block", **kw)
    attempted = []

    def guard(route):
        if API_HOST in route.request.url:
            attempted.append(route.request.url)
            route.abort()
        else:
            route.continue_()

    ctx.route("**/*", guard)
    return ctx, attempted


@pytest.fixture
def page(browser, server):
    ctx, attempted = _context(browser)
    pg = ctx.new_page()
    pg.attempted = attempted
    yield pg
    assert attempted == [], attempted     # no page load or action here reached the contact API
    ctx.close()


# ---- The approved wording, read straight from the file (independently of src/_data/aoidCorrections.js) ----

def _parts():
    text = WORDING.read_text(encoding="utf-8").replace("\r\n", "\n")
    p1 = text.split("## Part 1")[1].split("## Part 2")[0]
    p2 = text.split("## Part 2")[1].split("## Part 3")[0]
    p3 = text.split("## Part 3")[1].split("## Part 4")[0]
    return p1, p2, p3


def expected_page():
    """(tag, text) for the title and every heading, paragraph and list item of Part 1, in order;
    and the bold spans in order."""
    p1, _, _ = _parts()
    title = re.search(r"^Page title: (.+)$", p1, re.M).group(1)
    seq, bold = [("h1", title)], []
    for line in p1.split("\n"):
        if line.startswith("### "):
            if not line.endswith("(no heading on the page)"):
                seq.append(("h2", line[4:]))
            continue
        if line.startswith("> - "):
            tag, raw = "li", line[4:]
        elif line.startswith("> "):
            tag, raw = "p", line[2:]
        else:
            continue
        bold += re.findall(r"\*\*(.+?)\*\*", raw)
        seq.append((tag, raw.replace("**", "")))
    return seq, bold


def expected_email():
    _, p2, _ = _parts()
    subject = re.search(r"^Subject: (.+)$", p2, re.M).group(1)
    headings = re.findall(r"^\d\. (.+)$", p2, re.M)
    return subject, headings


def body_for(teaching=""):
    """The decoded body: each heading on its own line, followed by its answer line (line 4 pre-filled), then a
    blank line; a filled-in answer is followed by a blank line too (AOID2 step 415, fix 2)."""
    _, headings = expected_email()
    return "".join(h + "\r\n" + (teaching + "\r\n" if teaching and h == TEACHING_HEADING else "") + "\r\n"
                   for h in headings)


def decode_mailto(href):
    """(address, {param: decoded value}) of a mailto URL, with a check that it is properly encoded."""
    assert href.startswith("mailto:"), href
    assert not re.search(r"[\s<>\"']", href), "unencoded character in the mailto link"
    assert "+" not in href, "a '+' is read as a plus sign, not a space, in mailto"
    u = urlsplit(href)
    params = {}
    for pair in u.query.split("&"):
        k, _, v = pair.partition("=")
        assert k not in params, k
        params[k] = unquote(v, errors="strict")
    return unquote(u.path), params


def mail_href(pg):
    return pg.get_attribute("#cfEmail", "href")


# ---- switch OFF --------------------------------------------------------------------------

def test_switch_off_has_no_page_and_no_link(site_off):
    assert not (site_off / "aoid" / "corrections").exists()
    for f in site_off.rglob("*.html"):
        s = f.read_text(encoding="utf-8", errors="replace")
        assert "/aoid/corrections" not in s, f
        assert LINK_TEXT not in s, f
        assert LINK_TEXT.replace("'", "&#39;") not in s, f


# ---- switch ON: every link to the page keeps its words and target -------------------------

def test_every_article_and_disclosure_page_links_to_the_page(site_on):
    _, _, p3 = _parts()
    assert re.search(r'^Link text: "(.+)"$', p3, re.M).group(1) == LINK_TEXT
    arts = (site_on / "articles" / "index.html").read_text(encoding="utf-8")
    for n in range(1, 14):
        assert len(re.findall(rf'href="/aoid/corrections/\?article={n}(?:"|&amp;)', arts)) == 2, n  # Disclosure tab and Record tab
    assert 'href="/aoid/corrections/?article=2&amp;floor=A2-F1"' in arts
    assert 'href="/aoid/corrections/?article=11&amp;floor=29a,29b"' in arts
    assert arts.count(LINK_TEXT.replace("'", "&#39;")) + arts.count(LINK_TEXT) == 26
    for slug, n in (("father-of-spirits", 2), ("sexual-holiness", 11)):
        s = (site_on / "aoid" / "disclosures" / slug / "index.html").read_text(encoding="utf-8")
        assert f'href="/aoid/corrections/?article={n}"' in s


# ---- switch ON: the page ------------------------------------------------------------------

def test_page_shows_the_approved_wording_word_for_word_in_order(page, server):
    page.goto(server + "/aoid/corrections/")
    seq, bold = expected_page()
    got = page.eval_on_selector_all(
        ".page-title, .cf h2, .cf p, .cf li",
        "els => els.map(e => [e.tagName.toLowerCase(), e.textContent.replace(/\\s+/g, ' ').trim()])")
    assert [tuple(g) for g in got] == seq
    # Only these elements carry text in the page body: nothing else is added between them.
    extra = page.eval_on_selector_all(".cf > :not(h2):not(p):not(ul)", "els => els.map(e => e.outerHTML)")
    assert extra == []
    assert page.eval_on_selector_all(".cf strong", "els => els.map(e => e.textContent)") == bold
    # Real lists: every item sits in a <ul>, two lists, the first of two items and the second of three.
    assert page.eval_on_selector_all(".cf ul", "els => els.map(e => e.children.length)") == [2, 3]
    assert page.eval_on_selector_all(".cf li", "els => els.every(e => e.parentElement.tagName === 'UL')")
    assert page.title().startswith(seq[0][1])


def test_address_is_visible_bold_and_a_mailto_link(page, server):
    page.goto(server + "/aoid/corrections/")
    links = page.eval_on_selector_all(".cf a", "els => els.map(e => [e.id, e.getAttribute('href'), e.textContent])")
    assert len(links) == 1 and links[0][0] == "cfEmail" and links[0][2] == ADDRESS
    assert page.is_visible("#cfEmail")
    assert page.eval_on_selector("#cfEmail strong", "e => Number(getComputedStyle(e).fontWeight) >= 600")
    addr, _ = decode_mailto(links[0][1])
    assert addr == ADDRESS


def test_no_form_field_or_contact_api_call(site_on, page, server):
    s = (site_on / "aoid" / "corrections" / "index.html").read_text(encoding="utf-8")
    main = s.split('<div class="page-content">')[1].split("</main>")[0]
    for gone in ("<form", "<input", "<textarea", "<select", "<button", "submitContact", "window.API",
                 "/contact/", "loaded_at", 'name="website"', "cfForm", "cfSuccess", "cfFailure", "fetch(",
                 "XMLHttpRequest", "sendBeacon", "localStorage", "sessionStorage", "document.cookie", API_HOST):
        assert gone not in main, gone
    page.goto(server + "/aoid/corrections/?article=2&floor=A2-F1")
    assert page.eval_on_selector_all(".page-content form, .page-content input, .page-content textarea, "
                                     ".page-content select, .page-content button", "els => els.length") == 0


def test_mailto_decodes_to_the_approved_email(site_on, page, server):
    subject, headings = expected_email()
    assert headings == ["The adopted text and its citation:", "What you misread or missed:",
                        "My tradition, and my church or denomination:", TEACHING_HEADING,
                        "A link to the text, if it is online:"]
    # As built (what a reader without JavaScript gets), and as the page leaves it with JavaScript.
    s = (site_on / "aoid" / "corrections" / "index.html").read_text(encoding="utf-8")
    built = html.unescape(re.search(r'<a href="([^"]+)" id="cfEmail">', s).group(1))
    page.goto(server + "/aoid/corrections/")
    for href in (built, mail_href(page)):
        addr, params = decode_mailto(href)
        assert addr == ADDRESS
        assert list(params) == ["subject", "body"]
        assert params["subject"] == subject == "Correction to the Articles"
        assert params["body"] == body_for("")
        assert params["body"].split("\r\n") == [
            headings[0], "", headings[1], "", headings[2], "", headings[3], "", headings[4], "", ""]
        assert "%0D%0A" in href and "\n" not in params["body"].replace("\r\n", "")


PREFILLS = [
    ("?article=2&floor=A2-F1", "Article 2: Father of our spirits (A2-F1)"),
    ("?article=11&floor=29a,29b", "Article 11: within marriage (29a); a man and a woman (29b)"),
    ("?article=4", "Article 4"),
    ("?article=13", "Article 13"),
    ("?article=4&floor=A2-F1", "Article 4"),                       # a floor Article 4 does not hold
    ("?article=2&floor=A2-F1,evilid", "Article 2: Father of our spirits (A2-F1)"),
    ("?article=11&floor=29b", "Article 11: a man and a woman (29b)"),
]
REFUSED = ["?article=99", "?article=0", "?article=14", "?article=x", "?article=02", "?article=2.0",
           "?floor=A2-F1", "?article=%3Cb%3E", "?article=<b>", "?article=4%0Ab", "?article=__proto__",
           "?article=constructor", "?article=", "?Article=2", "?article=-1"]


@pytest.mark.parametrize("query,teaching", PREFILLS)
def test_prefill_from_an_article_link(page, server, query, teaching):
    page.goto(server + "/aoid/corrections/" + query)
    addr, params = decode_mailto(mail_href(page))
    assert addr == ADDRESS and params["subject"] == "Correction to the Articles"
    assert params["body"] == body_for(teaching)
    _, headings = expected_email()
    assert params["body"].split("\r\n") == [
        headings[0], "", headings[1], "", headings[2], "", headings[3], teaching, "", headings[4], "", ""]
    # The teaching sits only in the link: the page's own text is unchanged.
    assert TEACHING_HEADING not in page.inner_text(".cf")
    assert "evilid" not in mail_href(page) and "evilid" not in page.content()


@pytest.mark.parametrize("query", REFUSED)
def test_refused_values_are_ignored(page, server, query):
    page.goto(server + "/aoid/corrections/")
    plain = mail_href(page)
    plain_text = page.inner_text("body")
    page.goto(server + "/aoid/corrections/" + query)
    assert mail_href(page) == plain, query
    assert page.inner_text("body") == plain_text, query
    _, params = decode_mailto(mail_href(page))
    assert params["body"] == body_for(""), query
    for raw in ("<b>", "__proto__", "constructor", "99", "4\nb"):
        assert raw not in params["body"]


def test_without_javascript_the_link_works_with_line_4_empty(browser, server):
    ctx, attempted = _context(browser, java_script_enabled=False)
    pg = ctx.new_page()
    for q in ("", "?article=2&floor=A2-F1", "?article=<b>"):
        pg.goto(server + "/aoid/corrections/" + q)
        addr, params = decode_mailto(mail_href(pg))
        assert addr == ADDRESS and params["subject"] == "Correction to the Articles"
        assert params["body"] == body_for(""), q
        assert pg.is_visible("#cfEmail")
    assert attempted == []
    ctx.close()


def test_keyboard_focus_reaches_the_address(page, server):
    for w, h in ((1280, 900), (375, 740)):
        page.set_viewport_size({"width": w, "height": h})
        page.goto(server + "/aoid/corrections/?article=2&floor=A2-F1")
        reached = False
        for _ in range(80):
            page.keyboard.press("Tab")
            if page.evaluate("document.activeElement && document.activeElement.id") == "cfEmail":
                reached = True
                break
        assert reached, (w, h)
        style = page.eval_on_selector("#cfEmail", "e => { const s = getComputedStyle(e); return [s.outlineStyle, s.outlineWidth]; }")
        assert style[0] != "none" and style[1] != "0px", style
        # Phone width: nothing on the page runs wider than the screen.
        assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), (w, h)


def test_nothing_stored_on_the_device(page, server):
    page.goto(server + "/aoid/corrections/")
    before = page.evaluate("JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage), document.cookie])")
    page.goto(server + "/aoid/corrections/?article=11&floor=29a,29b")
    page.focus("#cfEmail")
    page.hover("#cfEmail")
    after = page.evaluate("JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage), document.cookie])")
    assert after == before
