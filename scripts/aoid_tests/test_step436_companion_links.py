"""Tests for AOID2 step 436 (CODE-AOID2-169): the companion links' panel entries and footnote markers.

Approved file: wop-scratch/WoP_AOID2_CompanionFootnotes_APPROVED_20261221.md ("Marker usability", items 1 and 2).
The panel entries live in src/_data/apparatusData.json. New entries carry `second_edition: true` (A14, which is
Second Edition only and embedded raw, carries no marker). The two entries that already existed keep their First
Edition values in `label_first_edition` / `title_first_edition` / `href_first_edition` (the last is new at this
step, handled in src/_data/apparatusShown.js exactly as `title_first_edition`). With the switch OFF none of this
reaches the page; with it ON every listed span's panel names its companion reading, and no marker field is embedded.

Run: python -m pytest scripts/aoid_tests
"""
import json
import os
import re
import subprocess
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
DATA = json.loads((REPO / "src" / "_data" / "apparatusData.json").read_text(encoding="utf-8"))
HOST = "https://www.wordsofplainness.org"
MARKERS = {"second_edition", "first_edition_only", "label_first_edition", "title_first_edition", "href_first_edition",
           "text_first_edition", "panel_comment_first_edition", "comment_first_edition", "ref_first_edition"}

# span -> (label, title, path), as the approved file's Part 1 rows 1-10 word the footnotes, and Of Fellow Believers s10
ENTRIES = {
    ("A06", "s8"): ("See companion essay", 'Merognosticism — A Plain Confession of Partial Knowing ("What It Is Not")', "/studies/merognosticism/#what-it-is-not"),
    ("A14", "s7"): ("See companion study", 'The Sermon on the Mount — A Discipleship Study Pathway ("Love of Enemies")', "/studies/sermon-on-the-mount/#love-of-enemies"),
    ("A09", "s19"): ("See companion essay", 'Broken Vessels — Universal Fallibility and the Reach of Grace ("Spiritual Sovereignty")', "/studies/broken-vessels/#spiritual-sovereignty"),
    ("A09", "s20"): ("See companion study", 'Treasures of Truth in Earthen Vessels ("The Guardrail: The Map and the Compass")', "/studies/treasures-of-truth-in-earthen-vessels/#the-guardrail"),
    ("A08", "s21"): ("See companion essay", 'Broken Vessels — Universal Fallibility and the Reach of Grace ("No Vessel Spared, No Polity Exempt")', "/studies/broken-vessels/#flee-harm-not-fellowship"),
    ("A11", "s11"): ("See companion study", 'The Sermon on the Mount — A Discipleship Study Pathway ("The Wise and Foolish Builders")', "/studies/sermon-on-the-mount/#wise-and-foolish-builders"),
    ("A10", "s4"): ("See companion study", 'The Sermon on the Mount — A Discipleship Study Pathway ("The Higher Law", its closing paragraph)', "/studies/sermon-on-the-mount/#grace-and-the-higher-law"),
    ("A04", "s7"): ("See companion essay", 'Broken Vessels — Universal Fallibility and the Reach of Grace ("Why God Chooses Cracked Vessels")', "/studies/broken-vessels/#why-god-chooses-cracked"),
    ("A10", "s21"): ("See companion essay", 'Lord, Is It I? — A Call to Repentance ("The Searching")', "/studies/lord-is-it-i/#the-searching"),
    ("A01", "s7"): ("See companion essay", 'Merognosticism — A Plain Confession of Partial Knowing ("The Word")', "/studies/merognosticism/#the-word"),
    ("A08", "s10"): ("See companion study", "Contention, Gatekeeping, and the Reach of Christ", "/studies/contention-and-the-reach-of-christ"),
}
# The First Edition panel keeps these two entries as they were.
FIRST_EDITION = {
    ("A01", "s7"): {"label": "Companion Essay", "title": "Merognosticism — A Plain Confession of Partial Knowing", "href": HOST + "/studies/merognosticism/"},
    ("A08", "s10"): {"label": "See companion study", "title": "Contention and the Reach of Christ", "href": HOST + "/studies/contention-and-the-reach-of-christ"},
}


def shown(on):
    env = {k: v for k, v in os.environ.items() if k != "WOP_AOID2_SECOND_EDITION"}
    if on:
        env["WOP_AOID2_SECOND_EDITION"] = "1"
    p = subprocess.run(
        ["node", "-e", "process.stdout.write(JSON.stringify(require('./src/_data/apparatusShown.js')))"],
        cwd=REPO, env=env, capture_output=True, encoding="utf-8", check=True,
    )
    return json.loads(p.stdout)


def keys_anywhere(o, found=None):
    found = set() if found is None else found
    if isinstance(o, dict):
        for k, v in o.items():
            found.add(k)
            keys_anywhere(v, found)
    elif isinstance(o, list):
        for v in o:
            keys_anywhere(v, found)
    return found


def companions(span):
    return [x for x in span.get("crossref") or [] if "/studies/" in x.get("href", "")]


def test_switch_on_every_listed_span_names_its_companion_reading():
    on = shown(True)
    for (art, sid), (label, title, path) in ENTRIES.items():
        assert companions(on[art][sid]) == [{"label": label, "title": title, "href": HOST + path}], (art, sid)


def test_switch_off_panels_keep_the_first_edition_entries_only():
    off = shown(False)
    assert "A14" not in off
    for (art, sid) in ENTRIES:
        if art == "A14" or (art, sid) in (("A08", "s21"), ("A10", "s21")):
            assert sid not in off.get(art, {}), (art, sid)      # Second Edition spans are not embedded at all
            continue
        assert companions(off[art][sid]) == ([FIRST_EDITION[(art, sid)]] if (art, sid) in FIRST_EDITION else []), (art, sid)


def test_no_marker_field_is_embedded_in_either_edition():
    for on in (False, True):
        assert not keys_anywhere(shown(on)) & MARKERS, f"marker field embedded with switch {'ON' if on else 'OFF'}"


def test_new_entries_are_marked_second_edition_except_in_a14():
    for (art, sid) in ENTRIES:
        if (art, sid) in FIRST_EDITION:
            continue
        (x,) = companions(DATA[art][sid])
        assert x.get("second_edition") is (None if art == "A14" else True), (art, sid)


def test_footnote_markers_link_both_ways_in_the_article_includes():
    pairs = []
    for f in sorted((REPO / "src" / "_includes" / "aoid").glob("a*.njk")):
        t = f.read_text(encoding="utf-8")
        for fid in re.findall(r'<sup><a href="#([a-z0-9-]+)" id="\1ref" class="article-fnmark" aria-label="Footnote">[†‡§]</a></sup>', t):
            assert t.count(f'id="{fid}"') == 1, (f.name, fid)
            assert f'<a href="#{fid}ref" aria-label="Back to the text">↩</a>' in t, (f.name, fid)
            pairs.append(fid)
    for fid in ("a01-fn", "a02-fn", "a04-fn", "a06-fn", "a08-fn", "a08-fn2", "a08-fn3", "a09-fn", "a09-fn2", "a10-fn", "a10-fn2", "a11-fn", "a11-fn2", "a14-fn"):
        assert fid in pairs, fid
