#!/usr/bin/env node
/*
 * aoid-verify-verse-text.js: the Articles' verse-text check (AOID2 step 423, CODE-AOID2-166).
 *
 * Every anchor verse text in src/_data/apparatusData.json, in every Article and both editions, must be the
 * scripture it names, word for word. The words are compared with the stored scripture text,
 * data-sources/scripture/church_scripture_text.json, read from churchofjesuschrist.org/study/scriptures.
 *
 * For each anchor (biblical and restoration columns), the check reads the Second Edition pair (text, ref) and the
 * First Edition pair (text_first_edition or text, ref_first_edition or ref). The text is split at its ellipses; each
 * piece must appear unbroken, word for word, in the verses the reference names (taken in the reference's own order),
 * and the pieces must come in that order. Words only: case, punctuation, verse numbers and the brackets the Church's
 * text prints are ignored. A changed word, an added word, words from another verse, or a verse left out without an
 * ellipsis all fail.
 *
 * It also fails for a reference it cannot read, a verse missing from the stored text, and an anchor with a reference
 * but no text (or a text but no reference).
 *
 * Exceptions: data-sources/scripture/verse_check_exceptions.json. Each one names the anchor (article, span, column,
 * ref) and holds the exact text it excuses, with its kind (KEEP or WAIT) and a reason. If the anchor's text changes
 * by a single character, the exception no longer applies and the check runs on it again. No patterns, no wildcards.
 *
 * Reads only local files; needs no network. Runs in `npm run prebuild` and as `npm run aoid:verses`.
 * Options (for tests and tools): --apparatus <file> --verses <file> --exceptions <file>
 *   --report <file>: also write every unexcused failure as JSON (article, span, column, index, ref, edition, text, message).
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf(name);
  return i >= 0 ? path.resolve(args[i + 1]) : path.join(ROOT, dflt);
};
const APPARATUS = opt('--apparatus', 'src/_data/apparatusData.json');
const VERSES = opt('--verses', 'data-sources/scripture/church_scripture_text.json');
const EXCEPTIONS = opt('--exceptions', 'data-sources/scripture/verse_check_exceptions.json');
const REPORT = args.includes('--report') ? path.resolve(args[args.indexOf('--report') + 1]) : null;

/* Book names as the apparatus writes them, mapped to the stored text's book names. */
const ALIASES = {
  'Psalm': 'Psalms',
  'D&C': 'Doctrine and Covenants',
  'JS-History': 'Joseph Smith—History',
  'Joseph Smith-History': 'Joseph Smith—History',
  'Joseph Smith-Matthew': 'Joseph Smith—Matthew',
};

/* "Book C:V", "Book C:V–V", "Book C:V, V–V, V", "Book C" (whole chapter); a spaced em dash ends the reference
   ("D&C 20:77 — sacrament prayer in full"). Returns { book, chapter, verses: [n, ...] | null } or throws. */
function parseRef(ref) {
  let r = String(ref).trim().split(/\s+—\s+/)[0].replace(/–/g, '-');
  const m = r.match(/^(.+?)\s+(\d+)(?::(.+))?$/);
  if (!m) throw new Error('unreadable reference');
  const book = ALIASES[m[1]] || m[1];
  const chapter = Number(m[2]);
  if (m[3] === undefined) return { book, chapter, verses: null };
  const verses = [];
  for (const part of m[3].split(',')) {
    const mm = part.trim().match(/^(\d+)(?:-(\d+))?$/);
    if (!mm) throw new Error('unreadable verse list');
    const a = Number(mm[1]);
    const b = Number(mm[2] || mm[1]);
    if (b < a) throw new Error('backwards verse range');
    for (let v = a; v <= b; v++) verses.push(v);
  }
  return { book, chapter, verses };
}

/* Words only: lower case; apostrophes dropped inside words; every other non-letter (punctuation, dashes, brackets)
   a word break; tokens made only of digits (verse numbers) dropped. */
function words(s) {
  return String(s)
    .normalize('NFC')
    .toLowerCase()
    .replace(/['‘’ʼ]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(' ')
    .filter((w) => w && !/^\p{N}+$/u.test(w));
}

const pieces = (text) => String(text).split(/…|\.\s*\.\s*\./).map(words).filter((p) => p.length);

function indexOfRun(hay, needle, from) {
  outer: for (let i = from; i + needle.length <= hay.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

/* Longest leading run of the piece found anywhere at or after `from`: used to say where a piece goes wrong. */
function longestPrefix(hay, needle, from) {
  let best = 0;
  for (let i = from; i < hay.length; i++) {
    let k = 0;
    while (k < needle.length && i + k < hay.length && hay[i + k] === needle[k]) k++;
    if (k > best) best = k;
  }
  return best;
}

function main() {
  const apparatus = JSON.parse(fs.readFileSync(APPARATUS, 'utf8'));
  const stored = JSON.parse(fs.readFileSync(VERSES, 'utf8'));
  const exceptions = JSON.parse(fs.readFileSync(EXCEPTIONS, 'utf8')).exceptions || [];
  const books = stored.books;

  const problems = [];
  const failures = [];
  for (const x of exceptions) {
    if (!['KEEP', 'WAIT'].includes(x.kind) || !x.reason || typeof x.text !== 'string' || !x.article || !x.span || !x.column || !x.ref) {
      problems.push('exception file: every exception needs kind KEEP or WAIT, article, span, column, ref, the exact text, and a reason: ' + JSON.stringify(x).slice(0, 200));
    }
  }
  const excused = { KEEP: 0, WAIT: 0 };
  const used = new Set();
  let checked = 0;

  const verseText = (book, chapter, v) => {
    const b = books[book];
    const c = b && b[String(chapter)];
    return c && c.verses ? c.verses[String(v)] : undefined;
  };

  for (const [article, spans] of Object.entries(apparatus)) {
    for (const [span, s] of Object.entries(spans)) {
      for (const column of ['biblical', 'restoration']) {
        (s[column] || []).forEach((a, i) => {
          const pairs = [['Second Edition', a.text, a.ref]];
          const feText = a.text_first_edition !== undefined ? a.text_first_edition : a.text;
          const feRef = a.ref_first_edition !== undefined ? a.ref_first_edition : a.ref;
          if (feText !== a.text || feRef !== a.ref) pairs.push(['First Edition', feText, feRef]);
          for (const [edition, text, ref] of pairs) {
            checked++;
            const where = `${article} ${span} ${column}[${i}] ${ref} (${edition})`;
            const fail = (msg) => {
              const x = exceptions.find((e) => e.article === article && e.span === span && e.column === column && e.ref === ref && e.text === text);
              if (x) {
                if (!used.has(x)) { excused[x.kind] = (excused[x.kind] || 0) + 1; used.add(x); }
                return;
              }
              problems.push(`${where}\n    ${msg}`);
              failures.push({ article, span, column, index: i, ref, edition, text, message: msg });
            };
            if (!ref || !String(ref).trim()) { if (text && String(text).trim()) fail('text with no reference'); continue; }
            if (!text || !String(text).trim()) { fail('reference with no text'); continue; }
            let p;
            try { p = parseRef(ref); } catch (e) { fail(`cannot read the reference: ${e.message}`); continue; }
            const ch = books[p.book] && books[p.book][String(p.chapter)];
            if (!ch) { fail(`${p.book} ${p.chapter} is not in the stored scripture text`); continue; }
            const vs = p.verses || Object.keys(ch.verses).map(Number).sort((x, y) => x - y);
            const missing = vs.filter((v) => verseText(p.book, p.chapter, v) === undefined);
            if (missing.length) { fail(`verse(s) ${missing.join(', ')} of ${p.book} ${p.chapter} not in the stored scripture text`); continue; }
            const storedText = vs.map((v) => verseText(p.book, p.chapter, v)).join(' ');
            const hay = words(storedText);
            let from = 0;
            for (const piece of pieces(text)) {
              const at = indexOfRun(hay, piece, from);
              if (at < 0) {
                const k = longestPrefix(hay, piece, from);
                const inAll = indexOfRun(hay, piece, 0) >= 0;
                fail(
                  (inAll ? 'piece out of order' : `piece differs from the stored text after ${k} matching word(s), at "${piece.slice(k, k + 6).join(' ')}"`) +
                  `\n    shown:  ${piece.join(' ')}` +
                  `\n    stored: ${storedText}`
                );
                break;
              }
              from = at + piece.length;
            }
          }
        });
      }
    }
  }

  const unused = exceptions.filter((x) => !used.has(x));
  if (REPORT) fs.writeFileSync(REPORT, JSON.stringify(failures, null, 1) + '\n', 'utf8');
  if (problems.length) {
    console.error(`aoid-verify-verse-text FAILED: ${problems.length} verse text(s) differ from the stored scripture text\n  ` + problems.join('\n  '));
    console.error(`(excused: ${excused.KEEP} KEEP, ${excused.WAIT} WAIT; stored text: ${path.relative(ROOT, VERSES)})`);
    process.exit(1);
  }
  console.log(`aoid-verify-verse-text ok: ${checked} anchor verse texts match the stored scripture text; excused ${excused.KEEP} KEEP and ${excused.WAIT} WAIT (${path.relative(ROOT, EXCEPTIONS)})`);
  if (unused.length) {
    console.log(`  note: ${unused.length} exception(s) no longer needed (the text now matches or has changed): ` + unused.map((x) => `${x.article} ${x.span} ${x.ref}`).join('; '));
  }
}

main();
