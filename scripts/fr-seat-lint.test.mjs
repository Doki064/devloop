#!/usr/bin/env node
// Dogfood for fr-seat-lint.mjs — assert-based, no framework, isolated fixtures under os.tmpdir() so
// it never touches the real repo. Owns its own expected literals — never imports a pattern list from
// the scanner (a test looping the implementation's own vocabulary can't detect a SHORT one).
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scan } from './fr-seat-lint.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCANNER = join(HERE, 'fr-seat-lint.mjs');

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

const work = fs.mkdtempSync(join(tmpdir(), 'frseat-'));
// `relPath` may include subdirectories (e.g. `agents/x.md`, `skills/spec/SKILL.md`) — the scanner's
// agent/skill/skill-name detection reads those path segments, so fixtures need real ones on disk.
function write(relPath, content) {
  const p = join(work, relPath);
  fs.mkdirSync(dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
  return p;
}

function violationsFor(relPath, content, ruleName) {
  const p = write(relPath, content);
  return scan(p).filter((v) => v.rule === ruleName);
}

// --- Rule 1: STATE-NEVER-PREFIXED (agents/*.md only).
check('PASS: agent state-clear.mjs call, unprefixed → 0 STATE-NEVER-PREFIXED violations', () => {
  const content = [
    'Run this call **unprefixed** even with a `feature-root`:',
    '`node "${CLAUDE_PLUGIN_ROOT}/scripts/state-clear.mjs" .devloop/state/heal-active`.',
    '',
  ].join('\n');
  const hits = violationsFor('agents/fixture.md', content, 'STATE-NEVER-PREFIXED');
  assert.strictEqual(hits.length, 0);
});
check('FAIL: agent state-clear.mjs call carries a seat prefix → STATE-NEVER-PREFIXED violation', () => {
  const content = 'Clear it: `cd <feature-root> && node "${CLAUDE_PLUGIN_ROOT}/scripts/state-clear.mjs" .devloop/state/heal-active`.\n';
  const hits = violationsFor('agents/fixture.md', content, 'STATE-NEVER-PREFIXED');
  assert.strictEqual(hits.length, 1);
});
check('FAIL: agent .devloop/state/ path itself prefixed with <feature-root>/ → violation', () => {
  const content = 'Clear it: `node "${CLAUDE_PLUGIN_ROOT}/scripts/state-clear.mjs" <feature-root>/.devloop/state/heal-active`.\n';
  const hits = violationsFor('agents/fixture.md', content, 'STATE-NEVER-PREFIXED');
  assert.strictEqual(hits.length, 1);
});
check('scoping: the identical seat-prefixed (cd-lead) state call in a SKILL file is not rule 1(a)\'s concern', () => {
  const content = 'Clear it: `cd <feature-root> && node "${CLAUDE_PLUGIN_ROOT}/scripts/state-clear.mjs" .devloop/state/heal-active`.\n';
  const hits = violationsFor('skills/spec/SKILL.md', content, 'STATE-NEVER-PREFIXED');
  assert.strictEqual(hits.length, 0, 'the cd-lead half is agents/*.md-only; rule 2 covers the skill-side cd ban separately');
});
check('FAIL: a SKILL .devloop/state/ path prefixed with <feature-root>/ → STATE-NEVER-PREFIXED violation (rule 1(b) now binds skills)', () => {
  const content = 'Clear it: `node "${CLAUDE_PLUGIN_ROOT}/scripts/state-clear.mjs" <feature-root>/.devloop/state/heal-active`.\n';
  const hits = violationsFor('skills/spec/SKILL.md', content, 'STATE-NEVER-PREFIXED');
  assert.strictEqual(hits.length, 1, 'the path-prefix half binds skills too — a node call can misseat a state path without ever using cd');
});

// --- Rule 2: SEAT-PREFIX-EXEMPTION.
check('PASS: agent cites the exact sanctioned seat prefix → 0 SEAT-PREFIX-EXEMPTION violations', () => {
  const content = 'prefix every call with `cd <feature-root> && ` (Bash) / `Set-Location <feature-root>; ` (PowerShell).\n';
  const hits = violationsFor('agents/fixture.md', content, 'SEAT-PREFIX-EXEMPTION');
  assert.strictEqual(hits.length, 0);
});
check('FAIL: agent cd targets something other than <feature-root> → SEAT-PREFIX-EXEMPTION violation', () => {
  const content = 'Then `cd /tmp/scratch && node "${CLAUDE_PLUGIN_ROOT}/scripts/x.mjs"`.\n';
  const hits = violationsFor('agents/fixture.md', content, 'SEAT-PREFIX-EXEMPTION');
  assert.strictEqual(hits.length, 1);
});
check('FAIL: skill uses the seat prefix at all (even the exact sanctioned shape) → violation', () => {
  const content = 'Then `cd <feature-root> && node "${CLAUDE_PLUGIN_ROOT}/scripts/x.mjs"`.\n';
  const hits = violationsFor('skills/spec/SKILL.md', content, 'SEAT-PREFIX-EXEMPTION');
  assert.strictEqual(hits.length, 1, 'main-session skills seat via -C/--root, never cd, even to <feature-root>');
});

// --- Rule 3: BRANCH-START-CONFINEMENT.
check('PASS: branch-start.mjs referenced in skills/drive/SKILL.md → 0 violations', () => {
  const content = 'Reuse path: `node "${CLAUDE_PLUGIN_ROOT}/scripts/branch-start.mjs" <slug>`.\n';
  const hits = violationsFor('skills/drive/SKILL.md', content, 'BRANCH-START-CONFINEMENT');
  assert.strictEqual(hits.length, 0);
});
check('FAIL: branch-start.mjs referenced in a different skill → BRANCH-START-CONFINEMENT violation', () => {
  const content = 'Reuse path: `node "${CLAUDE_PLUGIN_ROOT}/scripts/branch-start.mjs" <slug>`.\n';
  const hits = violationsFor('skills/ship/SKILL.md', content, 'BRANCH-START-CONFINEMENT');
  assert.strictEqual(hits.length, 1);
});

// --- Rule 4: ROOT-CARRIAGE (skills/*.md except init/learn/decompose/adopt).
check('PASS: commit-if-staged.mjs --path specs/... carries --root in the same span → 0 violations', () => {
  const content = 'Commit: `node "${CLAUDE_PLUGIN_ROOT}/scripts/commit-if-staged.mjs" --path specs/<slug>/IMPORT.md -m "x" --root <FR>`.\n';
  const hits = violationsFor('skills/spec/SKILL.md', content, 'ROOT-CARRIAGE');
  assert.strictEqual(hits.length, 0);
});
check('FAIL: commit-if-staged.mjs --path specs/... missing --root → ROOT-CARRIAGE violation', () => {
  const content = 'Commit: `node "${CLAUDE_PLUGIN_ROOT}/scripts/commit-if-staged.mjs" --path specs/<slug>/IMPORT.md -m "x"`.\n';
  const hits = violationsFor('skills/spec/SKILL.md', content, 'ROOT-CARRIAGE');
  assert.strictEqual(hits.length, 1);
});
check('FAIL: archive-sweep.mjs invocation missing --root → ROOT-CARRIAGE violation', () => {
  const content = 'Sweep: `node "${CLAUDE_PLUGIN_ROOT}/scripts/archive-sweep.mjs" <slug>`.\n';
  const hits = violationsFor('skills/ship/SKILL.md', content, 'ROOT-CARRIAGE');
  assert.strictEqual(hits.length, 1);
});
check('exemption: the same --root-less specs/ commit in skills/adopt/SKILL.md is not flagged', () => {
  const content = 'Commit: `node "${CLAUDE_PLUGIN_ROOT}/scripts/commit-if-staged.mjs" --path specs/<slug>/IMPORT.md -m "x"`.\n';
  const hits = violationsFor('skills/adopt/SKILL.md', content, 'ROOT-CARRIAGE');
  assert.strictEqual(hits.length, 0, 'adopt mints undriven-slug rows — no FR exists yet, D6 exclusion set');
});
check('PASS: commit-if-staged.mjs --path .devloop/ROADMAP.md carries --root in the same span → 0 violations (widened rule)', () => {
  const content = 'Commit: `node "${CLAUDE_PLUGIN_ROOT}/scripts/commit-if-staged.mjs" --path .devloop/ROADMAP.md -m "x" --root <FR>`.\n';
  const hits = violationsFor('skills/spec/SKILL.md', content, 'ROOT-CARRIAGE');
  assert.strictEqual(hits.length, 0);
});
check('FAIL: commit-if-staged.mjs --path .devloop/ROADMAP.md missing --root → ROOT-CARRIAGE violation (widened rule)', () => {
  const content = 'Commit: `node "${CLAUDE_PLUGIN_ROOT}/scripts/commit-if-staged.mjs" --path .devloop/ROADMAP.md -m "x"`.\n';
  const hits = violationsFor('skills/spec/SKILL.md', content, 'ROOT-CARRIAGE');
  assert.strictEqual(hits.length, 1, 'the widened rule must catch a ROADMAP commit missing --root, not just specs/');
});
check('exemption: the same --root-less ROADMAP.md commit in skills/decompose/SKILL.md is not flagged', () => {
  const content = 'Commit: `node "${CLAUDE_PLUGIN_ROOT}/scripts/commit-if-staged.mjs" --path .devloop/ROADMAP.md -m "x"`.\n';
  const hits = violationsFor('skills/decompose/SKILL.md', content, 'ROOT-CARRIAGE');
  assert.strictEqual(hits.length, 0, 'decompose mints undriven-slug rows — same D6 exclusion set as adopt');
});

// --- Rule 5: SPIKE-UNSEATED (any file).
check('PASS: spike-worktree.mjs invocation, unprefixed → 0 SPIKE-UNSEATED violations', () => {
  const content = 'Create: `node "${CLAUDE_PLUGIN_ROOT}/scripts/spike-worktree.mjs" create <slug> <qN>`.\n';
  const hits = violationsFor('agents/fixture.md', content, 'SPIKE-UNSEATED');
  assert.strictEqual(hits.length, 0);
});
check('FAIL: spike-worktree.mjs invocation carries a seat prefix → SPIKE-UNSEATED violation', () => {
  const content = 'Create: `cd <feature-root> && node "${CLAUDE_PLUGIN_ROOT}/scripts/spike-worktree.mjs" create <slug> <qN>`.\n';
  const hits = violationsFor('agents/fixture.md', content, 'SPIKE-UNSEATED');
  assert.strictEqual(hits.length, 1);
});

// --- Multi-line span joining (the same CommonMark-backtick-spans-newlines property shell-free
// relies on): mirrors skills/drive/SKILL.md's `--path\nspecs/<slug>/*.md ... --root <FR>` split.
check('a commit-if-staged span split across two physical lines is still one candidate', () => {
  const content = [
    'Commit: `node "${CLAUDE_PLUGIN_ROOT}/scripts/commit-if-staged.mjs" --path',
    'specs/<slug>/*.md -m "x" --root <FR>`.',
    '',
  ].join('\n');
  const hits = violationsFor('skills/spec/SKILL.md', content, 'ROOT-CARRIAGE');
  assert.strictEqual(hits.length, 0, '--root is present in the joined span, even though split across lines');
});

// --- CLI-level: exit-code contract (mirrors shell-free.mjs's CLI).
check('CLI --report always exits 0, even with violations', () => {
  const p = write('agents/cli-violation.md', 'Then `cd /tmp && node "${CLAUDE_PLUGIN_ROOT}/scripts/x.mjs"`.\n');
  const res = spawnSync('node', [SCANNER, '--report', p], { encoding: 'utf8' });
  assert.strictEqual(res.status, 0);
  assert.match(res.stdout, /VIOLATION/);
});
check('CLI without --report exits 1 on violations', () => {
  const p = write('agents/cli-violation2.md', 'Then `cd /tmp && node "${CLAUDE_PLUGIN_ROOT}/scripts/x.mjs"`.\n');
  const res = spawnSync('node', [SCANNER, p], { encoding: 'utf8' });
  assert.strictEqual(res.status, 1);
});
check('CLI without --report exits 0 on a clean file', () => {
  const p = write('agents/cli-clean.md', 'Run `git status` first.\n');
  const res = spawnSync('node', [SCANNER, p], { encoding: 'utf8' });
  assert.strictEqual(res.status, 0);
  assert.strictEqual(res.stdout, '');
});
check('CLI with no files prints usage and exits 1', () => {
  const res = spawnSync('node', [SCANNER], { encoding: 'utf8' });
  assert.strictEqual(res.status, 1);
  assert.match(res.stdout, /usage:/);
});

// ENFORCING: the corpus stays FR-seat-clean. A violation means new/edited skill or agent prose
// mis-seated a command against the seat rules — fix the seat, don't weaken this leg. Wired the same way
// shell-free.test.mjs's corpus leg is: glob the real skills/agents tree, scan every file, assert 0.
check('corpus: every skill/agent command literal is FR-seat-clean (enforcing)', () => {
  const ROOT = dirname(HERE); // devloop repo root
  const patterns = [
    join(ROOT, 'skills/*/SKILL.md'),
    join(ROOT, 'skills/*/references/*.md'),
    join(ROOT, 'agents/*.md'),
  ];

  const files = [];
  for (const pattern of patterns) {
    files.push(...fs.globSync(pattern));
  }

  assert.ok(files.length > 0, 'expected to find corpus files');

  let totalViolations = 0;
  let filesWithViolations = new Set();

  for (const file of files) {
    const violations = scan(file);
    if (violations.length > 0) {
      totalViolations += violations.length;
      filesWithViolations.add(file);
    }
  }

  assert.equal(
    totalViolations,
    0,
    `fr-seat-lint corpus: ${totalViolations} violations across ${[...filesWithViolations].join(', ')} — the corpus must stay FR-seat-clean`
  );
  console.log(`fr-seat-lint corpus: 0 violations across ${files.length} files (enforcing)`);
});

fs.rmSync(work, { recursive: true, force: true });

console.log('----');
if (fails === 0) { console.log('PASS (all fixtures)'); }
else { console.log(`FAILURES: ${fails}`); process.exit(1); }
