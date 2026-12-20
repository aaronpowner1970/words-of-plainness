# Data Layer — Rules and Traps

Loads when Claude Code works in `src/_data/`. This directory is the site's
structured-data and governance layer. Two things here can silently ship stale
content; both are below.

## operational-state.yaml IS the current-state source of truth
Phase, active workstreams, blockers, pipeline health, milestones, and the
governance-document index all live here. Project-knowledge documents (the February
architecture doc, older handoffs) drift and must not be trusted for current state.

**Anti-drift rule:** when a session changes phase, deployment status, or blockers,
update this file in the same session. A stale state file is worse than none,
because it gets obeyed. `chapter-status.yaml` and `infrastructure.yaml` are the
companion YAML files in the same governance layer.

## apparatusData.json is the source of record (no builder)

`apparatusData.json` holds every Article's apparatus (A01–A14, with the First and Second Edition marker fields) and is edited directly; nothing generates it. `apparatusShown.js` reads it (`require('./apparatusData.json')`) and derives the apparatus for each edition, which `/articles/apparatus.json` and the film and chat pages carry. The YAML loaders `apparatusData.js` and `articles_apparatus.js` were retired at AOID2 step 244 (CODE-AOID2-154): their YAML directory no longer existed, they returned `{}` on every build, and no page read their output. Do not bring back a regenerate-from-YAML step: the loader knew only A01–A13 and emitted none of the edition marker fields, so regenerating would lose A14 and every `*_first_edition` / `second_edition` value. After editing the JSON, run `npm run aoid:floors` and the `scripts/aoid_tests` suite, and verify the deployed `/articles/` page after push.

An anchor's verse text is copied from the stored scripture text, `data-sources/scripture/church_scripture_text.json`, never written from memory; a new reference needs its verses added there first, read from the Church's page (churchofjesuschrist.org/study/scriptures) with its address and the date read. `npm run aoid:verses` (also run by `npm run build`) fails when a shown verse differs from that text; its only exceptions are in `data-sources/scripture/verse_check_exceptions.json`.

## creation_citations.json is compact single-line JSON
The 135-span creation apparatus (`/creation/`) reads `creation_citations.json`,
which is intentionally stored as compact single-line JSON. Preserve that format on
any edit — don't pretty-print it.

## Unicode discipline (all data files)
Literal Unicode throughout (— – " " ' † ‡ ¶). Never escape to `\u2014` etc. YAML
serialization for apparatus-style data: `allow_unicode=True`, `sort_keys=False`,
`default_flow_style=False`, `width=10**9`. Double-backslash `\\uXXXX` on disk is the
failure mode.

## Other data files (reference)
- `navigation.json`, `site.json` — site chrome and metadata.
- `scriptures.json`, `themes.json`, `chapterThemes.json`, `articleThemes.json` —
  content indexes.
- `timestamps/` — per-chapter audio sync JSON (keyed by `chapterId`).
- `concerts/`, `concertList.js`, `ministryMusic.json` — music/concert data.

## sjn/ (Seeking Jesus of Nazareth) is pipeline output — never hand-edit
`src/_data/sjn/*.json` is emitted by `scripts/sjn-build-data.py` from the controlled
workbook in `data-sources/sjn/`. `scripts/sjn-verify-data.js` runs as `npm prebuild`
and fails the build if any file was edited after the run, if the run was not LIVE,
or if any BLOCK rule failed. To change the data: update the workbook (author-owned),
run `npm run sjn:pipeline` (about four minutes; needs Playwright chromium), commit
the workbook copy and `src/_data/sjn/` together. There is no override layer: a
phrase or locator the live source does not confirm is a workbook fix, and the
pipeline reports it in `meta.json` (rules, dropped_sources).
