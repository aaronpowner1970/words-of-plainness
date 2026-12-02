"""Tests for AOID2 step 209 (CODE-AOID2-116): the Broken Vessels study, section "The Doctrine and the Ministry"
(id="doctrine-and-ministry"), corrected to the wording Aaron approved on 9 Nov 2026 (CHAT-AOID2-114a, option 1;
AOID2 step 208).

Paragraph 1 names Article 10 by its title, "Of Living by Grace". Paragraph 2 is replaced whole: Article 8 is
"Of Fellow Believers", Article 9 "Of Finding Our Way" takes the place of the non-existent "Article 12, Of the
Restoration", and "Of Covenants and Commitments" is Article 11, not Article 13. Articles 2-13 carry the same numbers
in both editions, so the page reads the same with the Second Edition switch OFF and ON.

Run: python -m pytest scripts/aoid_tests/test_step209.py
"""
import os
import re
import subprocess
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
SRC = REPO / "src" / "pages" / "studies" / "broken-vessels.njk"
PAGE = "studies/broken-vessels/index.html"

# Copied from src/pages/studies/broken-vessels.njk, section "The Doctrine and the Ministry", not retyped: the wording
# approved in AOID2 step 318 (WoP_AOID2_Step318_BrokenVessels_ApprovedWording_20261124.md) and committed in b1c0695
# (AOID2 step 319, CODE-AOID2-130). fb0565c (step 330) and a8ec2b0 (step 332) left this section unchanged.
# Step 318 gates one clause of paragraph 2 by the Second Edition switch, so the source, the OFF build and the ON
# build each carry their own form of it.
P2_HEAD = "The doctrine reaches into other Articles as well. <em>Of Jesus Christ</em> proclaims Him &ldquo;the one perfect vessel in whom the will of God has been made flesh,&rdquo; and every cracked vessel in these pages is measured against that one. <em>Of Salvation</em> claims no right to sit upon the throne of Christ, &ldquo;judging no soul to be saved or condemned in His place&rdquo;; the discipline of this doctrine extends that refusal to whole peoples. <em>Of Fellow Believers</em> holds every soul who comes to Christ as family &ldquo;whether or not ours has treated them rightly"
P2_ON = ",&rdquo; and with the apostle it does not forsake the assembling of ourselves together;"
P2_OFF = "&rdquo;;"
P2_TAIL = " this essay shows how a wounded disciple can keep that word. <em>Of Finding Our Way</em> holds that the disciple's walk needs no approval beyond the approval of Christ Himself, and this essay's account of spiritual sovereignty guards that principle against its counterfeit. <em>Of Living by Grace</em> calls the Christian life &ldquo;a walk, a maturing, a becoming,&rdquo; and the arc traced in the addendum is that becoming at the scale of a church. <em>Of Covenants and Commitments</em> names the disciple's covenant relationship with God Himself rather than with any structure that claims Him. And <em>Of Our Confidence</em> proclaims a gospel &ldquo;for the flawed, the weary, the wounded, and the searching&rdquo;&mdash;the readers this essay was written for."
APPROVED_P2 = {
    "source": P2_HEAD + "{% if aoidSecondEdition.on %}" + P2_ON + "{% else %}" + P2_OFF + "{% endif %}" + P2_TAIL,
    "off": P2_HEAD + P2_OFF + P2_TAIL,
    "on": P2_HEAD + P2_ON + P2_TAIL,
}
P1_TITLE = "the Article <em>Of God's Word</em>"
GONE = ("Of the Restoration", "Of Our Fellow Believers", "Article 13, <em>Of Covenants")


def build(out, on):
    env = {k: v for k, v in os.environ.items() if k not in ("WOP_AOID2_SECOND_EDITION", "WOP_AOID2_BUILD_REVIEW")}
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


def section(html):
    start = html.index('id="doctrine-and-ministry"')
    return html[start:html.index("</section>", start)]


def strip_sync_hooks(sec):
    # Ruling AOID2-BV-TEST209-SYNC-ATTRS option 1 (AOID2 step 337, CODE-AOID2-146): the read-along sync transform
    # adds data-paragraph="N" and a leading "sync-para " in the class to each indexed block. Remove those two hooks,
    # and nothing else, so the approved wording below is still pinned character for character.
    sec = re.sub(r' data-paragraph="\d+"', "", sec)
    return sec.replace('class="sync-para ', 'class="')


def check(html, form):
    sec = strip_sync_hooks(section(html))
    assert '<p class="study-prose">' + APPROVED_P2[form] + "</p>" in sec
    assert P1_TITLE + "," in sec
    assert "<em>Living by Grace</em>" not in sec
    for gone in GONE:
        assert gone not in html, gone


def test_source_carries_the_approved_wording():
    check(SRC.read_text(encoding="utf-8"), "source")


def test_built_page_off(site_off):
    check((site_off / PAGE).read_text(encoding="utf-8"), "off")


def test_built_page_on(site_on):
    check((site_on / PAGE).read_text(encoding="utf-8"), "on")
