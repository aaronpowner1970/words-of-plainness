/* ============================================================
   AOID2 READER CORRECTIONS PAGE, BY EMAIL  (CODE-AOID2-165, step 421;
   first built as a form by CODE-AOID2-47, pathway step 88)

   Template name:  aoidCorrections
   Feeds src/pages/aoid-corrections.njk (the page at /aoid/corrections/) and the
   "Has your church's text been misread or missed? Tell us." links on the Article
   Disclosure and Record tabs, on both disclosure pages and on the Living Tree.
   Exists only when the Second Edition switch is ON (src/_data/aoidSecondEdition.js);
   with it OFF this module is { on: false } and nothing here reaches a page.

   Ruling SITE-CONTACT-NO-EMAIL option 1 (21 Nov 2026) sent contact to email: the page
   gives the address and a mailto link, and nothing the reader does on it is sent to a
   server or stored on the device.

   Every reader-facing word comes from the approved wording, read at build time and
   never retyped: data-sources/aoid/second-edition/ holds a byte-identical copy of
   wop-scratch/WoP_AOID2_CorrectionsPage_Email_Wording_APPROVED_20261219.md
   (Part 1 the page, Part 2 the email, Part 3 the link text). Part 4 (a Privacy page
   sentence) is not read here. The step 88 form wording stays in the same folder as a
   record; nothing reads it.

   Pre-fill query parameters (line 4 of the email, "The teaching I am writing about:"):
     article  the displayed Article number, 1 to 13
     floor    one or more floor-item ids of that Article, comma-separated
              (for example A2-F1 or 29a,29b); an id the Article does not hold is ignored
   ============================================================ */

const fs = require('fs');
const path = require('path');
const { on } = require('./aoidSecondEdition.js');

const WORDING = 'data-sources/aoid/second-edition/WoP_AOID2_CorrectionsPage_Email_Wording_APPROVED_20261219.md';
const PAGE = '/aoid/corrections/';

if (!on) module.exports = { on: false };
else {
  const fail = (m) => { throw new Error('corrections page: ' + m); };
  const all = fs.readFileSync(path.join(process.cwd(), WORDING), 'utf8').replace(/\r\n/g, '\n').split('\n');

  const partAt = (n) => all.findIndex((l) => new RegExp('^## Part ' + n + '\\b').test(l));
  const [p1, p2, p3, p4] = [1, 2, 3, 4].map(partAt);
  if (!(p1 > 0 && p2 > p1 && p3 > p2 && p4 > p3)) fail('Parts 1 to 4 not found in order in the approved wording');
  const part1 = all.slice(p1 + 1, p2);
  const part2 = all.slice(p2 + 1, p3);
  const part3 = all.slice(p3 + 1, p4);

  // The text after a label on a line of its own, exactly once in the given lines.
  const one = (lines, re, what) => {
    const m = lines.map((l) => l.match(re)).filter(Boolean);
    if (m.length !== 1) fail('expected exactly one ' + what + ', found ' + m.length);
    return m[0][1];
  };

  // ---- The address ----------------------------------------------------------------------
  const address = one(all.slice(0, p1), /^.*Address given by Aaron: ([^\s@]+@[^\s@]+?)\.$/, 'address line');
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  // ---- Part 2: the email the address opens ----------------------------------------------
  const subject = one(part2, /^Subject: (.+)$/, 'subject');
  const bi = part2.findIndex((l) => /^Body, /.test(l));
  if (bi < 0) fail('Part 2: the body line not found');
  const headings = [];
  for (let j = bi + 1; j < part2.length && part2[j].trim() !== ''; j++) {
    const m = part2[j].match(/^(\d)\. (.+)$/);
    if (!m || Number(m[1]) !== headings.length + 1) fail('Part 2: unrecognised body line: ' + part2[j].slice(0, 60));
    headings.push(m[2]);
  }
  if (headings.length !== 5) fail('Part 2: expected the five body headings, found ' + headings.length);
  const slot = Number(one(part2, /\bline (\d) is filled in from the link's article and floor parameters/, 'pre-fill line')) - 1;
  if (!headings[slot]) fail('Part 2: the pre-filled line is not one of the headings');

  // One heading per line, each followed by a line for the answer (blank unless pre-filled). A filled-in answer is
  // followed by a blank line too, as between the other headings (AOID2 step 415, fix 2; CODE-AOID2-168).
  // Line breaks are CRLF, percent-encoded as %0D%0A, as RFC 6068 asks of a mailto body.
  const CRLF = '\r\n';
  const body = (teaching) => headings.map((h, k) => h + CRLF + (k === slot && teaching ? teaching + CRLF : '') + CRLF).join('');
  const enc = encodeURIComponent;
  const mailtoHead = 'mailto:' + address + '?subject=' + enc(subject) + '&body=';
  /** The mailto link, with line 4 filled with `teaching` (empty when absent). */
  const mailto = (teaching) => mailtoHead + enc(body(teaching || ''));
  // For the page's script, which always fills line 4: the link is before + encodeURIComponent(teaching) + after.
  const prefill = {
    before: mailtoHead + enc(headings.slice(0, slot + 1).map((h, k) => h + CRLF + (k === slot ? '' : CRLF)).join('')),
    after: enc(CRLF + CRLF + headings.slice(slot + 1).map((h) => h + CRLF + CRLF).join('')),
  };
  if (prefill.before + enc('Article 1') + prefill.after !== mailto('Article 1')) fail('the pre-fill parts do not rebuild the filled link');

  // ---- Part 1: the page, in order -------------------------------------------------------
  const title = one(part1, /^Page title: (.+)$/, 'page title');
  // "**...**" is bold; the bolded address is the mailto link.
  let boldAddress = 0;
  const inline = (s) => {
    const seg = s.split('**');
    if (seg.length % 2 !== 1) fail('unbalanced bold in: ' + s.slice(0, 60));
    return seg.map((t, k) => {
      if (k % 2 === 0) return esc(t);
      if (t === address) { boldAddress++; return '<a href="' + esc(mailto('')) + '" id="cfEmail"><strong>' + esc(t) + '</strong></a>'; }
      return '<strong>' + esc(t) + '</strong>';
    }).join('');
  };
  const blocks = [];
  part1.forEach((l) => {
    let m;
    if ((m = l.match(/^### (.+)$/))) {
      blocks.push({ heading: /\(no heading on the page\)$/.test(m[1]) ? null : m[1], items: [] });
    } else if ((m = l.match(/^> - (.+)$/))) {
      if (!blocks.length) fail('list item before the first section');
      const items = blocks[blocks.length - 1].items;
      if (!items.length || items[items.length - 1].type !== 'ul') items.push({ type: 'ul', items: [] });
      items[items.length - 1].items.push(inline(m[1]));
    } else if ((m = l.match(/^> (.+)$/))) {
      if (!blocks.length) fail('paragraph before the first section');
      blocks[blocks.length - 1].items.push({ type: 'p', html: inline(m[1]) });
    } else if (l.trim() !== '' && !/^Page title: /.test(l)) {
      fail('Part 1: unrecognised line: ' + l.slice(0, 60));
    }
  });
  if (blocks.length !== 4 || blocks[0].heading !== null || blocks.slice(1).some((b) => !b.heading)) {
    fail('Part 1: expected the intro and three headed sections, found ' + blocks.length + ' sections');
  }
  if (blocks.some((b) => !b.items.length)) fail('Part 1: a section has no text');
  if (boldAddress !== 1) fail('Part 1: expected the address in bold exactly once, found ' + boldAddress);
  if (!part1.some((l) => l.includes('the subject "' + subject))) fail('Part 1 names a subject other than Part 2\'s');

  // ---- Part 3: the link text other pages use --------------------------------------------
  const linkText = one(part3, /^Link text: "(.+)"$/, 'link text');

  // ---- Links ----------------------------------------------------------------------------
  const tabs = require('./aoidArticleTabs.js');
  const floorsByArticle = {};
  Object.values(tabs.articles).forEach((a) => {
    floorsByArticle[a.n] = {};
    if (a.source) a.source.teachings.forEach((t) => { floorsByArticle[a.n][t.id] = t.label; });
  });

  /** The floor-item ids shown on Article n's Record tab, in table order. */
  const floorIds = (n) => Object.keys(floorsByArticle[n] || {});

  /** Link to the page for Article n, carrying the floor items in view (ids) where there are any. */
  const href = (n, ids) => PAGE + '?article=' + n + (ids && ids.length ? '&floor=' + ids.map(encodeURIComponent).join(',') : '');
  // Escapes as the link has always been built (the apostrophe stays literal), so every page that links here is unchanged.
  const escLink = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const linkHtml = (n, ids) => '<a href="' + escLink(href(n, ids)) + '">' + escLink(linkText) + '</a>';

  module.exports = {
    on: true,
    page: PAGE,
    title,
    blocks,
    address,
    subject,
    headings,
    mailto,
    prefill,
    linkText,
    floorsByArticle,
    floorIds,
    href,
    linkHtml,
  };
}
