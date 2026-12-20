"""Tests for scripts/aoid-verify-verse-text.js (the Articles verse-text check, AOID2 step 423, CODE-AOID2-166).

The check compares every anchor verse text in src/_data/apparatusData.json with the stored scripture text,
data-sources/scripture/church_scripture_text.json. These tests run it on the real files (which must pass) and on
copies of the apparatus with one planted error each, written under pytest's tmp_path. The real apparatusData.json,
the stored scripture text and the exceptions file are never written.

Run: python -m pytest scripts/aoid_tests
"""
import copy
import hashlib
import json
import subprocess
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
SCRIPT = REPO / "scripts" / "aoid-verify-verse-text.js"
APPARATUS = REPO / "src" / "_data" / "apparatusData.json"
VERSES = REPO / "data-sources" / "scripture" / "church_scripture_text.json"
EXCEPTIONS = REPO / "data-sources" / "scripture" / "verse_check_exceptions.json"

# Article 10 s20, Restoration Witness: 3 Nephi 11:28-30, the passage whose invented wording began this step.
A, S, COL, REF = "A10", "s20", "restoration", "3 Nephi 11:28–30"

# The wording the panel showed before step 423 (from apparatusData.json at the starting HEAD, 9505ce1).
ORIGINAL_3NE_11_28_30 = (
    "And I give unto you a commandment that ye shall not contend with one another, neither against the church, nor "
    "shall ye contend with one another concerning the points of my doctrine, as hitherto has been done. Verily, "
    "verily, I say unto you, he that hath the spirit of contention is not of me, but is of the devil, who is the "
    "father of contention, and he stirreth up the hearts of men to contend with anger, one with another. Behold, "
    "this is not my doctrine, to stir up the hearts of men with anger, one against another; but this is my "
    "doctrine, that such things should be done away."
)


def sha(p):
    return hashlib.sha256(Path(p).read_bytes()).hexdigest()


def real():
    return json.loads(APPARATUS.read_text(encoding="utf-8"))


def stored(book, chapter, verse):
    return json.loads(VERSES.read_text(encoding="utf-8"))["books"][book][str(chapter)]["verses"][str(verse)]


def anchor(data, a=A, s=S, col=COL, ref=REF):
    hits = [x for x in data[a][s][col] if x["ref"] == ref]
    assert len(hits) == 1
    return hits[0]


def run(tmp_path=None, data=None, exceptions=None):
    """Run the check (on a copy of the apparatus when `data` is given); return (code, stdout + stderr)."""
    cmd = ["node", str(SCRIPT)]
    if data is not None:
        p = tmp_path / "apparatus.json"
        p.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        cmd += ["--apparatus", str(p)]
    if exceptions is not None:
        p = tmp_path / "exceptions.json"
        p.write_text(json.dumps(exceptions, ensure_ascii=False), encoding="utf-8")
        cmd += ["--exceptions", str(p)]
    before = (sha(APPARATUS), sha(VERSES), sha(EXCEPTIONS))
    r = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8")
    assert (sha(APPARATUS), sha(VERSES), sha(EXCEPTIONS)) == before, "the real files must never be written"
    return r.returncode, r.stdout + r.stderr


def planted(tmp_path, text=None, ref=None):
    data = real()
    x = anchor(data)
    if text is not None:
        x["text"] = text
    if ref is not None:
        x["ref"] = ref
    return run(tmp_path, data)


# --- the real data -------------------------------------------------------------------------------------------

def test_real_data_passes_and_reports_exceptions():
    code, out = run()
    assert code == 0, out
    ex = json.loads(EXCEPTIONS.read_text(encoding="utf-8"))["exceptions"]
    keep = sum(1 for x in ex if x["kind"] == "KEEP")
    wait = sum(1 for x in ex if x["kind"] == "WAIT")
    assert f"excused {keep} KEEP and {wait} WAIT" in out, out


def test_corrected_3_nephi_11_28_30_is_the_stored_text():
    text = anchor(real())["text"]
    assert text == " ".join(stored("3 Nephi", 11, v) for v in (28, 29, 30))


def test_real_exceptions_file_is_empty():
    ex = json.loads(EXCEPTIONS.read_text(encoding="utf-8"))["exceptions"]
    assert ex == [], (
        "data-sources/scripture/verse_check_exceptions.json must hold no exceptions (AOID2 step 427). "
        "A new exception needs Aaron's ruling before it is added; otherwise correct the verse text from the stored "
        "scripture text. Found: " + ", ".join(f"{x.get('article')} {x.get('span')} {x.get('ref')}" for x in ex)
    )


def test_exceptions_have_reasons_and_exact_texts():
    ex = json.loads(EXCEPTIONS.read_text(encoding="utf-8"))["exceptions"]
    data = real()
    for x in ex:
        assert x["kind"] in ("KEEP", "WAIT") and x["reason"].strip()
        a = [y for y in data[x["article"]][x["span"]][x["column"]] if y["ref"] == x["ref"]]
        assert any(y["text"] == x["text"] or y.get("text_first_edition") == x["text"] for y in a), x
        for ch in "*?":
            assert ch not in x["ref"]


# --- planted errors, each in a copy ----------------------------------------------------------------------------

def assert_fails(code, out, ref=REF):
    assert code == 1, out
    assert "FAILED" in out and A in out and S in out and ref in out, out


def test_original_wording_fails(tmp_path):
    code, out = planted(tmp_path, text=ORIGINAL_3NE_11_28_30)
    assert_fails(code, out)
    assert "and i give unto you a commandment" in out


def test_one_changed_word_fails(tmp_path):
    text = anchor(real())["text"].replace("disputations", "contentions", 1)
    code, out = planted(tmp_path, text=text)
    assert_fails(code, out)
    assert '"contentions' in out


def test_one_added_word_fails(tmp_path):
    text = anchor(real())["text"].replace("For verily, verily", "For verily, verily, truly", 1)
    code, out = planted(tmp_path, text=text)
    assert_fails(code, out)


def test_dropped_verse_without_ellipsis_fails(tmp_path):
    text = stored("3 Nephi", 11, 28) + " " + stored("3 Nephi", 11, 30)
    code, out = planted(tmp_path, text=text)
    assert_fails(code, out)


def test_dropped_verse_with_ellipsis_passes(tmp_path):
    text = stored("3 Nephi", 11, 28) + "... " + stored("3 Nephi", 11, 30)
    code, out = planted(tmp_path, text=text)
    assert code == 0, out


def test_words_from_a_neighbouring_verse_fail(tmp_path):
    # the text still runs through verse 30, but the reference now names only 28-29
    code, out = planted(tmp_path, ref="3 Nephi 11:28–29")
    assert_fails(code, out, ref="3 Nephi 11:28–29")


def test_pieces_out_of_order_fail(tmp_path):
    text = stored("3 Nephi", 11, 30) + "... " + stored("3 Nephi", 11, 28)
    code, out = planted(tmp_path, text=text)
    assert_fails(code, out)
    assert "out of order" in out


def test_edited_excused_text_fails(tmp_path):
    # The real exceptions file is empty (step 427), so this plants both a wrong text and its exception, in copies.
    data = real()
    y = anchor(data)
    y["text"] = ORIGINAL_3NE_11_28_30
    x = {"kind": "WAIT", "article": A, "span": S, "column": COL, "ref": REF,
         "reason": "planted by this test", "text": ORIGINAL_3NE_11_28_30}
    ex = {"exceptions": [x]}
    # the excused text passes as it stands ...
    code, out = run(tmp_path, data, exceptions=ex)
    assert code == 0, out
    assert "excused 0 KEEP and 1 WAIT" in out, out
    # ... and one character more brings the check back on it
    y["text"] = x["text"].rstrip(".") + "!"
    code, out = run(tmp_path, data, exceptions=ex)
    assert code == 1, out
    assert x["article"] in out and x["ref"] in out, out


def test_case_punctuation_brackets_and_verse_numbers_are_ignored(tmp_path):
    t = anchor(real())["text"]
    text = "28 " + t.upper().replace(",", "").replace(";", ":").replace("disputations among you", "[disputations] among you", 1)
    code, out = planted(tmp_path, text=text)
    assert code == 0, out


def test_unreadable_reference_fails(tmp_path):
    code, out = planted(tmp_path, ref="3 Nephi eleven")
    assert code == 1 and "cannot read the reference" in out, out


def test_verse_missing_from_stored_text_fails(tmp_path):
    code, out = planted(tmp_path, ref="3 Nephi 11:28–31")
    assert code == 1 and "not in the stored scripture text" in out, out


def test_reference_with_no_text_fails(tmp_path):
    code, out = planted(tmp_path, text="")
    assert code == 1 and "reference with no text" in out, out


def test_first_edition_text_is_checked(tmp_path):
    data = real()
    x = anchor(data)
    x["text_first_edition"] = x["text"].replace("disputations", "contentions", 1)
    code, out = run(tmp_path, data)
    assert code == 1 and "First Edition" in out, out
