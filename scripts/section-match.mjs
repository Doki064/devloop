#!/usr/bin/env node
// devloop section-match — read-only, named checks over a markdown file's `## Heading`-delimited
// sections. Named checks only, NEVER a caller-supplied regex: a skill
// passes a pattern NAME, and the pattern text is pinned here, verified against the real grep call
// sites it replaces. THIS HELPER MUST NEVER WRITE — it stays out of DEVLOOP_WRITE_RE; a write mode
// here would false-classify these read calls as mutating under the stage/heal guards.
//
// Exit-code contract only: 0 = check holds, 1 = does not, 2 = usage/IO error (unreadable file,
// unknown check, unknown pattern name — a caller-side mistake, not a content verdict).
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

// Named patterns, pinned here — verified against the real byte-exact call sites:
//   process-docs-keep          — the CONSTITUTION.md "Process docs: keep" directive check, cited
//                                 identically in skills/drive/SKILL.md and skills/ship/SKILL.md's
//                                 revision-cycle/archive steps
//   assessment-invalid-or-low  — drive's INTENT.md Assessment re-derivation check
//   questions-route-research   — drive's `## Questions` route=research entry check
//   import-narrowed-or-out-of-repo — drive's IMPORT.md "AC mapping" divergence check
// POSIX `[[:space:]]` classes translate straight to `\s` in a JS RegExp — no behavior change, this
// engine has no BSD/GNU grep split to worry about.
const PATTERNS = {
  'process-docs-keep': /^\s*([0-9]+\.\s*)?Process docs:\s*keep\s*$/i,
  'assessment-invalid-or-low': /^\s*-\s+\*\*verdict:\*\*\s*invalid|^\s*-\s+\*\*confidence:\*\*\s*low/,
  'questions-route-research': /^\s*-\s+\*\*Q[0-9]+\*\*.*route=research/,
  'import-narrowed-or-out-of-repo': /^\s*-\s+\*\*.*:\*\*\s+(narrowed|out-of-repo)/,
};

function readLinesOrFail(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return null; // caller exits 2
  }
  return text.split(/\r?\n/);
}

function headingLine(heading) {
  return `## ${heading}`;
}

function countHeadings(lines, heading) {
  const want = headingLine(heading);
  return lines.filter((l) => l.trim() === want).length;
}

// Section body: lines strictly between the first `## <heading>` line and the next `## ` line (or
// EOF) — mirrors `sed -n '/^## <heading>/,/^## /p'`'s range minus the heading line itself (the
// heading line never matches any of the row/directive checks below, so excluding it changes nothing
// observable).
function sectionBody(lines, heading) {
  const want = headingLine(heading);
  const start = lines.findIndex((l) => l.trim() === want);
  if (start === -1) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^##(\s|$)/.test(lines[i].trim())) { end = i; break; }
  }
  return lines.slice(start + 1, end);
}

const USAGE = [
  'usage: section-match.mjs heading-present <file> <heading>',
  '       section-match.mjs heading-count-1 <file> <heading>',
  '       section-match.mjs section-has-rows <file> <heading>',
  '       section-match.mjs section-matches <file> <heading> <pattern-name>',
  '       section-match.mjs directive <file> <pattern-name>',
].join('\n');

function main() {
  const [check, file, ...rest] = process.argv.slice(2);
  if (!check || !file) {
    console.error(USAGE);
    process.exit(2);
  }

  const lines = readLinesOrFail(file);
  if (lines === null) {
    console.error(`section-match.mjs: unreadable file: ${file}`);
    process.exit(2);
  }

  if (check === 'heading-present' || check === 'heading-count-1') {
    const [heading] = rest;
    if (!heading) { console.error(USAGE); process.exit(2); }
    const n = countHeadings(lines, heading);
    const holds = check === 'heading-present' ? n >= 1 : n === 1;
    process.exit(holds ? 0 : 1);
  }

  if (check === 'section-has-rows') {
    const [heading] = rest;
    if (!heading) { console.error(USAGE); process.exit(2); }
    const body = sectionBody(lines, heading);
    if (body === null) process.exit(1); // heading absent -> no section -> no rows
    process.exit(body.some((l) => /^\s*-/.test(l)) ? 0 : 1);
  }

  if (check === 'section-matches') {
    const [heading, patternName] = rest;
    if (!heading || !patternName) { console.error(USAGE); process.exit(2); }
    const pattern = PATTERNS[patternName];
    if (!pattern) { console.error(`section-match.mjs: unknown pattern name: ${patternName}`); process.exit(2); }
    const body = sectionBody(lines, heading);
    if (body === null) process.exit(1); // heading absent -> pattern cannot match
    process.exit(body.some((l) => pattern.test(l)) ? 0 : 1);
  }

  if (check === 'directive') {
    const [patternName] = rest;
    if (!patternName) { console.error(USAGE); process.exit(2); }
    const pattern = PATTERNS[patternName];
    if (!pattern) { console.error(`section-match.mjs: unknown pattern name: ${patternName}`); process.exit(2); }
    process.exit(lines.some((l) => pattern.test(l)) ? 0 : 1); // whole-file scan, not section-scoped
  }

  console.error(`section-match.mjs: unknown check: ${check}\n${USAGE}`);
  process.exit(2);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
