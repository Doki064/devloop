#!/usr/bin/env node
// Dogfood for doctor-scan.mjs — assert-based, no framework. Every case isolated in its own
// os.tmpdir() dir so it NEVER touches the real repo. Covers every branch of the consistent-prefix
// repair rule, the stale-pointer check, and both dirtyTree/committedMarkers git signals.
import assert from 'node:assert';
import fs from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { doctorScan } from './doctor-scan.mjs';

const SCRIPT = join(import.meta.dirname, 'doctor-scan.mjs');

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

async function checkAsync(label, fn) {
  try {
    await fn();
    console.log(`ok   : ${label}`);
  } catch (e) {
    console.log(`FAIL : ${label} — ${e.message}`);
    fails++;
  }
}

let stubCounter = 0;
// staleLearnDocs fixtures need doctor-scan.mjs's top-level `import('./learn-stale.mjs')`
// to resolve to a stub — that import is relative to doctor-scan.mjs's OWN directory (scripts/), not cwd,
// and the real scripts/learn-stale.mjs may not exist yet in this working copy (an older checkout).
// So: copy doctor-scan.mjs + its intent-lint.mjs and config-get.mjs dependencies (node-builtins-only,
// safe to copy) into an isolated tmpdir alongside a stub learn-stale.mjs, then import THAT copy —
// exercises the "module present, returns stale docs" branch without ever writing into the real
// scripts/ dir.
async function loadStubbedDoctorScan(learnStaleSource) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'doctorscan-stub-'));
  fs.copyFileSync(join(import.meta.dirname, 'doctor-scan.mjs'), join(dir, 'doctor-scan.mjs'));
  fs.copyFileSync(join(import.meta.dirname, 'intent-lint.mjs'), join(dir, 'intent-lint.mjs'));
  fs.copyFileSync(join(import.meta.dirname, 'config-get.mjs'), join(dir, 'config-get.mjs'));
  fs.copyFileSync(join(import.meta.dirname, 'feature-root.mjs'), join(dir, 'feature-root.mjs'));
  fs.writeFileSync(join(dir, 'learn-stale.mjs'), learnStaleSource);
  const mod = await import(`${pathToFileURL(join(dir, 'doctor-scan.mjs')).href}?stub=${stubCounter++}`);
  return { doctorScan: mod.doctorScan, dir };
}

function mkwork() {
  return fs.mkdtempSync(join(tmpdir(), 'doctorscan-'));
}

function initGit(dir) {
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir });
  fs.writeFileSync(join(dir, '.gitkeep'), '');
  execFileSync('git', ['add', '-A'], { cwd: dir });
  execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir });
}

// Markers live under the gitignored machine-state home, NOT alongside the committed feature docs.
function touchMarker(dir, slug, name) {
  const p = join(dir, '.devloop', 'state', slug, name);
  fs.mkdirSync(join(dir, '.devloop', 'state', slug), { recursive: true });
  fs.writeFileSync(p, '');
  return p;
}

function touchArtifact(dir, slug, name) {
  fs.mkdirSync(join(dir, 'specs', slug), { recursive: true });
  fs.writeFileSync(join(dir, 'specs', slug, name), '# content');
}

// PLAN-writing fixture helper (rewrittenTddHistory rows) — touchArtifact writes fixed '# content'
// only; these rows need real PLAN.md task lines (`[tdd]`/`[standard]` tag + `` scope=`x` `` token).
function writePlan(dir, slug, content) {
  fs.mkdirSync(join(dir, 'specs', slug), { recursive: true });
  fs.writeFileSync(join(dir, 'specs', slug, 'PLAN.md'), content);
}

// Commits a distinct file (new name each call, so there's always a real diff to commit) with the
// given subject — used to build feat(<scope>)/test(<scope>) commit-history fixtures. `git add
// <file>` deliberately, NOT `-A`: these rows also carry untracked specs/PLAN.md + .devloop/state
// markers, which `-A` would sweep into the commit and trip the UNRELATED committed-marker BLOCK.
let commitCounter = 0;
function commitSubject(dir, subject) {
  const name = `commit-${commitCounter++}.txt`;
  fs.writeFileSync(join(dir, name), subject);
  execFileSync('git', ['add', name], { cwd: dir });
  execFileSync('git', ['commit', '-q', '-m', subject], { cwd: dir });
}

// Schema-valid INTENT.md (lints clean bare — see intent-lint.mjs) used by the front-end guard fixtures.
// route param lets guard 2 flip Q1 to route=research without a RESEARCH.md sibling.
function cleanIntent(route = 'user') {
  return `# Intent: test feature

## Goal
A test feature for doctor-scan fixtures.

## Coverage
| category | status | note |
|----------|--------|------|
| goal | Clear | |
| scope | Clear | |
| success-criteria | Clear | |
| constraints | Clear | |
| integration-surface | Clear | |
| edge/failure | Clear | |

## Questions
- **Q1** [scope] route=${route} affects=SPEC split="a vs b": Some question?

## Answers
- **Q1**: an answer.
`;
}

function writeIntent(dir, slug, content) {
  fs.mkdirSync(join(dir, 'specs', slug), { recursive: true });
  fs.writeFileSync(join(dir, 'specs', slug, 'INTENT.md'), content);
}

// FR seat-split fixtures: a registered worktree, matching
// feature-root.test.mjs's own addWorktree() exactly (`.devloop/worktrees/<slug>`, branch=slug).
function addWorktree(dir, slug) {
  execFileSync('git', ['worktree', 'add', '-b', slug, join('.devloop', 'worktrees', slug), 'HEAD'], { cwd: dir, stdio: 'ignore' });
}

// `## Behavior` row writer for the `worktree` toggle (mirrors writeBehaviorConfig below, which is
// scoped to claude-md-line-budget — this one is scoped to the dirty-tree gate's own toggle).
function writeWorktreeConfig(dir, value) {
  fs.mkdirSync(join(dir, '.devloop'), { recursive: true });
  fs.writeFileSync(join(dir, '.devloop', 'CONFIG.md'), [
    '## Behavior',
    '',
    '| setting | value |',
    '|---------|-------|',
    `| worktree | ${value} |`,
    '',
  ].join('\n'));
}

// 1. Consistent: spec.done+plan.done + SPEC.md+PLAN.md present -> CLEAN, staleMarkers empty.
check('1. consistent full prefix -> CLEAN', () => {
  const work = mkwork();
  try {
    touchArtifact(work, 'foo', 'SPEC.md');
    touchArtifact(work, 'foo', 'PLAN.md');
    touchMarker(work, 'foo', 'spec.done');
    touchMarker(work, 'foo', 'plan.done');
    const result = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(result.staleMarkers, []);
    assert.strictEqual(result.verdict, 'CLEAN');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 2. SPEC-missing: spec.done+plan.done+implement.done present, SPEC.md absent.
check('2. SPEC.md missing -> all three markers stale, --fix deletes all, verdict ISSUES', () => {
  const work = mkwork();
  try {
    const s = touchMarker(work, 'foo', 'spec.done');
    const p = touchMarker(work, 'foo', 'plan.done');
    const i = touchMarker(work, 'foo', 'implement.done');
    // no SPEC.md, no PLAN.md
    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(
      scan.staleMarkers,
      ['.devloop/state/foo/implement.done', '.devloop/state/foo/plan.done', '.devloop/state/foo/spec.done'].sort()
    );
    assert.strictEqual(scan.verdict, 'BLOCK'); // unresolved (no fix)

    const fixed = doctorScan('foo', { cwd: work, fix: true });
    assert.deepStrictEqual(fixed.staleMarkers, []);
    assert.strictEqual(fixed.verdict, 'ISSUES');
    assert.strictEqual(fs.existsSync(s), false);
    assert.strictEqual(fs.existsSync(p), false);
    assert.strictEqual(fs.existsSync(i), false);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 3. PLAN-missing: SPEC.md present, PLAN.md absent, plan.done+implement.done present (no spec.done).
check('3. PLAN.md missing -> plan+implement.done stale (not spec.done)', () => {
  const work = mkwork();
  try {
    touchArtifact(work, 'foo', 'SPEC.md');
    const p = touchMarker(work, 'foo', 'plan.done');
    const i = touchMarker(work, 'foo', 'implement.done');
    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(
      scan.staleMarkers,
      ['.devloop/state/foo/implement.done', '.devloop/state/foo/plan.done'].sort()
    );
    assert.ok(!scan.staleMarkers.includes('.devloop/state/foo/spec.done'));

    const fixed = doctorScan('foo', { cwd: work, fix: true });
    assert.deepStrictEqual(fixed.staleMarkers, []);
    assert.strictEqual(fs.existsSync(p), false);
    assert.strictEqual(fs.existsSync(i), false);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 4. Stale marker + fix=false -> BLOCK, nothing deleted.
check('4. stale marker without --fix -> BLOCK, marker untouched', () => {
  const work = mkwork();
  try {
    const s = touchMarker(work, 'foo', 'spec.done');
    // SPEC.md absent -> spec.done stale
    const scan = doctorScan('foo', { cwd: work, fix: false });
    assert.strictEqual(scan.verdict, 'BLOCK');
    assert.ok(scan.staleMarkers.includes('.devloop/state/foo/spec.done'));
    assert.strictEqual(fs.existsSync(s), true);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 5. Non-monotonic, artifacts present: spec.done absent, plan.done present, SPEC.md+PLAN.md present.
check('5. non-monotonic but artifact-consistent -> CLEAN, staleMarkers empty', () => {
  const work = mkwork();
  try {
    touchArtifact(work, 'foo', 'SPEC.md');
    touchArtifact(work, 'foo', 'PLAN.md');
    touchMarker(work, 'foo', 'plan.done'); // spec.done deliberately absent
    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(scan.staleMarkers, []);
    assert.strictEqual(scan.verdict, 'CLEAN');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 6. Stale pointer: .devloop/state/active -> "ghost-slug" whose specs/ghost-slug/ absent.
check('6. stale .devloop/state/active pointer -> stalePointer true, --fix clears it', () => {
  const work = mkwork();
  try {
    fs.mkdirSync(join(work, '.devloop', 'state'), { recursive: true });
    fs.writeFileSync(join(work, '.devloop', 'state', 'active'), 'ghost-slug');
    const scan = doctorScan('foo', { cwd: work });
    assert.strictEqual(scan.stalePointer, true);

    const fixed = doctorScan('foo', { cwd: work, fix: true });
    assert.strictEqual(fixed.stalePointer, false);
    assert.strictEqual(fs.existsSync(join(work, '.devloop', 'state', 'active')), false);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 7. Dirty tree (git repo, uncommitted change) -> dirtyTree true, BLOCK, --fix does not touch it.
//    worktree: off pins this to the identity path (D7) — see the dedicated no-FR-skip-arm row below
//    for the NEW default (toggle on/absent, no registered worktree) which grades nothing instead.
check('7. dirty tree, worktree:off -> BLOCK, --fix never touches uncommitted change', () => {
  const work = mkwork();
  try {
    writeWorktreeConfig(work, 'off'); // written pre-init so it lands IN the init commit, tracked
    initGit(work);
    const dirtyFile = join(work, 'dirty.txt');
    fs.writeFileSync(dirtyFile, 'uncommitted');
    const scan = doctorScan('foo', { cwd: work });
    assert.strictEqual(scan.dirtyTree, true);
    assert.strictEqual(scan.verdict, 'BLOCK');

    doctorScan('foo', { cwd: work, fix: true });
    assert.strictEqual(fs.readFileSync(dirtyFile, 'utf8'), 'uncommitted');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 8. Committed state: git-add + commit a .devloop/state/<slug>/spec.done (force-added past the ignore
//    in a real repo). The attended-ISSUES / auto-BLOCK split is existing behavior and must survive.
check('8. committed state marker -> attended ISSUES (not forced BLOCK), auto BLOCK', () => {
  const work = mkwork();
  try {
    initGit(work);
    touchArtifact(work, 'foo', 'SPEC.md');
    touchArtifact(work, 'foo', 'PLAN.md');
    touchMarker(work, 'foo', 'spec.done'); // consistent -> not stale
    execFileSync('git', ['add', '-A'], { cwd: work });
    execFileSync('git', ['commit', '-q', '-m', 'add marker'], { cwd: work });

    const attended = doctorScan('foo', { cwd: work, mode: 'attended' });
    assert.deepStrictEqual(attended.committedMarkers, ['.devloop/state/foo/spec.done']);
    assert.strictEqual(attended.verdict, 'ISSUES');

    const auto = doctorScan('foo', { cwd: work, mode: 'auto' });
    assert.deepStrictEqual(auto.committedMarkers, ['.devloop/state/foo/spec.done']);
    assert.strictEqual(auto.verdict, 'BLOCK');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 9. No markers (fresh) -> CLEAN.
check('9. fresh dir, no markers -> CLEAN', () => {
  const work = mkwork();
  try {
    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(scan.staleMarkers, []);
    assert.strictEqual(scan.dirtyTree, false);
    assert.strictEqual(scan.stalePointer, false);
    assert.deepStrictEqual(scan.committedMarkers, []);
    assert.strictEqual(scan.verdict, 'CLEAN');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 10. REGRESSION: mid-pipeline resume in a git repo — devloop's own untracked artifacts + markers must
//     NOT count as the user's dirty tree (else doctor BLOCKs every resume). Case 7 proves a real user
//     untracked file DOES still count, so this only suppresses devloop's own specs/ + .devloop/state/ noise.
check('10. untracked specs/ artifacts + .done markers -> NOT dirty, CLEAN', () => {
  const work = mkwork();
  try {
    writeWorktreeConfig(work, 'off'); // pin to the identity path so this exercises the noise filter itself, not the no-FR skip arm; pre-init so it's tracked
    initGit(work);
    touchArtifact(work, 'foo', 'SPEC.md'); // untracked (drive commits these only at its last step)
    touchArtifact(work, 'foo', 'PLAN.md');
    touchMarker(work, 'foo', 'spec.done'); // untracked resume markers
    touchMarker(work, 'foo', 'plan.done');
    fs.mkdirSync(join(work, '.devloop', 'state'), { recursive: true });
    fs.writeFileSync(join(work, '.devloop', 'state', 'active'), 'foo'); // machine state (foo exists -> not stale)
    const scan = doctorScan('foo', { cwd: work, mode: 'auto' });
    assert.strictEqual(scan.dirtyTree, false); // the regression: was true before the machine-noise filter
    assert.deepStrictEqual(scan.staleMarkers, []);
    assert.strictEqual(scan.stalePointer, false);
    assert.strictEqual(scan.verdict, 'CLEAN');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 11. Committed stale marker: a tracked spec.done with SPEC.md absent. --fix must NOT delete it (would
//     dirty a clean tree + mutate committed state) — it stays in staleMarkers, verdict BLOCK, surfaced.
check('11. committed stale marker -> --fix leaves it, verdict BLOCK', () => {
  const work = mkwork();
  try {
    initGit(work);
    const s = touchMarker(work, 'foo', 'spec.done'); // SPEC.md absent -> stale
    execFileSync('git', ['add', '-A'], { cwd: work });
    execFileSync('git', ['commit', '-q', '-m', 'commit stale marker'], { cwd: work });
    const fixed = doctorScan('foo', { cwd: work, fix: true, mode: 'attended' });
    assert.strictEqual(fs.existsSync(s), true); // NOT deleted
    assert.ok(fixed.staleMarkers.includes('.devloop/state/foo/spec.done')); // still surfaced
    assert.deepStrictEqual(fixed.fixed, []); // nothing removed
    assert.strictEqual(fixed.verdict, 'BLOCK'); // unresolved stale keeps it blocking
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 12. --fix on a DIRTY tree must NOT delete the orphan marker (preserve resume state, never discard):
//     the tree is BLOCK anyway, and if the user restores a deleted artifact the marker must still be
//     there so a completed (maybe interactive) stage isn't needlessly re-run. Defer fixes to a clean run.
check('12. --fix during dirty tree, worktree:off -> orphan marker preserved, verdict BLOCK', () => {
  const work = mkwork();
  try {
    writeWorktreeConfig(work, 'off'); // pre-init so it's tracked; pins the identity path (D7)
    initGit(work);
    const userFile = join(work, 'app.txt');
    fs.writeFileSync(userFile, 'v1');
    execFileSync('git', ['add', '-A'], { cwd: work });
    execFileSync('git', ['commit', '-q', '-m', 'app'], { cwd: work });
    fs.writeFileSync(userFile, 'v2'); // tracked modification -> dirty tree
    const orphan = touchMarker(work, 'foo', 'spec.done'); // untracked orphan (SPEC.md absent)
    const scan = doctorScan('foo', { cwd: work, fix: true, mode: 'auto' });
    assert.strictEqual(scan.dirtyTree, true);
    assert.strictEqual(scan.verdict, 'BLOCK');
    assert.strictEqual(fs.existsSync(orphan), true); // NOT deleted (deferred to a clean-tree run)
    assert.deepStrictEqual(scan.fixed, []);
    assert.ok(scan.staleMarkers.includes('.devloop/state/foo/spec.done')); // still surfaced
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 13. INTENT.md present with a shape violation (## Goal removed) -> auto BLOCK, attended ISSUES,
//     intentLintViolations names the violation (both modes asserted on the same fixture).
check('13. INTENT.md shape violation -> auto BLOCK, attended ISSUES, intentLintViolations names it', () => {
  const work = mkwork();
  try {
    const noGoal = cleanIntent().replace('## Goal\nA test feature for doctor-scan fixtures.\n\n', '');
    writeIntent(work, 'foo', noGoal);

    const auto = doctorScan('foo', { cwd: work, mode: 'auto' });
    assert.strictEqual(auto.verdict, 'BLOCK');
    assert.ok(auto.intentLintViolations.some((v) => v.includes('Goal')), `expected a Goal violation, got:\n${auto.intentLintViolations.join('\n')}`);

    const attended = doctorScan('foo', { cwd: work, mode: 'attended' });
    assert.strictEqual(attended.verdict, 'ISSUES');
    assert.ok(attended.intentLintViolations.some((v) => v.includes('Goal')), `expected a Goal violation, got:\n${attended.intentLintViolations.join('\n')}`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 14. INTENT.md clean, carrying a route=research question with NO sibling RESEARCH.md -> field [],
//     verdict CLEAN unchanged. Pins the BARE lint(path) contract: a build that passed a stage token
//     (stage=research) would emit the RESEARCH coverage violation on exactly this shape and fail here.
check('14. clean INTENT.md w/ route=research Q + no RESEARCH.md sibling -> field [], verdict CLEAN', () => {
  const work = mkwork();
  try {
    writeIntent(work, 'foo', cleanIntent('research'));
    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(scan.intentLintViolations, []);
    assert.strictEqual(scan.verdict, 'CLEAN');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 15. INTENT.md absent -> intentLintViolations [] and every pre-existing field + verdict unchanged
//     versus today's scan on the same (fresh, no-INTENT) fixture. Field-scoped, not byte-identical JSON
//     (the new field legitimately appears) — kills an unconditional lint call whose missing-file
//     violation would pollute the field and flip the verdict.
check('15. INTENT.md absent -> intentLintViolations [], all pre-existing fields/verdict unchanged', () => {
  const work = mkwork();
  try {
    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(scan.staleMarkers, []);
    assert.strictEqual(scan.dirtyTree, false);
    assert.strictEqual(scan.stalePointer, false);
    assert.deepStrictEqual(scan.committedMarkers, []);
    assert.deepStrictEqual(scan.fixed, []);
    assert.strictEqual(scan.verdict, 'CLEAN');
    assert.deepStrictEqual(scan.intentLintViolations, []);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 16. research.done marker present, INTENT.md absent -> verdict CLEAN. Front-end markers (discuss.done,
//     research.done) must NOT join the consistent-prefix stale-marker rule — the all-Clear state (no
//     INTENT.md means the front end was skipped entirely) must not read as stale.
check('16. research.done present, INTENT.md absent -> verdict CLEAN (front-end marker not stale-gated)', () => {
  const work = mkwork();
  try {
    touchMarker(work, 'foo', 'research.done');
    const scan = doctorScan('foo', { cwd: work });
    assert.strictEqual(scan.verdict, 'CLEAN');
    assert.deepStrictEqual(scan.intentLintViolations, []);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 17. Committed discuss.done pins that the `.devloop/state` git pathspec already catches front-end
//     markers like any other committed marker (existing suite stays green byte-identically alongside).
check('17. committed discuss.done -> surfaces as a committed marker like any other, verdict ISSUES', () => {
  const work = mkwork();
  try {
    initGit(work);
    touchMarker(work, 'foo', 'discuss.done');
    execFileSync('git', ['add', '-A'], { cwd: work });
    execFileSync('git', ['commit', '-q', '-m', 'add discuss.done'], { cwd: work });
    const scan = doctorScan('foo', { cwd: work, mode: 'attended' });
    assert.ok(scan.committedMarkers.includes('.devloop/state/foo/discuss.done'));
    assert.strictEqual(scan.verdict, 'ISSUES');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 18. no scripts/learn-stale.mjs in this working copy (may not exist yet — an
//     older checkout) -> staleLearnDocs stays [] and every pre-existing field/verdict is
//     unchanged from the pre-integration scan (guards the "missing module never crashes doctor" degrade).
check('18. no docs/learn module -> staleLearnDocs [], verdict/fields unchanged', () => {
  const work = mkwork();
  try {
    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(scan.staleLearnDocs, []);
    assert.strictEqual(scan.verdict, 'CLEAN');
    assert.deepStrictEqual(scan.staleMarkers, []);
    assert.strictEqual(scan.dirtyTree, false);
    assert.strictEqual(scan.stalePointer, false);
    assert.deepStrictEqual(scan.committedMarkers, []);
    assert.deepStrictEqual(scan.intentLintViolations, []);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 19. stale learn docs -> ISSUES in BOTH modes, NEVER BLOCK (the explicit contrast
//     with intentLintViolations, which IS auto-BLOCK — check 13). A fresh-status doc in the same
//     learnStale() result must NOT appear in staleLearnDocs (only 'stale' entries are surfaced).
await checkAsync('19. stale learn docs -> ISSUES in auto AND attended, never BLOCK', async () => {
  const work = mkwork();
  let stub;
  try {
    stub = await loadStubbedDoctorScan(`
      export function learnStale(cwd) {
        return {
          docs: [
            { file: 'docs/learn/OVERVIEW.md', status: 'stale', reason: 'drift', evidence: 'src/foo.js modified since sha' },
            { file: 'docs/learn/CONVENTIONS.md', status: 'fresh', reason: null, evidence: null },
          ],
          foreign: [],
        };
      }
    `);
    const auto = stub.doctorScan('foo', { cwd: work, mode: 'auto' });
    assert.deepStrictEqual(auto.staleLearnDocs, [
      { file: 'docs/learn/OVERVIEW.md', reason: 'drift', evidence: 'src/foo.js modified since sha' },
    ]);
    assert.strictEqual(auto.verdict, 'ISSUES'); // NEVER BLOCK, even in auto mode

    const attended = stub.doctorScan('foo', { cwd: work, mode: 'attended' });
    assert.strictEqual(attended.staleLearnDocs.length, 1);
    assert.strictEqual(attended.verdict, 'ISSUES');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
    if (stub) fs.rmSync(stub.dir, { recursive: true, force: true });
  }
});

// 20. CLI --mode enum: an out-of-enum value (`Auto`, `bogus`, or a missing value) must be a usage
//     error + exit 1, NEVER a scan. Before the guard it matched neither the `auto` nor the `attended`
//     branch, silently downgrading this fixture's committed-marker BLOCK to CLEAN (`--mode auto` ->
//     BLOCK vs `--mode Auto` -> CLEAN on the same bytes). Same fixture as check 8.
check('20. CLI: bogus --mode -> usage error + exit 1 (never a silent CLEAN)', () => {
  const work = mkwork();
  try {
    initGit(work);
    touchArtifact(work, 'foo', 'SPEC.md');
    touchArtifact(work, 'foo', 'PLAN.md');
    touchMarker(work, 'foo', 'spec.done');
    execFileSync('git', ['add', '-A'], { cwd: work });
    execFileSync('git', ['commit', '-q', '-m', 'add marker'], { cwd: work });

    const auto = spawnSync('node', [SCRIPT, 'foo', '--mode', 'auto'], { cwd: work, encoding: 'utf8' });
    assert.strictEqual(auto.status, 0, `--mode auto: expected exit 0, got ${auto.status}\n${auto.stderr}`);
    assert.ok(JSON.parse(auto.stdout).verdict === 'BLOCK', `--mode auto: expected BLOCK, got:\n${auto.stdout}`);

    for (const bad of ['Auto', 'bogus']) {
      const r = spawnSync('node', [SCRIPT, 'foo', '--mode', bad], { cwd: work, encoding: 'utf8' });
      assert.strictEqual(r.status, 1, `--mode ${bad}: expected exit 1, got ${r.status}\n${r.stdout}`);
      assert.ok(r.stderr.includes('usage:'), `--mode ${bad}: expected usage on stderr, got:\n${r.stderr}`);
      assert.strictEqual(r.stdout.trim(), '', `--mode ${bad}: expected no scan output, got:\n${r.stdout}`);
    }

    const noValue = spawnSync('node', [SCRIPT, 'foo', '--mode'], { cwd: work, encoding: 'utf8' });
    assert.strictEqual(noValue.status, 1, `--mode w/o value: expected exit 1, got ${noValue.status}`);
    assert.ok(noValue.stderr.includes('usage:'), `--mode w/o value: expected usage, got:\n${noValue.stderr}`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 21. CLI --mode absent -> unchanged default of 'attended' (the same committed-marker fixture reads
//     ISSUES, not the auto BLOCK of check 20) — pins that the enum guard didn't change the default.
check('21. CLI: --mode absent -> defaults to attended (ISSUES, not BLOCK)', () => {
  const work = mkwork();
  try {
    initGit(work);
    touchArtifact(work, 'foo', 'SPEC.md');
    touchArtifact(work, 'foo', 'PLAN.md');
    touchMarker(work, 'foo', 'spec.done');
    execFileSync('git', ['add', '-A'], { cwd: work });
    execFileSync('git', ['commit', '-q', '-m', 'add marker'], { cwd: work });

    const r = spawnSync('node', [SCRIPT, 'foo'], { cwd: work, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, `expected exit 0, got ${r.status}\n${r.stderr}`);
    const out = JSON.parse(r.stdout);
    assert.strictEqual(out.verdict, 'ISSUES');
    assert.ok(out.committedMarkers.includes('.devloop/state/foo/spec.done'), `expected the committed marker, got:\n${r.stdout}`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 22. THE namespace guard: `.devloop/` is NOT machine noise wholesale — the two committed-shape
//     durables live there, so an untracked one is a real uncommitted file and MUST read dirty. A build
//     that kept the old wholesale `.devloop/` prefix passes every case above and fails only here.
//     (Also pins the `--untracked-files=all` companion: with plain porcelain both files collapse to a
//     single unclassifiable `?? .devloop/` line.)
for (const durable of ['ROADMAP.md', 'CONSTITUTION.md']) {
  check(`22. untracked .devloop/${durable}, worktree:off -> dirty tree, BLOCK`, () => {
    const work = mkwork();
    try {
      writeWorktreeConfig(work, 'off'); // pre-init so it's tracked; pins the identity path (D7)
      initGit(work);
      fs.mkdirSync(join(work, '.devloop'), { recursive: true });
      fs.writeFileSync(join(work, '.devloop', durable), '# durable\n');
      const scan = doctorScan('foo', { cwd: work, mode: 'auto' });
      assert.strictEqual(scan.dirtyTree, true);
      assert.strictEqual(scan.verdict, 'BLOCK');
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  });
}

// 23. The other half of the re-key: untracked machine state under state/ and archive/ IS noise, even
//     for names doctor never writes itself (any file under those two roots).
check('23. untracked .devloop/state/* + .devloop/archive/*, worktree:off -> NOT dirty, CLEAN', () => {
  const work = mkwork();
  try {
    writeWorktreeConfig(work, 'off'); // pin to the identity path so this exercises the noise filter itself; pre-init so it's tracked
    initGit(work);
    fs.mkdirSync(join(work, '.devloop', 'state'), { recursive: true });
    fs.writeFileSync(join(work, '.devloop', 'state', 'whatever'), '');
    fs.mkdirSync(join(work, '.devloop', 'archive', 'x', 'y'), { recursive: true });
    fs.writeFileSync(join(work, '.devloop', 'archive', 'x', 'y', 'SPEC.md'), '# archived');
    const scan = doctorScan('foo', { cwd: work, mode: 'auto' });
    assert.strictEqual(scan.dirtyTree, false);
    assert.strictEqual(scan.verdict, 'CLEAN');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 24. The committed-state pathspec is scoped to `.devloop/state` ONLY: the two durables are SUPPOSED
//     to be tracked. A build that greps all of `.devloop/` for tracked files fails here.
check('24. tracked .devloop/ROADMAP.md + CONSTITUTION.md, worktree:off -> no committed-state finding, CLEAN', () => {
  const work = mkwork();
  try {
    writeWorktreeConfig(work, 'off'); // pin to the identity path so this exercises the noise filter itself; pre-init so it's tracked
    initGit(work);
    fs.mkdirSync(join(work, '.devloop'), { recursive: true });
    fs.writeFileSync(join(work, '.devloop', 'ROADMAP.md'), '# roadmap\n');
    fs.writeFileSync(join(work, '.devloop', 'CONSTITUTION.md'), '# principles\n');
    execFileSync('git', ['add', '-A'], { cwd: work });
    execFileSync('git', ['commit', '-q', '-m', 'chore: bootstrap durables'], { cwd: work });
    const scan = doctorScan('foo', { cwd: work, mode: 'auto' });
    assert.deepStrictEqual(scan.committedMarkers, []);
    assert.strictEqual(scan.dirtyTree, false);
    assert.strictEqual(scan.verdict, 'CLEAN');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 25. THE pre-spec-resume guard: a live pointer whose slug has ONLY the marker home. Under the
//     namespace layout the first marker write creates `.devloop/state/<slug>/` while `specs/<slug>/`
//     appears only once spec writes SPEC.md — so a liveness test that asks about `specs/` alone calls
//     this LIVE pointer stale and `--fix` deletes what drive just wrote. Check 6 keeps the true case
//     (a ghost slug with NEITHER home) honest.
check('25. active pointer w/ only .devloop/state/<slug>/ markers (pre-spec resume) -> NOT stale, CLEAN', () => {
  const work = mkwork();
  try {
    touchMarker(work, 'foo', 'discuss.done'); // marker home exists; specs/foo/ deliberately absent
    fs.writeFileSync(join(work, '.devloop', 'state', 'active'), 'foo');
    const scan = doctorScan('foo', { cwd: work, mode: 'auto' });
    assert.strictEqual(scan.stalePointer, false);
    assert.strictEqual(scan.verdict, 'CLEAN');

    const fixed = doctorScan('foo', { cwd: work, fix: true, mode: 'auto' });
    assert.strictEqual(fs.existsSync(join(work, '.devloop', 'state', 'active')), true); // pointer survives --fix
    assert.deepStrictEqual(fixed.fixed, []);
    assert.strictEqual(fixed.verdict, 'CLEAN');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 26-34. rewrittenTddHistory — rows (a)-(i) below cover the mid-implement TDD rewrite matrix. None of checks 1-25
//    assert the FULL result object (always field-scoped), so the new field is additive-safe and
//    every pre-existing check stays valid unchanged alongside these.

// (a) intact pair (test committed before its feat) -> [].
check('26 (row a). intact TDD pair -> rewrittenTddHistory []', () => {
  const work = mkwork();
  try {
    initGit(work);
    touchArtifact(work, 'foo', 'SPEC.md');
    writePlan(work, 'foo', '- **T1** [tdd] scope=`a1` deps=[] covers=[AC-1]: do a thing\n');
    touchMarker(work, 'foo', 'plan.done');
    commitSubject(work, 'test(a1): add failing test');
    commitSubject(work, 'feat(a1): implement a1');
    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(scan.rewrittenTddHistory, []);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// (b) squash-destroyed test (feat present, no test) -> scope listed, ISSUES in BOTH modes, never
//    BLOCK (the check-19 both-modes pattern, test.mjs:453-481).
check('26 (row b). squash-destroyed test(<scope>) -> listed, ISSUES both modes never BLOCK', () => {
  const work = mkwork();
  try {
    initGit(work);
    touchArtifact(work, 'foo', 'SPEC.md');
    writePlan(work, 'foo', '- **T1** [tdd] scope=`b1` deps=[] covers=[AC-1]: do a thing\n');
    touchMarker(work, 'foo', 'plan.done');
    commitSubject(work, 'feat(b1): implement b1'); // no preceding test(b1) commit — the destroyed pair

    const auto = doctorScan('foo', { cwd: work, mode: 'auto' });
    assert.deepStrictEqual(auto.rewrittenTddHistory, ['b1']);
    assert.strictEqual(auto.verdict, 'ISSUES'); // NEVER BLOCK, even in auto mode

    const attended = doctorScan('foo', { cwd: work, mode: 'attended' });
    assert.deepStrictEqual(attended.rewrittenTddHistory, ['b1']);
    assert.strictEqual(attended.verdict, 'ISSUES');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// (c) wrong order: test(<scope>) committed AFTER (newer than) the feat -> listed (positional check).
check('26 (row c). test(<scope>) newer than feat(<scope>) -> listed', () => {
  const work = mkwork();
  try {
    initGit(work);
    touchArtifact(work, 'foo', 'SPEC.md');
    writePlan(work, 'foo', '- **T1** [tdd] scope=`c1` deps=[] covers=[AC-1]: do a thing\n');
    touchMarker(work, 'foo', 'plan.done');
    commitSubject(work, 'feat(c1): implement c1');
    commitSubject(work, 'test(c1): add test after the fact'); // newer than the feat -> no OLDER test
    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(scan.rewrittenTddHistory, ['c1']);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// (d) standard-only PLAN -> [] (a standard task legitimately commits feat(<scope>) with no test).
check('26 (row d). standard-only PLAN -> []', () => {
  const work = mkwork();
  try {
    initGit(work);
    touchArtifact(work, 'foo', 'SPEC.md');
    writePlan(work, 'foo', '- **T1** [standard] scope=`d1` deps=[] covers=[AC-1]: do a thing\n');
    touchMarker(work, 'foo', 'plan.done');
    commitSubject(work, 'feat(d1): standard task, no test needed');
    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(scan.rewrittenTddHistory, []);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// (e) plan.done absent (post-ship idle) -> [] — even with a firing history present.
check('26 (row e). plan.done absent -> [] (post-ship idle window closed)', () => {
  const work = mkwork();
  try {
    initGit(work);
    touchArtifact(work, 'foo', 'SPEC.md');
    writePlan(work, 'foo', '- **T1** [tdd] scope=`e1` deps=[] covers=[AC-1]: do a thing\n');
    // plan.done deliberately NOT written
    commitSubject(work, 'feat(e1): implement e1'); // firing history present, still must not fire
    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(scan.rewrittenTddHistory, []);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// (f) PLAN.md absent -> [] — even with a firing history present.
check('26 (row f). PLAN.md absent -> []', () => {
  const work = mkwork();
  try {
    initGit(work);
    touchMarker(work, 'foo', 'plan.done');
    // specs/foo/PLAN.md deliberately NOT written
    commitSubject(work, 'feat(f1): implement f1'); // firing history present, still must not fire
    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(scan.rewrittenTddHistory, []);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// (g) mid-implement RED-only (test committed, no feat yet) -> [].
check('26 (row g). mid-implement RED-only (test, no feat) -> []', () => {
  const work = mkwork();
  try {
    initGit(work);
    touchArtifact(work, 'foo', 'SPEC.md');
    writePlan(work, 'foo', '- **T1** [tdd] scope=`g1` deps=[] covers=[AC-1]: do a thing\n');
    touchMarker(work, 'foo', 'plan.done');
    commitSubject(work, 'test(g1): add failing test'); // no feat yet
    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(scan.rewrittenTddHistory, []);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// (h) shared scope across two [tdd] rows in ONE PLAN, WITH a firing history present (feat, no test)
//    -> [] (not evaluated — round-4: without the firing history this row passes vacuously).
check('26 (row h). scope shared by two [tdd] rows in one PLAN -> [] (ambiguous, not evaluated)', () => {
  const work = mkwork();
  try {
    initGit(work);
    touchArtifact(work, 'foo', 'SPEC.md');
    writePlan(
      work,
      'foo',
      '- **T1** [tdd] scope=`h1` deps=[] covers=[AC-1]: first task\n' +
      '- **T2** [tdd] scope=`h1` deps=[] covers=[AC-2]: second task\n'
    );
    touchMarker(work, 'foo', 'plan.done');
    commitSubject(work, 'feat(h1): implement h1'); // firing history present, still must not fire
    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(scan.rewrittenTddHistory, []);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// (i) scope unique in the scanned PLAN but ALSO present in a SIBLING slug's PLAN, WITH the same
//    firing history -> [] (a slug-scoped exactly-one build fails this row — the repo-wide guard's
//    discriminator, round-3/4).
check('26 (row i). scope unique in scanned PLAN but present in a SIBLING PLAN -> [] (repo-wide guard)', () => {
  const work = mkwork();
  try {
    initGit(work);
    touchArtifact(work, 'foo', 'SPEC.md');
    writePlan(work, 'foo', '- **T1** [tdd] scope=`i1` deps=[] covers=[AC-1]: do a thing\n');
    writePlan(work, 'bar', '- **T1** [standard] scope=`i1` deps=[] covers=[AC-1]: unrelated sibling task\n');
    touchMarker(work, 'foo', 'plan.done');
    commitSubject(work, 'feat(i1): implement i1'); // firing history present, still must not fire
    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(scan.rewrittenTddHistory, []);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 27-32. Doctor seam — hash-stamped marker parity. `touchStampedMarker` writes the
// frozen `artifact=<sha1>` content shape; `hashObject` mirrors doctor-scan's own `git hash-object`
// call so fixtures can assert against a REAL current hash, not a hardcoded one.
function touchStampedMarker(dir, slug, name, hash) {
  const p = join(dir, '.devloop', 'state', slug, name);
  fs.mkdirSync(join(dir, '.devloop', 'state', slug), { recursive: true });
  fs.writeFileSync(p, `artifact=${hash}\n`);
  return p;
}
function hashObject(dir, relPath) {
  return execFileSync('git', ['hash-object', relPath], { cwd: dir, encoding: 'utf8' }).trim();
}

// 27. Stamped spec.done whose hash no longer matches current SPEC.md -> staleMarkers row, BLOCK,
//     --fix drops it (SPEC.md and PLAN.md both present so the EXISTENCE rule alone would say CLEAN —
//     isolates the hash rule as the thing that fires).
check('27. spec.done artifact= hash != current SPEC.md hash -> staleMarkers row, --fix drops it', () => {
  const work = mkwork();
  try {
    touchArtifact(work, 'foo', 'SPEC.md');
    touchArtifact(work, 'foo', 'PLAN.md');
    const wrongHash = '0'.repeat(40);
    const marker = touchStampedMarker(work, 'foo', 'spec.done', wrongHash);
    const scan = doctorScan('foo', { cwd: work });
    assert.ok(scan.staleMarkers.includes('.devloop/state/foo/spec.done'), `expected spec.done stale, got: ${JSON.stringify(scan.staleMarkers)}`);
    assert.strictEqual(scan.verdict, 'BLOCK');

    const fixed = doctorScan('foo', { cwd: work, fix: true });
    assert.ok(!fixed.staleMarkers.includes('.devloop/state/foo/spec.done'));
    assert.strictEqual(fs.existsSync(marker), false);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 28. Stamped spec.done whose hash MATCHES current SPEC.md -> not stale (the positive control —
//     proves the rule compares real hashes, not just "any stamp = stale").
check('28. spec.done artifact= hash == current SPEC.md hash -> not stale, CLEAN', () => {
  const work = mkwork();
  try {
    touchArtifact(work, 'foo', 'SPEC.md');
    touchArtifact(work, 'foo', 'PLAN.md');
    const realHash = hashObject(work, join('specs', 'foo', 'SPEC.md'));
    touchStampedMarker(work, 'foo', 'spec.done', realHash);
    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(scan.staleMarkers, []);
    assert.strictEqual(scan.verdict, 'CLEAN');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 29. Marker WITHOUT the artifact= line (pre-slice run) -> existence-only, back-compat: consistent
//     prefix (SPEC.md+PLAN.md present) reads CLEAN even though the marker content is just a bare
//     timestamp (touchMarker writes '').
check('29. unstamped marker (no artifact= line) -> clean, back-compat unaffected', () => {
  const work = mkwork();
  try {
    touchArtifact(work, 'foo', 'SPEC.md');
    touchArtifact(work, 'foo', 'PLAN.md');
    touchMarker(work, 'foo', 'spec.done'); // empty content, no artifact= line
    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(scan.staleMarkers, []);
    assert.strictEqual(scan.verdict, 'CLEAN');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 29b. Present-but-MALFORMED stamp (an artifact= line that is not 40-hex) -> mismatch, mirroring
//      drive's sed-extract polarity (drive can never match a malformed value, so doctor must not
//      fail-open by treating it as unstamped). Unmanufacturable by the frozen writers; the
//      byte-mirror must hold on every input anyway.
check('29b. malformed artifact= stamp -> stale (mismatch), never skipped as unstamped', () => {
  const work = mkwork();
  try {
    touchArtifact(work, 'foo', 'SPEC.md');
    touchArtifact(work, 'foo', 'PLAN.md');
    touchMarker(work, 'foo', 'spec.done');
    fs.writeFileSync(join(work, '.devloop', 'state', 'foo', 'spec.done'), 'artifact=deadbeef\n');
    const scan = doctorScan('foo', { cwd: work });
    assert.ok(scan.staleMarkers.includes('.devloop/state/foo/spec.done'),
      `expected the malformed stamp to join staleMarkers, got: ${JSON.stringify(scan.staleMarkers)}`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 30. Absent-artifact edge: spec.done stamped, but SPEC.md is gone entirely (`git hash-object`
//     errors) -> counts as a mismatch, same as a hash disagreement.
check('30. stamped spec.done, SPEC.md absent -> mismatch (staleMarkers row)', () => {
  const work = mkwork();
  try {
    const hash = '1'.repeat(40);
    touchStampedMarker(work, 'foo', 'spec.done', hash); // SPEC.md never written
    const scan = doctorScan('foo', { cwd: work });
    assert.ok(scan.staleMarkers.includes('.devloop/state/foo/spec.done'));
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 31. Downstream cascade: a stamped discuss.done mismatch drops discuss.done AND every downstream
//     marker (research/spec/plan/implement), even though discuss/research never join the EXISTENCE
//     rule and spec/plan.done are individually hash-consistent (no stamp of their own here).
check('31. discuss.done hash mismatch cascades to research/spec/plan/implement.done', () => {
  const work = mkwork();
  try {
    writeIntent(work, 'foo', cleanIntent());
    touchArtifact(work, 'foo', 'SPEC.md');
    touchArtifact(work, 'foo', 'PLAN.md');
    const wrongHash = '2'.repeat(40);
    touchStampedMarker(work, 'foo', 'discuss.done', wrongHash);
    touchMarker(work, 'foo', 'research.done');
    touchMarker(work, 'foo', 'spec.done');
    touchMarker(work, 'foo', 'plan.done');
    touchMarker(work, 'foo', 'implement.done');
    const scan = doctorScan('foo', { cwd: work });
    for (const name of ['discuss.done', 'research.done', 'spec.done', 'plan.done', 'implement.done']) {
      assert.ok(scan.staleMarkers.includes(`.devloop/state/foo/${name}`), `expected ${name} stale, got: ${JSON.stringify(scan.staleMarkers)}`);
    }
    const fixed = doctorScan('foo', { cwd: work, fix: true });
    assert.deepStrictEqual(fixed.staleMarkers, []);
    for (const name of ['discuss.done', 'research.done', 'spec.done', 'plan.done', 'implement.done']) {
      assert.strictEqual(fs.existsSync(join(work, '.devloop', 'state', 'foo', name)), false);
    }
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 32. research.done never joins the hash rule itself (it never stamps) — a stamped-looking
//     `artifact=` line in research.done's own content (never written by drive, but defensively
//     checked) is simply not evaluated, since research.done is not in HASH_ARTIFACT.
check('32. research.done never joins the hash rule (not in HASH_ARTIFACT roster)', () => {
  const work = mkwork();
  try {
    touchStampedMarker(work, 'foo', 'research.done', '3'.repeat(40)); // no INTENT.md/RESEARCH.md to compare against
    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(scan.staleMarkers, []);
    assert.strictEqual(scan.verdict, 'CLEAN');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 33-36. claudeMdBloat: doc-hygiene advisory, ISSUES never BLOCK in either mode.
function writeClaudeMd(dir, content) {
  fs.writeFileSync(join(dir, 'CLAUDE.md'), content);
}

// 33. No CLAUDE.md at the target repo root -> claudeMdBloat [], verdict unaffected.
check('33. missing target CLAUDE.md -> claudeMdBloat [], CLEAN', () => {
  const work = mkwork();
  try {
    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(scan.claudeMdBloat, []);
    assert.strictEqual(scan.verdict, 'CLEAN');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 34. Small, plain-path CLAUDE.md -> clean, no finding.
check('34. small CLAUDE.md under budget, no eager imports -> claudeMdBloat [], CLEAN', () => {
  const work = mkwork();
  try {
    writeClaudeMd(work, '# Project\n\nSee docs/USAGE.md for details.\n');
    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(scan.claudeMdBloat, []);
    assert.strictEqual(scan.verdict, 'CLEAN');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 35. Over-budget CLAUDE.md (line count) -> claudeMdBloat names it, ISSUES in attended, ISSUES (never
//     BLOCK) in auto.
check('35. bloated CLAUDE.md (line count over budget) -> ISSUES in BOTH modes, never BLOCK', () => {
  const work = mkwork();
  try {
    writeClaudeMd(work, Array(250).fill('- a rule line').join('\n') + '\n');
    const auto = doctorScan('foo', { cwd: work, mode: 'auto' });
    assert.strictEqual(auto.claudeMdBloat.length, 1);
    assert.strictEqual(auto.verdict, 'ISSUES'); // NEVER BLOCK, even in auto mode
    const attended = doctorScan('foo', { cwd: work, mode: 'attended' });
    assert.strictEqual(attended.claudeMdBloat.length, 1);
    assert.strictEqual(attended.verdict, 'ISSUES');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 36. Over-budget eager `@`-import count -> claudeMdBloat names it too (independent of line count).
check('36. CLAUDE.md with too many eager @-imports -> claudeMdBloat names it', () => {
  const work = mkwork();
  try {
    const lines = [];
    for (let i = 0; i < 7; i++) lines.push(`@docs/PART${i}.md`);
    writeClaudeMd(work, lines.join('\n') + '\n');
    const scan = doctorScan('foo', { cwd: work });
    assert.strictEqual(scan.claudeMdBloat.length, 1);
    assert.ok(scan.claudeMdBloat[0].includes('eager @-imports'), scan.claudeMdBloat[0]);
    assert.strictEqual(scan.verdict, 'ISSUES');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 37-38. claudeMdBloat budgets are configurable via `.devloop/CONFIG.md`'s `## Behavior` section.
function writeBehaviorConfig(dir, lineBudgetValue) {
  fs.mkdirSync(join(dir, '.devloop'), { recursive: true });
  fs.writeFileSync(join(dir, '.devloop', 'CONFIG.md'), [
    '## Behavior',
    '',
    '| setting | value |',
    '|---------|-------|',
    `| claude-md-line-budget | ${lineBudgetValue} |`,
    '',
  ].join('\n'));
}

// 37. A CLAUDE.md over the DEFAULT line budget (200) but under a raised CONFIGURED budget (300) ->
//     no advisory — proves the configured value actually gates, not just the default.
check('37. configured line budget honored: over default, under configured -> claudeMdBloat [], CLEAN', () => {
  const work = mkwork();
  try {
    writeBehaviorConfig(work, 300);
    writeClaudeMd(work, Array(250).fill('- a rule line').join('\n') + '\n'); // 250 > 200, 250 < 300
    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(scan.claudeMdBloat, []);
    assert.strictEqual(scan.verdict, 'CLEAN');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 38. Malformed configured budget value (non-numeric) -> falls back to the DEFAULT budget (200), so
//     the same 250-line file that passed under a configured 300 still fires against the default.
check('38. malformed configured line budget -> default (200) applies, still flags', () => {
  const work = mkwork();
  try {
    writeBehaviorConfig(work, 'not-a-number');
    writeClaudeMd(work, Array(250).fill('- a rule line').join('\n') + '\n');
    const scan = doctorScan('foo', { cwd: work });
    assert.strictEqual(scan.claudeMdBloat.length, 1);
    assert.ok(scan.claudeMdBloat[0].includes('budget 200'), scan.claudeMdBloat[0]);
    assert.strictEqual(scan.verdict, 'ISSUES');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 39-40. baseRef bound on computeRewrittenTddHistory (`.devloop/state/<slug>.base`).
function writeBase(dir, slug, sha) {
  fs.mkdirSync(join(dir, '.devloop', 'state'), { recursive: true });
  fs.writeFileSync(join(dir, '.devloop', 'state', `${slug}.base`), `${sha}\n`);
}

// 39. Row-b scenario (squash-destroyed test(<scope>)), but `.base` recorded AT the current HEAD
//     (after the offending feat commit) -> the feat commit falls OUTSIDE `<base>..HEAD` -> no longer
//     false-alarms (the range class baseRef bounding closes).
check('39. .base at HEAD (feat commit pre-dates the bound) -> rewrittenTddHistory [] (no longer flagged)', () => {
  const work = mkwork();
  try {
    initGit(work);
    touchArtifact(work, 'foo', 'SPEC.md');
    writePlan(work, 'foo', '- **T1** [tdd] scope=`bb1` deps=[] covers=[AC-1]: do a thing\n');
    touchMarker(work, 'foo', 'plan.done');
    commitSubject(work, 'feat(bb1): implement bb1'); // no preceding test(bb1) — would flag unbounded
    const headSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: work, encoding: 'utf8' }).trim();
    writeBase(work, 'foo', headSha); // base recorded AFTER the offending commit -> out of range
    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(scan.rewrittenTddHistory, []);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 40. `.base` pointing at a non-commit (invalid) -> falls back to the unbounded scan, same as absent
//     (fail-open) — row-b's offending scope still fires.
check('40. .base pointing at a non-commit -> unbounded fallback, still flags (fail-open)', () => {
  const work = mkwork();
  try {
    initGit(work);
    touchArtifact(work, 'foo', 'SPEC.md');
    writePlan(work, 'foo', '- **T1** [tdd] scope=`bb2` deps=[] covers=[AC-1]: do a thing\n');
    touchMarker(work, 'foo', 'plan.done');
    commitSubject(work, 'feat(bb2): implement bb2');
    writeBase(work, 'foo', 'f'.repeat(40)); // well-formed sha, but not a real commit
    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(scan.rewrittenTddHistory, ['bb2']);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 41-46. Feature-root (FR) seat split — feature-root.mjs integration.

// 41. The no-FR skip arm (D7's load-bearing recovery case): no registered worktree AND the
//     `worktree` toggle is NOT literally 'off' (here: absent entirely, the scaffolded new default)
//     -> the dirty check grades NOTHING, even with real uncommitted dirt at cwd. Contrast check 7,
//     which pins the SAME dirt still BLOCKing once the toggle is explicitly 'off'.
check('41. no registered worktree, toggle not off -> dirty check skips (grades nothing), CLEAN', () => {
  const work = mkwork();
  try {
    initGit(work);
    fs.writeFileSync(join(work, 'dirty.txt'), 'uncommitted'); // real dirt, would BLOCK under check 7's config
    const scan = doctorScan('foo', { cwd: work });
    assert.strictEqual(scan.dirtyTree, false);
    assert.strictEqual(scan.verdict, 'CLEAN');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 42. FR-seated dirty grade: a registered worktree wins resolution regardless of the toggle (D8) —
//     dirt INSIDE the worktree is graded; dirt in the MAIN tree alone (outside the worktree) is not
//     (main-tree dirt is never the pipeline's business once a worktree exists for this slug, D7).
check('42. registered worktree: dirt INSIDE it -> dirtyTree true; dirt OUTSIDE it (main only) -> false', () => {
  const work = mkwork();
  try {
    initGit(work);
    addWorktree(work, 'foo');
    const wtDir = join(work, '.devloop', 'worktrees', 'foo');

    fs.writeFileSync(join(wtDir, 'dirty.txt'), 'uncommitted in FR');
    const dirty = doctorScan('foo', { cwd: work });
    assert.strictEqual(dirty.dirtyTree, true, 'dirt inside the worktree must be graded');
    assert.strictEqual(dirty.verdict, 'BLOCK');
    fs.rmSync(join(wtDir, 'dirty.txt'));

    fs.writeFileSync(join(work, 'main-dirty.txt'), 'uncommitted in MAIN'); // outside the worktree entirely
    const mainOnly = doctorScan('foo', { cwd: work });
    assert.strictEqual(mainOnly.dirtyTree, false, 'main-tree-only dirt must NOT be graded once a worktree exists');
    assert.strictEqual(mainOnly.verdict, 'CLEAN');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 43. state-reads-stay-main-root proof: `.devloop/state/<slug>/` markers live at the MAIN cwd, while
//     the SPEC.md/PLAN.md artifacts they pair against live INSIDE the registered worktree — doctor
//     must find BOTH (not grade either home from the wrong root), reading CLEAN. A build that
//     seated markerDir at the FR too would find no markers (a false "everything stale"); a build
//     that left specDir at cwd would find no SPEC.md/PLAN.md (also false "everything stale").
check('43. markers at main cwd + artifacts in FR worktree -> both found, CLEAN (no cross-seat miss)', () => {
  const work = mkwork();
  try {
    initGit(work);
    addWorktree(work, 'foo');
    const wtDir = join(work, '.devloop', 'worktrees', 'foo');
    fs.mkdirSync(join(wtDir, 'specs', 'foo'), { recursive: true });
    fs.writeFileSync(join(wtDir, 'specs', 'foo', 'SPEC.md'), '# spec');
    fs.writeFileSync(join(wtDir, 'specs', 'foo', 'PLAN.md'), '# plan');
    touchMarker(work, 'foo', 'spec.done'); // written at MAIN cwd, per the marker convention
    touchMarker(work, 'foo', 'plan.done');

    const scan = doctorScan('foo', { cwd: work });
    assert.deepStrictEqual(scan.staleMarkers, []);
    assert.strictEqual(scan.verdict, 'CLEAN');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 44. ambiguous-state safety: `.devloop/worktrees/<slug>` exists but was never `git worktree add`-ed
//     (D1's corrupt/half-created state) -> every FR-seated check falls through to its own existing
//     "not found" shape rather than grading the main tree. Real dirt at cwd must NOT surface here
//     (the negative control: a build that fell back to cwd on ambiguity would flag it).
check('44. ambiguous FR (unregistered .devloop/worktrees/<slug> dir) -> safe none-shape, never mains cwd', () => {
  const work = mkwork();
  try {
    initGit(work);
    fs.mkdirSync(join(work, '.devloop', 'worktrees', 'foo'), { recursive: true }); // never registered
    fs.writeFileSync(join(work, 'dirty.txt'), 'uncommitted'); // real main-tree dirt
    touchArtifact(work, 'foo', 'SPEC.md'); // written at cwd — must NOT be found via the ambiguous seat
    touchMarker(work, 'foo', 'spec.done');

    const scan = doctorScan('foo', { cwd: work });
    assert.strictEqual(scan.dirtyTree, false, 'ambiguous FR must never fall back to grading cwd');
    assert.deepStrictEqual(scan.staleMarkers, ['.devloop/state/foo/spec.done'],
      'spec.done reads stale — SPEC.md at cwd is invisible via the ambiguous seat, the safe/least-invasive shape');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 45. untracked .devloop/worktrees/* is noise too, mirroring 23's state/archive coverage — an
//     unregistered/half-gitignored worktree dir surfacing as `??` (the window before worktree-start's
//     own .gitignore commit lands) must never itself count as the user's dirty tree.
check('45. untracked .devloop/worktrees/*, worktree:off -> NOT dirty, CLEAN', () => {
  const work = mkwork();
  try {
    writeWorktreeConfig(work, 'off'); // pin to the identity path so this exercises the noise filter itself
    initGit(work);
    fs.mkdirSync(join(work, '.devloop', 'worktrees', 'some-slug'), { recursive: true });
    fs.writeFileSync(join(work, '.devloop', 'worktrees', 'some-slug', 'placeholder.txt'), '');
    const scan = doctorScan('foo', { cwd: work, mode: 'auto' });
    assert.strictEqual(scan.dirtyTree, false);
    assert.strictEqual(scan.verdict, 'CLEAN');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

console.log('----');
if (fails === 0) { console.log('PASS (all fixtures)'); }
else { console.log(`FAILURES: ${fails}`); process.exit(1); }
