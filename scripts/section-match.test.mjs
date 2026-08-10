#!/usr/bin/env node
// Dogfood for section-match.mjs — assert-based, no framework. Every case isolated in its own
// os.tmpdir() dir so it NEVER touches the real repo. Owns its own expected literals/patterns — never
// imports PATTERNS from the implementation, so a build that quietly narrows a pinned pattern still
// gets caught here.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, 'section-match.mjs');

let fails = 0;
function check(label, fn) {
  try {
    fn();
    console.log(`ok   : ${label}`);
  } catch (e) {
    console.log(`FAIL : ${label} — ${e.message}`);
    fails++;
  }
}

const work = fs.mkdtempSync(join(tmpdir(), 'sectionmatch-'));
function write(name, content) {
  const p = join(work, name);
  fs.writeFileSync(p, content);
  return p;
}

function run(args) {
  return spawnSync('node', [SCRIPT, ...args], { encoding: 'utf8' });
}

// ---- heading-present / heading-count-1 ----

check('heading-present: holds when the heading exists', () => {
  const p = write('a.md', '# Title\n\n## Questions\n\n- Q1\n');
  const r = run(['heading-present', p, 'Questions']);
  assert.strictEqual(r.status, 0, r.stderr);
});

check('heading-present: does not hold when absent', () => {
  const p = write('b.md', '# Title\n\n## Other\n');
  const r = run(['heading-present', p, 'Questions']);
  assert.strictEqual(r.status, 1);
});

check('heading-count-1: holds for exactly one occurrence', () => {
  const p = write('c.md', '## Assessment\n- **verdict:** valid\n');
  const r = run(['heading-count-1', p, 'Assessment']);
  assert.strictEqual(r.status, 0, r.stderr);
});

check('heading-count-1: does not hold for zero occurrences', () => {
  const p = write('d.md', '## Other\n');
  const r = run(['heading-count-1', p, 'Assessment']);
  assert.strictEqual(r.status, 1);
});

check('heading-count-1: does not hold for two occurrences (duplicate section)', () => {
  const p = write('e.md', '## Source\nfirst\n## Source\nsecond\n');
  const r = run(['heading-count-1', p, 'Source']);
  assert.strictEqual(r.status, 1);
});

// ---- section-has-rows ----

check('section-has-rows: holds when the section body has a "- " line', () => {
  const p = write('f.md', '## AC mapping\n\n- **AC1:** covered\n\n## Next\n');
  const r = run(['section-has-rows', p, 'AC mapping']);
  assert.strictEqual(r.status, 0, r.stderr);
});

check('section-has-rows: does not hold on an empty section', () => {
  const p = write('g.md', '## AC mapping\n\n## Next\n');
  const r = run(['section-has-rows', p, 'AC mapping']);
  assert.strictEqual(r.status, 1);
});

check('section-has-rows: does not hold when the heading is absent', () => {
  const p = write('h.md', '## Other\n- a row here anyway (wrong section)\n');
  const r = run(['section-has-rows', p, 'AC mapping']);
  assert.strictEqual(r.status, 1);
});

// ---- section-matches: named patterns, both polarities ----

check('section-matches assessment-invalid-or-low: holds on verdict: invalid', () => {
  const p = write('i.md', '## Assessment\n- **verdict:** invalid\n- **confidence:** high\n');
  const r = run(['section-matches', p, 'Assessment', 'assessment-invalid-or-low']);
  assert.strictEqual(r.status, 0, r.stderr);
});

check('section-matches assessment-invalid-or-low: holds on confidence: low', () => {
  const p = write('j.md', '## Assessment\n- **verdict:** likely-valid-needs-repro\n- **confidence:** low\n');
  const r = run(['section-matches', p, 'Assessment', 'assessment-invalid-or-low']);
  assert.strictEqual(r.status, 0, r.stderr);
});

check('section-matches assessment-invalid-or-low: does not hold on valid/high', () => {
  const p = write('k.md', '## Assessment\n- **verdict:** valid\n- **confidence:** high\n');
  const r = run(['section-matches', p, 'Assessment', 'assessment-invalid-or-low']);
  assert.strictEqual(r.status, 1);
});

check('section-matches questions-route-research: holds on a route=research Q-row', () => {
  const p = write('l.md', '## Questions\n- **Q1** something route=research\n## Answers\n');
  const r = run(['section-matches', p, 'Questions', 'questions-route-research']);
  assert.strictEqual(r.status, 0, r.stderr);
});

check('section-matches questions-route-research: does not hold with route=inline only', () => {
  const p = write('m.md', '## Questions\n- **Q1** something route=inline\n');
  const r = run(['section-matches', p, 'Questions', 'questions-route-research']);
  assert.strictEqual(r.status, 1);
});

check('section-matches import-narrowed-or-out-of-repo: holds on narrowed', () => {
  const p = write('n.md', '## AC mapping\n- **AC1:** narrowed\n');
  const r = run(['section-matches', p, 'AC mapping', 'import-narrowed-or-out-of-repo']);
  assert.strictEqual(r.status, 0, r.stderr);
});

check('section-matches import-narrowed-or-out-of-repo: holds on out-of-repo', () => {
  const p = write('o.md', '## AC mapping\n- **AC1:** out-of-repo\n');
  const r = run(['section-matches', p, 'AC mapping', 'import-narrowed-or-out-of-repo']);
  assert.strictEqual(r.status, 0, r.stderr);
});

check('section-matches import-narrowed-or-out-of-repo: does not hold on covered', () => {
  const p = write('p.md', '## AC mapping\n- **AC1:** covered\n');
  const r = run(['section-matches', p, 'AC mapping', 'import-narrowed-or-out-of-repo']);
  assert.strictEqual(r.status, 1);
});

check('section-matches: unknown pattern name -> exit 2 (usage error)', () => {
  const p = write('q.md', '## Assessment\n- x\n');
  const r = run(['section-matches', p, 'Assessment', 'no-such-pattern']);
  assert.strictEqual(r.status, 2);
});

// ---- directive: process-docs-keep, byte-exact against drive:749's grep ----
// `grep -Eiq '^[[:space:]]*([0-9]+\.[[:space:]]*)?Process docs:[[:space:]]*keep[[:space:]]*$'`

check('directive process-docs-keep: matches the plain directive line', () => {
  const p = write('CONSTITUTION1.md', '# Constitution\n\nProcess docs: keep\n');
  const r = run(['directive', p, 'process-docs-keep']);
  assert.strictEqual(r.status, 0, r.stderr);
});

check('directive process-docs-keep: matches with an optional leading list number', () => {
  const p = write('CONSTITUTION2.md', '1. Process docs: keep\n2. Something else\n');
  const r = run(['directive', p, 'process-docs-keep']);
  assert.strictEqual(r.status, 0, r.stderr);
});

check('directive process-docs-keep: matches with trailing whitespace tolerance', () => {
  const p = write('CONSTITUTION3.md', 'Process docs: keep   \n');
  const r = run(['directive', p, 'process-docs-keep']);
  assert.strictEqual(r.status, 0, r.stderr);
});

check('directive process-docs-keep: case-insensitive', () => {
  const p = write('CONSTITUTION4.md', 'process DOCS: KEEP\n');
  const r = run(['directive', p, 'process-docs-keep']);
  assert.strictEqual(r.status, 0, r.stderr);
});

check('directive process-docs-keep: a prose variant does NOT match (no judgment fallback)', () => {
  const p = write('CONSTITUTION5.md', 'We prefer to keep process docs around when possible.\n');
  const r = run(['directive', p, 'process-docs-keep']);
  assert.strictEqual(r.status, 1);
});

check('directive process-docs-keep: absent directive does not hold', () => {
  const p = write('CONSTITUTION6.md', '# Constitution\n\nNo directive here.\n');
  const r = run(['directive', p, 'process-docs-keep']);
  assert.strictEqual(r.status, 1);
});

// ---- IO / usage errors (exit 2) ----

check('unreadable file -> exit 2', () => {
  const r = run(['heading-present', join(work, 'does-not-exist.md'), 'Questions']);
  assert.strictEqual(r.status, 2);
});

check('unknown check -> exit 2', () => {
  const p = write('r.md', '## Questions\n');
  const r = run(['bogus-check', p, 'Questions']);
  assert.strictEqual(r.status, 2);
});

check('missing arguments -> exit 2', () => {
  const r = run(['heading-present']);
  assert.strictEqual(r.status, 2);
});

fs.rmSync(work, { recursive: true, force: true });

console.log('----');
if (fails === 0) { console.log('PASS (all fixtures)'); }
else { console.log(`FAILURES: ${fails}`); process.exit(1); }
