"""
convert-study-narration-timestamps.py  (CODE-AOID2-145, AOID2 step 337)

Builds the Format C timestamp JSON that js/audio-sync.js reads
("p{N}": block start in seconds, "s{N}": block index of sentence N) for a
study page narrated from ElevenLabs character alignments, starting with
Broken Vessels (/studies/broken-vessels/).

WHY NOT convert-to-sentence-timestamps.py
==========================================
That script is hard-wired to Chapter 9 (its paths, CHUNKS list and
PARAGRAPH_MAP are constants), finds sentences by fuzzy search in the chapter
markdown, and rescales every chunk proportionally to absorb loudnorm drift.
None of that fits here: the chunk offsets in the final file are measured
exactly (0.8 s digital-silence joins), the spoken text per block already
exists as a script (script_blocks.tsv / sentences.tsv, built from the page's
own block index), and the Eleven v3 audio tags ([pause], [long pause],
[short pause]) must be removed from the alignment stream, with their times,
before any text comparison (AOID2 Broken Vessels ruling item 10).

HOW IT WORKS
============
1. For each chunk in chunk_offsets (chunk, take, offset_s, duration_s), load
   the alignment JSON of the take actually used in the final file, drop the
   characters of every audio tag, and add offset_s to each start time
   (file time = offset_s + chunk time).
2. Concatenate the chunks into one character stream and collapse whitespace
   runs to one space (keeping each kept character's time).
3. Walk the script in order — the unindexed preamble ("pre"), then every
   spoken block — and require the stream to read exactly that block's spoken
   text at the cursor. A block's time is the start time of its first spoken
   character. Sentences are located the same way inside their block.
4. Write p{N} for each spoken block up to --last-block, and s{G} = N for every
   sentence G of those blocks. Unspoken blocks, and blocks after
   --last-block, get no entry. The preamble gets none.
5. Check: times strictly increase in block order, lie inside the MP3's
   duration, and every entry falls on its block's first character.
   A sidecar TSV with every sentence's start time is written for future
   sentence-level sync (it is not read by the site).

USAGE
=====
  python tools/convert-study-narration-timestamps.py \
      --inputs  C:/Users/aaron/Documents/wop-scratch/bv_narration_20261127 \
      --out     src/_data/timestamps/study-broken-vessels.json \
      --sidecar C:/Users/aaron/Documents/wop-scratch/bv_narration_20261127/code_aoid2_145/sentence_times.tsv \
      --last-block 91

The inputs folder is read only. Alignment files per take are resolved as
v3_final/<take>.mp3.alignment.json, then v3_audio/<take>.mp3.alignment.json.
"""
import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

TAG_RE = re.compile(r"\[(?:short |long )?pause\]")


def read_tsv(path):
    lines = Path(path).read_text(encoding="utf-8").splitlines()
    head = lines[0].split("\t")
    return [dict(zip(head, l.split("\t"))) for l in lines[1:] if l]


def alignment_for(inputs, take):
    for sub in ("v3_final", "v3_audio"):
        p = inputs / sub / f"{take}.mp3.alignment.json"
        if p.is_file():
            return p
    raise FileNotFoundError(f"no alignment for take {take}")


def ffprobe_duration(path):
    r = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration",
                        "-of", "default=nw=1:nk=1", str(path)], capture_output=True, text=True)
    return float(r.stdout.strip())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--inputs", required=True)
    ap.add_argument("--offsets", default="v3_final/chunk_offsets_v3.tsv")
    ap.add_argument("--mp3", default="v3_final/AP_Broken_Vessels.mp3")
    ap.add_argument("--out", required=True)
    ap.add_argument("--sidecar")
    ap.add_argument("--last-block", type=int, required=True)
    a = ap.parse_args()
    sys.stdout.reconfigure(encoding="utf-8")

    inputs = Path(a.inputs)
    duration = ffprobe_duration(inputs / a.mp3)

    # 1-2. one tag-free character stream in file time, whitespace collapsed
    chars, times = [], []
    for row in read_tsv(inputs / a.offsets):
        off = float(row["offset_s"])
        al = json.loads(alignment_for(inputs, row["take"]).read_text(encoding="utf-8"))
        cs, st = al["characters"], al["character_start_times_seconds"]
        s = "".join(cs)
        drop = set()
        for m in TAG_RE.finditer(s):
            drop.update(range(m.start(), m.end()))
        if chars:
            chars.append(" "); times.append(None)          # chunk join
        for i, ch in enumerate(cs):
            if i in drop:
                continue
            if ch.isspace():
                if chars and chars[-1] == " ":
                    continue
                chars.append(" "); times.append(None)
            else:
                chars.append(ch); times.append(off + st[i])
    stream = "".join(chars)

    # 3. walk the script
    blocks = read_tsv(inputs / "script_blocks.tsv")
    sentences = read_tsv(inputs / "sentences.tsv")
    sents_by_block = {}
    for r in sentences:
        sents_by_block.setdefault(r["block_index"], []).append(r)

    def ws(t):
        return re.sub(r"\s+", " ", t).strip()

    cur = 0
    p, s, side = {}, {}, []
    for b in blocks:
        key, text = b["block_index"], ws(b["spoken_text"])
        if key != "pre" and int(key) > a.last_block:
            break                                   # the recording ends here
        while cur < len(stream) and stream[cur] == " ":
            cur += 1
        if stream[cur:cur + len(text)] != text:
            raise SystemExit(f"block {key}: stream does not read the script at {cur}:\n"
                             f"  stream: {stream[cur:cur + 80]!r}\n  script: {text[:80]!r}")
        bstart = times[cur]
        # sentences inside the block
        scur = cur
        for r in sents_by_block.get(key, []):
            st = ws(r["spoken_sentence"])
            while stream[scur] == " ":
                scur += 1
            if stream[scur:scur + len(st)] != st:
                raise SystemExit(f"sentence {r['global_sentence_index']} not at its place in block {key}")
            side.append((r["global_sentence_index"], key, round(times[scur], 3), st[:60]))
            scur += len(st)
        if scur != cur + len(text):
            raise SystemExit(f"block {key}: sentences do not tile the block")
        if key != "pre" and int(key) <= a.last_block:
            n = int(key)
            p[n] = round(bstart, 3)
            for r in sents_by_block.get(key, []):
                s[int(r["global_sentence_index"])] = n
        cur += len(text)

    # 5. checks
    if stream[cur:].strip():
        raise SystemExit(f"audio continues past block {a.last_block}: {stream[cur:cur + 80]!r}")
    order = sorted(p)
    vals = [p[k] for k in order]
    assert all(x < y for x, y in zip(vals, vals[1:])), "block times do not strictly increase"
    assert vals[0] >= 0 and vals[-1] < duration, "a block time lies outside the MP3"
    assert max(p) == a.last_block, f"last timed block is {max(p)}, expected {a.last_block}"

    out = {f"p{k}": p[k] for k in order}
    out.update({f"s{k}": s[k] for k in sorted(s)})
    Path(a.out).write_text(json.dumps(out, indent=2) + "\n", encoding="utf-8", newline="\n")
    if a.sidecar:
        lines = ["sentence\tblock\tstart_s\tfirst_60"] + ["\t".join(map(str, r)) for r in side]
        Path(a.sidecar).write_text("\n".join(lines) + "\n", encoding="utf-8")

    print(f"MP3 duration {duration:.3f} s; stream {len(stream)} chars")
    print(f"p entries: {len(p)} (blocks {order[0]}..{order[-1]}); s entries: {len(s)} "
          f"(sentences {min(s)}..{max(s)})")
    print(f"first block p{order[0]} = {vals[0]}; last block p{order[-1]} = {vals[-1]}")
    unspoken = [n for n in range(0, a.last_block + 1) if n not in p]
    print(f"blocks 0..{a.last_block} with no entry (unspoken): {unspoken}")
    print(f"wrote {a.out}")


if __name__ == "__main__":
    main()
